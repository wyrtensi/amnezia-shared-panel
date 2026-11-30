package server

import (
	"context"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"amnezia-egressd/internal/netdisc"
	"amnezia-egressd/internal/routing"
	"amnezia-egressd/internal/store"
	"amnezia-egressd/internal/types"
)

const (
	exitA = "198.51.100.10"
	exitB = "203.0.113.20"
	peer1 = "10.90.0.2"
	peer2 = "10.90.0.3"
)

// scriptedRouteMgr returns queued Sync/FlushPeers errors, then succeeds.
type scriptedRouteMgr struct {
	stubRouteMgr
	syncErrs  []error
	flushErrs []error
	onSync    func()
}

func (r *scriptedRouteMgr) Sync(input routing.SyncInput) error {
	_ = r.stubRouteMgr.Sync(input)
	if r.onSync != nil {
		r.onSync()
	}
	if len(r.syncErrs) == 0 {
		return nil
	}
	err := r.syncErrs[0]
	r.syncErrs = r.syncErrs[1:]
	return err
}

func (r *scriptedRouteMgr) FlushPeers(peers []string) error {
	if len(r.flushErrs) > 0 {
		err := r.flushErrs[0]
		r.flushErrs = r.flushErrs[1:]
		if err != nil {
			return err
		}
	}
	return r.stubRouteMgr.FlushPeers(peers)
}

var _ routing.Manager = (*scriptedRouteMgr)(nil)

type failureFixture struct {
	dir     string
	net     *stubNetClient
	applier *stubApplier
	routes  *scriptedRouteMgr
}

