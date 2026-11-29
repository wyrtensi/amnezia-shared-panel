package nft

import (
	"strings"
	"testing"
)

func TestWrapAtomicTransactionPrependsIdempotentTableReset(t *testing.T) {
	ruleset := "table ip amnezia_egress {\n  map peer_exit_v4 { type ipv4_addr : ipv4_addr }\n}\n"
	tx := wrapAtomicTransaction(ruleset)

	wantPrefix := "table ip amnezia_egress {}\ndelete table ip amnezia_egress\ntable ip6 amnezia_egress_v6 {}\ndelete table ip6 amnezia_egress_v6\n"
	if !strings.HasPrefix(tx, wantPrefix) {
		t.Fatalf("expected atomic reset prefix, got:\n%s", tx)
	}
	if !strings.HasSuffix(tx, ruleset) {
		t.Fatalf("expected original ruleset suffix, got:\n%s", tx)
	}
}
