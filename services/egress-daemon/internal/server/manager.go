package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"amnezia-egressd/internal/netdisc"
	"amnezia-egressd/internal/nft"
	"amnezia-egressd/internal/routing"
	"amnezia-egressd/internal/store"
	"amnezia-egressd/internal/types"
	"amnezia-egressd/internal/verify"
)

// SwitchRunner executes the host script that atomically flips masquerade <-> routed.
type SwitchRunner interface {
	SwitchMode(ctx context.Context, mode types.EgressMode) error
}

// ScriptSwitchRunner runs <nodeDir>/scripts/switch-egress-mode.sh.
type ScriptSwitchRunner struct {
	NodeDir string
}

func (r ScriptSwitchRunner) SwitchMode(ctx context.Context, mode types.EgressMode) error {
	script := filepath.Join(r.NodeDir, "scripts", "switch-egress-mode.sh")
	var cmd *exec.Cmd
	if systemdRun, err := exec.LookPath("systemd-run"); err == nil {
		// Isolate switch-egress-mode.sh + docker CLI inside a transient 256M scope so
		// amnezia-egressd.service's MemoryMax=32M cgroup does not OOM-kill it mid-switch.
		cmd = exec.CommandContext(
			ctx,
			systemdRun,
			"--quiet",
			"--scope",
			"--collect",
			"--property=MemoryMax=256M",
			"/bin/sh",
			script,
			string(mode),
		)
	} else {
		cmd = exec.CommandContext(ctx, "/bin/sh", script, string(mode))
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("switch-egress-mode.sh %s failed: %w (%s)", mode, err, types.ClipDetail(string(out), 280))
	}
	return nil
}

// Manager coordinates persisted state, kernel netfilter/routing reconciliation,
// host network reporting, peer updates, and switch-mode serialization.
type Manager struct {
	version    string
	bridgeName string
	nodeDir    string
	store      *store.Store
	netClient  netdisc.SnapshotClient
	nftApplier nft.Applier
	routeMgr   routing.Manager
	switcher   SwitchRunner
	verifyExit func(ctx context.Context, req types.VerifyExitRequest) types.VerifyExitResponse
	httpCheck  func(ctx context.Context, req types.HttpCheckRequest) types.HttpCheckResponse
	now        func() time.Time

	stateMu            sync.Mutex
	lastAppliedRuleset string
	counterOffsets     map[string]nft.CounterStats
	// routeFailures holds the tables the last routed apply could not install.
	// It is replaced, never modified, so a reader may keep it without stateMu.
	routeFailures map[int]error

	// switchMu guards activeSwitch only; it is not held while a switch runs.
	switchMu     sync.Mutex
	activeSwitch *switchOperation
}

// switchOperation is one running mode switch. res is set before done closes.
type switchOperation struct {
	mode types.EgressMode
	done chan struct{}
	res  types.SwitchModeResponse
}

// ManagerConfig configures a Manager.
type ManagerConfig struct {
	Version    string
	BridgeName string
	NodeDir    string
	Store      *store.Store
	NetClient  netdisc.SnapshotClient
	NftApplier nft.Applier
	RouteMgr   routing.Manager
	Switcher   SwitchRunner
}

// NewManager constructs a ready-to-use Manager.
func NewManager(cfg ManagerConfig) *Manager {
	bridgeName := cfg.BridgeName
	if bridgeName == "" {
		bridgeName = "br-awg-egress"
	}
	switcher := cfg.Switcher
	if switcher == nil {
		switcher = ScriptSwitchRunner{NodeDir: cfg.NodeDir}
	}
	return &Manager{
		version:    cfg.Version,
		bridgeName: bridgeName,
		nodeDir:    cfg.NodeDir,
		store:      cfg.Store,
		netClient:  cfg.NetClient,
		nftApplier: cfg.NftApplier,
		routeMgr:   cfg.RouteMgr,
		switcher:   switcher,
		verifyExit: verify.VerifyExit,
		httpCheck:  verify.RunHttpCheck,
		now:        time.Now,
	}
}

// GetState returns the persisted DesiredState.
func (m *Manager) GetState() (types.DesiredState, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()
	return m.store.Load()
}

// Report returns the bounded (types.MaxReportBytes) HostNetworkReport.
func (m *Manager) Report() (types.HostNetworkReport, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()
	state, err := m.store.Load()
	if err != nil {
		return types.HostNetworkReport{}, err
	}
	return m.buildReportLocked(state)
}