func newFailureFixture(t *testing.T, nftPresent bool) *failureFixture {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte("AWG3_EGRESS_MODE=routed\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	net := &stubNetClient{nftPresent: nftPresent}
	return &failureFixture{
		dir:     dir,
		net:     net,
		applier: &stubApplier{netStub: net},
		routes:  &scriptedRouteMgr{},
	}
}

// manager builds a Manager on the fixture's state file; a second call acts as a daemon restart.
func (f *failureFixture) manager(client netdisc.SnapshotClient) *Manager {
	return NewManager(ManagerConfig{
		Version:    "test",
		NodeDir:    f.dir,
		Store:      store.New(filepath.Join(f.dir, "state.json")),
		NetClient:  client,
		NftApplier: f.applier,
		RouteMgr:   f.routes,
	})
}

func twoExitState(peer1Exit string) types.DesiredState {
	return types.DesiredState{
		SchemaVersion:  1,
		BlockSMTP:      true,
		IsolatePrivate: true,
		Exits: []types.DesiredExit{
			{ID: "a", IPv4: exitA, DNSPrimary: "1.1.1.1", Enabled: true},
			{ID: "b", IPv4: exitB, DNSPrimary: "1.1.1.1", Enabled: true},
		},
		Peers: []types.DesiredPeer{
			{TunnelIPv4: peer1, ExitIP: peer1Exit, Enabled: true},
			{TunnelIPv4: peer2, ExitIP: exitA, Enabled: true},
		},
	}
}

func allowedPeers(t *testing.T, ruleset string) string {
	t.Helper()
	_, rest, ok := strings.Cut(ruleset, "set allowed_active_peers {")
	if !ok {
		t.Fatalf("ruleset has no allowed_active_peers set:\n%s", ruleset)
	}
	body, _, _ := strings.Cut(rest, "\n\n")
	return body
}

func exitStatus(t *testing.T, report *types.HostNetworkReport, ip string) types.ExitStatus {
	t.Helper()
	for _, e := range report.Exits {
		if e.IPv4 == ip {
			return e
		}
	}
	t.Fatalf("exit %s missing from report", ip)
	return types.ExitStatus{}
}

func TestMissingTableIsDenyAllBeforeRoutesAndStaysSoWhenRoutingFails(t *testing.T) {
	f := newFailureFixture(t, false)
	f.routes.syncErrs = []error{errors.New("netlink down")}
	loadedBeforeSync := false
	f.routes.onSync = func() { loadedBeforeSync = f.applier.applies > 0 }

	if _, err := f.manager(f.net).ApplyState(twoExitState(exitB)); err == nil {
		t.Fatal("a shared routing failure must be returned")
	}
	if !loadedBeforeSync {
		t.Fatal("routes were changed while no firewall table was loaded")
	}
	if got := allowedPeers(t, f.applier.lastRule); strings.Contains(got, "10.90.") {
		t.Fatalf("a peer is allowed although routing failed: %s", got)
	}
	if !strings.Contains(f.applier.lastRule, "ip saddr 10.90.0.0/22 counter drop") {
		t.Fatal("the fail-closed drop rule is missing")
	}
}

func TestExistingTableIsKeptWhenSharedRoutingFails(t *testing.T) {
	f := newFailureFixture(t, true)
	f.routes.syncErrs = []error{errors.New("netlink down")}
	if _, err := f.manager(f.net).ApplyState(twoExitState(exitB)); err == nil {
		t.Fatal("a shared routing failure must be returned")
	}
	if f.applier.applies != 0 {
		t.Fatalf("the loaded table was replaced %d time(s)", f.applier.applies)
	}
}

func TestGatewayThatIsAHostAddressDisablesOnlyItsExit(t *testing.T) {
	f := newFailureFixture(t, false)
	state := twoExitState(exitB)
	state.Exits[1].GatewayIPv4 = exitA

	res, err := f.manager(f.net).ApplyState(state)
	if err != nil {
		t.Fatal(err)
	}
	if got := exitStatus(t, res.Report, exitB).HostState; got != types.ExitGatewayError {
		t.Fatalf("exit with a host address as gateway is %s", got)
	}
	if got := exitStatus(t, res.Report, exitA).HostState; got != types.ExitActive {
		t.Fatalf("the healthy exit is %s", got)
	}
	got := allowedPeers(t, f.applier.lastRule)
	if strings.Contains(got, peer1) || !strings.Contains(got, peer2) {
		t.Fatalf("wrong allowed peers: %s", got)
	}
}

func TestFailedExitRouteDropsOnlyItsPeersAndRecovers(t *testing.T) {
	f := newFailureFixture(t, false)
	state := twoExitState(exitB)
	state.Exits[1].GatewayIPv4 = "203.0.113.1"
	state.Exits[1].RoutingTableID = 205
	f.routes.syncErrs = []error{routing.TableErrors{205: errors.New("invalid argument")}}

	mgr := f.manager(f.net)
	res, err := mgr.ApplyState(state)
	if err != nil {
		t.Fatal(err)
	}
	if got := exitStatus(t, res.Report, exitB); got.HostState != types.ExitGatewayError || !strings.Contains(got.Detail, "invalid argument") {
		t.Fatalf("the failed exit is reported as %+v", got)
	}
	if got := allowedPeers(t, f.applier.lastRule); strings.Contains(got, peer1) || !strings.Contains(got, peer2) {
		t.Fatalf("wrong allowed peers: %s", got)
	}
	later, err := mgr.Report()
	if err != nil {
		t.Fatal(err)
	}
	if got := exitStatus(t, &later, exitB).HostState; got != types.ExitGatewayError {
		t.Fatalf("a later report shows the failed exit as %s", got)
	}

	res, err = mgr.Reconcile()
	if err != nil {
		t.Fatal(err)
	}
	if got := exitStatus(t, res.Report, exitB).HostState; got != types.ExitActive {
		t.Fatalf("the exit did not recover: %s", got)
	}
	if got := allowedPeers(t, f.applier.lastRule); !strings.Contains(got, peer1) {
		t.Fatalf("the peer was not allowed again: %s", got)
	}
}

func TestTableThatKeepsFailingAfterExclusionIsAnError(t *testing.T) {
	f := newFailureFixture(t, false)
	failure := routing.TableErrors{205: errors.New("still failing")}
	f.routes.syncErrs = []error{failure, failure}
	if _, err := f.manager(f.net).ApplyState(twoExitState(exitB)); err == nil {
		t.Fatal("expected an error instead of an endless retry")
	}
	if got := allowedPeers(t, f.applier.lastRule); strings.Contains(got, "10.90.") {
		t.Fatalf("a peer is allowed although routing failed: %s", got)
	}
}

func TestUnreadablePendingFlushFallsBackToTheWholeTunnel(t *testing.T) {
	f := newFailureFixture(t, true)
	path := filepath.Join(f.dir, "state.json.pending-flush")
	if err := os.WriteFile(path, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.manager(f.net).Reconcile(); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.routes.flushed, []string{types.TunnelCIDR}) {
		t.Fatalf("expected a whole-tunnel flush, got %v", f.routes.flushed)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the pending file was not cleared: %v", err)
	}
}

func TestUnreadableStateIsDenyAllOnlyWhenNoTableIsLoaded(t *testing.T) {
	for _, tc := range []struct {
		name       string
		mode       string
		nftPresent bool
		applies    int
	}{
		{"routed without a table", "routed", false, 1},
		{"routed with a table", "routed", true, 0},
		{"masquerade", "masquerade", false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFailureFixture(t, tc.nftPresent)
			env := []byte("AWG3_EGRESS_MODE=" + tc.mode + "\n")
			if err := os.WriteFile(filepath.Join(f.dir, ".env"), env, 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(f.dir, "state.json"), []byte("{broken"), 0o600); err != nil {
				t.Fatal(err)
			}
			if _, err := f.manager(f.net).Reconcile(); err == nil {
				t.Fatal("an unreadable state must still be reported")
			}
			if f.applier.applies != tc.applies {
				t.Fatalf("expected %d ruleset load(s), got %d", tc.applies, f.applier.applies)
			}
			if tc.applies == 0 {
				return
			}
			if got := allowedPeers(t, f.applier.lastRule); strings.Contains(got, "10.90.") {
				t.Fatalf("a peer is allowed: %s", got)
			}
			if !strings.Contains(f.applier.lastRule, "ip saddr 10.90.0.0/22 counter drop") {
				t.Fatal("the fail-closed drop rule is missing")
			}
		})
	}
}

