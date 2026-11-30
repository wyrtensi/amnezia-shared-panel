//go:build linux

package routing

import (
	"net"
	"testing"

	"amnezia-egressd/internal/types"
	"github.com/vishvananda/netlink"
)

func flowFrom(src string) *netlink.ConntrackFlow {
	return &netlink.ConntrackFlow{
		Forward: netlink.IPTuple{SrcIP: net.ParseIP(src).To4()},
	}
}

func TestConntrackSourceFilterMatchesWholeTunnelCIDR(t *testing.T) {
	filter, err := conntrackSourceFilter(types.TunnelCIDR)
	if err != nil {
		t.Fatalf("tunnel CIDR %s rejected: %v", types.TunnelCIDR, err)
	}
	for src, want := range map[string]bool{
		"10.90.0.2":   true,
		"10.90.3.254": true,
		"10.90.4.1":   false,
		"192.0.2.10":  false,
	} {
		if got := filter.MatchConntrackFlow(flowFrom(src)); got != want {
			t.Errorf("flow from %s: matched=%v, want %v", src, got, want)
		}
	}
}

func TestConntrackSourceFilterMatchesOnlyTheGivenPeer(t *testing.T) {
	filter, err := conntrackSourceFilter("10.90.0.7")
	if err != nil {
		t.Fatal(err)
	}
	if !filter.MatchConntrackFlow(flowFrom("10.90.0.7")) {
		t.Error("the peer's own flow was not matched")
	}
	if filter.MatchConntrackFlow(flowFrom("10.90.0.8")) {
		t.Error("another peer's flow was matched")
	}
}

func TestConntrackSourceFilterRejectsInvalidSources(t *testing.T) {
	for _, raw := range []string{"", "nope", "10.90.0.0/99", "fd00::1", "fd00::/64"} {
		if _, err := conntrackSourceFilter(raw); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
}