// Reconcile reloads DesiredState from disk and reapplies kernel rules if host is in routed mode.
func (m *Manager) Reconcile() (types.ApplyStateResponse, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()
	state, err := m.store.Load()
	if err != nil {
		return types.ApplyStateResponse{}, errors.Join(err, m.denyAllIfUnprotectedLocked())
	}
	return m.applyLocked(state, false, nil)
}

// denyAllIfUnprotectedLocked blocks tunnel traffic on a routed host that has no
// firewall table, for when the saved state cannot be read (e.g., at boot). A
// loaded table stays: it is the last good one. So does the host if it is
// unknown whether a table is loaded.
func (m *Manager) denyAllIfUnprotectedLocked() error {
	present, err := m.netClient.HasNftTable("amnezia_egress")
	if err != nil || present {
		return err
	}
	snap, err := netdisc.Discover(m.netClient, m.bridgeName, m.nodeDir)
	if snap.EnvEgressMode != types.ModeRouted {
		return err
	}
	// Deny-all needs no discovered address, so a failed discovery does not matter.
	plan := nft.BuildPlan(types.DefaultDesiredState(), snap, m.bridgeName)
	return errors.Join(err, m.loadRulesetLocked(plan.Ruleset, false))
}

// ApplyState validates, persists, and (if host is in routed mode) atomically applies DesiredState.
// It NEVER alters masquerade <-> routed mode.
func (m *Manager) ApplyState(newState types.DesiredState) (types.ApplyStateResponse, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()

	if err := types.NormalizeAndValidateDesiredState(&newState); err != nil {
		return types.ApplyStateResponse{}, err
	}
	prev, err := m.store.Load()
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	changedPeers := diffChangedPeerIPs(prev.Peers, newState.Peers)
	return m.applyLocked(newState, true, changedPeers)
}

// UpsertPeer updates or appends one peer in DesiredState and syncs kernel rules when active.
func (m *Manager) UpsertPeer(peer types.DesiredPeer) (types.ApplyStateResponse, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()

	state, err := m.store.Load()
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	if err := types.NormalizeAndValidateDesiredState(&types.DesiredState{
		SchemaVersion: 1,
		Peers:         []types.DesiredPeer{peer},
	}); err != nil {
		return types.ApplyStateResponse{}, err
	}
	peerAddr, _ := types.ParseIPv4(peer.TunnelIPv4)
	peer.TunnelIPv4 = peerAddr.String()

	prevPeers := append([]types.DesiredPeer(nil), state.Peers...)
	replaced := false
	for i := range state.Peers {
		if state.Peers[i].TunnelIPv4 == peer.TunnelIPv4 {
			state.Peers[i] = peer
			replaced = true
			break
		}
	}
	if !replaced {
		state.Peers = append(state.Peers, peer)
	}
	if err := types.NormalizeAndValidateDesiredState(&state); err != nil {
		return types.ApplyStateResponse{}, err
	}
	return m.applyLocked(state, true, diffChangedPeerIPs(prevPeers, state.Peers))
}

// RemovePeer deletes one peer from DesiredState, syncs kernel rules, and flushes its conntrack entries.
func (m *Manager) RemovePeer(tunnelIPv4 string) (types.ApplyStateResponse, error) {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()

	addr, err := types.ParseIPv4(tunnelIPv4)
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	target := addr.String()

	state, err := m.store.Load()
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	filtered := make([]types.DesiredPeer, 0, len(state.Peers))
	removed := false
	for _, p := range state.Peers {
		if p.TunnelIPv4 == target {
			removed = true
			continue
		}
		filtered = append(filtered, p)
	}
	if !removed {
		report, repErr := m.buildReportLocked(state)
		if repErr != nil {
			return types.ApplyStateResponse{}, repErr
		}
		return types.ApplyStateResponse{OK: true, Report: &report}, nil
	}
	state.Peers = filtered
	return m.applyLocked(state, true, []string{target})
}