type downLinkClient struct{ *stubNetClient }

func (c *downLinkClient) Links() ([]netdisc.LinkInfo, error) {
	return []netdisc.LinkInfo{
		{Index: 2, Name: "ens3", Up: true},
		{Index: 3, Name: "br-awg-egress", Up: true},
		{Index: 4, Name: "ens4", Up: false},
	}, nil
}

func (c *downLinkClient) AddrsV4() ([]netdisc.AddrInfo, error) {
	return []netdisc.AddrInfo{
		{LinkIndex: 2, Prefix: netip.MustParsePrefix(exitA + "/24")},
		{LinkIndex: 4, Prefix: netip.MustParsePrefix(exitB + "/24")},
	}, nil
}

func TestDownLinkDisablesOnlyItsExit(t *testing.T) {
	f := newFailureFixture(t, false)
	state := twoExitState(exitB)
	state.Exits[1].GatewayIPv4 = "203.0.113.1"

	res, err := f.manager(&downLinkClient{f.net}).ApplyState(state)
	if err != nil {
		t.Fatal(err)
	}
	if got := exitStatus(t, res.Report, exitB).HostState; got != types.ExitGatewayError {
		t.Fatalf("exit on a down link is %s", got)
	}
	if got := allowedPeers(t, f.applier.lastRule); strings.Contains(got, peer1) || !strings.Contains(got, peer2) {
		t.Fatalf("wrong allowed peers: %s", got)
	}
}

