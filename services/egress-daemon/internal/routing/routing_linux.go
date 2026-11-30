//go:build linux

package routing

import (
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"amnezia-egressd/internal/types"
	"github.com/vishvananda/netlink"
	"golang.org/x/sys/unix"
)

// LinuxManager manipulates host netlink rules/routes/conntrack and DOCKER-USER.
type LinuxManager struct{}

// NewLinuxManager constructs the real Linux routing Manager.
func NewLinuxManager() *LinuxManager {
	return &LinuxManager{}
}

func (m *LinuxManager) Sync(input SyncInput) error {
	specs, err := DesiredRoutesFromInput(input)
	if err != nil {
		return err
	}

	if err := m.ensureDockerUserRules(input.BridgeName); err != nil {
		return err
	}

	if err := setLooseRPFilter(input.BridgeName); err != nil {
		return err
	}

	if err := syncTunnelReturnRoute(input.BridgeName, input.Awg3ContainerIPv4); err != nil {
		return err
	}

	specs, failed := installRoutes(specs, func(s RouteSpec) error {
		if s.IfaceName != "" {
			if err := setLooseRPFilter(s.IfaceName); err != nil {
				return err
			}
		}
		return ensureDefaultRoute(s)
	})
	// Failed tables are not wanted, so their stale routes are removed below.
	wantTables := make(map[int]RouteSpec, len(specs))
	for _, s := range specs {
		wantTables[s.TableID] = s
	}

	// Clean stale proto 99 routes in our managed range [200..219] that are no longer needed.
	for t := types.MinRoutingTableID; t <= types.MaxRoutingTableID; t++ {
		if _, keep := wantTables[t]; keep {
			continue
		}
		_ = cleanupTableRoutes(t)
	}

	// Install local-subnet shield priority 19900 when custom tables are active, else remove it.
	if len(specs) > 0 {
		if err := setLooseRPFilter("all"); err != nil {
			return err
		}
		if err := ensureLocalShieldRule(); err != nil {
			return err
		}
	} else {
		_ = deleteManagedRulesInRange(types.RulePriorityLocalShield, types.RulePriorityLocalShield)
	}

	// Sync fwmark ip rules for priorities 19901..19920.
	if err := syncFwmarkRules(specs); err != nil {
		return err
	}

	if len(failed) > 0 {
		return failed
	}
	return nil
}

func (m *LinuxManager) Teardown(bridgeName string) error {
	_ = deleteManagedRulesInRange(types.RulePriorityLocalShield, types.RulePriorityBase+(types.MaxRoutingTableID-types.MinRoutingTableID))
	for t := types.MinRoutingTableID; t <= types.MaxRoutingTableID; t++ {
		_ = cleanupTableRoutes(t)
	}
	_ = cleanupTunnelReturnRoute()
	_ = removeDockerUserRules(bridgeName)
	return nil
}

func (m *LinuxManager) FlushPeers(tunnelIPv4s []string) error {
	var errs []error
	for _, raw := range tunnelIPv4s {
		filter, err := conntrackSourceFilter(raw)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if _, err := netlink.ConntrackDeleteFilters(netlink.ConntrackTable, unix.AF_INET, filter); err != nil {
			errs = append(errs, fmt.Errorf("flush conntrack for %s: %w", raw, err))
		}
	}
	return errors.Join(errs...)
}

// conntrackSourceFilter matches flows whose original source is an IPv4 address
// or lies inside an IPv4 CIDR.
func conntrackSourceFilter(raw string) (*netlink.ConntrackFilter, error) {
	filter := &netlink.ConntrackFilter{}
	if strings.Contains(raw, "/") {
		_, cidr, err := net.ParseCIDR(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid conntrack IPv4 source %q: %w", raw, err)
		}
		if cidr.IP.To4() == nil {
			return nil, fmt.Errorf("invalid conntrack IPv4 source %q", raw)
		}
		if err := filter.AddIPNet(netlink.ConntrackOrigSrcIP, cidr); err != nil {
			return nil, err
		}
		return filter, nil
	}
	ip := net.ParseIP(raw)
	if ip == nil || ip.To4() == nil {
		return nil, fmt.Errorf("invalid conntrack IPv4 source %q", raw)
	}
	if err := filter.AddIP(netlink.ConntrackOrigSrcIP, ip.To4()); err != nil {
		return nil, err
	}
	return filter, nil
}