// SwitchMode runs one mode switch at a time WITHOUT holding stateMu, preventing
// re-entrant deadlocks if switch-egress-mode.sh calls POST /v1/reconcile on this socket.
//
// The switch outlives ctx: killing the script halfway would skip its rollback
// and leave its lock behind. A request for the same mode joins the running
// switch and gets its result; a request for the other mode is refused.
func (m *Manager) SwitchMode(ctx context.Context, mode types.EgressMode) (types.SwitchModeResponse, error) {
	if mode != types.ModeMasquerade && mode != types.ModeRouted {
		return types.SwitchModeResponse{}, fmt.Errorf("invalid egress mode %q", mode)
	}

	m.switchMu.Lock()
	op := m.activeSwitch
	if op != nil && op.mode != mode {
		m.switchMu.Unlock()
		return types.SwitchModeResponse{
			OK:    false,
			Error: fmt.Sprintf("a switch to %s is already in progress", op.mode),
		}, nil
	}
	if op == nil {
		op = &switchOperation{mode: mode, done: make(chan struct{})}
		m.activeSwitch = op
		go func() {
			res := m.runSwitch(context.WithoutCancel(ctx), mode)
			m.switchMu.Lock()
			op.res = res
			m.activeSwitch = nil
			m.switchMu.Unlock()
			close(op.done)
		}()
	}
	m.switchMu.Unlock()

	select {
	case <-op.done:
		return op.res, nil
	case <-ctx.Done():
		return types.SwitchModeResponse{}, ctx.Err()
	}
}

func (m *Manager) runSwitch(ctx context.Context, mode types.EgressMode) types.SwitchModeResponse {
	if err := m.switcher.SwitchMode(ctx, mode); err != nil {
		report, repErr := m.Report()
		if repErr == nil {
			return types.SwitchModeResponse{OK: false, Error: err.Error(), Report: &report}
		}
		return types.SwitchModeResponse{OK: false, Error: err.Error()}
	}
	report, err := m.Report()
	if err != nil {
		return types.SwitchModeResponse{OK: false, Error: err.Error()}
	}
	return types.SwitchModeResponse{OK: true, Report: &report}
}

// Teardown removes only amnezia-egressd nftables tables, proto-99 routes, ip rules, and DOCKER-USER hooks.
func (m *Manager) Teardown() error {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()
	var errs []string
	if err := m.nftApplier.Teardown(); err != nil {
		errs = append(errs, err.Error())
	} else {
		m.lastAppliedRuleset = ""
	}
	if err := m.routeMgr.Teardown(m.bridgeName); err != nil {
		errs = append(errs, err.Error())
	}
	if len(errs) > 0 {
		return fmt.Errorf("%s", strings.Join(errs, "; "))
	}
	return nil
}

// VerifyExit performs source-bound HTTP + DNS verification for an Exit IP.
func (m *Manager) VerifyExit(ctx context.Context, req types.VerifyExitRequest) types.VerifyExitResponse {
	if req.Fwmark == 0 {
		req.Fwmark = m.resolveExitFwmark(req.EgressIPv4)
	}
	return m.verifyExit(ctx, req)
}

// RunHttpCheck performs a source-bound HTTP request for node-agent service checks.
func (m *Manager) RunHttpCheck(ctx context.Context, req types.HttpCheckRequest) types.HttpCheckResponse {
	if req.Fwmark == 0 || req.DNSServer == "" {
		fwmark, dnsPrimary := m.resolveExitProbeRouting(req.EgressIPv4)
		if req.Fwmark == 0 {
			req.Fwmark = fwmark
		}
		if req.DNSServer == "" {
			req.DNSServer = dnsPrimary
		}
	}
	return m.httpCheck(ctx, req)
}

func (m *Manager) resolveExitFwmark(egressIPv4 string) uint32 {
	fwmark, _ := m.resolveExitProbeRouting(egressIPv4)
	return fwmark
}

