#!/usr/bin/env bash
# Idempotent WyTunnel server (FakeTCP node-side) installer and route manager.
#
# Installs versioned /opt/amnezia-wytunnel/<version>/wytunnel_server with atomic
# symlink swap at /usr/local/bin/wytunnel_server (mandatory SHA-256 verification
# via --sha256 or release SHA256SUMS), derives node TUN slot from --transport-port
# (preventing multi-bridge collisions on the same VPN node), sets up strict
# bridge-only DNAT/FORWARD rules via /usr/local/libexec/amnezia-wytunnel-node-fw.sh
# (iptables -w 5, zero conflict with ufw/Docker/bridge scripts), writes
# amnezia-wytunnel-server@<route-id>.service, verifies systemd + Unix socket health
# with automatic rollback on failure, and stops/disables amnezia-frpc@<route-id>.

set -euo pipefail

WYTUNNEL_REPO="${WYTUNNEL_REPO:-wyrtensi/wytunnel}"
WYTUNNEL_VERSION="${WYTUNNEL_VERSION:-v0.4.0}"
WYTUNNEL_SHA256="${WYTUNNEL_SHA256:-}"
WYTUNNEL_BIN="${WYTUNNEL_BIN:-/usr/local/bin/wytunnel_server}"
WYTUNNEL_OPT_DIR="${WYTUNNEL_OPT_DIR:-/opt/amnezia-wytunnel}"
ETC_DIR="${WYTUNNEL_ETC_DIR:-/etc/amnezia-node/wytunnel}"
RUN_DIR="${WYTUNNEL_RUN_DIR:-/run/amnezia-wytunnel}"
FW_HELPER="${WYTUNNEL_FW_HELPER:-/usr/local/libexec/amnezia-wytunnel-node-fw.sh}"
SYSTEMD_DIR="${WYTUNNEL_SYSTEMD_DIR:-/etc/systemd/system}"
TMPFILES_DIR="${WYTUNNEL_TMPFILES_DIR:-/etc/tmpfiles.d}"
PROC_DIR="${WYTUNNEL_PROC_DIR:-/proc}"

ROUTE_ID=""
BRIDGE_IP=""
NODE_PRIMARY_IP=""
REMOTE_PORT=""
TRANSPORT_PORT=""
UDP_POOL_START=41000
LOCAL_IP="127.0.0.1"
LOCAL_UDP_PORT=51890
POOL_MODE=1
CONNECT_MODE="forward"
REVERSE_PORT=""
POOL_SIZE=10
POOL_ROTATE_INTERVAL=2700
POOL_ROTATE_DRAIN=5
AUTO_PREFERRED="forward"
AUTO_FAILOVER_DELAY=15
AUTO_FAILBACK="true"
AUTO_FAILBACK_PROBE=120
KEEPALIVE_SEC=25
FEC_SPEC="off"
HANDSHAKE_MODE="none"
HANDSHAKE_SNI=""
HANDSHAKE_PATH=""
HANDSHAKE_PACKET_DATA=""
EBPF_ENABLED="true"
TX_TRANSPORT="faketcp"
RX_TRANSPORT="faketcp"
FALLBACK_TX=""
FALLBACK_RX=""
FALLBACK_DELAY=10
FALLBACK_FAILBACK="true"
FALLBACK_PROBE_INTERVAL=60
CIPHER="chacha20poly1305"
PSK_FILE=""
RAW_FWMARK=""
WAN_IF=""
WAN_IF_EXPLICIT=0
BINARY_DIR=""
VERSION_EXPLICIT=0
DISABLE_FRPC=1
DOWNLOAD_ONLY=0
DRY_RUN=0
REMOVE=0

TMP_WORK=""
cleanup() {
  if [ -n "$TMP_WORK" ] && [ -e "$TMP_WORK" ]; then
    rm -rf -- "$TMP_WORK"
  fi
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: install-wytunnel-node.sh --route-id <uuid> [options]

Required (install/update):
  --route-id <uuid>           Route UUID
  --bridge-ip <ipv4>          Bridge public IPv4 (strictly allowlisted on FakeTCP port)
  --remote-port <port>        Bridge public UDP port (derives default transport port)

Options:
  --transport-port <port>     Node FakeTCP listening port (default: 14100 + slot; also derives node TUN slot)
  --node-primary-ip <ipv4>    Override detected node primary IPv4 for DNAT
  --udp-pool-start <port>     Bridge UDP pool start (default: 41000)
  --local-ip <ipv4>           Local AWG3 UDP target IP (default: 127.0.0.1)
  --local-udp-port <port>     Local AWG3 UDP target port (default: 51890)
  --pool-mode                 Run server in persistent pool multiplexing mode (default)
  --direct-mode               Run server in classic per-client mode (no pool mux)
  --connect-mode <mode>       forward | reverse | auto (default: forward)
  --reverse-port <port>       Bridge inbound FakeTCP port for reverse/auto (default: transport-port)
  --pool-size <0..64>         Target pool size in reverse/auto (default: 10)
  --pool-rotate-interval <s>  Reverse stream rotation interval (0 or 60..86400; default: 2700)
  --pool-rotate-drain <s>     Drain window before closing rotated reverse stream (1..60; default: 5)
  --auto-preferred <dir>      Preferred direction in auto mode: forward | reverse (default: forward)
  --auto-failover-delay <s>   Seconds before reserve refills in auto mode (5..300; default: 15)
  --auto-failback             Enable canary failback in auto mode (default)
  --no-auto-failback          Disable canary failback in auto mode
  --auto-failback-probe <s>   Base canary probe interval (30..3600; default: 120)
  --keepalive <sec>           Keepalive seconds (0 or 5..300; default: 25)
  --fec <K:M|off>             Optional Reed-Solomon FEC (default: off)
  --handshake-mode <mode>     none | tls_client_hello | http_ws_upgrade | custom (default: none)
  --handshake-sni <host>      Optional SNI (tls_client_hello) or Host (http_ws_upgrade)
  --handshake-path <path>     Optional HTTP path for http_ws_upgrade (default: /ws)
  --handshake-packet-data <b> Base64 payload for custom handshake mode
  --no-ebpf                   Disable eBPF NIC offload in direct mode
  --tx-transport <mode>       Primary outbound wire transport: faketcp | esp | l2tpv3 (default: faketcp)
  --rx-transport <mode>       Primary inbound wire transport: faketcp | esp | l2tpv3 (default: faketcp)
  --fallback-tx <list>        Comma-separated fallback outbound wire transports
  --fallback-rx <list>        Comma-separated fallback inbound wire transports
  --fallback-delay <sec>      Seconds before fallback probing (3..120; default: 10)
  --fallback-failback         Enable automatic failback (default)
  --no-fallback-failback      Disable automatic failback
  --fallback-probe-interval s Failback probe interval in seconds (5..3600; default: 60)
  --cipher <mode>             Wire cipher: chacha20poly1305 | none (default: chacha20poly1305)
  --psk-file <path>           Path to 0600 pre-shared key file for raw/asymmetric transports
  --raw-fwmark <mark>         Explicit Linux SO_MARK for outer raw sockets (auto-discovered on routed nodes)
  --wan-if <iface>            Override detected WAN interface
  --keep-frpc                 Do not stop/disable amnezia-frpc@<route-id>.service
  --repo <owner/repo>         GitHub repository for releases (default: wyrtensi/wytunnel)
  --version <tag>             WyTunnel release tag (default: v0.4.0)
  --sha256 <hex>              Expected SHA-256 of release tarball (else fetched from SHA256SUMS)
  --binary-dir <dir>          Install wytunnel_server from local directory
  --download-only             Stage & verify wytunnel_server binary without touching units
  --remove                    Stop, disable, and clean up this route
  --dry-run                   Print planned actions without mutating host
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
    --route-id) need_val "$@"; ROUTE_ID="$2"; shift 2 ;;
    --bridge-ip) need_val "$@"; BRIDGE_IP="$2"; shift 2 ;;
    --node-primary-ip) need_val "$@"; NODE_PRIMARY_IP="$2"; shift 2 ;;
    --remote-port) need_val "$@"; REMOTE_PORT="$2"; shift 2 ;;
    --transport-port) need_val "$@"; TRANSPORT_PORT="$2"; shift 2 ;;
    --udp-pool-start) need_val "$@"; UDP_POOL_START="$2"; shift 2 ;;
    --local-ip) need_val "$@"; LOCAL_IP="$2"; shift 2 ;;
    --local-udp-port) need_val "$@"; LOCAL_UDP_PORT="$2"; shift 2 ;;
    --pool-mode) POOL_MODE=1; shift ;;
    --direct-mode) POOL_MODE=0; shift ;;
    --connect-mode) need_val "$@"; CONNECT_MODE="$2"; shift 2 ;;
    --reverse-port) need_val "$@"; REVERSE_PORT="$2"; shift 2 ;;
    --pool-size) need_val "$@"; POOL_SIZE="$2"; shift 2 ;;
    --pool-rotate-interval) need_val "$@"; POOL_ROTATE_INTERVAL="$2"; shift 2 ;;
    --pool-rotate-drain) need_val "$@"; POOL_ROTATE_DRAIN="$2"; shift 2 ;;
    --auto-preferred) need_val "$@"; AUTO_PREFERRED="$2"; shift 2 ;;
    --auto-failover-delay) need_val "$@"; AUTO_FAILOVER_DELAY="$2"; shift 2 ;;
    --auto-failback) AUTO_FAILBACK="true"; shift ;;
    --no-auto-failback) AUTO_FAILBACK="false"; shift ;;
    --auto-failback-probe) need_val "$@"; AUTO_FAILBACK_PROBE="$2"; shift 2 ;;
    --keepalive) need_val "$@"; KEEPALIVE_SEC="$2"; shift 2 ;;
    --fec) need_val "$@"; FEC_SPEC="$2"; shift 2 ;;
    --handshake-mode) need_val "$@"; HANDSHAKE_MODE="$2"; shift 2 ;;
    --handshake-sni) need_val "$@"; HANDSHAKE_SNI="$2"; shift 2 ;;
    --handshake-path) need_val "$@"; HANDSHAKE_PATH="$2"; shift 2 ;;
    --handshake-packet-data) need_val "$@"; HANDSHAKE_PACKET_DATA="$2"; shift 2 ;;
    --no-ebpf) EBPF_ENABLED="false"; shift ;;
    --tx-transport) need_val "$@"; TX_TRANSPORT="$2"; shift 2 ;;
    --rx-transport) need_val "$@"; RX_TRANSPORT="$2"; shift 2 ;;
    --fallback-tx) need_val "$@"; FALLBACK_TX="$2"; shift 2 ;;
    --fallback-rx) need_val "$@"; FALLBACK_RX="$2"; shift 2 ;;
    --fallback-delay) need_val "$@"; FALLBACK_DELAY="$2"; shift 2 ;;
    --fallback-failback) FALLBACK_FAILBACK="true"; shift ;;
    --no-fallback-failback) FALLBACK_FAILBACK="false"; shift ;;
    --fallback-probe-interval) need_val "$@"; FALLBACK_PROBE_INTERVAL="$2"; shift 2 ;;
    --cipher) need_val "$@"; CIPHER="$2"; shift 2 ;;
    --psk-file) need_val "$@"; PSK_FILE="$2"; shift 2 ;;
    --raw-fwmark) need_val "$@"; RAW_FWMARK="$2"; shift 2 ;;
    --wan-if) need_val "$@"; WAN_IF="$2"; WAN_IF_EXPLICIT=1; shift 2 ;;
    --keep-frpc) DISABLE_FRPC=0; shift ;;
    --repo) need_val "$@"; WYTUNNEL_REPO="$2"; shift 2 ;;
    --version) need_val "$@"; WYTUNNEL_VERSION="$2"; VERSION_EXPLICIT=1; shift 2 ;;
    --sha256) need_val "$@"; WYTUNNEL_SHA256="$2"; shift 2 ;;
    --binary-dir) need_val "$@"; BINARY_DIR="$2"; shift 2 ;;
    --download-only) DOWNLOAD_ONLY=1; shift ;;
    --remove) REMOVE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
