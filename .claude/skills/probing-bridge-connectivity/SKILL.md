---
name: probing-bridge-connectivity
description: Use when a bridge route is offline, stuck at 0/10 streams, or showing high loss or RTT, when diagnosing asymmetric or one-way ISP blocks between a VPN node and a bridge, or when asked to ping or test reachability in both directions (node to bridge and bridge to node).
---

# Probing bridge connectivity (bidirectional)

## Overview

Always measure **both directions** (`node -> bridge` and `bridge -> node`) and **all layers** (ICMP, plain TCP, and live FakeTCP `iptables` counters + Unix sockets). Plain `ping` or `nc` alone produces false positives and false negatives on multi-IP nodes and WyTunnel FakeTCP links.

Every command in this skill is strictly read-only and never restarts `amnezia-awg3`, `amnezia-frps`, or live WyTunnel routes. If `FLEET.local.md` exists, read it first for SSH access, secondary IPs, and host traps.

## Why plain `ss`, `nc`, and `curl` mislead on WyTunnel

1. **No kernel TCP listener on `transportPort` / `reversePort`:** WyTunnel FakeTCP runs in a userspace TUN (`ptc-<slot>` on bridge `10.250.<slot>.2`, `pts-<slot>` on node `10.251.<slot>.2`) behind `iptables nat PREROUTING DNAT` + `nat POSTROUTING SNAT`. `ss -tunap | grep 14104` will show **nothing** even when the route is 100% healthy.
2. **Source-IP allowlist in DNAT:** `PREROUTING DNAT` only matches `-s <peer-ip>/32`. Probing from a different IP or secondary interface without `-s <expected-ip>` bypasses WyTunnel completely.
3. **`tls_client_hello` is not a TLS server:** `openssl s_client` or `curl` against a WyTunnel port fails even on a working route because WyTunnel expects its own framed handshake.
4. **Multi-IP (`routed`) nodes:** Plain `ping` / `nc` without `-I <src-ip>` / `-s <src-ip>` tests only the primary routing table and misses secondary IPv4s (`--node-target-ip`).

## Quick automated read-only probe

Use the bundled helper (always invoke via `bash`, never bare path) on each host — or run it remotely over SSH from the operator/panel host:

```bash
# On the NODE (tests node -> bridge from primary IP; repeat --source-ip for each secondary IP)
ssh root@<node-ip> 'bash -s -- --role node --peer <bridge-ip> --source-ip <node-ip> --port <transport-port> --route-id <route-id>' \
  < .claude/skills/probing-bridge-connectivity/scripts/probe-bridge-link.sh

# On the BRIDGE (tests bridge -> node)
ssh root@<bridge-ip> 'bash -s -- --role bridge --peer <node-ip> --port <transport-port> --route-id <route-id>' \
  < .claude/skills/probing-bridge-connectivity/scripts/probe-bridge-link.sh
```

The script is 100% read-only. It checks:
1. **ICMP ping + DF MTU** (`-c 5`, plus `-M do -s 1252` for AWG MTU 1280 and `-s 1400` for PMTU).
2. **Control TCP reachability** (`bridge -> node` on `:22` and `node -> bridge` on `:443`/`:7000`, source-bound with `-s <source-ip>` when given, separating general TCP blackhole from port-specific filtering).
3. **Routing & kernel state** (`ip -4 route get`, `ip -4 rule show`, `net.ipv4.ip_forward`, `rp_filter`).
4. **Live WyTunnel `/status` Unix socket** (`version`, `connectMode`, `activeDirection`, `healthyStreams`, `forwardHealthyStreams`, `reverseHealthyStreams`, `poolRttMs`, `rejectedSyn`).
5. **5-second `iptables` packet counter delta** on `FORWARD` and `nat PREROUTING`/`POSTROUTING` for `amnezia-wt-<route-id>` (ground truth for whether `SYN` arrives and `SYN-ACK` leaves in each direction).

## Manual cross-capture when counters are ambiguous

Run simultaneously on both hosts for 10 seconds (zero mutation):

```bash
# On NODE:
timeout 10 tcpdump -ni <wan-if> -e -c 40 'host <bridge-ip> and (tcp port <port> or icmp)'

# On BRIDGE:
timeout 10 tcpdump -ni <wan-if> -e -c 40 'host <node-ip> and (tcp port <port> or icmp)'
```

## Diagnostic decision matrix

Match the observed counters/captures across both hosts to pick the exact remediation:

| Pattern | Bridge `iptables` / `tcpdump` | Node `iptables` / `tcpdump` | Root cause | Remediation |
|---|---|---|---|---|
| **Both OK** | Forward `ptc -> wan` + replies `wan -> ptc` advancing; `healthyStreams == target` | Forward `DNAT` + `pts -> wan` advancing | Healthy link | None |
| **Forward blocked, reverse OK** | Forward `ptc -> wan dpt:<port>` increments, `wan -> ptc spt:<port>` = `0`; Reverse `DNAT` + `ptc -> wan spt:<port>` succeeds | Node reverse `pts -> wan dpt:<rport>` + replies `wan -> pts spt:<rport>` advancing | ISP blocks `bridge -> node` initiation (`SYN`) | Use `connectMode=auto` (or pin `reverse`) via `managing-awg-bridges` |
| **Reverse blocked, forward OK** | Forward `10/10` online; Reverse `DNAT` = `0` | Node reverse `pts -> wan dpt:<rport>` increments, replies = `0` | ISP blocks `node -> bridge` initiation (`SYN`) or bridge inbound port | Keep `connectMode=forward` or `auto` (`preferred=forward`); check bridge firewall if host-side |
| **One-way return-path blackhole** | Inbound `DNAT` (`node -> bridge SYN`) **increments** AND `ptc -> wan spt:<port>` (`SYN-ACK`) **increments**; forward replies = `0` | Outbound reverse `SYN` leaves NIC, **0 `SYN-ACK`s return**; forward `DNAT` = `0` | Upstream ISP drops all TCP packets in `bridge -> node` direction (even `SYN-ACK`s) | Switch this route to a secondary node IPv4 (`--node-target-ip=<alt-ip>`) if multi-IP node, or move to another bridge/ASN. Neither `forward` nor `reverse` can complete a 3WHS over a one-way blackhole |
| **Both TCP blocked, ICMP OK** | `tcpdump` shows outbound `SYN`, `0` inbound TCP; ICMP echo works | `tcpdump` shows outbound `SYN`, `0` inbound TCP; ICMP echo works | Bidirectional ISP TCP block on IP pair or port | Test control ports (`:443`, `:7000`, `:22`); if port-specific, change `--transport-port`/`--reverse-port`; if IP-pair-wide, try `--node-target-ip` or another bridge |
| **Local firewall / policy-route bug** | `tcpdump` on WAN sees peer `SYN`, but `nat PREROUTING DNAT` or `FORWARD` counter stays `0` (or `SYN-ACK` leaves wrong gateway/source IP) | Same, or `ip route get <bridge-ip> from <node-ip>` mismatches ingress iface with `rp_filter=1` | Local `ip_forward=0`, strict `rp_filter=1`, wrong `ip rule` table, or UFW/Docker rule ahead of `amnezia-wt-*` | Re-apply route via panel (`bridge-route-apply`) to reinstall rules at position 1; verify `ip_forward=1` and `rp_filter=2` on multi-IP WAN iface |

## Testing a secondary IP on a multi-IP node before switching

Before changing `--node-target-ip` on a failing route, test the candidate secondary IP read-only in both directions:

```bash
# Node -> Bridge from secondary IP
ping -c 4 -I <secondary-node-ip> <bridge-ip>
nc -vz -w 3 -s <secondary-node-ip> <bridge-ip> 443
nc -vz -w 3 -s <secondary-node-ip> <bridge-ip> 7000

# Bridge -> Node to secondary IP
ping -c 4 <secondary-node-ip>
nc -vz -w 3 <secondary-node-ip> 22
```

If the secondary IP passes both directions while the primary IP is blackholed, switch only that route via `bridge-route-transport <route-id> --node-target-ip=<secondary-node-ip> --apply --confirm` (see `managing-awg-bridges`).

## Common mistakes

| Mistake | Fix |
|---|---|
| Concluding "link is fine" from `ping` alone | ISP filters frequently allow ICMP while blackholing TCP/FakeTCP; always check TCP + `iptables` counters |
| Running `ss -tunap \| grep 14104` and thinking WyTunnel isn't listening | WyTunnel FakeTCP uses userspace TUN (`ptc-*`/`pts-*`) + `PREROUTING DNAT`, never a kernel TCP socket |
| Running `openssl s_client` against a WyTunnel `tls_client_hello` port | `tls_client_hello` is synthetic framing, not a TLS server; check `/run/amnezia-wytunnel/*.sock` + `iptables` counters instead |
| Testing only `bridge -> node` without `node -> bridge` | Asymmetric blocks and one-way return-path blackholes only appear when comparing both ends |
| Omitting `-I <ip>` / `-s <ip>` on a multi-IP (`routed`) node | Unbound probes use the primary routing table and miss policy-routed secondary IPs |