func setLooseRPFilter(iface string) error {
	if strings.ContainsAny(iface, "/.") && iface != "all" {
		// Prevent path traversal from weird names while preserving dotted VLAN names carefully:
		ifaceClean := filepath.Base(iface)
		if ifaceClean != iface {
			return fmt.Errorf("invalid interface name %q", iface)
		}
	}
	path := fmt.Sprintf("/proc/sys/net/ipv4/conf/%s/rp_filter", iface)
	if _, err := os.Stat(path); err != nil {
		return nil
	}
	return os.WriteFile(path, []byte("2\n"), 0o644)
}

func ensureDefaultRoute(spec RouteSpec) error {
	route := &netlink.Route{
		LinkIndex: spec.LinkIndex,
		Dst: &net.IPNet{
			IP:   net.IPv4zero,
			Mask: net.CIDRMask(0, 32),
		},
		Gw:       net.IP(spec.Gateway.AsSlice()),
		Table:    spec.TableID,
		Protocol: types.RouteProtoEgressd,
		Flags:    int(netlink.FLAG_ONLINK),
	}
	if err := netlink.RouteReplace(route); err != nil {
		return fmt.Errorf("replace default route in table %d via %s onlink: %w", spec.TableID, spec.Gateway, err)
	}
	return nil
}

func isTunnelCIDR(dst *net.IPNet) bool {
	if dst == nil {
		return false
	}
	ones, bits := dst.Mask.Size()
	return bits == 32 && ones == 22 && dst.IP.Equal(net.IPv4(10, 90, 0, 0))
}

func syncTunnelReturnRoute(bridgeName, awg3ContainerIPv4 string) error {
	if bridgeName == "" || awg3ContainerIPv4 == "" {
		return cleanupTunnelReturnRoute()
	}
	gw, err := types.ParseIPv4(awg3ContainerIPv4)
	if err != nil {
		return fmt.Errorf("invalid awg3 container IPv4 %q: %w", awg3ContainerIPv4, err)
	}
	link, err := netlink.LinkByName(bridgeName)
	if err != nil {
		var notFound netlink.LinkNotFoundError
		if errors.As(err, &notFound) {
			// Bridge may not exist yet during pre-reconcile before compose up.
			return nil
		}
		return fmt.Errorf("lookup bridge %s: %w", bridgeName, err)
	}
	route := &netlink.Route{
		LinkIndex: link.Attrs().Index,
		Dst: &net.IPNet{
			IP:   net.IPv4(10, 90, 0, 0),
			Mask: net.CIDRMask(22, 32),
		},
		Gw:       net.IP(gw.AsSlice()),
		Table:    254,
		Protocol: types.RouteProtoEgressd,
		Flags:    int(netlink.FLAG_ONLINK),
	}
	if err := netlink.RouteReplace(route); err != nil {
		return fmt.Errorf("replace tunnel return route via %s dev %s: %w", gw, bridgeName, err)
	}
	return nil
}

func cleanupTunnelReturnRoute() error {
	routes, err := netlink.RouteListFiltered(netlink.FAMILY_V4, &netlink.Route{Table: 254}, netlink.RT_FILTER_TABLE)
	if err != nil {
		return err
	}
	for i := range routes {
		if int(routes[i].Protocol) == types.RouteProtoEgressd && isTunnelCIDR(routes[i].Dst) {
			_ = netlink.RouteDel(&routes[i])
		}
	}
	return nil
}

func cleanupTableRoutes(tableID int) error {
	routes, err := netlink.RouteListFiltered(netlink.FAMILY_V4, &netlink.Route{Table: tableID}, netlink.RT_FILTER_TABLE)
	if err != nil {
		return err
	}
	for i := range routes {
		if int(routes[i].Protocol) == types.RouteProtoEgressd {
			_ = netlink.RouteDel(&routes[i])
		}
	}
	return nil
}