func (m *Manager) resolveExitProbeRouting(egressIPv4 string) (uint32, string) {
	addr, err := types.ParseIPv4(egressIPv4)
	if err != nil {
		return 0, ""
	}
	target := addr.String()

	m.stateMu.Lock()
	state, loadErr := m.store.Load()
	routeFailures := m.routeFailures
	m.stateMu.Unlock()
	if loadErr != nil {
		return 0, ""
	}
	var dnsPrimary string
	var explicitTableID int
	for _, ex := range state.Exits {
		if ex.IPv4 == target {
			dnsPrimary = ex.DNSPrimary
			explicitTableID = ex.RoutingTableID
			break
		}
	}
	snap, discErr := netdisc.Discover(m.netClient, m.bridgeName, m.nodeDir)
	if discErr != nil {
		if explicitTableID >= types.MinRoutingTableID && explicitTableID <= types.MaxRoutingTableID {
			return types.FwmarkForTable(explicitTableID), dnsPrimary
		}
		return 0, dnsPrimary
	}
	plan := nft.BuildPlanWithRouteFailures(state, snap, m.bridgeName, routeFailures)
	for _, ev := range plan.EvaluatedExits {
		if ev.Desired.IPv4 == target && ev.NeedsPolicyTable && ev.Fwmark != 0 {
			return ev.Fwmark, dnsPrimary
		}
	}
	if explicitTableID >= types.MinRoutingTableID && explicitTableID <= types.MaxRoutingTableID {
		return types.FwmarkForTable(explicitTableID), dnsPrimary
	}
	return 0, dnsPrimary
}

func (m *Manager) applyLocked(state types.DesiredState, persist bool, flushPeers []string) (types.ApplyStateResponse, error) {
	snap, err := netdisc.Discover(m.netClient, m.bridgeName, m.nodeDir)
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	plan := nft.BuildPlan(state, snap, m.bridgeName)

	routed := snap.EnvEgressMode == types.ModeRouted
	var warnings []string
	var pending []string
	if routed {
		var loadErr error
		pending, loadErr = m.store.LoadPendingFlush()
		if loadErr != nil {
			// The waiting sources are unknown, so flush the whole tunnel.
			warnings = append(warnings, loadErr.Error())
			pending = []string{types.TunnelCIDR}
		}
		if !snap.NftTablePresent && len(plan.ActiveExits) > 0 {
			// Flows opened without the table (e.g., at host boot) have no SNAT binding.
			flushPeers = append([]string{types.TunnelCIDR}, flushPeers...)
		}
		pending = mergeFlushSources(pending, flushPeers)
	}

	if persist {
		// Validate nft syntax before persisting whenever nft exists on the host.
		if _, err := exec.LookPath("nft"); err == nil {
			if err := m.nftApplier.Check(plan.Ruleset); err != nil {
				return types.ApplyStateResponse{}, err
			}
		}
	}
	if routed && len(pending) > 0 {
		// Record the flush before the state: once the state is saved, a retry
		// sees no changed peers and could not work out what to flush.
		if err := m.store.SavePendingFlush(pending); err != nil {
			if persist {
				return types.ApplyStateResponse{}, err
			}
			// A reconcile must still restore the firewall.
			warnings = append(warnings, err.Error())
		}
	}
	if persist {
		if err := m.store.Save(state); err != nil {
			return types.ApplyStateResponse{}, err
		}
	}

	if routed {
		plan, err = m.applyRoutedLocked(state, snap)
		if err != nil {
			return types.ApplyStateResponse{}, err
		}
		if len(pending) > 0 {
			warnings = append(warnings, m.flushPendingLocked(pending)...)
		}
	} else {
		m.routeFailures = nil
	}

	report, err := m.buildReportLocked(state)
	if err != nil {
		return types.ApplyStateResponse{}, err
	}
	return types.ApplyStateResponse{
		OK:       true,
		Warnings: append(plan.Warnings, warnings...),
		Report:   &report,
	}, nil
}

// applyRoutedLocked synchronizes routing, then loads the matching ruleset. A
// table whose route fails takes only its own exits out of service. If shared
// routing fails, the loaded ruleset stays: the previous one, or deny-all.
func (m *Manager) applyRoutedLocked(
	state types.DesiredState,
	snap netdisc.HostNetworkSnapshot,
) (nft.PlanResult, error) {
	tablePresent := snap.NftTablePresent
	if !tablePresent {
		// Without the table nothing restricts tunnel traffic, so deny all of it
		// before touching the routes that make it reachable.
		denyAll := state
		denyAll.Peers = nil
		denyAll.EntryMarks = nil
		if err := m.loadRulesetLocked(nft.BuildPlan(denyAll, snap, m.bridgeName).Ruleset, false); err != nil {
			return nft.PlanResult{}, err
		}
	}

	failures := map[int]error{}
	var plan nft.PlanResult
	for {
		plan = nft.BuildPlanWithRouteFailures(state, snap, m.bridgeName, failures)
		err := m.routeMgr.Sync(m.syncInput(plan, snap))
		if err == nil {
			break
		}
		var tableErrs routing.TableErrors
		if !errors.As(err, &tableErrs) {
			return nft.PlanResult{}, err
		}
		// Each pass must rule out another table, which also bounds the loop.
		progressed := false
		for table, tableErr := range tableErrs {
			if _, known := failures[table]; !known {
				failures[table] = tableErr
				progressed = true
			}
		}
		if !progressed {
			return nft.PlanResult{}, err
		}
	}

	if m.lastAppliedRuleset == "" || m.lastAppliedRuleset != plan.Ruleset {
		if err := m.loadRulesetLocked(plan.Ruleset, tablePresent); err != nil {
			return nft.PlanResult{}, err
		}
	}
	m.routeFailures = failures
	return plan, nil
}