is_ipv4() {
  local ip="$1" o1 o2 o3 o4
  [[ "$ip" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  o1="${BASH_REMATCH[1]}" o2="${BASH_REMATCH[2]}" o3="${BASH_REMATCH[3]}" o4="${BASH_REMATCH[4]}"
  [ "$o1" -le 255 ] && [ "$o2" -le 255 ] && [ "$o3" -le 255 ] && [ "$o4" -le 255 ]
}
is_port() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

if [ "$DOWNLOAD_ONLY" -eq 0 ] && [[ ! "$ROUTE_ID" =~ $UUID_RE ]]; then
  echo "Error: --route-id must be a lowercase UUID" >&2
  exit 2
fi

if [ "$DOWNLOAD_ONLY" -eq 1 ]; then
  if [[ ! "$WYTUNNEL_REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    echo "Error: --repo must be '<owner>/<repo>'" >&2
    exit 2
  fi
  if [[ ! "$WYTUNNEL_VERSION" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "Error: --version contains unsupported characters" >&2
    exit 2
  fi
  if [ -n "$WYTUNNEL_SHA256" ] && [[ ! "$WYTUNNEL_SHA256" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "Error: --sha256 must be a 64-character hex digest" >&2
    exit 2
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] stage wytunnel_server version=${WYTUNNEL_VERSION} repo=${WYTUNNEL_REPO}"
    exit 0
  fi
else
if [ "$REMOVE" -eq 1 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] systemctl disable --now amnezia-wytunnel-server@${ROUTE_ID}.service"
    echo "[dry-run] rm -f ${ETC_DIR}/${ROUTE_ID}.env ${ETC_DIR}/${ROUTE_ID}.psk ${RUN_DIR}/server-${ROUTE_ID}.sock"
    exit 0
  fi
  systemctl disable --now "amnezia-wytunnel-server@${ROUTE_ID}.service" 2>/dev/null || true
  rm -f "${ETC_DIR}/${ROUTE_ID}.env" "${ETC_DIR}/${ROUTE_ID}.psk" "${RUN_DIR}/server-${ROUTE_ID}.sock"
  echo "Removed WyTunnel node route ${ROUTE_ID}."
  exit 0
fi

is_ipv4 "$BRIDGE_IP" || { echo "Error: --bridge-ip must be a valid IPv4 address" >&2; exit 2; }
is_ipv4 "$LOCAL_IP" || { echo "Error: --local-ip must be a valid IPv4 address" >&2; exit 2; }
is_port "$LOCAL_UDP_PORT" || { echo "Error: --local-udp-port must be 1..65535" >&2; exit 2; }
is_port "$UDP_POOL_START" || { echo "Error: --udp-pool-start must be 1..65535" >&2; exit 2; }
if [ -n "$REMOTE_PORT" ] && ! is_port "$REMOTE_PORT"; then
  echo "Error: --remote-port must be 1..65535" >&2
  exit 2
fi
if [ -n "$TRANSPORT_PORT" ] && ! is_port "$TRANSPORT_PORT"; then
  echo "Error: --transport-port must be 1..65535" >&2
  exit 2
fi
if [ -z "$TRANSPORT_PORT" ] && [ -z "$REMOTE_PORT" ]; then
  echo "Error: specify --transport-port or --remote-port" >&2
  exit 2
fi
if ! [[ "$KEEPALIVE_SEC" =~ ^[0-9]+$ ]] || { [ "$KEEPALIVE_SEC" -ne 0 ] && { [ "$KEEPALIVE_SEC" -lt 5 ] || [ "$KEEPALIVE_SEC" -gt 300 ]; }; }; then
  echo "Error: --keepalive must be 0 or 5..300" >&2
  exit 2
fi
if [[ ! "$FEC_SPEC" =~ ^(off|[1-9][0-9]*:[1-9][0-9]*)$ ]]; then
  echo "Error: --fec must be 'off' or '<K>:<M>'" >&2
  exit 2
fi
if [ "$FEC_SPEC" != "off" ]; then
  fec_k="${FEC_SPEC%%:*}" fec_m="${FEC_SPEC##*:}"
  if [ "$fec_k" -lt 1 ] || [ "$fec_k" -gt 64 ] || [ "$fec_m" -lt 1 ] || [ "$fec_m" -gt 16 ]; then
    echo "Error: --fec bounds must be 1..64:1..16" >&2
    exit 2
  fi
fi
if [ "$HANDSHAKE_MODE" != "none" ] && [ "$HANDSHAKE_MODE" != "tls_client_hello" ] && [ "$HANDSHAKE_MODE" != "http_ws_upgrade" ] && [ "$HANDSHAKE_MODE" != "custom" ]; then
  echo "Error: --handshake-mode must be 'none', 'tls_client_hello', 'http_ws_upgrade', or 'custom'" >&2
  exit 2
fi
SNI_RE='^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$'
if [ -n "$HANDSHAKE_SNI" ]; then
  if [ "${#HANDSHAKE_SNI}" -gt 253 ] || [[ ! "$HANDSHAKE_SNI" =~ $SNI_RE ]]; then
    echo "Error: --handshake-sni must be a valid ASCII hostname (max 253 chars)" >&2
    exit 2
  fi
fi
if [ -n "$HANDSHAKE_PATH" ] && [[ ! "$HANDSHAKE_PATH" =~ ^/[A-Za-z0-9._~:@+%,/-]{0,127}$ ]]; then
  echo "Error: --handshake-path must start with '/' and contain only safe URL path characters" >&2
  exit 2
fi
if [ -n "$HANDSHAKE_PACKET_DATA" ]; then
  if [ "${#HANDSHAKE_PACKET_DATA}" -lt 2 ] || [ "${#HANDSHAKE_PACKET_DATA}" -gt 808 ] || [[ ! "$HANDSHAKE_PACKET_DATA" =~ ^[A-Za-z0-9+/_-]+={0,2}$ ]]; then
    echo "Error: --handshake-packet-data must be valid Base64 (max 808 chars)" >&2
    exit 2
  fi
fi
if [ "$HANDSHAKE_MODE" = "custom" ] && [ -z "$HANDSHAKE_PACKET_DATA" ]; then
  echo "Error: --handshake-mode custom requires --handshake-packet-data" >&2
  exit 2
fi
is_wire_transport() {
  [ "$1" = "faketcp" ] || [ "$1" = "esp" ] || [ "$1" = "l2tpv3" ]
}
validate_fallback_list() {
  local primary="$1" raw="$2" label="$3" item
  local seen=",${primary},"
  [ -n "$raw" ] || return 0
  IFS=',' read -ra items <<<"$raw"
  for item in "${items[@]}"; do
    is_wire_transport "$item" || { echo "Error: invalid transport '${item}' in ${label}" >&2; exit 2; }
    case "$seen" in
      *",${item},"*) echo "Error: duplicate or self-referencing '${item}' in ${label}" >&2; exit 2 ;;
    esac
    seen="${seen}${item},"
  done
}
is_wire_transport "$TX_TRANSPORT" || { echo "Error: --tx-transport must be faketcp|esp|l2tpv3" >&2; exit 2; }
is_wire_transport "$RX_TRANSPORT" || { echo "Error: --rx-transport must be faketcp|esp|l2tpv3" >&2; exit 2; }
validate_fallback_list "$TX_TRANSPORT" "$FALLBACK_TX" "--fallback-tx"
validate_fallback_list "$RX_TRANSPORT" "$FALLBACK_RX" "--fallback-rx"
if ! [[ "$FALLBACK_DELAY" =~ ^[0-9]+$ ]] || [ "$FALLBACK_DELAY" -lt 3 ] || [ "$FALLBACK_DELAY" -gt 120 ]; then
  echo "Error: --fallback-delay must be 3..120" >&2
  exit 2
fi
if ! [[ "$FALLBACK_PROBE_INTERVAL" =~ ^[0-9]+$ ]] || [ "$FALLBACK_PROBE_INTERVAL" -lt 5 ] || [ "$FALLBACK_PROBE_INTERVAL" -gt 3600 ]; then
  echo "Error: --fallback-probe-interval must be 5..3600" >&2
  exit 2
fi
if [ "$CIPHER" != "chacha20poly1305" ] && [ "$CIPHER" != "none" ]; then
  echo "Error: --cipher must be chacha20poly1305|none" >&2
  exit 2
fi
if [ -n "$RAW_FWMARK" ] && [[ ! "$RAW_FWMARK" =~ ^(0x[0-9a-fA-F]+|[0-9]+)$ ]]; then
  echo "Error: --raw-fwmark must be a decimal or 0x-hex integer" >&2
  exit 2
fi
if [ -n "$RAW_FWMARK" ]; then
  RAW_FWMARK="$(( RAW_FWMARK ))"
fi

TX_ALL=",${TX_TRANSPORT},${FALLBACK_TX},"
RX_ALL=",${RX_TRANSPORT},${FALLBACK_RX},"
HAS_TX_FAKETCP=0; case "$TX_ALL" in *",faketcp,"*) HAS_TX_FAKETCP=1 ;; esac
HAS_RX_FAKETCP=0; case "$RX_ALL" in *",faketcp,"*) HAS_RX_FAKETCP=1 ;; esac
HAS_RX_ESP=0; case "$RX_ALL" in *",esp,"*) HAS_RX_ESP=1 ;; esac
HAS_RX_L2TPV3=0; case "$RX_ALL" in *",l2tpv3,"*) HAS_RX_L2TPV3=1 ;; esac
SYMMETRIC_FAKETCP=0
if [ "$HAS_TX_FAKETCP" -eq 1 ] && [ "$HAS_RX_FAKETCP" -eq 1 ]; then
  SYMMETRIC_FAKETCP=1
fi
REQUIRES_RAW=0
if [ "$TX_TRANSPORT" != "faketcp" ] || [ "$RX_TRANSPORT" != "faketcp" ] || [ -n "$FALLBACK_TX" ] || [ -n "$FALLBACK_RX" ]; then
  REQUIRES_RAW=1
fi

if [ "$CONNECT_MODE" != "forward" ] && [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
  echo "Error: --connect-mode must be 'forward', 'reverse', or 'auto'" >&2
  exit 2
fi
if [ -n "$REVERSE_PORT" ] && ! is_port "$REVERSE_PORT"; then
  echo "Error: --reverse-port must be 1..65535" >&2
  exit 2
fi
if ! [[ "$POOL_SIZE" =~ ^[0-9]+$ ]] || [ "$POOL_SIZE" -gt 64 ]; then
  echo "Error: --pool-size must be 0..64" >&2
  exit 2
fi
if [ "$SYMMETRIC_FAKETCP" -eq 1 ] && [ "$CONNECT_MODE" != "forward" ] && { [ "$POOL_MODE" -eq 0 ] || [ "$POOL_SIZE" -eq 0 ]; }; then
  echo "Error: --connect-mode ${CONNECT_MODE} requires --pool-mode and --pool-size >= 1" >&2
  exit 2
fi
if [ "$SYMMETRIC_FAKETCP" -eq 1 ] && [ "$REQUIRES_RAW" -eq 1 ] && [ "$POOL_MODE" -eq 0 ]; then
  echo "Error: symmetric FakeTCP with fallbacks requires --pool-mode" >&2
  exit 2
fi
if [ "$REQUIRES_RAW" -eq 1 ]; then
  if [ -z "$PSK_FILE" ]; then
    PSK_FILE="${ETC_DIR}/${ROUTE_ID}.psk"
  fi
  if [ "$DRY_RUN" -eq 0 ] && [ ! -r "$PSK_FILE" ]; then
    echo "Error: raw/asymmetric transport requires readable --psk-file (${PSK_FILE})" >&2
    exit 2
  fi
fi
if ! [[ "$POOL_ROTATE_INTERVAL" =~ ^[0-9]+$ ]] || { [ "$POOL_ROTATE_INTERVAL" -ne 0 ] && { [ "$POOL_ROTATE_INTERVAL" -lt 60 ] || [ "$POOL_ROTATE_INTERVAL" -gt 86400 ]; }; }; then
  echo "Error: --pool-rotate-interval must be 0 or 60..86400" >&2
  exit 2
fi
if ! [[ "$POOL_ROTATE_DRAIN" =~ ^[0-9]+$ ]] || [ "$POOL_ROTATE_DRAIN" -lt 1 ] || [ "$POOL_ROTATE_DRAIN" -gt 60 ]; then
  echo "Error: --pool-rotate-drain must be 1..60" >&2
  exit 2
fi
if [ "$AUTO_PREFERRED" != "forward" ] && [ "$AUTO_PREFERRED" != "reverse" ]; then
  echo "Error: --auto-preferred must be 'forward' or 'reverse'" >&2
  exit 2
fi
if ! [[ "$AUTO_FAILOVER_DELAY" =~ ^[0-9]+$ ]] || [ "$AUTO_FAILOVER_DELAY" -lt 5 ] || [ "$AUTO_FAILOVER_DELAY" -gt 300 ]; then
  echo "Error: --auto-failover-delay must be 5..300" >&2
  exit 2
fi
if ! [[ "$AUTO_FAILBACK_PROBE" =~ ^[0-9]+$ ]] || [ "$AUTO_FAILBACK_PROBE" -lt 30 ] || [ "$AUTO_FAILBACK_PROBE" -gt 3600 ]; then
  echo "Error: --auto-failback-probe must be 30..3600" >&2
  exit 2
fi
if [[ ! "$WYTUNNEL_REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
  echo "Error: --repo must be '<owner>/<repo>'" >&2
  exit 2
fi
if [[ ! "$WYTUNNEL_VERSION" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Error: --version contains unsupported characters" >&2
  exit 2
fi
if [ -n "$WYTUNNEL_SHA256" ] && [[ ! "$WYTUNNEL_SHA256" =~ ^[0-9a-fA-F]{64}$ ]]; then
  echo "Error: --sha256 must be a 64-character hex digest" >&2
  exit 2
fi

if [ -z "$TRANSPORT_PORT" ]; then
  DEFAULT_SLOT=$(( REMOTE_PORT - UDP_POOL_START ))
  if [ "$DEFAULT_SLOT" -lt 0 ] || [ "$DEFAULT_SLOT" -gt 250 ]; then
    DEFAULT_SLOT=$(( REMOTE_PORT % 250 ))
  fi
  TRANSPORT_PORT=$(( 14100 + DEFAULT_SLOT ))
fi
if [ -z "$REVERSE_PORT" ]; then
  REVERSE_PORT="$TRANSPORT_PORT"
fi

# Derive node TUN slot directly from TRANSPORT_PORT so multiple bridges targeting
# this node on distinct transport ports never collide on pts-<slot> / 10.251.<slot>.0/30.
if [ "$TRANSPORT_PORT" -ge 14100 ] && [ "$TRANSPORT_PORT" -lt 14350 ]; then
  SLOT=$(( TRANSPORT_PORT - 14100 ))
else
  SLOT=$(( TRANSPORT_PORT % 250 ))
fi

TUN_NAME="pts-${SLOT}"
TUN_LOCAL="10.251.${SLOT}.1"
TUN_PEER="10.251.${SLOT}.2"

ROUTE_TABLE=""
if command -v ip >/dev/null 2>&1; then
  if [ -n "$NODE_PRIMARY_IP" ]; then
    route_line="$(ip -4 route get "$BRIDGE_IP" from "$NODE_PRIMARY_IP" 2>/dev/null | head -n1 || true)"
  else
    route_line="$(ip -4 route get "$BRIDGE_IP" 2>/dev/null | head -n1 || true)"
  fi
  if [ -z "$WAN_IF" ]; then
    WAN_IF="$(printf '%s\n' "$route_line" | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)"
  fi
  if [ -z "$NODE_PRIMARY_IP" ]; then
    NODE_PRIMARY_IP="$(printf '%s\n' "$route_line" | awk '{for(i=1;i<=NF;i++) if ($i=="src") {print $(i+1); exit}}' || true)"
  fi
  detected_table="$(printf '%s\n' "$route_line" | awk '{for(i=1;i<=NF;i++) if ($i=="table") {print $(i+1); exit}}' || true)"
  if [ -n "$detected_table" ] && [ "$detected_table" != "main" ] && [ "$detected_table" != "local" ]; then
    ROUTE_TABLE="$detected_table"
  fi
  # On amnezia-egressd routed multi-IP nodes, policy rules match fwmark (0xae00 | (table - 200))
  # rather than `from <ip>`, and route tables hold `default via <gw> dev <iface> proto 99 onlink`
  # without `src <ip>`. Discover via nftables mangle_prerouting first, then fallback to dev/src scan.
  if [ "$REQUIRES_RAW" -eq 1 ] && [ -z "$RAW_FWMARK" ] && [ -n "$NODE_PRIMARY_IP" ] && [ -z "$ROUTE_TABLE" ]; then
    if command -v nft >/dev/null 2>&1; then
      nft_mark="$(nft list chain ip amnezia_egress mangle_prerouting 2>/dev/null | awk -v ip="$NODE_PRIMARY_IP" '
        {
          for (i = 1; i <= NF; i++) {
            if ($i == "daddr" && $(i+1) == ip) {
              for (j = i + 2; j <= NF; j++) {
                if ($j == "set" && $(j-1) == "mark" && $(j+1) ~ /^0x[0-9a-fA-F]+$/) {
                  print $(j+1); exit
                }
              }
            }
          }
        }' || true)"
      if [ -n "$nft_mark" ]; then
        RAW_FWMARK="$(( nft_mark ))"
        ROUTE_TABLE="$(( 200 + (RAW_FWMARK & 255) ))"
      fi
    fi
    if [ -z "$RAW_FWMARK" ]; then
      node_ip_dev="$(ip -4 -o addr show 2>/dev/null | awk -v ip="$NODE_PRIMARY_IP" '{split($4,a,"/"); if (a[1]==ip) {print $2; exit}}' || true)"
      for tbl in $(seq 200 219); do
        tbl_routes="$(ip -4 route show table "$tbl" 2>/dev/null || true)"
        [ -n "$tbl_routes" ] || continue
        if printf '%s\n' "$tbl_routes" | awk -v ip="$NODE_PRIMARY_IP" -v dev="$node_ip_dev" '
          {
            for (i = 1; i <= NF; i++) {
              if ($i == "src" && $(i+1) == ip) { found = 1; exit }
              if (dev != "" && $i == "dev" && $(i+1) == dev) { found = 1; exit }
            }
          }
          END { exit(found ? 0 : 1) }'; then
          ROUTE_TABLE="$tbl"
          RAW_FWMARK="$(( 0xae00 | (tbl - 200) ))"
          break
        fi
      done
    fi
  fi
  if [ -n "$ROUTE_TABLE" ] && [ "$WAN_IF_EXPLICIT" -eq 0 ]; then
    table_dev="$(ip -4 route show table "$ROUTE_TABLE" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)"
    if [ -n "$table_dev" ]; then
      WAN_IF="$table_dev"
    fi
  fi
fi
if [ -z "$WAN_IF" ]; then
  WAN_IF=$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)
  WAN_IF="${WAN_IF:-eth0}"
fi
if [[ ! "$WAN_IF" =~ ^[A-Za-z0-9._:-]{1,32}$ ]]; then
  echo "Error: invalid WAN interface name '$WAN_IF'" >&2
  exit 2
fi
if [ -n "$NODE_PRIMARY_IP" ] && ! is_ipv4 "$NODE_PRIMARY_IP"; then
  echo "Error: --node-primary-ip must be a valid IPv4 address" >&2
  exit 2
fi

WIRE_MASK=""
if [ "$SYMMETRIC_FAKETCP" -eq 1 ]; then
  WIRE_MASK="faketcp"
fi
if [ "$HAS_RX_ESP" -eq 1 ]; then
  WIRE_MASK="${WIRE_MASK:+${WIRE_MASK},}esp"
fi
if [ "$HAS_RX_L2TPV3" -eq 1 ]; then
  WIRE_MASK="${WIRE_MASK:+${WIRE_MASK},}l2tpv3"
fi
if [ "$SYMMETRIC_FAKETCP" -eq 0 ] && [ "$HAS_RX_FAKETCP" -eq 1 ]; then
  WIRE_MASK="${WIRE_MASK:+${WIRE_MASK},}uni_rx_tcp"
fi
[ -n "$WIRE_MASK" ] || WIRE_MASK="none"

EXTRA_ARGS=""
if [ "$SYMMETRIC_FAKETCP" -eq 1 ]; then
  if [ "$CONNECT_MODE" = "forward" ] || [ "$CONNECT_MODE" = "auto" ]; then
    EXTRA_ARGS="--local ${TRANSPORT_PORT}"
  fi
  if [ "$POOL_MODE" -eq 1 ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --pool-mode"
  fi
  if [ "$CONNECT_MODE" = "reverse" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --pool-size ${POOL_SIZE} --pool-rotate-interval ${POOL_ROTATE_INTERVAL} --pool-rotate-drain ${POOL_ROTATE_DRAIN} --connect-mode reverse --reverse-remote ${BRIDGE_IP}:${REVERSE_PORT}"
  elif [ "$CONNECT_MODE" = "auto" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --pool-size ${POOL_SIZE} --pool-rotate-interval ${POOL_ROTATE_INTERVAL} --pool-rotate-drain ${POOL_ROTATE_DRAIN} --connect-mode auto --reverse-remote ${BRIDGE_IP}:${REVERSE_PORT} --allow-peer ${BRIDGE_IP} --auto-preferred ${AUTO_PREFERRED} --auto-failover-delay ${AUTO_FAILOVER_DELAY} --auto-failback-probe ${AUTO_FAILBACK_PROBE}"
    if [ "$AUTO_FAILBACK" = "false" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --no-auto-failback"
    fi
  fi
fi
if [ "$REQUIRES_RAW" -eq 1 ]; then
  EXTRA_ARGS="${EXTRA_ARGS} --tx-transport ${TX_TRANSPORT} --rx-transport ${RX_TRANSPORT} --cipher ${CIPHER} --psk-file ${PSK_FILE} --peer-ip ${BRIDGE_IP}"
  if [ -n "$NODE_PRIMARY_IP" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --bind-ip ${NODE_PRIMARY_IP}"
  fi
  if [ -n "$RAW_FWMARK" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --raw-fwmark ${RAW_FWMARK}"
  fi
  if [ -n "$FALLBACK_TX" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --fallback-tx ${FALLBACK_TX}"
  fi
  if [ -n "$FALLBACK_RX" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --fallback-rx ${FALLBACK_RX}"
  fi
  if [ -n "$FALLBACK_TX" ] || [ -n "$FALLBACK_RX" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --fallback-delay ${FALLBACK_DELAY} --fallback-probe-interval ${FALLBACK_PROBE_INTERVAL}"
    if [ "$FALLBACK_FAILBACK" = "false" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --no-fallback-failback"
    fi
  fi
  if [ "$SYMMETRIC_FAKETCP" -eq 0 ] && [ "$HAS_TX_FAKETCP" -eq 1 ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --uni-tcp-port ${REVERSE_PORT}"
  elif [ "$SYMMETRIC_FAKETCP" -eq 0 ] && [ "$HAS_RX_FAKETCP" -eq 1 ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --uni-tcp-port ${TRANSPORT_PORT}"
  fi
fi
if [ "$KEEPALIVE_SEC" -gt 0 ]; then
  EXTRA_ARGS="${EXTRA_ARGS} --keepalive-time ${KEEPALIVE_SEC} --keepalive-interval 5 --keepalive-retries 3"
else
  EXTRA_ARGS="${EXTRA_ARGS} --keepalive-time 0"
fi
if [ "$FEC_SPEC" != "off" ] && [ -n "$FEC_SPEC" ]; then
  EXTRA_ARGS="${EXTRA_ARGS} --fec ${FEC_SPEC}"
fi
if [ "$EBPF_ENABLED" = "false" ]; then
  EXTRA_ARGS="${EXTRA_ARGS} --no-ebpf"
fi
case "$HANDSHAKE_MODE" in
  tls_client_hello)
    EXTRA_ARGS="${EXTRA_ARGS} --handshake-mode tls13"
    if [ -n "$HANDSHAKE_SNI" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --handshake-sni ${HANDSHAKE_SNI}"
    fi
    ;;
  http_ws_upgrade)
    EXTRA_ARGS="${EXTRA_ARGS} --handshake-mode http-ws"
    if [ -n "$HANDSHAKE_SNI" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --handshake-sni ${HANDSHAKE_SNI}"
    fi
    if [ -n "$HANDSHAKE_PATH" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --handshake-path ${HANDSHAKE_PATH}"
    fi
    ;;
  custom)
    EXTRA_ARGS="${EXTRA_ARGS} --handshake-mode custom --handshake-packet-data ${HANDSHAKE_PACKET_DATA} --filter-handshake"
    ;;
esac
EXTRA_ARGS="${EXTRA_ARGS# }"

if [ "$DRY_RUN" -eq 1 ]; then
  cat <<EOF
[dry-run] WyTunnel node install plan
  route_id        = ${ROUTE_ID}
  connect_mode    = ${CONNECT_MODE}
  wire_transports = tx=${TX_TRANSPORT}${FALLBACK_TX:+ (fb=${FALLBACK_TX})}, rx=${RX_TRANSPORT}${FALLBACK_RX:+ (fb=${FALLBACK_RX})}, cipher=${CIPHER}, mask=${WIRE_MASK}
  raw_fwmark      = ${RAW_FWMARK:-none}
  allow_bridge_ip = ${BRIDGE_IP}
  listen_faketcp  = ${NODE_PRIMARY_IP:-<auto-detect>}:${TRANSPORT_PORT}/tcp
  reverse_target  = ${BRIDGE_IP}:${REVERSE_PORT}/tcp
  route_table     = ${ROUTE_TABLE:-main}
  forward_udp     = ${LOCAL_IP}:${LOCAL_UDP_PORT}
  tun             = ${TUN_NAME} (${TUN_LOCAL} <-> ${TUN_PEER})
  wan_if          = ${WAN_IF}
  pool_mode       = ${POOL_MODE} (pool_size=${POOL_SIZE})
  keepalive       = ${KEEPALIVE_SEC}s
  fec             = ${FEC_SPEC}
  handshake_mode  = ${HANDSHAKE_MODE}${HANDSHAKE_SNI:+ (sni=${HANDSHAKE_SNI})}${HANDSHAKE_PATH:+ (path=${HANDSHAKE_PATH})}
  ebpf            = ${EBPF_ENABLED}
  extra_args      = ${EXTRA_ARGS}
  version         = ${WYTUNNEL_VERSION} (SHA-256 verified via ${WYTUNNEL_SHA256:+--sha256}${WYTUNNEL_SHA256:-release SHA256SUMS})
  disable_frpc    = ${DISABLE_FRPC}
EOF
  exit 0
fi

is_ipv4 "$NODE_PRIMARY_IP" || {
  echo "Error: could not detect node primary IPv4 for bridge ${BRIDGE_IP}; pass --node-primary-ip <ipv4>" >&2
  exit 1
}
fi

atomic_write() {
  local dest="$1" mode="$2" tmp
  tmp="$(mktemp "$(dirname -- "$dest")/.$(basename -- "$dest").XXXXXX")" || return 1
  if ! cat >"$tmp" || ! chmod "$mode" "$tmp" || ! mv -f "$tmp" "$dest"; then
    rm -f -- "$tmp"
    return 1
  fi
}

BINARY_CHANGED=0
PREV_BIN_TARGET=""
if [ -L "$WYTUNNEL_BIN" ]; then
  PREV_BIN_TARGET="$(readlink -f -- "$WYTUNNEL_BIN" || true)"
elif [ -e "$WYTUNNEL_BIN" ]; then
  PREV_BIN_TARGET="$WYTUNNEL_BIN"
fi

# The versioned binary this run uses; install_binary sets it.
target_bin=""

# Downloads the binary without making it live: staging must not change what the
# next restart of a route runs, and must leave apply a change to detect.
install_binary() {
  local version_dir expected_sha actual_sha arch tarball base_url tmp_bin tmp_link
  mkdir -p "$(dirname -- "$WYTUNNEL_BIN")" "$WYTUNNEL_OPT_DIR"

  if [ -n "$BINARY_DIR" ]; then
    [ -x "${BINARY_DIR}/wytunnel_server" ] || { echo "Error: missing executable ${BINARY_DIR}/wytunnel_server" >&2; exit 1; }
    if [ "$VERSION_EXPLICIT" -eq 1 ]; then
      version_dir="${WYTUNNEL_OPT_DIR}/${WYTUNNEL_VERSION}"
    else
      version_dir="${WYTUNNEL_OPT_DIR}/local"
    fi
    mkdir -p "$version_dir"
    target_bin="${version_dir}/wytunnel_server"
    if [ ! -f "$target_bin" ] || ! cmp -s "${BINARY_DIR}/wytunnel_server" "$target_bin"; then
      tmp_bin="$(mktemp "${version_dir}/.wytunnel_server.XXXXXX")"
      install -m 0755 "${BINARY_DIR}/wytunnel_server" "$tmp_bin"
      mv -f "$tmp_bin" "$target_bin"
      BINARY_CHANGED=1
    fi
    if [ "$VERSION_EXPLICIT" -eq 1 ]; then
      actual_sha="$(sha256sum "$target_bin" | awk '{print tolower($1)}')"
      if [ -n "$WYTUNNEL_SHA256" ]; then
        expected_sha="$(printf '%s' "$WYTUNNEL_SHA256" | tr 'A-F' 'a-f')"
        if [ "$actual_sha" != "$expected_sha" ]; then
          rm -f -- "$target_bin"
          echo "Error: SHA-256 mismatch for local ${target_bin} (expected ${expected_sha}, got ${actual_sha})" >&2
          exit 1
        fi
      fi
      printf '%s\n' "$actual_sha" | atomic_write "${target_bin}.sha256" 0644
    fi
    return
  fi

  case "$(uname -m)" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
  esac

  version_dir="${WYTUNNEL_OPT_DIR}/${WYTUNNEL_VERSION}"
  target_bin="${version_dir}/wytunnel_server"
  if [ -x "$target_bin" ] && [ -f "${target_bin}.sha256" ]; then
    if [ -z "$WYTUNNEL_SHA256" ] || [ "$(tr 'A-F' 'a-f' <"${target_bin}.sha256")" = "$(printf '%s' "$WYTUNNEL_SHA256" | tr 'A-F' 'a-f')" ]; then
      return
    fi
  fi

  tarball="wytunnel-linux-${arch}-musl.tar.gz"
  base_url="https://github.com/${WYTUNNEL_REPO}/releases/download/${WYTUNNEL_VERSION}"
  TMP_WORK="$(mktemp -d)"

  curl --proto '=https' --tlsv1.2 --max-time 180 -fsSL "${base_url}/${tarball}" -o "${TMP_WORK}/${tarball}"
  if [ -n "$WYTUNNEL_SHA256" ]; then
    expected_sha="$(printf '%s' "$WYTUNNEL_SHA256" | tr 'A-F' 'a-f')"
  else
    curl --proto '=https' --tlsv1.2 --max-time 60 -fsSL "${base_url}/SHA256SUMS" -o "${TMP_WORK}/SHA256SUMS"
    expected_sha="$(awk -v f="$tarball" '$2 == f || $2 == ("*" f) { print tolower($1); exit }' "${TMP_WORK}/SHA256SUMS")"
  fi
  if [[ ! "$expected_sha" =~ ^[0-9a-f]{64}$ ]]; then
    echo "Error: missing valid 64-hex SHA-256 checksum for ${tarball}; refusing unverified download" >&2
    exit 1
  fi
  actual_sha="$(sha256sum "${TMP_WORK}/${tarball}" | awk '{print tolower($1)}')"
  if [ "$actual_sha" != "$expected_sha" ]; then
    echo "Error: SHA-256 mismatch for ${tarball} (expected ${expected_sha}, got ${actual_sha})" >&2
    exit 1
  fi

  tar -xzf "${TMP_WORK}/${tarball}" -C "$TMP_WORK" wytunnel_server
  mkdir -p "$version_dir"
  tmp_bin="$(mktemp "${version_dir}/.wytunnel_server.XXXXXX")"
  install -m 0755 "${TMP_WORK}/wytunnel_server" "$tmp_bin"
  mv -f "$tmp_bin" "$target_bin"
  printf '%s\n' "$expected_sha" | atomic_write "${target_bin}.sha256" 0644
  BINARY_CHANGED=1
}

activate_binary() {
  local tmp_link saved
  # A regular file is about to be replaced by the link, so keep a copy: rolling
  # back to its own path would leave a link that points to itself.
  if [ -f "$WYTUNNEL_BIN" ] && [ ! -L "$WYTUNNEL_BIN" ]; then
    saved="${WYTUNNEL_OPT_DIR}/previous/$(basename -- "$WYTUNNEL_BIN")"
    mkdir -p "$(dirname -- "$saved")"
    cp -pf -- "$WYTUNNEL_BIN" "${saved}.new"
    mv -f -- "${saved}.new" "$saved"
    PREV_BIN_TARGET="$saved"
  fi
  if [ "$PREV_BIN_TARGET" != "$(readlink -f -- "$target_bin")" ]; then
    tmp_link="$(mktemp "$(dirname -- "$WYTUNNEL_BIN")/.wytunnel_server.link.XXXXXX")"
    ln -sf "$target_bin" "$tmp_link"
    mv -Tf "$tmp_link" "$WYTUNNEL_BIN"
    BINARY_CHANGED=1
  fi
}

# Whether the service's process was started from target_bin. The link alone
# cannot tell: it may have moved without a restart.
runs_target_binary() {
  local pid
  pid="$(systemctl show -p MainPID --value "$1" 2>/dev/null || true)"
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  [ "$(readlink -- "${PROC_DIR}/${pid}/exe" 2>/dev/null)" = "$(readlink -f -- "$target_bin")" ]
}

route_healthy() {
  local service="$1" sock_path="${RUN_DIR}/server-$2.sock"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if systemctl is-active --quiet "$service" && [ -S "$sock_path" ]; then
      if curl -fsS --max-time 2 --unix-socket "$sock_path" http://localhost/status 2>/dev/null | grep -Fq '"role":"server"'; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}

# Other routes restarted onto the new binary, for the rollback.
RESTARTED_SERVICES=()
MIGRATED_ENV_IDS=()

# Upgrade pre-v0.3.0 sibling env files in place before restarting them under
# the v0.3.0 template unit (which moves --local from ExecStart into EXTRA_ARGS).
migrate_legacy_sibling_env() {
  local rid="$1" env_path="${ETC_DIR}/${1}.env"
  [ -f "$env_path" ] || return 0
  if grep -q '^CONNECT_MODE=' "$env_path"; then
    return 0
  fi
  local t_port tun_name extra_args new_extra slot="0"
  t_port="$(sed -n 's/^TRANSPORT_PORT=//p' "$env_path" | tail -n 1)"
  tun_name="$(sed -n 's/^TUN_NAME=//p' "$env_path" | tail -n 1)"
  extra_args="$(sed -n 's/^EXTRA_ARGS=//p' "$env_path" | tail -n 1)"
  [ -n "$t_port" ] || return 0
  if [[ "$tun_name" =~ ^pts-([0-9]+)$ ]]; then
    slot="${BASH_REMATCH[1]}"
  fi
  cp -f "$env_path" "${TMP_BACKUP}/sibling-${rid}.env" || return 1
  MIGRATED_ENV_IDS+=("$rid")
  new_extra="$extra_args"
  case " ${extra_args} " in
    *" --local "*|*" --connect-mode "*) ;;
    *) new_extra="--local 0.0.0.0:${t_port}${extra_args:+ ${extra_args}}" ;;
  esac
  {
    grep -v -E '^(CONNECT_MODE|REVERSE_PORT|SLOT|ROUTE_TABLE|EXTRA_ARGS)=' "$env_path"
    printf 'CONNECT_MODE=forward\n'
    printf 'REVERSE_PORT=%s\n' "$t_port"
    printf 'SLOT=%s\n' "$slot"
    printf 'ROUTE_TABLE=\n'
    printf 'EXTRA_ARGS=%s\n' "$new_extra"
  } | atomic_write "$env_path" 0640
}

# All routes run the same binary, so each one still on an old version is
# restarted and checked in turn. This briefly interrupts that route.
update_other_routes() {
  local service route_id
  while read -r service; do
    [[ "$service" =~ ^amnezia-wytunnel-server@([0-9a-f-]+)\.service$ ]] || continue
    route_id="${BASH_REMATCH[1]}"
    if [ "$service" = "$SERVICE_NAME" ] || runs_target_binary "$service"; then
      continue
    fi
    migrate_legacy_sibling_env "$route_id" || return 1
    RESTARTED_SERVICES+=("$service")
    if ! systemctl restart "$service" || ! route_healthy "$service" "$route_id"; then
      echo "Error: WyTunnel route ${route_id} failed on the new binary" >&2
      return 1
    fi
  done < <(systemctl list-units --plain --no-legend --state=active 'amnezia-wytunnel-server@*.service' 2>/dev/null | awk '{print $1}')
}

install_binary

mkdir -p "$ETC_DIR" "$RUN_DIR" "$(dirname "$FW_HELPER")" "$SYSTEMD_DIR" "$TMPFILES_DIR"
chmod 0755 "$RUN_DIR"

printf 'd %s 0755 root root -\n' "$RUN_DIR" | atomic_write "${TMPFILES_DIR}/amnezia-wytunnel.conf" 0644

if [ "$DOWNLOAD_ONLY" -eq 1 ]; then
  echo "WyTunnel node server ${WYTUNNEL_VERSION} staged."
  exit 0
fi

activate_binary

SERVICE_NAME="amnezia-wytunnel-server@${ROUTE_ID}.service"
ENV_FILE="${ETC_DIR}/${ROUTE_ID}.env"
UNIT_FILE="${SYSTEMD_DIR}/amnezia-wytunnel-server@.service"

TMP_BACKUP="$(mktemp -d)"
OLD_ENV_BAK="${TMP_BACKUP}/env"
OLD_UNIT_BAK="${TMP_BACKUP}/unit"
if [ -f "$ENV_FILE" ]; then cp -f "$ENV_FILE" "$OLD_ENV_BAK" || true; fi
if [ -f "$UNIT_FILE" ]; then cp -f "$UNIT_FILE" "$OLD_UNIT_BAK" || true; fi

NEW_FW="${TMP_BACKUP}/fw.sh"
cat >"$NEW_FW" <<'FWEOF'
#!/usr/bin/env bash
set -euo pipefail
ACTION="${1:?up|down|prune}"
ROLE="${2:?node}"
ROUTE_ID="${3:?}"
COMMENT="amnezia-wt-${ROUTE_ID}"
shift 3
[ "$ROLE" = "node" ] || exit 0

del_rule() {
  local table="$1" chain="$2" n=0
  shift 2
  while [ "$n" -lt 16 ] && iptables -w 5 -t "$table" -D "$chain" "$@" 2>/dev/null; do
    n=$((n + 1))
  done
}

purge_policy_rule() {
  local pref="$1" tun_peer="$2"
  if command -v ip >/dev/null 2>&1 && ip -4 rule show pref "$pref" 2>/dev/null | grep -Fq "${tun_peer}"; then
    for _ in 1 2 3 4 5 6 7 8; do
      ip -4 rule del pref "$pref" from "${tun_peer}/32" 2>/dev/null || break
    done
  fi
}

# One rule per line, for the 6..11 settings of a route. No field contains spaces.
route_rules() {
  local tun_if="$1" tun_peer="$2" peer_ip="$3" port="$4" wan_if="$5" node_ip="$6"
  local connect_mode="${7:-forward}" reverse_port="${8:-$port}" wire_mask="${9:-faketcp}"
  [ "$connect_mode" != "-" ] || connect_mode="forward"
  [ "$reverse_port" != "-" ] || reverse_port="$port"
  [ "$wire_mask" != "-" ] || wire_mask="faketcp"
  case ",${wire_mask}," in
    *",faketcp,"*)
      if [ "$connect_mode" = "forward" ] || [ "$connect_mode" = "auto" ]; then
        echo "nat PREROUTING -i ${wan_if} -s ${peer_ip}/32 -d ${node_ip}/32 -p tcp --dport ${port} -j DNAT --to-destination ${tun_peer}:${port} -m comment --comment ${COMMENT}"
        echo "filter FORWARD -i ${wan_if} -o ${tun_if} -s ${peer_ip}/32 -d ${tun_peer}/32 -p tcp --dport ${port} -j ACCEPT -m comment --comment ${COMMENT}"
        echo "filter FORWARD -i ${tun_if} -o ${wan_if} -s ${tun_peer}/32 -d ${peer_ip}/32 -p tcp --sport ${port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
      if [ "$connect_mode" = "reverse" ] || [ "$connect_mode" = "auto" ]; then
        echo "nat POSTROUTING -s ${tun_peer}/32 -d ${peer_ip}/32 -o ${wan_if} -j SNAT --to-source ${node_ip} -m comment --comment ${COMMENT}"
        echo "filter FORWARD -i ${tun_if} -o ${wan_if} -s ${tun_peer}/32 -d ${peer_ip}/32 -p tcp --dport ${reverse_port} -j ACCEPT -m comment --comment ${COMMENT}"
        echo "filter FORWARD -i ${wan_if} -o ${tun_if} -s ${peer_ip}/32 -d ${tun_peer}/32 -p tcp --sport ${reverse_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
      ;;
  esac
  case ",${wire_mask}," in
    *",esp,"*)
      echo "filter INPUT -i ${wan_if} -s ${peer_ip}/32 -p 50 -j ACCEPT -m comment --comment ${COMMENT}"
      ;;
  esac
  case ",${wire_mask}," in
    *",l2tpv3,"*)
      echo "filter INPUT -i ${wan_if} -s ${peer_ip}/32 -p 115 -j ACCEPT -m comment --comment ${COMMENT}"
      ;;
  esac
  case ",${wire_mask}," in
    *",esp,"*|*",l2tpv3,"*)
      echo "filter OUTPUT -o ${wan_if} -d ${peer_ip}/32 -p icmp --icmp-type protocol-unreachable -j DROP -m comment --comment ${COMMENT}"
      ;;
  esac
  case ",${wire_mask}," in
    *",uni_rx_tcp,"*)
      echo "filter INPUT -i ${wan_if} -s ${peer_ip}/32 -p tcp --dport ${port} -j ACCEPT -m comment --comment ${COMMENT}"
      echo "filter OUTPUT -o ${wan_if} -d ${peer_ip}/32 -p tcp --sport ${port} --tcp-flags RST RST -j DROP -m comment --comment ${COMMENT}"
      ;;
  esac
}

if [ "$ACTION" = "prune" ]; then
  # prune <old settings> <current settings>: removes only rules the old
  # settings use and the current settings do not.
  if [ "$#" -eq 18 ]; then
    current="$(route_rules "${@:10:9}")"
    old_rules="$(route_rules "${@:1:9}")"
  elif [ "$#" -eq 16 ]; then
    current="$(route_rules "${@:9:8}")"
    old_rules="$(route_rules "${@:1:8}")"
  elif [ "$#" -eq 12 ]; then
    current="$(route_rules "${@:7:6}")"
    old_rules="$(route_rules "${@:1:6}")"
  else
    exit 2
  fi
  while IFS= read -r rule; do
    [ -n "$rule" ] || continue
    if ! grep -Fxq -e "$rule" <<<"$current"; then
      read -ra args <<<"$rule"
      del_rule "${args[@]}"
    fi
  done <<<"$old_rules"
  exit 0
fi

[ "$#" -ge 6 ] && [ "$#" -le 11 ] || exit 2
TUN_PEER="$2"
PEER_IP="$3"
WAN_IF="$5"
CONNECT_MODE="${7:-forward}"
SLOT="${9:-0}"
ROUTE_TABLE="${10:-}"
WIRE_MASK="${11:-faketcp}"
[ "$CONNECT_MODE" != "-" ] || CONNECT_MODE="forward"
[ "$SLOT" != "-" ] || SLOT="0"
[ "$ROUTE_TABLE" != "-" ] || ROUTE_TABLE=""
[ "$WIRE_MASK" != "-" ] || WIRE_MASK="faketcp"
POLICY_PREF=$((18000 + SLOT))

while IFS= read -r rule; do
  [ -n "$rule" ] || continue
  read -ra args <<<"$rule"
  del_rule "${args[@]}"
done < <(route_rules "$1" "$2" "$3" "$4" "$5" "$6" "$CONNECT_MODE" "${8:-$4}" "$WIRE_MASK")
purge_policy_rule "$POLICY_PREF" "$TUN_PEER"
if [ "$ACTION" = "up" ]; then
  case ",${WIRE_MASK}," in
    *",faketcp,"*)
      if [ "$CONNECT_MODE" = "reverse" ] || [ "$CONNECT_MODE" = "auto" ]; then
        if [ -n "$ROUTE_TABLE" ] && [ "$ROUTE_TABLE" != "main" ] && command -v ip >/dev/null 2>&1; then
          ip -4 rule add pref "$POLICY_PREF" from "${TUN_PEER}/32" to "${PEER_IP}/32" lookup "$ROUTE_TABLE"
          rp_path="/proc/sys/net/ipv4/conf/${WAN_IF}/rp_filter"
          if [ -w "$rp_path" ] && [ "$(cat "$rp_path" 2>/dev/null || true)" = "1" ]; then
            printf '2\n' >"$rp_path" 2>/dev/null || true
          fi
        fi
      fi
      ;;
  esac
  while IFS= read -r rule; do
    [ -n "$rule" ] || continue
    read -ra args <<<"$rule"
    iptables -w 5 -t "${args[0]}" -I "${args[1]}" 1 "${args[@]:2}"
  done < <(route_rules "$1" "$2" "$3" "$4" "$5" "$6" "$CONNECT_MODE" "${8:-$4}" "$WIRE_MASK")
fi
FWEOF

NEW_UNIT="${TMP_BACKUP}/unit.new"
cat >"$NEW_UNIT" <<EOF
[Unit]
Description=Amnezia WyTunnel Node Server (%i)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${ETC_DIR}/%i.env
RuntimeDirectory=amnezia-wytunnel
RuntimeDirectoryPreserve=yes
ExecStartPre=${FW_HELPER} up node %i \${TUN_NAME} \${TUN_PEER} \${BRIDGE_IP} \${TRANSPORT_PORT} \${WAN_IF} \${NODE_PRIMARY_IP} \${CONNECT_MODE} \${REVERSE_PORT} \${SLOT} \${ROUTE_TABLE} \${WIRE_MASK}
ExecStart=${WYTUNNEL_BIN} --remote \${LOCAL_IP}:\${LOCAL_UDP_PORT} --tun \${TUN_NAME} --tun-local \${TUN_LOCAL} --tun-peer \${TUN_PEER} --ipv4-only --metrics-listen ${RUN_DIR}/server-%i.sock \$EXTRA_ARGS
ExecStopPost=-${FW_HELPER} down node %i \${TUN_NAME} \${TUN_PEER} \${BRIDGE_IP} \${TRANSPORT_PORT} \${WAN_IF} \${NODE_PRIMARY_IP} \${CONNECT_MODE} \${REVERSE_PORT} \${SLOT} \${ROUTE_TABLE} \${WIRE_MASK}
ExecStopPost=-/bin/rm -f ${RUN_DIR}/server-%i.sock
Restart=always
RestartSec=2
LimitNOFILE=65536
MemoryMax=64M

[Install]
WantedBy=multi-user.target
EOF

NEW_ENV="${TMP_BACKUP}/env.new"
cat >"$NEW_ENV" <<EOF
ROUTE_ID=${ROUTE_ID}
BRIDGE_IP=${BRIDGE_IP}
NODE_PRIMARY_IP=${NODE_PRIMARY_IP}
TRANSPORT_PORT=${TRANSPORT_PORT}
CONNECT_MODE=${CONNECT_MODE}
REVERSE_PORT=${REVERSE_PORT}
SLOT=${SLOT}
ROUTE_TABLE=${ROUTE_TABLE}
WIRE_MASK=${WIRE_MASK}
LOCAL_IP=${LOCAL_IP}
LOCAL_UDP_PORT=${LOCAL_UDP_PORT}
TUN_NAME=${TUN_NAME}
TUN_LOCAL=${TUN_LOCAL}
TUN_PEER=${TUN_PEER}
WAN_IF=${WAN_IF}
EXTRA_ARGS=${EXTRA_ARGS}
EOF

CONFIG_CHANGED=0
if [ ! -f "$FW_HELPER" ] || ! cmp -s "$NEW_FW" "$FW_HELPER"; then
  atomic_write "$FW_HELPER" 0755 <"$NEW_FW"
  CONFIG_CHANGED=1
fi
if [ ! -f "$UNIT_FILE" ] || ! cmp -s "$NEW_UNIT" "$UNIT_FILE"; then
  atomic_write "$UNIT_FILE" 0644 <"$NEW_UNIT"
  CONFIG_CHANGED=1
fi
if [ ! -f "$ENV_FILE" ] || ! cmp -s "$NEW_ENV" "$ENV_FILE"; then
  atomic_write "$ENV_FILE" 0640 <"$NEW_ENV"
  CONFIG_CHANGED=1
fi

# Removes the firewall rules that only the settings in $1 use, not those in $2.
# systemd reads the env file again to stop a route, so after a settings change
# the stop uses the new settings and leaves the old rules behind.
prune_rules() {
  local file key value settings=()
  for file in "$1" "$2"; do
    for key in TUN_NAME TUN_PEER BRIDGE_IP TRANSPORT_PORT WAN_IF NODE_PRIMARY_IP; do
      value="$(sed -n "s/^${key}=//p" "$file" | tail -n 1)"
      # Incomplete settings cannot be compared safely, so keep every rule.
      [ -n "$value" ] || return 0
      settings+=("$value")
    done
    for key in CONNECT_MODE REVERSE_PORT WIRE_MASK; do
      value="$(sed -n "s/^${key}=//p" "$file" | tail -n 1)"
      settings+=("${value:--}")
    done
  done
  "$FW_HELPER" prune node "$ROUTE_ID" "${settings[@]}" ||
    echo "Warning: could not remove old firewall rules of WyTunnel route ${ROUTE_ID}" >&2
}

rollback_node_route() {
  echo "Error: WyTunnel node route ${ROUTE_ID} failed health verification; rolling back..." >&2
  if command -v ip >/dev/null 2>&1 && ip -4 rule show pref $((18000 + SLOT)) 2>/dev/null | grep -Fq "${TUN_PEER}"; then
    for _ in 1 2 3 4 5 6 7 8; do
      ip -4 rule del pref $((18000 + SLOT)) from "${TUN_PEER}/32" 2>/dev/null || break
    done
  fi
  if [ -f "$OLD_ENV_BAK" ]; then atomic_write "$ENV_FILE" 0640 <"$OLD_ENV_BAK" || true; fi
  if [ -f "$OLD_UNIT_BAK" ]; then atomic_write "$UNIT_FILE" 0644 <"$OLD_UNIT_BAK" || true; fi
  if [ "$BINARY_CHANGED" -eq 1 ] && [ -n "$PREV_BIN_TARGET" ] && [ -e "$PREV_BIN_TARGET" ]; then
    tmp_link="$(mktemp "$(dirname -- "$WYTUNNEL_BIN")/.wytunnel_server.link.XXXXXX")"
    if ln -sf "$PREV_BIN_TARGET" "$tmp_link"; then mv -Tf "$tmp_link" "$WYTUNNEL_BIN" || true; fi
  fi
  systemctl daemon-reload || true
  if [ -f "$OLD_ENV_BAK" ]; then
    systemctl restart "$SERVICE_NAME" || true
    prune_rules "$NEW_ENV" "$ENV_FILE"
  else
    systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
  fi
  for rid in ${MIGRATED_ENV_IDS[@]+"${MIGRATED_ENV_IDS[@]}"}; do
    if [ -f "${TMP_BACKUP}/sibling-${rid}.env" ]; then
      atomic_write "${ETC_DIR}/${rid}.env" 0640 <"${TMP_BACKUP}/sibling-${rid}.env" || true
    fi
  done
  for service in ${RESTARTED_SERVICES[@]+"${RESTARTED_SERVICES[@]}"}; do
    systemctl restart "$service" || true
  done
  rm -rf -- "$TMP_BACKUP"
  exit 1
}

# If transportPort/SLOT changed on an existing route, purge the previous slot's
# policy rule before restarting under the newly written env file.
if [ -f "$OLD_ENV_BAK" ] && command -v ip >/dev/null 2>&1; then
  OLD_SLOT="$(sed -n 's/^SLOT=//p' "$OLD_ENV_BAK" | head -n1 || true)"
  OLD_TUN_PEER="$(sed -n 's/^TUN_PEER=//p' "$OLD_ENV_BAK" | head -n1 || true)"
  if [[ "$OLD_SLOT" =~ ^[0-9]+$ ]] && is_ipv4 "$OLD_TUN_PEER"; then
    if [ "$OLD_SLOT" != "$SLOT" ] || [ "$OLD_TUN_PEER" != "$TUN_PEER" ]; then
      if ip -4 rule show pref $((18000 + OLD_SLOT)) 2>/dev/null | grep -Fq "${OLD_TUN_PEER}"; then
        for _ in 1 2 3 4 5 6 7 8; do
          ip -4 rule del pref $((18000 + OLD_SLOT)) from "${OLD_TUN_PEER}/32" 2>/dev/null || break
        done
      fi
    fi
  fi
fi

# Ensure inactive frpc for this route consumes zero RAM/CPU unless --keep-frpc was passed.
if [ "$DISABLE_FRPC" -eq 1 ]; then
  systemctl disable --now "amnezia-frpc@${ROUTE_ID}.service" 2>/dev/null || true
fi

if [ "$CONFIG_CHANGED" -eq 1 ] || [ "$BINARY_CHANGED" -eq 1 ] || ! systemctl is-active --quiet "$SERVICE_NAME" || ! runs_target_binary "$SERVICE_NAME"; then
  # set -e would exit on a failure here and skip the rollback.
  systemctl daemon-reload || rollback_node_route
  systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || systemctl enable "$SERVICE_NAME" || rollback_node_route
  systemctl restart "$SERVICE_NAME" || rollback_node_route
  route_healthy "$SERVICE_NAME" "$ROUTE_ID" || rollback_node_route
fi
update_other_routes || rollback_node_route
# Only now: until here a rollback may still need the old rules.
if [ -f "$OLD_ENV_BAK" ]; then
  prune_rules "$OLD_ENV_BAK" "$ENV_FILE"
fi
rm -rf -- "$TMP_BACKUP"

echo "WyTunnel node route ${ROUTE_ID} active on :${TRANSPORT_PORT}/tcp (bridge=${BRIDGE_IP} only) -> ${LOCAL_IP}:${LOCAL_UDP_PORT}."