func ensureLocalShieldRule() error {
	rules, err := netlink.RuleList(netlink.FAMILY_V4)
	if err != nil {
		return err
	}
	for _, r := range rules {
		if r.Priority == types.RulePriorityLocalShield &&
			r.Table == 254 &&
			uint32(r.Mark) == types.FwmarkBase &&
			r.Mask != nil && *r.Mask == types.FwmarkMask &&
			r.SuppressPrefixlen == 0 {
			return nil
		}
	}
	_ = deleteManagedRulesInRange(types.RulePriorityLocalShield, types.RulePriorityLocalShield)

	rule := netlink.NewRule()
	rule.Priority = types.RulePriorityLocalShield
	rule.Table = 254
	rule.Mark = types.FwmarkBase
	mask := uint32(types.FwmarkMask)
	rule.Mask = &mask
	rule.SuppressPrefixlen = 0
	if err := netlink.RuleAdd(rule); err != nil {
		return fmt.Errorf("add local shield rule: %w", err)
	}
	return nil
}

func syncFwmarkRules(specs []RouteSpec) error {
	minPrio := types.RulePriorityBase
	maxPrio := types.RulePriorityBase + (types.MaxRoutingTableID - types.MinRoutingTableID)

	wantByPrio := make(map[int]RouteSpec, len(specs))
	for _, s := range specs {
		prio := types.RulePriorityBase + (s.TableID - types.MinRoutingTableID)
		wantByPrio[prio] = s
	}

	existing, err := netlink.RuleList(netlink.FAMILY_V4)
	if err != nil {
		return err
	}
	present := make(map[int]bool)
	for i := range existing {
		r := &existing[i]
		if r.Priority < minPrio || r.Priority > maxPrio {
			continue
		}
		s, want := wantByPrio[r.Priority]
		if want && r.Table == s.TableID && uint32(r.Mark) == s.Fwmark &&
			r.Mask != nil && *r.Mask == 0xffffffff {
			present[r.Priority] = true
			continue
		}
		_ = netlink.RuleDel(r)
	}

	for prio, s := range wantByPrio {
		if present[prio] {
			continue
		}
		rule := netlink.NewRule()
		rule.Priority = prio
		rule.Table = s.TableID
		rule.Mark = s.Fwmark
		fullMask := uint32(0xffffffff)
		rule.Mask = &fullMask
		if err := netlink.RuleAdd(rule); err != nil {
			return fmt.Errorf("add fwmark rule prio %d table %d: %w", prio, s.TableID, err)
		}
	}
	return nil
}

func deleteManagedRulesInRange(minPrio, maxPrio int) error {
	rules, err := netlink.RuleList(netlink.FAMILY_V4)
	if err != nil {
		return err
	}
	for i := range rules {
		if rules[i].Priority >= minPrio && rules[i].Priority <= maxPrio {
			_ = netlink.RuleDel(&rules[i])
		}
	}
	return nil
}

func (m *LinuxManager) ensureDockerUserRules(bridgeName string) error {
	if _, err := exec.LookPath("iptables"); err != nil {
		return nil
	}
	// Only add into DOCKER-USER if Docker created the chain.
	if err := exec.Command("iptables", "-S", "DOCKER-USER").Run(); err != nil {
		return nil
	}

	inArgs := []string{"-i", bridgeName, "-m", "comment", "--comment", "amnezia-egress-in", "-j", "RETURN"}
	outArgs := []string{"-o", bridgeName, "-m", "conntrack", "--ctstate", "RELATED,ESTABLISHED", "-m", "comment", "--comment", "amnezia-egress-out", "-j", "RETURN"}

	for _, args := range [][]string{outArgs, inArgs} {
		check := append([]string{"-C", "DOCKER-USER"}, args...)
		if exec.Command("iptables", check...).Run() != nil {
			insert := append([]string{"-I", "DOCKER-USER", "1"}, args...)
			if out, err := exec.Command("iptables", insert...).CombinedOutput(); err != nil {
				return fmt.Errorf("insert DOCKER-USER rule: %w (%s)", err, strings.TrimSpace(string(out)))
			}
		}
	}
	return nil
}

func removeDockerUserRules(bridgeName string) error {
	if _, err := exec.LookPath("iptables"); err != nil {
		return nil
	}
	for _, args := range [][]string{
		{"-D", "DOCKER-USER", "-i", bridgeName, "-m", "comment", "--comment", "amnezia-egress-in", "-j", "RETURN"},
		{"-D", "DOCKER-USER", "-o", bridgeName, "-m", "conntrack", "--ctstate", "RELATED,ESTABLISHED", "-m", "comment", "--comment", "amnezia-egress-out", "-j", "RETURN"},
	} {
		_ = exec.Command("iptables", args...).Run()
	}
	return nil
}