func (m *Manager) syncInput(plan nft.PlanResult, snap netdisc.HostNetworkSnapshot) routing.SyncInput {
	extraRoutes := make([]routing.RouteSpec, 0, len(plan.EntryRoutes))
	for _, er := range plan.EntryRoutes {
		extraRoutes = append(extraRoutes, routing.RouteSpec{
			TableID:   er.TableID,
			Fwmark:    er.Fwmark,
			Gateway:   er.ResolvedGateway,
			LinkIndex: er.LinkIndex,
			IfaceName: er.InterfaceName,
		})
	}
	return routing.SyncInput{
		ActiveExits:       plan.ActiveExits,
		ExtraRoutes:       extraRoutes,
		BridgeName:        m.bridgeName,
		Awg3ContainerIPv4: snap.Awg3ContainerIPv4,
	}
}

// loadRulesetLocked replaces the table, keeping the counters of the one it replaces.
func (m *Manager) loadRulesetLocked(ruleset string, keepCounters bool) error {
	var counters map[string]nft.CounterStats
	if keepCounters {
		if c, err := m.nftApplier.ReadExitCounters(); err == nil {
			counters = c
		}
	}
	if err := m.nftApplier.Apply(ruleset); err != nil {
		return err
	}
	m.foldCounterOffsetsLocked(counters)
	m.lastAppliedRuleset = ruleset
	return nil
}

// flushPendingLocked flushes each source on its own and keeps only the failed
// ones for the next apply or reconcile. It returns warnings.
func (m *Manager) flushPendingLocked(pending []string) []string {
	var warnings []string
	var remaining []string
	for _, source := range pending {
		if err := m.routeMgr.FlushPeers([]string{source}); err != nil {
			remaining = append(remaining, source)
			warnings = append(warnings, fmt.Sprintf("conntrack flush for %s will be retried: %v", source, err))
		}
	}
	if err := m.store.SavePendingFlush(remaining); err != nil {
		warnings = append(warnings, err.Error())
	}
	return warnings
}

// mergeFlushSources adds sources without duplicates, keeping their order.
func mergeFlushSources(pending, added []string) []string {
	merged := append([]string(nil), pending...)
	for _, source := range added {
		if !slices.Contains(merged, source) {
			merged = append(merged, source)
		}
	}
	return merged
}

