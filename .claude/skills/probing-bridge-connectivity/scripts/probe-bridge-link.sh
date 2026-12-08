#!/usr/bin/env bash
# Read-only bidirectional connectivity probe for an AWG bridge <-> VPN node link.
# Run on the node (--role node) and on the bridge (--role bridge) to inspect
# ICMP, DF-MTU, control TCP ports, routing/rp_filter, WyTunnel /status, and a
# 5-second iptables packet-counter delta without mutating host state.

set -euo pipefail

ROLE=""
PEER_IP=""
SOURCE_IP=""
PORT=""
ROUTE_ID=""
DELTA_SEC=5

usage() {
  cat <<'EOF'
Usage: bash probe-bridge-link.sh --role <node|bridge> --peer <ipv4> [options]

Required:
  --role <node|bridge>   Which side this script is running on
  --peer <ipv4>          Remote peer public IPv4 (bridge IP on node, node IP on bridge)

Optional:
  --source-ip <ipv4>     Explicit local source IPv4 (recommended on multi-IP nodes)
  --port <port>          WyTunnel FakeTCP transport/reverse port (e.g. 14104)
  --route-id <uuid>      Route UUID for /run/amnezia-wytunnel/*.sock and iptables comment filter
  --delta-sec <sec>      Seconds between iptables counter snapshots (default: 5, 0 = skip)
EOF
}

need_val() {
  if [ "$#" -lt 2 ]; then
    echo "Error: $1 requires a value" >&2
    exit 2
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --role) need_val "$@"; ROLE="$2"; shift 2 ;;
    --peer) need_val "$@"; PEER_IP="$2"; shift 2 ;;
    --source-ip) need_val "$@"; SOURCE_IP="$2"; shift 2 ;;
    --port) need_val "$@"; PORT="$2"; shift 2 ;;
    --route-id) need_val "$@"; ROUTE_ID="$2"; shift 2 ;;
    --delta-sec) need_val "$@"; DELTA_SEC="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Error: unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$ROLE" != "node" ] && [ "$ROLE" != "bridge" ]; then
  echo "Error: --role must be 'node' or 'bridge'" >&2
  exit 2
fi
if [ -z "$PEER_IP" ]; then
  echo "Error: --peer is required" >&2
  exit 2
fi

echo "=== PROBE (${ROLE} -> ${PEER_IP}${SOURCE_IP:+ from ${SOURCE_IP}}) @ $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
echo "host=$(hostname)"

echo "--- 1. ROUTING & SYSCTLS ---"
if [ -n "$SOURCE_IP" ]; then
  route_line="$(ip -4 route get "$PEER_IP" from "$SOURCE_IP" 2>&1 || true)"
else
  route_line="$(ip -4 route get "$PEER_IP" 2>&1 || true)"
fi
echo "route: ${route_line}"
wan_if="$(printf '%s\n' "$route_line" | awk '{for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}')"
echo "ip_forward=$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null || echo unknown) wan_if=${wan_if:-unknown} rp_filter_all=$(cat /proc/sys/net/ipv4/conf/all/rp_filter 2>/dev/null || echo ?) rp_filter_wan=$( [ -n "$wan_if" ] && cat "/proc/sys/net/ipv4/conf/${wan_if}/rp_filter" 2>/dev/null || echo ? )"
if [ "$ROLE" = "node" ]; then
  ip -4 rule show | head -n 15 || true
fi

echo "--- 2. ICMP PING & DF-MTU ---"
ping_args=(-c 5 -W 2 -i 0.2)
if [ -n "$SOURCE_IP" ]; then
  ping_args+=(-I "$SOURCE_IP")
fi
ping "${ping_args[@]}" "$PEER_IP" 2>&1 | tail -n 3 || true

for sz in 1252 1400; do
  mtu_args=(-c 2 -W 2 -M "do" -s "$sz")
  if [ -n "$SOURCE_IP" ]; then
    mtu_args+=(-I "$SOURCE_IP")
  fi
  if ping "${mtu_args[@]}" "$PEER_IP" >/dev/null 2>&1; then
    echo "mtu_df_payload_${sz}: OK ($((sz + 28))B IPv4)"
  else
    echo "mtu_df_payload_${sz}: FAILED ($((sz + 28))B IPv4)"
  fi
done

echo "--- 3. CONTROL TCP PORTS ---"
probe_tcp() {
  local target_port="$1"
  if command -v nc >/dev/null 2>&1; then
    local nc_args=(-vz -w 3)
    if [ -n "$SOURCE_IP" ]; then
      nc_args+=(-s "$SOURCE_IP")
    fi
    if out="$(nc "${nc_args[@]}" "$PEER_IP" "$target_port" 2>&1)"; then
      echo "tcp/${target_port}: OPEN ($(printf '%s' "$out" | tr '\n' ' '))"
    else
      echo "tcp/${target_port}: CLOSED/TIMEOUT ($(printf '%s' "$out" | tr '\n' ' '))"
    fi
  else
    if timeout 3 bash -c "exec 3<>/dev/tcp/${PEER_IP}/${target_port}" 2>/dev/null; then
      echo "tcp/${target_port}: OPEN (bash /dev/tcp)"
    else
      echo "tcp/${target_port}: CLOSED/TIMEOUT (bash /dev/tcp)"
    fi
  fi
}

if [ "$ROLE" = "node" ]; then
  for p in 443 7000; do probe_tcp "$p"; done
else
  probe_tcp 22
fi

echo "--- 4. WYTUNNEL SOCKET STATUS ---"
if [ -n "$ROUTE_ID" ]; then
  if [ "$ROLE" = "bridge" ]; then
    sock="/run/amnezia-wytunnel/client-${ROUTE_ID}.sock"
  else
    sock="/run/amnezia-wytunnel/server-${ROUTE_ID}.sock"
  fi
  if [ -S "$sock" ]; then
    curl -fsS --max-time 2 --unix-socket "$sock" http://localhost/status 2>&1 || echo "status_read_failed"
    echo ""
  else
    echo "socket_absent: ${sock}"
  fi
else
  echo "skipped (pass --route-id <uuid>)"
fi

echo "--- 5. IPTABLES COUNTER SNAPSHOT (${DELTA_SEC}s DELTA) ---"
filter_pat="${ROUTE_ID:+amnezia-wt-${ROUTE_ID}}"
if [ -z "$filter_pat" ] && [ -n "$PORT" ]; then
  filter_pat="${PORT}"
fi
if [ -n "$filter_pat" ] && command -v iptables >/dev/null 2>&1; then
  snap() {
    echo "[FORWARD]"
    iptables -w 5 -L FORWARD -n -v 2>/dev/null | grep -F "$filter_pat" || echo "  (none)"
    echo "[NAT PREROUTING]"
    iptables -w 5 -t nat -L PREROUTING -n -v 2>/dev/null | grep -F "$filter_pat" || echo "  (none)"
    echo "[NAT POSTROUTING]"
    iptables -w 5 -t nat -L POSTROUTING -n -v 2>/dev/null | grep -F "$filter_pat" || echo "  (none)"
  }
  echo "t=0s:"
  snap
  if [ "$DELTA_SEC" -gt 0 ] 2>/dev/null; then
    sleep "$DELTA_SEC"
    echo "t=${DELTA_SEC}s:"
    snap
  fi
else
  echo "skipped (pass --route-id or --port, and ensure iptables is available)"
fi