func TestFlushSurvivesAFailedApplyAndADaemonRestart(t *testing.T) {
	f := newFailureFixture(t, true)
	mgr := f.manager(f.net)
	if _, err := mgr.ApplyState(twoExitState(exitA)); err != nil {
		t.Fatal(err)
	}
	f.routes.flushed = nil

	f.routes.syncErrs = []error{errors.New("temporary netlink error")}
	if _, err := mgr.ApplyState(twoExitState(exitB)); err == nil {
		t.Fatal("expected the apply to fail")
	}
	if _, err := f.manager(f.net).ApplyState(twoExitState(exitB)); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(f.routes.flushed, peer1) {
		t.Fatalf("the moved peer was never flushed: %v", f.routes.flushed)
	}
}

func TestFailedFlushIsReportedAndRetriedOnce(t *testing.T) {
	f := newFailureFixture(t, true)
	mgr := f.manager(f.net)
	if _, err := mgr.ApplyState(twoExitState(exitA)); err != nil {
		t.Fatal(err)
	}
	f.routes.flushed = nil

	f.routes.flushErrs = []error{errors.New("conntrack busy")}
	res, err := mgr.ApplyState(twoExitState(exitB))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.Join(res.Warnings, "\n"), "conntrack busy") {
		t.Fatalf("the failed flush was not reported: %v", res.Warnings)
	}
	for range 2 {
		if _, err := mgr.Reconcile(); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(f.routes.flushed, []string{peer1}) {
		t.Fatalf("expected exactly one successful retry for %s, got %v", peer1, f.routes.flushed)
	}
}

// blockingSwitcher runs until released, or until its context is cancelled.
type blockingSwitcher struct {
	started chan struct{}
	release chan struct{}
	calls   atomic.Int32
	killed  atomic.Bool
}

func newBlockingSwitcher() *blockingSwitcher {
	return &blockingSwitcher{started: make(chan struct{}, 8), release: make(chan struct{})}
}

func (s *blockingSwitcher) SwitchMode(ctx context.Context, _ types.EgressMode) error {
	s.calls.Add(1)
	s.started <- struct{}{}
	select {
	case <-s.release:
		return nil
	case <-ctx.Done():
		s.killed.Store(true)
		return ctx.Err()
	}
}

type switchResult struct {
	res types.SwitchModeResponse
	err error
}

func startSwitch(mgr *Manager, ctx context.Context, mode types.EgressMode) <-chan switchResult {
	out := make(chan switchResult, 1)
	go func() {
		res, err := mgr.SwitchMode(ctx, mode)
		out <- switchResult{res, err}
	}()
	return out
}

func awaitSwitch(t *testing.T, ch <-chan switchResult, what string) switchResult {
	t.Helper()
	select {
	case r := <-ch:
		return r
	case <-time.After(2 * time.Second):
		t.Fatalf("%s did not return", what)
		return switchResult{}
	}
}

func TestClientDisconnectDoesNotKillTheSwitchAndARetryJoinsIt(t *testing.T) {
	f := newFailureFixture(t, true)
	mgr := f.manager(f.net)
	sw := newBlockingSwitcher()
	mgr.switcher = sw

	ctx, disconnect := context.WithCancel(context.Background())
	first := startSwitch(mgr, ctx, types.ModeRouted)
	<-sw.started
	disconnect()
	awaitSwitch(t, first, "the disconnected request")
	if sw.killed.Load() {
		t.Fatal("the client disconnect killed the running switch")
	}

	conflict := awaitSwitch(t, startSwitch(mgr, context.Background(), types.ModeMasquerade), "the conflicting request")
	if conflict.err != nil || conflict.res.OK || !strings.Contains(conflict.res.Error, "in progress") {
		t.Fatalf("expected an in-progress conflict, got %+v", conflict)
	}

	retry := startSwitch(mgr, context.Background(), types.ModeRouted)
	select {
	case r := <-retry:
		t.Fatalf("the retry returned before the switch finished: %+v", r)
	case <-time.After(50 * time.Millisecond):
	}
	close(sw.release)
	if r := awaitSwitch(t, retry, "the retry"); r.err != nil || !r.res.OK {
		t.Fatalf("the retry did not get the result: %+v", r)
	}
	if n := sw.calls.Load(); n != 1 {
		t.Fatalf("the script ran %d times", n)
	}
}