func (m *Manager) buildReportLocked(state types.DesiredState) (types.HostNetworkReport, error) {
	snap, err := netdisc.Discover(m.netClient, m.bridgeName, m.nodeDir)
	if err != nil {
		return types.HostNetworkReport{}, err
	}
	plan := nft.BuildPlanWithRouteFailures(state, snap, m.bridgeName, m.routeFailures)
	counters, _ := m.nftApplier.ReadExitCounters()

	ipAddresses := make([]types.DetectedIPv4, 0, len(snap.IPv4s))
	for _, d := range snap.IPv4s {
		ipAddresses = append(ipAddresses, d.DetectedIPv4)
	}

	exits := make([]types.ExitStatus, 0, len(plan.EvaluatedExits))
	for _, ev := range plan.EvaluatedExits {
		c := counters[ev.Desired.IPv4]
		offset := m.counterOffsets[ev.Desired.IPv4]
		gw := ""
		if ev.ResolvedGateway.IsValid() {
			gw = ev.ResolvedGateway.String()
		}
		exits = append(exits, types.ExitStatus{
			IPv4:                ev.Desired.IPv4,
			HostState:           ev.HostState,
			Detail:              types.ClipDetail(ev.Detail, 180),
			ObservedSubnetCIDR:  ev.ObservedCIDR,
			DetectedGatewayIPv4: gw,
			TxBytes:             offset.Bytes + c.Bytes,
			TxPackets:           offset.Packets + c.Packets,
		})
	}

	observedMode := snap.EnvEgressMode
	var egressState types.EgressState
	var detail string

	if observedMode == types.ModeRouted {
		switch {
		case snap.TunnelSubnetConflict:
			egressState = types.StateConflict
			detail = "foreign route overlaps 10.90.0.0/22"
		case !snap.BridgePresent:
			egressState = types.StateDegraded
			detail = fmt.Sprintf("bridge interface %s not present", m.bridgeName)
		case !snap.NftTablePresent:
			egressState = types.StateDegraded
			detail = "nftables table ip amnezia_egress not loaded"
		case len(state.Exits) == 0:
			egressState = types.StateDegraded
			detail = "routed mode active with no configured exits in daemon state"
		case plan.Degraded:
			egressState = types.StateDegraded
			detail = strings.Join(plan.Warnings, "; ")
		default:
			egressState = types.StateRoutedActive
		}
	} else {
		switch {
		case snap.TunnelSubnetConflict:
			egressState = types.StateConflict
			detail = "foreign route overlaps 10.90.0.0/22"
		case snap.NftTablePresent:
			egressState = types.StateConflict
			detail = "amnezia_egress nftables active while node is configured for masquerade"
		case plan.Degraded:
			egressState = types.StateDegraded
			detail = strings.Join(plan.Warnings, "; ")
		default:
			egressState = types.StateMasqueradeReady
		}
	}

	report := types.HostNetworkReport{
		DaemonVersion:        m.version,
		ObservedMode:         observedMode,
		EgressState:          egressState,
		Detail:               types.ClipDetail(detail, 260),
		BridgeName:           m.bridgeName,
		BridgePresent:        snap.BridgePresent,
		Awg3ContainerIPv4:    snap.Awg3ContainerIPv4,
		TunnelSubnetConflict: snap.TunnelSubnetConflict,
		IPv4Addresses:        ipAddresses,
		Exits:                exits,
		ObservedAt:           m.now().UTC().Format(time.RFC3339),
	}

	compactReportToBudget(&report, types.MaxReportBytes)
	return report, nil
}

func compactReportToBudget(report *types.HostNetworkReport, budget int) {
	if encoded, err := json.Marshal(report); err == nil && len(encoded) <= budget {
		return
	}
	report.Detail = types.ClipDetail(report.Detail, 120)
	for i := range report.Exits {
		report.Exits[i].Detail = types.ClipDetail(report.Exits[i].Detail, 80)
	}
	for len(report.IPv4Addresses) > 1 {
		encoded, err := json.Marshal(report)
		if err == nil && len(encoded) <= budget {
			return
		}
		report.IPv4AddressesTruncated = true
		report.IPv4Addresses = report.IPv4Addresses[:len(report.IPv4Addresses)-1]
	}
}

func (m *Manager) foldCounterOffsetsLocked(counters map[string]nft.CounterStats) {
	if len(counters) == 0 {
		return
	}
	if m.counterOffsets == nil {
		m.counterOffsets = make(map[string]nft.CounterStats, len(counters))
	}
	for ip, stats := range counters {
		prev := m.counterOffsets[ip]
		m.counterOffsets[ip] = nft.CounterStats{
			Bytes:   prev.Bytes + stats.Bytes,
			Packets: prev.Packets + stats.Packets,
		}
	}
}

func diffChangedPeerIPs(prev, next []types.DesiredPeer) []string {
	prevByIP := make(map[string]types.DesiredPeer, len(prev))
	for _, p := range prev {
		prevByIP[p.TunnelIPv4] = p
	}
	nextByIP := make(map[string]types.DesiredPeer, len(next))
	for _, p := range next {
		nextByIP[p.TunnelIPv4] = p
	}

	changedSet := make(map[string]bool)
	for ip, oldP := range prevByIP {
		newP, exists := nextByIP[ip]
		if !exists || newP != oldP {
			changedSet[ip] = true
		}
	}
	for ip, newP := range nextByIP {
		if oldP, exists := prevByIP[ip]; exists && oldP != newP {
			changedSet[ip] = true
		}
	}

	out := make([]string, 0, len(changedSet))
	for ip := range changedSet {
		out = append(out, ip)
	}
	return out
}
