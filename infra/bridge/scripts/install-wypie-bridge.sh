#!/usr/bin/env bash
# Idempotent WyPie v1 bridge-side UDP relay installer and route manager.
#
# Installs versioned /opt/amnezia-wypie/<version>/wypie with atomic symlink swap
# at /usr/local/bin/wypie (mandatory SHA-256 verification). Supports private
# GitHub repository delivery via a 0600 host-local token file
# (--github-token-file /etc/amnezia-bridge/wypie/github.token) or pre-staged
# local binaries (--binary-dir <dir>). Never exposes tokens on CLI arguments.

set -euo pipefail

WYPIE_REPO="${WYPIE_REPO:-wyrtensi/wypie}"
WYPIE_VERSION="${WYPIE_VERSION:-v2.1.0}"
WYPIE_SHA256="${WYPIE_SHA256:-}"
WYPIE_BIN="${WYPIE_BIN:-/usr/local/bin/wypie}"
WYPIE_OPT_DIR="${WYPIE_OPT_DIR:-/opt/amnezia-wypie}"
ETC_DIR="${WYPIE_ETC_DIR:-/etc/amnezia-bridge/wypie}"
RUN_DIR="${WYPIE_RUN_DIR:-/run/amnezia-wypie}"
FW_HELPER="${WYPIE_FW_HELPER:-/usr/local/libexec/amnezia-wypie-bridge-fw.sh}"
SYSTEMD_DIR="${WYPIE_SYSTEMD_DIR:-/etc/systemd/system}"
TMPFILES_DIR="${WYPIE_TMPFILES_DIR:-/etc/tmpfiles.d}"
PROC_DIR="${WYPIE_PROC_DIR:-/proc}"
TOGGLE_FRPS_SCRIPT="${WYPIE_TOGGLE_FRPS:-$(cd "$(dirname "$0")" && pwd)/toggle-frps.sh}"
GITHUB_TOKEN_FILE="${WYPIE_GITHUB_TOKEN_FILE:-${ETC_DIR}/github.token}"

ROUTE_ID=""
NODE_IP=""
BRIDGE_IP=""
BIND_IP="0.0.0.0"
REMOTE_PORT=""
TRANSPORT_PORT=""
PSK_FILE=""
ENABLE_ESP="false"
ENABLE_TCP2="false"
TCP2_PORT_START=41100
TCP2_PORT_END=41131
CITADEL_SLOTS=4
WORKHORSE_SLOTS=16
DUTY_QUANTUM_BYTES=4194304
RATCHET_INTERVAL_SECS=600
ENABLE_CANARY="true"
CANARY_INTERVAL_MS=1000
GRANT_PPS=20000
CONNECT_MODE="forward"
REVERSE_PORT=""
PREFERRED_DIRECTION="forward"
AUTO_FAILOVER_DELAY=15
AUTO_FAILBACK="true"
AUTO_FAILBACK_PROBE=120
ENABLE_SYNAPSE="false"
L35_PROTOS=""
L35_PROTOS_FILTERED=""
ENABLE_ICMP_REPLY="false"
ENABLE_STUN_MORPH="false"
TLS_LISTEN=""
TLS_REMOTE=""
TLS_DECOY=""
TLS_SNI=""
QUIC_BIND=""
QUIC_REMOTE=""
QUIC_DECOY=""
ALT_TLS_LISTEN=""
ALT_TLS_REMOTE=""
SRTP_BIND=""
SRTP_REMOTE=""
SSH_LISTEN=""
SSH_REMOTE=""
SSH_DECOY=""
TCP2_MODE="stateful"
CDN_WS_LISTEN=""
CDN_WS_REMOTE=""
CDN_WS_HOST=""
CDN_WS_PATH=""
CDN_WS_TLS="false"
CDN_WS_SPKI_PIN=""
TURN_BIND=""
TURN_RELAY=""
TURN_CHANNEL=16385
IPV6_ANYIP_PREFIX=""
IPV6_ANYIP_PEER_PREFIX=""
IPV6_ANYIP_PEER_ADDR=""
IPV6_ANYIP_ZERO_HEADER="false"
CHIRAL_BIPARTITE_AF="false"
PQ_HYBRID="false"
TLS_PQ_CLIENT_HELLO="false"
TLS_STREAM_QUANTUM_BYTES=0
ADAPT_PROBE_SECS=30
MIRAGE_MODE="off"
MORPH_PROFILE="auto"
PARASITE_PROFILE="off"
FIREWALL_PEER_IPV6=""
FIREWALL_TURN_RELAY_IP=""
TLS_PORT=0
QUIC_PORT=0
TLS_DECOY_ACTIVE=0
QUIC_DECOY_ACTIVE=0
TLS_FAMILY="v4"
QUIC_FAMILY="v4"
PEER_IPV6="-"
ALT_TLS_PORT=0
ALT_TLS_FAMILY="v4"
SSH_PORT=0
SSH_FAMILY="v4"
SSH_DECOY_ACTIVE=0
SRTP_PORT=0
SRTP_FAMILY="v4"
CDN_WS_PORT=0
CDN_WS_FAMILY="v4"
TURN_PORT=0
TURN_FAMILY="v4"
TURN_RELAY_IP="-"
IPV6_ANYIP_PEER_SRC="-"
WAN_IF=""
BINARY_DIR=""
DOWNLOAD_URL=""
DOWNLOAD_TOKEN_FILE=""
VERSION_EXPLICIT=0
DOWNLOAD_ONLY=0
DISABLE_FRPS=0
REMOVE=0
DRY_RUN=0

TMP_WORK=""
TMP_BACKUP=""
cleanup() {
  if [ -n "$TMP_WORK" ] && [ -e "$TMP_WORK" ]; then
    rm -rf -- "$TMP_WORK"
  fi
  if [ -n "$TMP_BACKUP" ] && [ -e "$TMP_BACKUP" ]; then
    rm -rf -- "$TMP_BACKUP"
  fi
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: install-wypie-bridge.sh --route-id <uuid> [options]

Required (install/update):
  --route-id <uuid>               Route UUID
  --node-ip <ipv4>                Target VPN node primary IPv4
  --remote-port <port>            Public bridge UDP port
  --transport-port <port>         Node WyPie UDP listen port

Options:
  --bridge-ip <ipv4>              Bridge public IPv4 (pinned when assigned locally, 0.0.0.0 on 1:1 NAT)
  --psk-file <path>               Path to 0600 32-byte PSK file
  --enable-esp                    Enable RawEsp (IP protocol 50) carrier
  --enable-tcp2                   Enable Zero-TUN StatefulTcpV2 carrier
  --tcp2-port-start <port>        Start of StatefulTcpV2 port range (default: 41100)
  --tcp2-port-end <port>          End of StatefulTcpV2 port range (default: 41131)
  --citadel-slots <1..8>          Citadel Ember slots (default: 4)
  --workhorse-slots <1..24>       Workhorse Ember slots (default: 16)
  --duty-quantum-bytes <bytes>    Workhorse duty quantum bytes (default: 4194304)
  --ratchet-interval-secs <sec>   DH ratchet interval in seconds (0 disables; default: 600)
  --enable-canary                 Enable SiegeLock Canary probing (default)
  --no-canary                     Disable SiegeLock Canary probing
  --canary-interval-ms <ms>       Canary probe interval in ms (default: 1000)
  --grant-pps <pps>               Inbound rate ceiling in pps (default: 20000)
  --connect-mode <mode>           Initiation mode: forward|reverse|auto (default: forward)
  --reverse-port <port>           Bridge UDP listen port for reverse/auto (default: transport-port)
  --preferred-direction <dir>     Preferred auto direction: forward|reverse (default: forward)
  --auto-failover-delay <sec>     Auto failover delay in seconds, 5..300 (default: 15)
  --auto-failback                 Enable auto failback probing (default)
  --no-auto-failback              Disable auto failback probing
  --auto-failback-probe <sec>     Auto failback probe interval in seconds, 30..3600 (default: 120)
  --enable-synapse                Enable Chiral Rendezvous Protocol (64B Synapse handshake)
  --l35-protos <csv>              Comma-separated L3.5 protos (esp,gre,l2tpv3,mpls,sit,ipip,udplite,sctp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6)
  --enable-icmp-reply             Enable stateless ICMP Echo Reply carrier
  --enable-stun-morph             Enable RFC 5389 STUN Binding morphing
  --tls-listen <addr:port>        Passive TCP :443 listener for KernelTlsCarrier
  --tls-remote <addr:port>        Remote TCP :443 endpoint for KernelTlsCarrier
  --tls-decoy <addr:port>         Local HTTPS decoy backend for KernelTlsCarrier (TLS/Alt-TLS)
  --tls-sni <host>                SNI hostname for KernelTlsCarrier (TLS/Alt-TLS)
  --quic-bind <addr:port>         UDP :443 bind address for QuicShortHeaderCarrier
  --quic-remote <addr:port>       Remote UDP :443 endpoint for QuicShortHeaderCarrier
  --quic-decoy <addr:port>        Local UDP HTTP/3 decoy backend for QuicShortHeaderCarrier
  --alt-tls-listen <addr:port>    Non-443 TLS listener address (WyPie v2.1+)
  --alt-tls-remote <addr:port>    Non-443 TLS remote endpoint (WyPie v2.1+)
  --srtp-bind <addr:port>         SRTP UDP bind address (WyPie v2.1+)
  --srtp-remote <addr:port>       SRTP UDP remote endpoint (WyPie v2.1+)
  --ssh-listen <addr:port>        SSH carrier listener address (WyPie v2.1+)
  --ssh-remote <addr:port>        SSH carrier remote endpoint (WyPie v2.1+)
  --ssh-decoy <addr:port>         Local SSH decoy backend address (WyPie v2.1+)
  --tcp2-mode <mode>              TCP2 mode: stateful|phantom|half-chiral (default: stateful)
  --cdn-ws-listen <addr:port>     CDN WebSocket listener address (WyPie v2.1+)
  --cdn-ws-remote <addr:port>     CDN WebSocket remote endpoint (WyPie v2.1+)
  --cdn-ws-host <host>            CDN WebSocket Host/SNI hostname (WyPie v2.1+)
  --cdn-ws-path <path>            CDN WebSocket URL path starting with '/' (WyPie v2.1+)
  --cdn-ws-tls                    Enable TLS for CDN WebSocket dialer (requires --cdn-ws-spki-pin)
  --cdn-ws-spki-pin <pin>         SHA-256 SPKI pin (64-hex or 43-char base64 with optional '=', requires --cdn-ws-tls)
  --turn-bind <addr:port>         TURN carrier UDP bind address (WyPie v2.1+)
  --turn-relay <addr:port>        TURN relay endpoint address (WyPie v2.1+)
  --turn-channel <16384..32767>   TURN ChannelData channel number (default: 16385)
  --ipv6-anyip-prefix <cidr>      Local IPv6 AnyIP /48 or /64 prefix (WyPie v2.1+)
  --ipv6-anyip-peer-prefix <cidr> Peer IPv6 AnyIP /48 or /64 prefix (WyPie v2.1+)
  --ipv6-anyip-peer-addr <ipv6>   Peer plain IPv6 AnyIP address (WyPie v2.1+)
  --ipv6-anyip-zero-header        Enable IPv6 AnyIP zero-header mode (requires both prefixes)
  --chiral-bipartite-af           Enable chiral bipartite IPv4/IPv6 AF split (WyPie v2.1+)
  --pq-hybrid                     Enable post-quantum hybrid key exchange (WyPie v2.1+)
  --tls-pq-client-hello           Enable PQ ClientHello mimicry on TLS/Alt-TLS (WyPie v2.1+)
  --tls-stream-quantum-bytes <n>  TLS stream rotation quantum bytes (0 or 65536..134217728)
  --adapt-probe-secs <5..3600>    Adaptive carrier probe interval seconds (default: 30)
  --mirage-mode <mode>            Mirage decoy mode: off|citadel|full (default: off)
  --morph-profile <profile>       Morph profile: auto|uniform|srtp|quic|dns-edns0 (default: auto)
  --parasite-profile <profile>    Parasite profile: off|openssh-git|webrtc-720p|dot-853 (default: off)
  --firewall-peer-ipv6 <ipv6>     Peer plain IPv6 for listener firewall scoping (not passed to wypie)
  --firewall-turn-relay-ip <ip>   TURN relay plain IPv4/IPv6 for listener firewall scoping (not passed to wypie)
  --wan-if <iface>                Override detected outbound WAN interface
  --repo <owner/repo>             Private GitHub repository (default: wyrtensi/wypie)
  --version <tag>                 Release tag (default: v2.1.0)
  --sha256 <hex>                  Expected SHA-256 of release tarball
  --download-url <https://...>    Authenticated HTTPS URL to fetch release tarball (requires --sha256)
  --download-token-file <path>    0400/0600 file containing bearer token for --download-url
  --github-token-file <path>      0600 file containing read-only GitHub token for private releases
  --binary-dir <dir>              Install wypie from local directory
  --download-only                 Stage & verify wypie binary without touching units
  --disable-frps                  Stop & disable inactive amnezia-frps.service via toggle-frps.sh
  --remove                        Stop, disable, and clean up this route
  --dry-run                       Print planned actions without mutating host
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
    --node-ip) need_val "$@"; NODE_IP="$2"; shift 2 ;;
    --bridge-ip) need_val "$@"; BRIDGE_IP="$2"; shift 2 ;;
    --remote-port) need_val "$@"; REMOTE_PORT="$2"; shift 2 ;;
    --transport-port) need_val "$@"; TRANSPORT_PORT="$2"; shift 2 ;;
    --psk-file) need_val "$@"; PSK_FILE="$2"; shift 2 ;;
    --enable-esp) ENABLE_ESP="true"; shift ;;
    --enable-tcp2) ENABLE_TCP2="true"; shift ;;
    --tcp2-port-start) need_val "$@"; TCP2_PORT_START="$2"; shift 2 ;;
    --tcp2-port-end) need_val "$@"; TCP2_PORT_END="$2"; shift 2 ;;
    --citadel-slots) need_val "$@"; CITADEL_SLOTS="$2"; shift 2 ;;
    --workhorse-slots) need_val "$@"; WORKHORSE_SLOTS="$2"; shift 2 ;;
    --duty-quantum-bytes) need_val "$@"; DUTY_QUANTUM_BYTES="$2"; shift 2 ;;
    --ratchet-interval-secs) need_val "$@"; RATCHET_INTERVAL_SECS="$2"; shift 2 ;;
    --enable-canary) ENABLE_CANARY="true"; shift ;;
    --no-canary) ENABLE_CANARY="false"; shift ;;
    --canary-interval-ms) need_val "$@"; CANARY_INTERVAL_MS="$2"; shift 2 ;;
    --grant-pps) need_val "$@"; GRANT_PPS="$2"; shift 2 ;;
    --connect-mode) need_val "$@"; CONNECT_MODE="$2"; shift 2 ;;
    --reverse-port) need_val "$@"; REVERSE_PORT="$2"; shift 2 ;;
    --preferred-direction) need_val "$@"; PREFERRED_DIRECTION="$2"; shift 2 ;;
    --auto-failover-delay) need_val "$@"; AUTO_FAILOVER_DELAY="$2"; shift 2 ;;
    --auto-failback) AUTO_FAILBACK="true"; shift ;;
    --no-auto-failback) AUTO_FAILBACK="false"; shift ;;
    --auto-failback-probe) need_val "$@"; AUTO_FAILBACK_PROBE="$2"; shift 2 ;;
    --enable-synapse) ENABLE_SYNAPSE="true"; shift ;;
    --l35-protos) need_val "$@"; L35_PROTOS="$2"; shift 2 ;;
    --enable-icmp-reply) ENABLE_ICMP_REPLY="true"; shift ;;
    --enable-stun-morph) ENABLE_STUN_MORPH="true"; shift ;;
    --tls-listen) need_val "$@"; TLS_LISTEN="$2"; shift 2 ;;
    --tls-remote) need_val "$@"; TLS_REMOTE="$2"; shift 2 ;;
    --tls-decoy) need_val "$@"; TLS_DECOY="$2"; shift 2 ;;
    --tls-sni) need_val "$@"; TLS_SNI="$2"; shift 2 ;;
    --quic-bind) need_val "$@"; QUIC_BIND="$2"; shift 2 ;;
    --quic-remote) need_val "$@"; QUIC_REMOTE="$2"; shift 2 ;;
    --quic-decoy) need_val "$@"; QUIC_DECOY="$2"; shift 2 ;;
    --alt-tls-listen) need_val "$@"; ALT_TLS_LISTEN="$2"; shift 2 ;;
    --alt-tls-remote) need_val "$@"; ALT_TLS_REMOTE="$2"; shift 2 ;;
    --srtp-bind) need_val "$@"; SRTP_BIND="$2"; shift 2 ;;
    --srtp-remote) need_val "$@"; SRTP_REMOTE="$2"; shift 2 ;;
    --ssh-listen) need_val "$@"; SSH_LISTEN="$2"; shift 2 ;;
    --ssh-remote) need_val "$@"; SSH_REMOTE="$2"; shift 2 ;;
    --ssh-decoy) need_val "$@"; SSH_DECOY="$2"; shift 2 ;;
    --tcp2-mode) need_val "$@"; TCP2_MODE="$2"; shift 2 ;;
    --cdn-ws-listen) need_val "$@"; CDN_WS_LISTEN="$2"; shift 2 ;;
    --cdn-ws-remote) need_val "$@"; CDN_WS_REMOTE="$2"; shift 2 ;;
    --cdn-ws-host) need_val "$@"; CDN_WS_HOST="$2"; shift 2 ;;
    --cdn-ws-path) need_val "$@"; CDN_WS_PATH="$2"; shift 2 ;;
    --cdn-ws-tls) CDN_WS_TLS="true"; shift ;;
    --cdn-ws-spki-pin) need_val "$@"; CDN_WS_SPKI_PIN="$2"; shift 2 ;;
    --turn-bind) need_val "$@"; TURN_BIND="$2"; shift 2 ;;
    --turn-relay) need_val "$@"; TURN_RELAY="$2"; shift 2 ;;
    --turn-channel) need_val "$@"; TURN_CHANNEL="$2"; shift 2 ;;
    --ipv6-anyip-prefix) need_val "$@"; IPV6_ANYIP_PREFIX="$2"; shift 2 ;;
    --ipv6-anyip-peer-prefix) need_val "$@"; IPV6_ANYIP_PEER_PREFIX="$2"; shift 2 ;;
    --ipv6-anyip-peer-addr) need_val "$@"; IPV6_ANYIP_PEER_ADDR="$2"; shift 2 ;;
    --ipv6-anyip-zero-header) IPV6_ANYIP_ZERO_HEADER="true"; shift ;;
    --chiral-bipartite-af) CHIRAL_BIPARTITE_AF="true"; shift ;;
    --pq-hybrid) PQ_HYBRID="true"; shift ;;
    --tls-pq-client-hello) TLS_PQ_CLIENT_HELLO="true"; shift ;;
    --tls-stream-quantum-bytes) need_val "$@"; TLS_STREAM_QUANTUM_BYTES="$2"; shift 2 ;;
    --adapt-probe-secs) need_val "$@"; ADAPT_PROBE_SECS="$2"; shift 2 ;;
    --mirage-mode) need_val "$@"; MIRAGE_MODE="$2"; shift 2 ;;
    --morph-profile) need_val "$@"; MORPH_PROFILE="$2"; shift 2 ;;
    --parasite-profile) need_val "$@"; PARASITE_PROFILE="$2"; shift 2 ;;
    --firewall-peer-ipv6) need_val "$@"; FIREWALL_PEER_IPV6="$2"; shift 2 ;;
    --firewall-turn-relay-ip) need_val "$@"; FIREWALL_TURN_RELAY_IP="$2"; shift 2 ;;
    --wan-if) need_val "$@"; WAN_IF="$2"; shift 2 ;;
    --repo) need_val "$@"; WYPIE_REPO="$2"; shift 2 ;;
    --version) need_val "$@"; WYPIE_VERSION="$2"; VERSION_EXPLICIT=1; shift 2 ;;
    --sha256) need_val "$@"; WYPIE_SHA256="$2"; shift 2 ;;
    --download-url) need_val "$@"; DOWNLOAD_URL="$2"; shift 2 ;;
    --download-token-file) need_val "$@"; DOWNLOAD_TOKEN_FILE="$2"; shift 2 ;;
    --github-token-file) need_val "$@"; GITHUB_TOKEN_FILE="$2"; shift 2 ;;
    --binary-dir) need_val "$@"; BINARY_DIR="$2"; shift 2 ;;
    --download-only) DOWNLOAD_ONLY=1; shift ;;
    --disable-frps) DISABLE_FRPS=1; shift ;;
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
is_ipv6() {
  local ip="$1"
  [[ "$ip" == *:* ]] || return 1
  [[ "$ip" =~ ^[0-9A-Fa-f:]+$ ]] || return 1
  [[ "$ip" != *:::* ]] || return 1
  local without_first="${ip/::/}"
  [[ "$without_first" != *::* ]] || return 1
  if [[ "$ip" == :* ]] && [[ "$ip" != ::* ]]; then return 1; fi
  if [[ "$ip" == *: ]] && [[ "$ip" != *:: ]]; then return 1; fi
  local parts=() p count=0
  IFS=':' read -ra parts <<<"$ip"
  for p in "${parts[@]}"; do
    if [ -n "$p" ]; then
      [[ "$p" =~ ^[0-9A-Fa-f]{1,4}$ ]] || return 1
      count=$((count + 1))
    fi
  done
  if [[ "$ip" == *::* ]]; then
    [ "$count" -le 7 ]
  else
    [ "$count" -eq 8 ]
  fi
}
SNI_RE='^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$'
PATH_RE='^/[A-Za-z0-9._~:@+%,/-]{0,127}$'
SPKI_PIN_RE='^([0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43}=?)$'
is_ipv6_anyip_prefix() {
  local val="$1" addr plen
  [[ "$val" =~ ^([0-9A-Fa-f:]+)/(48|64)$ ]] || return 1
  addr="${BASH_REMATCH[1]}" plen="${BASH_REMATCH[2]}"
  is_ipv6 "$addr" && { [ "$plen" = "48" ] || [ "$plen" = "64" ]; }
}
is_socket_addr() {
  local val="$1" host port
  if [[ "$val" =~ ^\[([0-9A-Fa-f:]+)\]:([0-9]+)$ ]]; then
    host="${BASH_REMATCH[1]}" port="${BASH_REMATCH[2]}"
    is_ipv6 "$host" && is_port "$port"
    return $?
  elif [[ "$val" =~ ^([0-9.]+):([0-9]+)$ ]]; then
    host="${BASH_REMATCH[1]}" port="${BASH_REMATCH[2]}"
    is_ipv4 "$host" && is_port "$port"
    return $?
  fi
  return 1
}

if [[ ! "$WYPIE_REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
  echo "Error: --repo must be '<owner>/<repo>'" >&2
  exit 2
fi
if [[ ! "$WYPIE_VERSION" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Error: --version contains unsupported characters" >&2
  exit 2
fi
if [ -n "$WYPIE_SHA256" ] && [[ ! "$WYPIE_SHA256" =~ ^[0-9a-fA-F]{64}$ ]]; then
  echo "Error: --sha256 must be a 64-character hex digest" >&2
  exit 2
fi
if [ -n "$DOWNLOAD_URL" ]; then
  if [[ ! "$DOWNLOAD_URL" =~ ^https://[^[:space:]\"\'\<\>]+$ ]]; then
    echo "Error: --download-url must be a valid https:// URL" >&2
    exit 2
  fi
  if [[ ! "$WYPIE_SHA256" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "Error: --download-url requires a valid 64-character hex --sha256" >&2
    exit 2
  fi
fi

if [ "$DOWNLOAD_ONLY" -eq 0 ] && [[ ! "$ROUTE_ID" =~ $UUID_RE ]]; then
  echo "Error: --route-id must be a lowercase UUID" >&2
  exit 2
fi

if [ "$DOWNLOAD_ONLY" -eq 1 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] stage wypie version=${WYPIE_VERSION} repo=${WYPIE_REPO} source=${BINARY_DIR:-${DOWNLOAD_URL:-private-github}}"
    exit 0
  fi
elif [ "$REMOVE" -eq 1 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] systemctl disable --now amnezia-wypie-bridge@${ROUTE_ID}.service"
    echo "[dry-run] rm -f ${ETC_DIR}/${ROUTE_ID}.env ${ETC_DIR}/${ROUTE_ID}.psk ${RUN_DIR}/bridge-${ROUTE_ID}.sock ${RUN_DIR}/bridge-${ROUTE_ID}.meta.json"
    exit 0
  fi
  systemctl disable --now "amnezia-wypie-bridge@${ROUTE_ID}.service" 2>/dev/null || true
  rm -f "${ETC_DIR}/${ROUTE_ID}.env" "${ETC_DIR}/${ROUTE_ID}.psk" "${RUN_DIR}/bridge-${ROUTE_ID}.sock" "${RUN_DIR}/bridge-${ROUTE_ID}.meta.json"
  echo "Removed WyPie bridge route ${ROUTE_ID}."
  exit 0
else
  is_ipv4 "$NODE_IP" || { echo "Error: --node-ip must be a valid IPv4 address" >&2; exit 2; }
  if [ -n "$BRIDGE_IP" ]; then
    is_ipv4 "$BRIDGE_IP" || { echo "Error: --bridge-ip must be a valid IPv4 address" >&2; exit 2; }
  fi
  is_port "$REMOTE_PORT" || { echo "Error: --remote-port must be 1..65535" >&2; exit 2; }
  is_port "$TRANSPORT_PORT" || { echo "Error: --transport-port must be 1..65535" >&2; exit 2; }
  is_port "$TCP2_PORT_START" && is_port "$TCP2_PORT_END" && [ "$TCP2_PORT_START" -le 65500 ] && [ "$TCP2_PORT_START" -le "$TCP2_PORT_END" ] || {
    echo "Error: invalid TCP2 port range ${TCP2_PORT_START}:${TCP2_PORT_END} (start must be <= 65500 and <= end)" >&2
    exit 2
  }
  if ! [[ "$CITADEL_SLOTS" =~ ^[0-9]+$ ]] || [ "$CITADEL_SLOTS" -lt 1 ] || [ "$CITADEL_SLOTS" -gt 8 ]; then
    echo "Error: --citadel-slots must be 1..8" >&2; exit 2
  fi
  if ! [[ "$WORKHORSE_SLOTS" =~ ^[0-9]+$ ]] || [ "$WORKHORSE_SLOTS" -lt 1 ] || [ "$WORKHORSE_SLOTS" -gt 24 ]; then
    echo "Error: --workhorse-slots must be 1..24" >&2; exit 2
  fi
  if [ "$((CITADEL_SLOTS + WORKHORSE_SLOTS))" -gt 20 ]; then
    echo "Error: --citadel-slots + --workhorse-slots must be <= 20" >&2; exit 2
  fi
  if ! [[ "$DUTY_QUANTUM_BYTES" =~ ^[0-9]+$ ]] || [ "$DUTY_QUANTUM_BYTES" -lt 16384 ] || [ "$DUTY_QUANTUM_BYTES" -gt 67108864 ]; then
    echo "Error: --duty-quantum-bytes must be 16384..67108864" >&2; exit 2
  fi
  if ! [[ "$RATCHET_INTERVAL_SECS" =~ ^[0-9]+$ ]] || [ "$RATCHET_INTERVAL_SECS" -gt 86400 ]; then
    echo "Error: --ratchet-interval-secs must be 0..86400" >&2; exit 2
  fi
  if ! [[ "$CANARY_INTERVAL_MS" =~ ^[0-9]+$ ]] || [ "$CANARY_INTERVAL_MS" -lt 200 ] || [ "$CANARY_INTERVAL_MS" -gt 60000 ]; then
    echo "Error: --canary-interval-ms must be 200..60000" >&2; exit 2
  fi
  if ! [[ "$GRANT_PPS" =~ ^[0-9]+$ ]] || [ "$GRANT_PPS" -lt 100 ] || [ "$GRANT_PPS" -gt 655350 ]; then
    echo "Error: --grant-pps must be 100..655350" >&2; exit 2
  fi
  if [ "$CONNECT_MODE" != "forward" ] && [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
    echo "Error: --connect-mode must be forward, reverse, or auto" >&2; exit 2
  fi
  if [ "$PREFERRED_DIRECTION" != "forward" ] && [ "$PREFERRED_DIRECTION" != "reverse" ]; then
    echo "Error: --preferred-direction must be forward or reverse" >&2; exit 2
  fi
  if ! [[ "$AUTO_FAILOVER_DELAY" =~ ^[0-9]+$ ]] || [ "$AUTO_FAILOVER_DELAY" -lt 5 ] || [ "$AUTO_FAILOVER_DELAY" -gt 300 ]; then
    echo "Error: --auto-failover-delay must be 5..300" >&2; exit 2
  fi
  if ! [[ "$AUTO_FAILBACK_PROBE" =~ ^[0-9]+$ ]] || [ "$AUTO_FAILBACK_PROBE" -lt 30 ] || [ "$AUTO_FAILBACK_PROBE" -gt 3600 ]; then
    echo "Error: --auto-failback-probe must be 30..3600" >&2; exit 2
  fi
  if [ -n "$REVERSE_PORT" ]; then
    is_port "$REVERSE_PORT" || { echo "Error: --reverse-port must be 1..65535" >&2; exit 2; }
  else
    REVERSE_PORT="$TRANSPORT_PORT"
  fi
  if [ -n "$L35_PROTOS" ]; then
    L35_PROTOS_FILTERED=""
    _seen_l35=","
    IFS=',' read -ra _l35_items <<<"$L35_PROTOS"
    for _raw_p in "${_l35_items[@]}"; do
      _p="$(printf '%s' "$_raw_p" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
      [ -n "$_p" ] || continue
      case "$_p" in
        esp)
          ENABLE_ESP="true"
          ;;
        gre|l2tpv3|mpls|sit|ipip|udplite|sctp|ipcomp|rohc|wesp|dccp|ah|etherip|hip|shim6)
          if [[ "$_seen_l35" != *",${_p},"* ]]; then
            _seen_l35="${_seen_l35}${_p},"
            L35_PROTOS_FILTERED="${L35_PROTOS_FILTERED:+${L35_PROTOS_FILTERED},}${_p}"
          fi
          ;;
        *)
          echo "Error: invalid --l35-protos entry '${_raw_p}' (allowed: esp,gre,l2tpv3,mpls,sit,ipip,udplite,sctp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6)" >&2
          exit 2
          ;;
      esac
    done
  fi
  for _pair in \
    "tls-listen:${TLS_LISTEN}" "tls-remote:${TLS_REMOTE}" "tls-decoy:${TLS_DECOY}" \
    "quic-bind:${QUIC_BIND}" "quic-remote:${QUIC_REMOTE}" "quic-decoy:${QUIC_DECOY}" \
    "alt-tls-listen:${ALT_TLS_LISTEN}" "alt-tls-remote:${ALT_TLS_REMOTE}" \
    "srtp-bind:${SRTP_BIND}" "srtp-remote:${SRTP_REMOTE}" \
    "ssh-listen:${SSH_LISTEN}" "ssh-remote:${SSH_REMOTE}" "ssh-decoy:${SSH_DECOY}" \
    "cdn-ws-listen:${CDN_WS_LISTEN}" "cdn-ws-remote:${CDN_WS_REMOTE}" \
    "turn-bind:${TURN_BIND}" "turn-relay:${TURN_RELAY}"; do
    _name="${_pair%%:*}"
    _val="${_pair#*:}"
    if [ -n "$_val" ]; then
      is_socket_addr "$_val" || { echo "Error: --${_name} must be IPv4:PORT or [IPv6]:PORT" >&2; exit 2; }
    fi
  done
  if [ -n "$TLS_SNI" ]; then
    if [ "${#TLS_SNI}" -gt 253 ] || [[ ! "$TLS_SNI" =~ $SNI_RE ]]; then
      echo "Error: --tls-sni must be a valid DNS hostname" >&2
      exit 2
    fi
  fi
  if [ "$TCP2_MODE" != "stateful" ] && [ "$TCP2_MODE" != "phantom" ] && [ "$TCP2_MODE" != "half-chiral" ]; then
    echo "Error: --tcp2-mode must be stateful, phantom, or half-chiral" >&2
    exit 2
  fi
  if [ -n "$CDN_WS_HOST" ]; then
    if [ "${#CDN_WS_HOST}" -gt 253 ] || [[ ! "$CDN_WS_HOST" =~ $SNI_RE ]]; then
      echo "Error: --cdn-ws-host must be a valid DNS hostname" >&2
      exit 2
    fi
  fi
  if [ -n "$CDN_WS_PATH" ] && [[ ! "$CDN_WS_PATH" =~ $PATH_RE ]]; then
    echo "Error: --cdn-ws-path must start with '/' and contain valid URL path characters" >&2
    exit 2
  fi
  if [ -n "$CDN_WS_SPKI_PIN" ] && [[ ! "$CDN_WS_SPKI_PIN" =~ $SPKI_PIN_RE ]]; then
    echo "Error: --cdn-ws-spki-pin must be 64-char hex or 43-char base64 (optional '=') SHA-256 pin" >&2
    exit 2
  fi
  if [ "$CDN_WS_TLS" = "true" ] && [ -z "$CDN_WS_SPKI_PIN" ]; then
    echo "Error: --cdn-ws-tls requires --cdn-ws-spki-pin" >&2
    exit 2
  fi
  if [ -n "$CDN_WS_SPKI_PIN" ] && [ "$CDN_WS_TLS" != "true" ]; then
    echo "Error: --cdn-ws-spki-pin requires --cdn-ws-tls" >&2
    exit 2
  fi
  if ! [[ "$TURN_CHANNEL" =~ ^[0-9]+$ ]] || [ "$TURN_CHANNEL" -lt 16384 ] || [ "$TURN_CHANNEL" -gt 32767 ]; then
    echo "Error: --turn-channel must be 16384..32767" >&2
    exit 2
  fi
  if [ -n "$IPV6_ANYIP_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PREFIX"; then
    echo "Error: --ipv6-anyip-prefix must be a valid IPv6 /48 or /64 CIDR prefix" >&2
    exit 2
  fi
  if [ -n "$IPV6_ANYIP_PEER_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PEER_PREFIX"; then
    echo "Error: --ipv6-anyip-peer-prefix must be a valid IPv6 /48 or /64 CIDR prefix" >&2
    exit 2
  fi
  if [ -n "$IPV6_ANYIP_PEER_ADDR" ] && ! is_ipv6 "$IPV6_ANYIP_PEER_ADDR"; then
    echo "Error: --ipv6-anyip-peer-addr must be a valid plain IPv6 address" >&2
    exit 2
  fi
  if [ "$IPV6_ANYIP_ZERO_HEADER" = "true" ] && { [ -z "$IPV6_ANYIP_PREFIX" ] || [ -z "$IPV6_ANYIP_PEER_PREFIX" ]; }; then
    echo "Error: --ipv6-anyip-zero-header requires both --ipv6-anyip-prefix and --ipv6-anyip-peer-prefix" >&2
    exit 2
  fi
  if ! [[ "$TLS_STREAM_QUANTUM_BYTES" =~ ^[0-9]+$ ]] || { [ "$TLS_STREAM_QUANTUM_BYTES" -ne 0 ] && { [ "$TLS_STREAM_QUANTUM_BYTES" -lt 65536 ] || [ "$TLS_STREAM_QUANTUM_BYTES" -gt 134217728 ]; }; }; then
    echo "Error: --tls-stream-quantum-bytes must be 0 or 65536..134217728" >&2
    exit 2
  fi
  if ! [[ "$ADAPT_PROBE_SECS" =~ ^[0-9]+$ ]] || [ "$ADAPT_PROBE_SECS" -lt 5 ] || [ "$ADAPT_PROBE_SECS" -gt 3600 ]; then
    echo "Error: --adapt-probe-secs must be 5..3600" >&2
    exit 2
  fi
  if [ "$MIRAGE_MODE" != "off" ] && [ "$MIRAGE_MODE" != "citadel" ] && [ "$MIRAGE_MODE" != "full" ]; then
    echo "Error: --mirage-mode must be off, citadel, or full" >&2
    exit 2
  fi
  if [ "$MORPH_PROFILE" != "auto" ] && [ "$MORPH_PROFILE" != "uniform" ] && [ "$MORPH_PROFILE" != "srtp" ] && [ "$MORPH_PROFILE" != "quic" ] && [ "$MORPH_PROFILE" != "dns-edns0" ]; then
    echo "Error: --morph-profile must be auto, uniform, srtp, quic, or dns-edns0" >&2
    exit 2
  fi
  if [ "$PARASITE_PROFILE" != "off" ] && [ "$PARASITE_PROFILE" != "openssh-git" ] && [ "$PARASITE_PROFILE" != "webrtc-720p" ] && [ "$PARASITE_PROFILE" != "dot-853" ]; then
    echo "Error: --parasite-profile must be off, openssh-git, webrtc-720p, or dot-853" >&2
    exit 2
  fi
  if [ -n "$FIREWALL_PEER_IPV6" ] && ! is_ipv6 "$FIREWALL_PEER_IPV6"; then
    echo "Error: --firewall-peer-ipv6 must be a valid plain IPv6 address" >&2
    exit 2
  fi
  if [ -n "$FIREWALL_TURN_RELAY_IP" ] && ! is_ipv4 "$FIREWALL_TURN_RELAY_IP" && ! is_ipv6 "$FIREWALL_TURN_RELAY_IP"; then
    echo "Error: --firewall-turn-relay-ip must be a valid plain IPv4 or IPv6 address" >&2
    exit 2
  fi
  TLS_PORT=0
  TLS_FAMILY="v4"
  if [ -n "$TLS_LISTEN" ]; then
    TLS_PORT="${TLS_LISTEN##*:}"
    [[ "$TLS_LISTEN" == \[* ]] && TLS_FAMILY="v6"
  fi
  QUIC_PORT=0
  QUIC_FAMILY="v4"
  if [ -n "$QUIC_BIND" ]; then
    QUIC_PORT="${QUIC_BIND##*:}"
    [[ "$QUIC_BIND" == \[* ]] && QUIC_FAMILY="v6"
  fi
  TLS_DECOY_ACTIVE=0
  [ -n "$TLS_DECOY" ] && TLS_DECOY_ACTIVE=1
  QUIC_DECOY_ACTIVE=0
  [ -n "$QUIC_DECOY" ] && QUIC_DECOY_ACTIVE=1
  ALT_TLS_PORT=0
  ALT_TLS_FAMILY="v4"
  if [ -n "$ALT_TLS_LISTEN" ]; then
    ALT_TLS_PORT="${ALT_TLS_LISTEN##*:}"
    [[ "$ALT_TLS_LISTEN" == \[* ]] && ALT_TLS_FAMILY="v6"
  fi
  SSH_PORT=0
  SSH_FAMILY="v4"
  if [ -n "$SSH_LISTEN" ]; then
    SSH_PORT="${SSH_LISTEN##*:}"
    [[ "$SSH_LISTEN" == \[* ]] && SSH_FAMILY="v6"
  fi
  SSH_DECOY_ACTIVE=0
  [ -n "$SSH_DECOY" ] && SSH_DECOY_ACTIVE=1
  SRTP_PORT=0
  SRTP_FAMILY="v4"
  if [ -n "$SRTP_BIND" ]; then
    SRTP_PORT="${SRTP_BIND##*:}"
    [[ "$SRTP_BIND" == \[* ]] && SRTP_FAMILY="v6"
  fi
  CDN_WS_PORT=0
  CDN_WS_FAMILY="v4"
  if [ -n "$CDN_WS_LISTEN" ]; then
    if [[ "$CDN_WS_LISTEN" =~ ^\[([0-9A-Fa-f:]+)\]:([0-9]+)$ ]]; then
      case "${BASH_REMATCH[1]}" in
        ::1|0:0:0:0:0:0:0:1) ;;
        *)
          CDN_WS_PORT="${BASH_REMATCH[2]}"
          CDN_WS_FAMILY="v6"
          ;;
      esac
    elif [[ "$CDN_WS_LISTEN" =~ ^([0-9.]+):([0-9]+)$ ]]; then
      case "${BASH_REMATCH[1]}" in
        127.*) ;;
        *)
          CDN_WS_PORT="${BASH_REMATCH[2]}"
          CDN_WS_FAMILY="v4"
          ;;
      esac
    fi
  fi
  TURN_PORT=0
  TURN_FAMILY="v4"
  if [ -n "$TURN_BIND" ]; then
    TURN_PORT="${TURN_BIND##*:}"
    [[ "$TURN_BIND" == \[* ]] && TURN_FAMILY="v6"
  fi
  TURN_RELAY_IP="-"
  if [ -n "$FIREWALL_TURN_RELAY_IP" ]; then
    TURN_RELAY_IP="$FIREWALL_TURN_RELAY_IP"
  elif [[ "$TURN_RELAY" =~ ^\[([0-9A-Fa-f:]+)\]:([0-9]+)$ ]]; then
    TURN_RELAY_IP="${BASH_REMATCH[1]}"
  elif [[ "$TURN_RELAY" =~ ^([0-9.]+):([0-9]+)$ ]]; then
    TURN_RELAY_IP="${BASH_REMATCH[1]}"
  fi
  PEER_IPV6="-"
  if [ -n "$FIREWALL_PEER_IPV6" ]; then
    PEER_IPV6="$FIREWALL_PEER_IPV6"
  else
    for _rem in "$TLS_REMOTE" "$ALT_TLS_REMOTE" "$SSH_REMOTE" "$QUIC_REMOTE" "$SRTP_REMOTE" "$CDN_WS_REMOTE"; do
      if [[ "$_rem" =~ ^\[([0-9A-Fa-f:]+)\]:([0-9]+)$ ]]; then
        PEER_IPV6="${BASH_REMATCH[1]}"
        break
      fi
    done
    if [ "$PEER_IPV6" = "-" ] && [ -n "$IPV6_ANYIP_PEER_ADDR" ]; then
      PEER_IPV6="$IPV6_ANYIP_PEER_ADDR"
    elif [ "$PEER_IPV6" = "-" ] && [ -n "$IPV6_ANYIP_PEER_PREFIX" ]; then
      PEER_IPV6="$IPV6_ANYIP_PEER_PREFIX"
    fi
  fi
  IPV6_ANYIP_PEER_SRC="-"
  if [ -n "$IPV6_ANYIP_PREFIX" ] || [ -n "$IPV6_ANYIP_PEER_PREFIX" ] || [ -n "$IPV6_ANYIP_PEER_ADDR" ]; then
    if [ -n "$IPV6_ANYIP_PEER_PREFIX" ]; then
      IPV6_ANYIP_PEER_SRC="${IPV6_ANYIP_PEER_PREFIX}"
    elif [ -n "$IPV6_ANYIP_PEER_ADDR" ]; then
      IPV6_ANYIP_PEER_SRC="${IPV6_ANYIP_PEER_ADDR}/128"
    fi
  fi
  _need_ip6tables=0
  if { [ "$TLS_PORT" -gt 0 ] && [ "$TLS_FAMILY" = "v6" ]; } ||
    { [ "$QUIC_PORT" -gt 0 ] && [ "$QUIC_FAMILY" = "v6" ]; } ||
    { [ "$ALT_TLS_PORT" -gt 0 ] && [ "$ALT_TLS_FAMILY" = "v6" ]; } ||
    { [ "$SSH_PORT" -gt 0 ] && [ "$SSH_FAMILY" = "v6" ]; } ||
    { [ "$SRTP_PORT" -gt 0 ] && [ "$SRTP_FAMILY" = "v6" ]; } ||
    { [ "$CDN_WS_PORT" -gt 0 ] && [ "$CDN_WS_FAMILY" = "v6" ]; } ||
    { [ "$TURN_PORT" -gt 0 ] && [ "$TURN_FAMILY" = "v6" ]; } ||
    [ "$IPV6_ANYIP_PEER_SRC" != "-" ]; then
    _need_ip6tables=1
  fi
  if [ "$DRY_RUN" -eq 0 ] && [ "$_need_ip6tables" -eq 1 ]; then
    if ! command -v ip6tables >/dev/null 2>&1; then
      echo "Error: IPv6 carrier/AnyIP firewall rules require ip6tables, which is unavailable on this host" >&2
      exit 2
    fi
  fi
  if [ -z "$PSK_FILE" ]; then
    PSK_FILE="${ETC_DIR}/${ROUTE_ID}.psk"
  fi
  if [ "$DRY_RUN" -eq 0 ] && [ ! -r "$PSK_FILE" ]; then
    echo "Error: readable --psk-file is required (${PSK_FILE})" >&2
    exit 2
  fi
  BIND_IP="0.0.0.0"
  if [ -n "$BRIDGE_IP" ] && command -v ip >/dev/null 2>&1; then
    if [ -n "$(ip -4 -o addr show to "${BRIDGE_IP}/32" 2>/dev/null | awk 'NR==1 {sub(/@.*/, "", $2); print $2}' || true)" ]; then
      BIND_IP="$BRIDGE_IP"
    fi
  fi
  if [ -z "$WAN_IF" ] && [ "$BIND_IP" != "0.0.0.0" ] && command -v ip >/dev/null 2>&1; then
    WAN_IF="$(ip -4 route get "$NODE_IP" from "$BIND_IP" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)"
  fi
  if [ -z "$WAN_IF" ] && [ "$BIND_IP" != "0.0.0.0" ] && command -v ip >/dev/null 2>&1; then
    WAN_IF="$(ip -4 -o addr show to "${BIND_IP}/32" 2>/dev/null | awk 'NR==1 {sub(/@.*/, "", $2); print $2}' || true)"
  fi
  if [ -z "$WAN_IF" ] && command -v ip >/dev/null 2>&1; then
    WAN_IF="$(ip -4 route get "$NODE_IP" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)"
  fi
  if [ -z "$WAN_IF" ] && command -v ip >/dev/null 2>&1; then
    WAN_IF="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="dev") {print $(i+1); exit}}' || true)"
  fi
  WAN_IF="${WAN_IF:-eth0}"
  if [[ ! "$WAN_IF" =~ ^[A-Za-z0-9._:-]{1,32}$ ]]; then
    echo "Error: invalid WAN interface name '$WAN_IF'" >&2
    exit 2
  fi

  EXTRA_ARGS="--citadel-slots ${CITADEL_SLOTS} --workhorse-slots ${WORKHORSE_SLOTS} --duty-quantum-bytes ${DUTY_QUANTUM_BYTES} --ratchet-interval-secs ${RATCHET_INTERVAL_SECS} --grant-pps ${GRANT_PPS}"
  [ "$BIND_IP" != "0.0.0.0" ] && EXTRA_ARGS="${EXTRA_ARGS} --bind ${BIND_IP}:0"
  [ "$ENABLE_ESP" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --enable-esp"
  if [ "$ENABLE_TCP2" = "true" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --enable-tcp2 --tcp2-port-start ${TCP2_PORT_START} --tcp2-port-end ${TCP2_PORT_END}"
    [ "$TCP2_MODE" != "stateful" ] && EXTRA_ARGS="${EXTRA_ARGS} --tcp2-mode ${TCP2_MODE}"
  fi
  if [ "$ENABLE_CANARY" = "true" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --enable-canary --canary-interval-ms ${CANARY_INTERVAL_MS}"
  fi
  if [ "$CONNECT_MODE" != "forward" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --connect-mode ${CONNECT_MODE} --reverse-bind ${BIND_IP}:${REVERSE_PORT}"
    if [ "$CONNECT_MODE" = "auto" ]; then
      EXTRA_ARGS="${EXTRA_ARGS} --preferred-direction ${PREFERRED_DIRECTION} --auto-failover-delay-secs ${AUTO_FAILOVER_DELAY} --auto-failback-probe-secs ${AUTO_FAILBACK_PROBE}"
      [ "$AUTO_FAILBACK" = "false" ] && EXTRA_ARGS="${EXTRA_ARGS} --no-auto-failback"
    fi
  fi
  [ "$ENABLE_SYNAPSE" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --enable-synapse"
  [ -n "$L35_PROTOS_FILTERED" ] && EXTRA_ARGS="${EXTRA_ARGS} --l35-protos ${L35_PROTOS_FILTERED}"
  [ "$ENABLE_ICMP_REPLY" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --enable-icmp-reply"
  [ "$ENABLE_STUN_MORPH" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --enable-stun-morph"
  [ -n "$TLS_LISTEN" ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-listen ${TLS_LISTEN}"
  [ -n "$TLS_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-remote ${TLS_REMOTE}"
  [ -n "$ALT_TLS_LISTEN" ] && EXTRA_ARGS="${EXTRA_ARGS} --alt-tls-listen ${ALT_TLS_LISTEN}"
  [ -n "$ALT_TLS_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --alt-tls-remote ${ALT_TLS_REMOTE}"
  if [ -n "$TLS_LISTEN" ] || [ -n "$TLS_REMOTE" ] || [ -n "$ALT_TLS_LISTEN" ] || [ -n "$ALT_TLS_REMOTE" ]; then
    [ -n "$TLS_DECOY" ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-decoy ${TLS_DECOY}"
    [ -n "$TLS_SNI" ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-sni ${TLS_SNI}"
    [ "$TLS_PQ_CLIENT_HELLO" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-pq-client-hello"
    [ "$TLS_STREAM_QUANTUM_BYTES" -gt 0 ] && EXTRA_ARGS="${EXTRA_ARGS} --tls-stream-quantum-bytes ${TLS_STREAM_QUANTUM_BYTES}"
  fi
  [ -n "$QUIC_BIND" ] && EXTRA_ARGS="${EXTRA_ARGS} --quic-bind ${QUIC_BIND}"
  [ -n "$QUIC_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --quic-remote ${QUIC_REMOTE}"
  [ -n "$QUIC_DECOY" ] && EXTRA_ARGS="${EXTRA_ARGS} --quic-decoy ${QUIC_DECOY}"
  [ -n "$SRTP_BIND" ] && EXTRA_ARGS="${EXTRA_ARGS} --srtp-bind ${SRTP_BIND}"
  [ -n "$SRTP_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --srtp-remote ${SRTP_REMOTE}"
  [ -n "$SSH_LISTEN" ] && EXTRA_ARGS="${EXTRA_ARGS} --ssh-listen ${SSH_LISTEN}"
  [ -n "$SSH_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --ssh-remote ${SSH_REMOTE}"
  if [ -n "$SSH_LISTEN" ] || [ -n "$SSH_REMOTE" ]; then
    [ -n "$SSH_DECOY" ] && EXTRA_ARGS="${EXTRA_ARGS} --ssh-decoy ${SSH_DECOY}"
  fi
  [ -n "$CDN_WS_LISTEN" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-listen ${CDN_WS_LISTEN}"
  [ -n "$CDN_WS_REMOTE" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-remote ${CDN_WS_REMOTE}"
  if [ -n "$CDN_WS_LISTEN" ] || [ -n "$CDN_WS_REMOTE" ]; then
    [ -n "$CDN_WS_HOST" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-host ${CDN_WS_HOST}"
    [ -n "$CDN_WS_PATH" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-path ${CDN_WS_PATH}"
    [ "$CDN_WS_TLS" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-tls"
    [ "$CDN_WS_TLS" = "true" ] && [ -n "$CDN_WS_SPKI_PIN" ] && EXTRA_ARGS="${EXTRA_ARGS} --cdn-ws-spki-pin ${CDN_WS_SPKI_PIN}"
  fi
  [ -n "$TURN_BIND" ] && EXTRA_ARGS="${EXTRA_ARGS} --turn-bind ${TURN_BIND}"
  [ -n "$TURN_RELAY" ] && EXTRA_ARGS="${EXTRA_ARGS} --turn-relay ${TURN_RELAY}"
  if [ -n "$TURN_BIND" ] || [ -n "$TURN_RELAY" ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --turn-channel ${TURN_CHANNEL}"
  fi
  [ -n "$IPV6_ANYIP_PREFIX" ] && EXTRA_ARGS="${EXTRA_ARGS} --ipv6-anyip-prefix ${IPV6_ANYIP_PREFIX}"
  [ -n "$IPV6_ANYIP_PEER_PREFIX" ] && EXTRA_ARGS="${EXTRA_ARGS} --ipv6-anyip-peer-prefix ${IPV6_ANYIP_PEER_PREFIX}"
  [ -n "$IPV6_ANYIP_PEER_ADDR" ] && EXTRA_ARGS="${EXTRA_ARGS} --ipv6-anyip-peer-addr ${IPV6_ANYIP_PEER_ADDR}"
  [ "$IPV6_ANYIP_ZERO_HEADER" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --ipv6-anyip-zero-header"
  [ "$CHIRAL_BIPARTITE_AF" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --chiral-bipartite-af"
  [ "$PQ_HYBRID" = "true" ] && EXTRA_ARGS="${EXTRA_ARGS} --pq-hybrid"
  [ "$ADAPT_PROBE_SECS" -ne 30 ] && EXTRA_ARGS="${EXTRA_ARGS} --adapt-probe-secs ${ADAPT_PROBE_SECS}"
  [ "$MIRAGE_MODE" != "off" ] && EXTRA_ARGS="${EXTRA_ARGS} --mirage-mode ${MIRAGE_MODE}"
  [ "$MORPH_PROFILE" != "auto" ] && EXTRA_ARGS="${EXTRA_ARGS} --morph-profile ${MORPH_PROFILE}"
  [ "$PARASITE_PROFILE" != "off" ] && EXTRA_ARGS="${EXTRA_ARGS} --parasite-profile ${PARASITE_PROFILE}"
  # Compute PMTU-1500 safe inner MTU matching WyPie's startup guard (bridge full_l3_overhead=57).
  _l35_extra=0
  if [ -n "$L35_PROTOS_FILTERED" ]; then
    IFS=',' read -ra _mtu_protos <<<"$L35_PROTOS_FILTERED"
    for _mp in "${_mtu_protos[@]}"; do
      case "$_mp" in
        sit|hip) _e=40 ;;
        sctp) _e=31 ;;
        ipip) _e=20 ;;
        dccp|ah) _e=12 ;;
        udplite|wesp|shim6) _e=8 ;;
        gre|l2tpv3|mpls|ipcomp|rohc) _e=4 ;;
        etherip) _e=2 ;;
        *) _e=0 ;;
      esac
      [ "$_e" -gt "$_l35_extra" ] && _l35_extra="$_e"
    done
  fi
  _quic_extra=0
  if [ -n "$QUIC_BIND" ] || [ -n "$QUIC_REMOTE" ]; then _quic_extra=11; fi
  _turn_extra=0
  if [ -n "$TURN_BIND" ] || [ -n "$TURN_RELAY" ]; then _turn_extra=4; fi
  _extra_oh="$_l35_extra"
  [ "$_quic_extra" -gt "$_extra_oh" ] && _extra_oh="$_quic_extra"
  [ "$_turn_extra" -gt "$_extra_oh" ] && _extra_oh="$_turn_extra"
  _any_v6=0
  [ -n "$IPV6_ANYIP_PREFIX" ] && _any_v6=1
  if [ "$ENABLE_TCP2" = "true" ] && [ "$_any_v6" -eq 0 ]; then
    _outer_budget=1448
  elif [ "$_any_v6" -eq 1 ]; then
    _outer_budget=1452
  else
    _outer_budget=1472
  fi
  _max_safe_mtu=$((_outer_budget - _extra_oh - 57))
  if [ "$_max_safe_mtu" -lt 1380 ]; then
    EXTRA_ARGS="${EXTRA_ARGS} --mtu 1340"
  fi
  L35_ENV="${L35_PROTOS_FILTERED:--}"

  if [ "$DRY_RUN" -eq 1 ]; then
    cat <<EOF
[dry-run] WyPie bridge install plan
  route_id        = ${ROUTE_ID}
  listen_udp      = 0.0.0.0:${REMOTE_PORT}
  peer_exit       = ${NODE_IP}:${TRANSPORT_PORT}
  bind_ip         = ${BIND_IP}
  connect_mode    = ${CONNECT_MODE}
  reverse_bind    = $([ "$CONNECT_MODE" != "forward" ] && printf '%s:%s' "$BIND_IP" "$REVERSE_PORT" || printf 'disabled')
  wan_if          = ${WAN_IF}
  enable_esp      = ${ENABLE_ESP}
  enable_tcp2     = ${ENABLE_TCP2} (${TCP2_PORT_START}:${TCP2_PORT_END})
  tcp2_mode       = ${TCP2_MODE}
  enable_synapse  = ${ENABLE_SYNAPSE}
  l35_protos      = ${L35_PROTOS_FILTERED:-none}
  enable_icmp     = ${ENABLE_ICMP_REPLY}
  enable_stun     = ${ENABLE_STUN_MORPH}
  tls_carrier     = listen=${TLS_LISTEN:-none} remote=${TLS_REMOTE:-none} decoy=${TLS_DECOY:-none} sni=${TLS_SNI:-none}
  alt_tls_carrier = listen=${ALT_TLS_LISTEN:-none} remote=${ALT_TLS_REMOTE:-none}
  quic_carrier    = bind=${QUIC_BIND:-none} remote=${QUIC_REMOTE:-none} decoy=${QUIC_DECOY:-none}
  srtp_carrier    = bind=${SRTP_BIND:-none} remote=${SRTP_REMOTE:-none}
  ssh_carrier     = listen=${SSH_LISTEN:-none} remote=${SSH_REMOTE:-none} decoy=${SSH_DECOY:-none}
  cdn_ws_carrier  = listen=${CDN_WS_LISTEN:-none} remote=${CDN_WS_REMOTE:-none} host=${CDN_WS_HOST:-none} path=${CDN_WS_PATH:-none} tls=${CDN_WS_TLS}
  turn_carrier    = bind=${TURN_BIND:-none} relay=${TURN_RELAY:-none} channel=${TURN_CHANNEL}
  ipv6_anyip      = prefix=${IPV6_ANYIP_PREFIX:-none} peer_prefix=${IPV6_ANYIP_PEER_PREFIX:-none} peer_addr=${IPV6_ANYIP_PEER_ADDR:-none} peer_src=${IPV6_ANYIP_PEER_SRC} zero_header=${IPV6_ANYIP_ZERO_HEADER}
  firewall_scope  = peer_ipv6=${PEER_IPV6} turn_relay_ip=${TURN_RELAY_IP}
  v21_profiles    = mirage=${MIRAGE_MODE} morph=${MORPH_PROFILE} parasite=${PARASITE_PROFILE} pq=${PQ_HYBRID} chiral_af=${CHIRAL_BIPARTITE_AF} adapt_probe=${ADAPT_PROBE_SECS}s
  citadel_slots   = ${CITADEL_SLOTS}
  workhorse_slots = ${WORKHORSE_SLOTS}
  enable_canary   = ${ENABLE_CANARY} (${CANARY_INTERVAL_MS}ms)
  extra_args      = ${EXTRA_ARGS}
  version         = ${WYPIE_VERSION} (repo=${WYPIE_REPO}, private token file=${GITHUB_TOKEN_FILE})
  control_sock    = ${RUN_DIR}/bridge-${ROUTE_ID}.sock
  disable_frps    = ${DISABLE_FRPS}
EOF
    exit 0
  fi
fi

atomic_write() {
  local dest="$1" mode="$2" tmp
  tmp="$(mktemp "$(dirname -- "$dest")/.$(basename -- "$dest").XXXXXX")" || return 1
  if ! cat >"$tmp" || ! chmod "$mode" "$tmp" || ! mv -f "$tmp" "$dest"; then
    rm -f -- "$tmp"
    return 1
  fi
}

check_token_file_mode() {
  local path="$1" mode
  [ -r "$path" ] || return 1
  mode="$(stat -c '%a' "$path" 2>/dev/null || echo 777)"
  case "$mode" in
    400|600) return 0 ;;
    *)
      echo "Error: token file ${path} must have mode 0400 or 0600 (got ${mode})" >&2
      exit 1
      ;;
  esac
}

BINARY_CHANGED=0
PREV_BIN_TARGET=""
if [ -L "$WYPIE_BIN" ]; then
  PREV_BIN_TARGET="$(readlink -f -- "$WYPIE_BIN" || true)"
elif [ -e "$WYPIE_BIN" ]; then
  PREV_BIN_TARGET="$WYPIE_BIN"
fi
target_bin=""

install_binary() {
  local version_dir expected_sha actual_sha arch tarball tmp_bin release_json asset_id sums_id token header_file dl_rc
  local -a curl_args
  mkdir -p "$(dirname -- "$WYPIE_BIN")" "$WYPIE_OPT_DIR"

  # Priority 1: pre-staged /opt/amnezia-wypie/<ver>/wypie + .sha256 cache.
  version_dir="${WYPIE_OPT_DIR}/${WYPIE_VERSION}"
  target_bin="${version_dir}/wypie"
  if [ -x "$target_bin" ] && [ -f "${target_bin}.sha256" ]; then
    if [ -z "$WYPIE_SHA256" ] || [ "$(tr 'A-F' 'a-f' <"${target_bin}.sha256")" = "$(printf '%s' "$WYPIE_SHA256" | tr 'A-F' 'a-f')" ]; then
      return
    fi
  fi

  # Priority 2: local --binary-dir.
  if [ -n "$BINARY_DIR" ]; then
    [ -x "${BINARY_DIR}/wypie" ] || { echo "Error: missing executable ${BINARY_DIR}/wypie" >&2; exit 1; }
    if [ "$VERSION_EXPLICIT" -eq 1 ]; then
      version_dir="${WYPIE_OPT_DIR}/${WYPIE_VERSION}"
    else
      version_dir="${WYPIE_OPT_DIR}/local"
    fi
    mkdir -p "$version_dir"
    target_bin="${version_dir}/wypie"
    if [ ! -f "$target_bin" ] || ! cmp -s "${BINARY_DIR}/wypie" "$target_bin"; then
      tmp_bin="$(mktemp "${version_dir}/.wypie.XXXXXX")"
      install -m 0755 "${BINARY_DIR}/wypie" "$tmp_bin"
      mv -f "$tmp_bin" "$target_bin"
      BINARY_CHANGED=1
    fi
    actual_sha="$(sha256sum "$target_bin" | awk '{print tolower($1)}')"
    if [ -n "$WYPIE_SHA256" ]; then
      expected_sha="$(printf '%s' "$WYPIE_SHA256" | tr 'A-F' 'a-f')"
      if [ "$actual_sha" != "$expected_sha" ]; then
        rm -f -- "$target_bin"
        echo "Error: SHA-256 mismatch for local ${target_bin} (expected ${expected_sha}, got ${actual_sha})" >&2
        exit 1
      fi
    fi
    printf '%s\n' "$actual_sha" | atomic_write "${target_bin}.sha256" 0644
    return
  fi

  case "$(uname -m)" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
  esac

  tarball="wypie-linux-${arch}-musl.tar.gz"

  # Priority 3: panel-authenticated HTTPS --download-url (+ mandatory --sha256).
  if [ -n "$DOWNLOAD_URL" ]; then
    expected_sha="$(printf '%s' "$WYPIE_SHA256" | tr 'A-F' 'a-f')"
    TMP_WORK="$(mktemp -d)"
    curl_args=(
      --proto '=https' --tlsv1.2 --max-time 180 -fsSL
      -H "User-Agent: amnezia-shared-panel"
    )
    header_file=""
    if [ -n "$DOWNLOAD_TOKEN_FILE" ]; then
      if [ ! -f "$DOWNLOAD_TOKEN_FILE" ]; then
        echo "Error: download token file not found: ${DOWNLOAD_TOKEN_FILE}" >&2
        exit 1
      fi
      check_token_file_mode "$DOWNLOAD_TOKEN_FILE"
      token="$(tr -d '\r\n' <"$DOWNLOAD_TOKEN_FILE")"
      if [ -z "$token" ]; then
        echo "Error: token file ${DOWNLOAD_TOKEN_FILE} is empty" >&2
        exit 1
      fi
      header_file="${TMP_WORK}/auth.hdr"
      umask 077
      printf 'Authorization: Bearer %s\n' "$token" >"$header_file"
      umask 022
      curl_args+=(-H "@${header_file}")
    fi
    dl_rc=0
    curl "${curl_args[@]}" "$DOWNLOAD_URL" -o "${TMP_WORK}/${tarball}" || dl_rc=$?
    [ -n "$header_file" ] && rm -f -- "$header_file"
    if [ "$dl_rc" -ne 0 ]; then
      exit "$dl_rc"
    fi
    actual_sha="$(sha256sum "${TMP_WORK}/${tarball}" | awk '{print tolower($1)}')"
    if [ "$actual_sha" != "$expected_sha" ]; then
      echo "Error: SHA-256 mismatch for ${tarball} (expected ${expected_sha}, got ${actual_sha})" >&2
      exit 1
    fi
    tar -xzf "${TMP_WORK}/${tarball}" -C "$TMP_WORK" wypie
    mkdir -p "$version_dir"
    tmp_bin="$(mktemp "${version_dir}/.wypie.XXXXXX")"
    install -m 0755 "${TMP_WORK}/wypie" "$tmp_bin"
    mv -f "$tmp_bin" "$target_bin"
    printf '%s\n' "$expected_sha" | atomic_write "${target_bin}.sha256" 0644
    BINARY_CHANGED=1
    return
  fi

  # Priority 4: host-local GitHub token file.
  if [ ! -f "$GITHUB_TOKEN_FILE" ]; then
    echo "Error: private WyPie release requires --download-url, ${GITHUB_TOKEN_FILE} (mode 0600), or pre-staged binary (${target_bin} / --binary-dir)" >&2
    exit 1
  fi
  check_token_file_mode "$GITHUB_TOKEN_FILE"
  token="$(tr -d '\r\n' <"$GITHUB_TOKEN_FILE")"
  if [ -z "$token" ]; then
    echo "Error: token file ${GITHUB_TOKEN_FILE} is empty" >&2
    exit 1
  fi

  TMP_WORK="$(mktemp -d)"
  header_file="${TMP_WORK}/auth.hdr"
  umask 077
  printf 'Authorization: Bearer %s\n' "$token" >"$header_file"
  umask 022

  release_json="${TMP_WORK}/release.json"
  curl --proto '=https' --tlsv1.2 --max-time 60 -fsSL \
    -H "Accept: application/vnd.github+json" \
    -H "User-Agent: amnezia-shared-panel" \
    -H "@${header_file}" \
    "https://api.github.com/repos/${WYPIE_REPO}/releases/tags/${WYPIE_VERSION}" \
    -o "$release_json"

  asset_id="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(next((str(a["id"]) for a in d.get("assets",[]) if a.get("name")==sys.argv[2]), ""))' "$release_json" "$tarball")"
  sums_id="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(next((str(a["id"]) for a in d.get("assets",[]) if a.get("name")=="SHA256SUMS"), ""))' "$release_json")"
  if [ -z "$asset_id" ]; then
    echo "Error: release ${WYPIE_VERSION} missing asset ${tarball}" >&2
    exit 1
  fi

  curl --proto '=https' --tlsv1.2 --max-time 180 -fsSL \
    -H "Accept: application/octet-stream" \
    -H "User-Agent: amnezia-shared-panel" \
    -H "@${header_file}" \
    "https://api.github.com/repos/${WYPIE_REPO}/releases/assets/${asset_id}" \
    -o "${TMP_WORK}/${tarball}"

  if [ -n "$WYPIE_SHA256" ]; then
    expected_sha="$(printf '%s' "$WYPIE_SHA256" | tr 'A-F' 'a-f')"
  elif [ -n "$sums_id" ]; then
    curl --proto '=https' --tlsv1.2 --max-time 60 -fsSL \
      -H "Accept: application/octet-stream" \
      -H "User-Agent: amnezia-shared-panel" \
      -H "@${header_file}" \
      "https://api.github.com/repos/${WYPIE_REPO}/releases/assets/${sums_id}" \
      -o "${TMP_WORK}/SHA256SUMS"
    expected_sha="$(awk -v f="$tarball" '$2 == f || $2 == ("*" f) { print tolower($1); exit }' "${TMP_WORK}/SHA256SUMS")"
  else
    expected_sha=""
  fi
  rm -f -- "$header_file"

  if [[ ! "$expected_sha" =~ ^[0-9a-f]{64}$ ]]; then
    echo "Error: missing valid 64-hex SHA-256 checksum for ${tarball}; refusing unverified download" >&2
    exit 1
  fi
  actual_sha="$(sha256sum "${TMP_WORK}/${tarball}" | awk '{print tolower($1)}')"
  if [ "$actual_sha" != "$expected_sha" ]; then
    echo "Error: SHA-256 mismatch for ${tarball} (expected ${expected_sha}, got ${actual_sha})" >&2
    exit 1
  fi

  tar -xzf "${TMP_WORK}/${tarball}" -C "$TMP_WORK" wypie
  mkdir -p "$version_dir"
  tmp_bin="$(mktemp "${version_dir}/.wypie.XXXXXX")"
  install -m 0755 "${TMP_WORK}/wypie" "$tmp_bin"
  mv -f "$tmp_bin" "$target_bin"
  printf '%s\n' "$expected_sha" | atomic_write "${target_bin}.sha256" 0644
  BINARY_CHANGED=1
}

activate_binary() {
  local tmp_link saved
  if [ -f "$WYPIE_BIN" ] && [ ! -L "$WYPIE_BIN" ]; then
    saved="${WYPIE_OPT_DIR}/previous/$(basename -- "$WYPIE_BIN")"
    mkdir -p "$(dirname -- "$saved")"
    cp -pf -- "$WYPIE_BIN" "${saved}.new"
    mv -f -- "${saved}.new" "$saved"
    PREV_BIN_TARGET="$saved"
  fi
  if [ "$PREV_BIN_TARGET" != "$(readlink -f -- "$target_bin")" ]; then
    tmp_link="$(mktemp "$(dirname -- "$WYPIE_BIN")/.wypie.link.XXXXXX")"
    ln -sf "$target_bin" "$tmp_link"
    mv -Tf "$tmp_link" "$WYPIE_BIN"
    BINARY_CHANGED=1
  fi
}

runs_target_binary() {
  local pid
  pid="$(systemctl show -p MainPID --value "$1" 2>/dev/null || true)"
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  [ "$(readlink -- "${PROC_DIR}/${pid}/exe" 2>/dev/null)" = "$(readlink -f -- "$target_bin")" ]
}

route_healthy() {
  local service="$1" sock_path="${RUN_DIR}/bridge-$2.sock"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if systemctl is-active --quiet "$service" && [ -S "$sock_path" ]; then
      if curl -fsS --max-time 2 --unix-socket "$sock_path" http://localhost/status 2>/dev/null | grep -Fq '"role":"bridge"'; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}

install_binary
mkdir -p "$ETC_DIR" "$RUN_DIR" "$(dirname "$FW_HELPER")" "$SYSTEMD_DIR" "$TMPFILES_DIR"
chmod 0755 "$RUN_DIR"
printf 'd %s 0755 root root -\n' "$RUN_DIR" | atomic_write "${TMPFILES_DIR}/amnezia-wypie.conf" 0644

if [ "$DOWNLOAD_ONLY" -eq 1 ]; then
  echo "WyPie bridge binary ${WYPIE_VERSION} staged."
  exit 0
fi

activate_binary

SERVICE_NAME="amnezia-wypie-bridge@${ROUTE_ID}.service"
ENV_FILE="${ETC_DIR}/${ROUTE_ID}.env"
UNIT_FILE="${SYSTEMD_DIR}/amnezia-wypie-bridge@.service"

TMP_BACKUP="$(mktemp -d)"
OLD_ENV_BAK="${TMP_BACKUP}/env"
OLD_UNIT_BAK="${TMP_BACKUP}/unit"
[ -f "$ENV_FILE" ] && cp -f "$ENV_FILE" "$OLD_ENV_BAK" || true
[ -f "$UNIT_FILE" ] && cp -f "$UNIT_FILE" "$OLD_UNIT_BAK" || true

NEW_FW="${TMP_BACKUP}/fw.sh"
cat >"$NEW_FW" <<'FWEOF'
#!/usr/bin/env bash
set -euo pipefail
ACTION="${1:?up|down|meta|prune}"
if [ "$ACTION" = "meta" ]; then
  ROUTE_ID="${2:?}"
  RUN_DIR="${3:?}"
  REMOTE_PORT="${4:?}"
  TRANSPORT_PORT="${5:?}"
  mkdir -p "$RUN_DIR"
  tmp="$(mktemp "${RUN_DIR}/.bridge-${ROUTE_ID}.meta.json.XXXXXX")"
  printf '{"remotePort":%s,"transportPort":%s,"startedAt":"%s"}\n' \
    "$REMOTE_PORT" "$TRANSPORT_PORT" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "${RUN_DIR}/bridge-${ROUTE_ID}.meta.json"
  exit 0
fi
ROUTE_ID="${2:?}"
COMMENT="amnezia-wp-${ROUTE_ID}"
shift 2

del_rule() {
  local tool="$1" table="$2" chain="$3" n=0
  shift 3
  command -v "$tool" >/dev/null 2>&1 || return 0
  while [ "$n" -lt 16 ] && "$tool" -w 5 -t "$table" -D "$chain" "$@" 2>/dev/null; do
    n=$((n + 1))
  done
}

l35_proto_num() {
  case "$1" in
    gre) echo 47 ;;
    l2tpv3) echo 115 ;;
    mpls) echo 137 ;;
    sit) echo 41 ;;
    ipip) echo 4 ;;
    udplite) echo 136 ;;
    sctp) echo 132 ;;
    ipcomp) echo 108 ;;
    rohc) echo 142 ;;
    wesp) echo 141 ;;
    dccp) echo 33 ;;
    ah) echo 51 ;;
    etherip) echo 97 ;;
    hip) echo 139 ;;
    shim6) echo 140 ;;
    *) echo "" ;;
  esac
}

route_rules() {
  local node_ip="$1" wan_if="$2" enable_esp="$3" enable_tcp2="$4" tcp2_start="$5" tcp2_end="$6" connect_mode="${7:-forward}" reverse_port="${8:-0}" l35_protos="${9:--}" tls_port="${10:-0}" quic_port="${11:-0}" enable_icmp_reply="${12:-false}" tls_decoy_active="${13:-0}" quic_decoy_active="${14:-0}" tls_family="${15:-v4}" quic_family="${16:-v4}" peer_ipv6="${17:--}" alt_tls_port="${18:-0}" alt_tls_family="${19:-v4}" ssh_port="${20:-0}" ssh_family="${21:-v4}" ssh_decoy_active="${22:-0}" srtp_port="${23:-0}" srtp_family="${24:-v4}" cdn_ws_port="${25:-0}" cdn_ws_family="${26:-v4}" turn_port="${27:-0}" turn_family="${28:-v4}" turn_relay_ip="${29:--}" ipv6_anyip_peer_src="${30:--}"
  local need_proto_unreach=0 need_port_unreach=0 need_sctp_abort=0 p num _p6=""
  if [ -n "$peer_ipv6" ] && [ "$peer_ipv6" != "-" ]; then
    if [[ "$peer_ipv6" == */* ]]; then _p6="$peer_ipv6"; else _p6="${peer_ipv6}/128"; fi
  fi
  if [ "$connect_mode" != "forward" ] && [[ "$reverse_port" =~ ^[0-9]+$ ]] && [ "$reverse_port" -ge 1 ] && [ "$reverse_port" -le 65535 ]; then
    echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p udp --dport ${reverse_port} -j ACCEPT -m comment --comment ${COMMENT}"
  fi
  if [ "$enable_esp" = "true" ]; then
    echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p 50 -j ACCEPT -m comment --comment ${COMMENT}"
    need_proto_unreach=1
  fi
  if [ -n "$l35_protos" ] && [ "$l35_protos" != "-" ]; then
    IFS=',' read -ra _protos <<<"$l35_protos"
    for p in "${_protos[@]}"; do
      num="$(l35_proto_num "$p")"
      if [ -n "$num" ]; then
        echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p ${num} -j ACCEPT -m comment --comment ${COMMENT}"
        need_proto_unreach=1
        [ "$p" = "udplite" ] && need_port_unreach=1
        [ "$p" = "sctp" ] && need_sctp_abort=1
      fi
    done
  fi
  if [ "$need_proto_unreach" -eq 1 ]; then
    echo "iptables filter OUTPUT -o ${wan_if} -d ${node_ip}/32 -p icmp --icmp-type protocol-unreachable -j DROP -m comment --comment ${COMMENT}"
  fi
  if [ "$need_port_unreach" -eq 1 ]; then
    echo "iptables filter OUTPUT -o ${wan_if} -d ${node_ip}/32 -p icmp --icmp-type port-unreachable -j DROP -m comment --comment ${COMMENT}"
  fi
  if [ "$need_sctp_abort" -eq 1 ]; then
    echo "iptables filter OUTPUT -o ${wan_if} -d ${node_ip}/32 -p sctp -m sctp --chunk-types any ABORT -j DROP -m comment --comment ${COMMENT}"
  fi
  if [ "$enable_tcp2" = "true" ]; then
    echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p tcp --dport ${tcp2_start}:${tcp2_end} -j ACCEPT -m comment --comment ${COMMENT}"
    echo "iptables filter OUTPUT -o ${wan_if} -d ${node_ip}/32 -p tcp --sport ${tcp2_start}:${tcp2_end} --tcp-flags RST RST -j DROP -m comment --comment ${COMMENT}"
  fi
  if [[ "$tls_port" =~ ^[0-9]+$ ]] && [ "$tls_port" -ge 1 ] && [ "$tls_port" -le 65535 ]; then
    if [ "$tls_family" = "v6" ]; then
      if [ "$tls_decoy_active" = "1" ] || [ -z "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -p tcp --dport ${tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p tcp --dport ${tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    elif [ "$tls_decoy_active" = "1" ]; then
      echo "iptables filter INPUT -i ${wan_if} -p tcp --dport ${tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
    else
      echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p tcp --dport ${tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [[ "$quic_port" =~ ^[0-9]+$ ]] && [ "$quic_port" -ge 1 ] && [ "$quic_port" -le 65535 ]; then
    if [ "$quic_family" = "v6" ]; then
      if [ "$quic_decoy_active" = "1" ] || [ -z "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -p udp --dport ${quic_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p udp --dport ${quic_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    elif [ "$quic_decoy_active" = "1" ]; then
      echo "iptables filter INPUT -i ${wan_if} -p udp --dport ${quic_port} -j ACCEPT -m comment --comment ${COMMENT}"
    else
      echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p udp --dport ${quic_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [ "$enable_icmp_reply" = "true" ]; then
    echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p icmp --icmp-type echo-reply -j ACCEPT -m comment --comment ${COMMENT}"
  fi
  if [[ "$alt_tls_port" =~ ^[0-9]+$ ]] && [ "$alt_tls_port" -ge 1 ] && [ "$alt_tls_port" -le 65535 ]; then
    if [ "$alt_tls_family" = "v6" ]; then
      if [ "$tls_decoy_active" = "1" ] || [ -z "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -p tcp --dport ${alt_tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p tcp --dport ${alt_tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    elif [ "$tls_decoy_active" = "1" ]; then
      echo "iptables filter INPUT -i ${wan_if} -p tcp --dport ${alt_tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
    else
      echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p tcp --dport ${alt_tls_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [[ "$ssh_port" =~ ^[0-9]+$ ]] && [ "$ssh_port" -ge 1 ] && [ "$ssh_port" -le 65535 ]; then
    if [ "$ssh_family" = "v6" ]; then
      if [ "$ssh_decoy_active" = "1" ] || [ -z "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -p tcp --dport ${ssh_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p tcp --dport ${ssh_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    elif [ "$ssh_decoy_active" = "1" ]; then
      echo "iptables filter INPUT -i ${wan_if} -p tcp --dport ${ssh_port} -j ACCEPT -m comment --comment ${COMMENT}"
    else
      echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p tcp --dport ${ssh_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [[ "$srtp_port" =~ ^[0-9]+$ ]] && [ "$srtp_port" -ge 1 ] && [ "$srtp_port" -le 65535 ]; then
    if [ "$srtp_family" = "v6" ]; then
      if [ -z "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -p udp --dport ${srtp_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p udp --dport ${srtp_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    else
      echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p udp --dport ${srtp_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [[ "$cdn_ws_port" =~ ^[0-9]+$ ]] && [ "$cdn_ws_port" -ge 1 ] && [ "$cdn_ws_port" -le 65535 ]; then
    if [ "$cdn_ws_family" = "v6" ]; then
      echo "ip6tables filter INPUT -i ${wan_if} -p tcp --dport ${cdn_ws_port} -j ACCEPT -m comment --comment ${COMMENT}"
    else
      echo "iptables filter INPUT -i ${wan_if} -p tcp --dport ${cdn_ws_port} -j ACCEPT -m comment --comment ${COMMENT}"
    fi
  fi
  if [[ "$turn_port" =~ ^[0-9]+$ ]] && [ "$turn_port" -ge 1 ] && [ "$turn_port" -le 65535 ]; then
    if [ "$turn_family" = "v6" ]; then
      if [ -n "$turn_relay_ip" ] && [ "$turn_relay_ip" != "-" ] && [[ "$turn_relay_ip" == *:* ]]; then
        echo "ip6tables filter INPUT -i ${wan_if} -s ${turn_relay_ip}/128 -p udp --dport ${turn_port} -j ACCEPT -m comment --comment ${COMMENT}"
      elif [ -n "$_p6" ]; then
        echo "ip6tables filter INPUT -i ${wan_if} -s ${_p6} -p udp --dport ${turn_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "ip6tables filter INPUT -i ${wan_if} -p udp --dport ${turn_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    else
      if [ -n "$turn_relay_ip" ] && [ "$turn_relay_ip" != "-" ] && [[ "$turn_relay_ip" != *:* ]]; then
        echo "iptables filter INPUT -i ${wan_if} -s ${turn_relay_ip}/32 -p udp --dport ${turn_port} -j ACCEPT -m comment --comment ${COMMENT}"
      else
        echo "iptables filter INPUT -i ${wan_if} -s ${node_ip}/32 -p udp --dport ${turn_port} -j ACCEPT -m comment --comment ${COMMENT}"
      fi
    fi
  fi
  if [ -n "$ipv6_anyip_peer_src" ] && [ "$ipv6_anyip_peer_src" != "-" ]; then
    echo "ip6tables filter INPUT -i ${wan_if} -s ${ipv6_anyip_peer_src} -p udp -j ACCEPT -m comment --comment ${COMMENT}"
    if [ "$enable_esp" = "true" ]; then
      echo "ip6tables filter INPUT -i ${wan_if} -s ${ipv6_anyip_peer_src} -p 50 -j ACCEPT -m comment --comment ${COMMENT}"
    fi
    if [ -n "$l35_protos" ] && [ "$l35_protos" != "-" ]; then
      IFS=',' read -ra _v6_protos <<<"$l35_protos"
      for p in "${_v6_protos[@]}"; do
        case "$p" in
          gre|l2tpv3|mpls|udplite|sctp|ipcomp|hip|shim6|rohc)
            num="$(l35_proto_num "$p")"
            if [ -n "$num" ]; then
              echo "ip6tables filter INPUT -i ${wan_if} -s ${ipv6_anyip_peer_src} -p ${num} -j ACCEPT -m comment --comment ${COMMENT}"
            fi
            ;;
        esac
      done
    fi
  fi
}

if [ "$ACTION" = "prune" ]; then
  if [ "$#" -eq 16 ]; then
    old_rules="$(route_rules "${@:1:8}")"
    current="$(route_rules "${@:9:8}")"
  elif [ "$#" -eq 24 ]; then
    old_rules="$(route_rules "${@:1:12}")"
    current="$(route_rules "${@:13:12}")"
  elif [ "$#" -eq 34 ]; then
    old_rules="$(route_rules "${@:1:17}")"
    current="$(route_rules "${@:18:17}")"
  elif [ "$#" -eq 60 ]; then
    old_rules="$(route_rules "${@:1:30}")"
    current="$(route_rules "${@:31:30}")"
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

[ "$#" -eq 6 ] || [ "$#" -eq 8 ] || [ "$#" -eq 12 ] || [ "$#" -eq 17 ] || [ "$#" -eq 30 ] || exit 2
while IFS= read -r rule; do
  [ -n "$rule" ] || continue
  read -ra args <<<"$rule"
  del_rule "${args[@]}"
done < <(route_rules "$@")
if [ "$ACTION" = "up" ]; then
  while IFS= read -r rule; do
    [ -n "$rule" ] || continue
    read -ra args <<<"$rule"
    if ! command -v "${args[0]}" >/dev/null 2>&1; then
      echo "Error: ${args[0]} is required for WyPie route ${ROUTE_ID} firewall rules" >&2
      exit 1
    fi
    "${args[0]}" -w 5 -t "${args[1]}" -I "${args[2]}" 1 "${args[@]:3}"
  done < <(route_rules "$@")
fi
FWEOF

NEW_UNIT="${TMP_BACKUP}/unit.new"
cat >"$NEW_UNIT" <<EOF
[Unit]
Description=Amnezia WyPie Bridge Relay (%i)
After=network-online.target
Before=docker.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${ETC_DIR}/%i.env
RuntimeDirectory=amnezia-wypie
RuntimeDirectoryPreserve=yes
ExecStartPre=${FW_HELPER} up %i \${NODE_IP} \${WAN_IF} \${ENABLE_ESP} \${ENABLE_TCP2} \${TCP2_PORT_START} \${TCP2_PORT_END} \${CONNECT_MODE} \${REVERSE_PORT} \${L35_PROTOS} \${TLS_PORT} \${QUIC_PORT} \${ENABLE_ICMP_REPLY} \${TLS_DECOY_ACTIVE} \${QUIC_DECOY_ACTIVE} \${TLS_FAMILY} \${QUIC_FAMILY} \${PEER_IPV6} \${ALT_TLS_PORT} \${ALT_TLS_FAMILY} \${SSH_PORT} \${SSH_FAMILY} \${SSH_DECOY_ACTIVE} \${SRTP_PORT} \${SRTP_FAMILY} \${CDN_WS_PORT} \${CDN_WS_FAMILY} \${TURN_PORT} \${TURN_FAMILY} \${TURN_RELAY_IP} \${IPV6_ANYIP_PEER_SRC}
ExecStartPre=${FW_HELPER} meta %i ${RUN_DIR} \${REMOTE_PORT} \${TRANSPORT_PORT}
ExecStart=${WYPIE_BIN} --role bridge --udp-listen 0.0.0.0:\${REMOTE_PORT} --peer 1:exit=\${NODE_IP}:\${TRANSPORT_PORT} --psk-file \${PSK_FILE} --control-sock ${RUN_DIR}/bridge-%i.sock \$EXTRA_ARGS
ExecStopPost=-${FW_HELPER} down %i \${NODE_IP} \${WAN_IF} \${ENABLE_ESP} \${ENABLE_TCP2} \${TCP2_PORT_START} \${TCP2_PORT_END} \${CONNECT_MODE} \${REVERSE_PORT} \${L35_PROTOS} \${TLS_PORT} \${QUIC_PORT} \${ENABLE_ICMP_REPLY} \${TLS_DECOY_ACTIVE} \${QUIC_DECOY_ACTIVE} \${TLS_FAMILY} \${QUIC_FAMILY} \${PEER_IPV6} \${ALT_TLS_PORT} \${ALT_TLS_FAMILY} \${SSH_PORT} \${SSH_FAMILY} \${SSH_DECOY_ACTIVE} \${SRTP_PORT} \${SRTP_FAMILY} \${CDN_WS_PORT} \${CDN_WS_FAMILY} \${TURN_PORT} \${TURN_FAMILY} \${TURN_RELAY_IP} \${IPV6_ANYIP_PEER_SRC}
ExecStopPost=-/bin/rm -f ${RUN_DIR}/bridge-%i.sock ${RUN_DIR}/bridge-%i.meta.json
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
NODE_IP=${NODE_IP}
REMOTE_PORT=${REMOTE_PORT}
TRANSPORT_PORT=${TRANSPORT_PORT}
PSK_FILE=${PSK_FILE}
WAN_IF=${WAN_IF}
ENABLE_ESP=${ENABLE_ESP}
ENABLE_TCP2=${ENABLE_TCP2}
TCP2_PORT_START=${TCP2_PORT_START}
TCP2_PORT_END=${TCP2_PORT_END}
CONNECT_MODE=${CONNECT_MODE}
REVERSE_PORT=${REVERSE_PORT}
L35_PROTOS=${L35_ENV}
TLS_PORT=${TLS_PORT}
QUIC_PORT=${QUIC_PORT}
TLS_DECOY_ACTIVE=${TLS_DECOY_ACTIVE}
QUIC_DECOY_ACTIVE=${QUIC_DECOY_ACTIVE}
TLS_FAMILY=${TLS_FAMILY}
QUIC_FAMILY=${QUIC_FAMILY}
PEER_IPV6=${PEER_IPV6}
ENABLE_ICMP_REPLY=${ENABLE_ICMP_REPLY}
ALT_TLS_PORT=${ALT_TLS_PORT}
ALT_TLS_FAMILY=${ALT_TLS_FAMILY}
SSH_PORT=${SSH_PORT}
SSH_FAMILY=${SSH_FAMILY}
SSH_DECOY_ACTIVE=${SSH_DECOY_ACTIVE}
SRTP_PORT=${SRTP_PORT}
SRTP_FAMILY=${SRTP_FAMILY}
CDN_WS_PORT=${CDN_WS_PORT}
CDN_WS_FAMILY=${CDN_WS_FAMILY}
TURN_PORT=${TURN_PORT}
TURN_FAMILY=${TURN_FAMILY}
TURN_RELAY_IP=${TURN_RELAY_IP}
IPV6_ANYIP_PEER_SRC=${IPV6_ANYIP_PEER_SRC}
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

prune_rules() {
  local file key value settings=()
  for file in "$1" "$2"; do
    for key in NODE_IP WAN_IF ENABLE_ESP ENABLE_TCP2 TCP2_PORT_START TCP2_PORT_END; do
      value="$(sed -n "s/^${key}=//p" "$file" | tail -n 1)"
      [ -n "$value" ] || return 0
      settings+=("$value")
    done
    value="$(sed -n "s/^CONNECT_MODE=//p" "$file" | tail -n 1)"
    settings+=("${value:-forward}")
    value="$(sed -n "s/^REVERSE_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^L35_PROTOS=//p" "$file" | tail -n 1)"
    settings+=("${value:--}")
    value="$(sed -n "s/^TLS_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^QUIC_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^ENABLE_ICMP_REPLY=//p" "$file" | tail -n 1)"
    settings+=("${value:-false}")
    value="$(sed -n "s/^TLS_DECOY_ACTIVE=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^QUIC_DECOY_ACTIVE=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^TLS_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^QUIC_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^PEER_IPV6=//p" "$file" | tail -n 1)"
    settings+=("${value:--}")
    value="$(sed -n "s/^ALT_TLS_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^ALT_TLS_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^SSH_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^SSH_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^SSH_DECOY_ACTIVE=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^SRTP_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^SRTP_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^CDN_WS_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^CDN_WS_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^TURN_PORT=//p" "$file" | tail -n 1)"
    settings+=("${value:-0}")
    value="$(sed -n "s/^TURN_FAMILY=//p" "$file" | tail -n 1)"
    settings+=("${value:-v4}")
    value="$(sed -n "s/^TURN_RELAY_IP=//p" "$file" | tail -n 1)"
    settings+=("${value:--}")
    value="$(sed -n "s/^IPV6_ANYIP_PEER_SRC=//p" "$file" | tail -n 1)"
    settings+=("${value:--}")
  done
  "$FW_HELPER" prune "$ROUTE_ID" "${settings[@]}" || true
}

rollback_bridge_route() {
  echo "Error: WyPie route ${ROUTE_ID} failed health verification; rolling back..." >&2
  [ -f "$OLD_ENV_BAK" ] && atomic_write "$ENV_FILE" 0640 <"$OLD_ENV_BAK" || true
  [ -f "$OLD_UNIT_BAK" ] && atomic_write "$UNIT_FILE" 0644 <"$OLD_UNIT_BAK" || true
  if [ "$BINARY_CHANGED" -eq 1 ] && [ -n "$PREV_BIN_TARGET" ] && [ -e "$PREV_BIN_TARGET" ]; then
    tmp_link="$(mktemp "$(dirname -- "$WYPIE_BIN")/.wypie.link.XXXXXX")"
    if ln -sf "$PREV_BIN_TARGET" "$tmp_link"; then mv -Tf "$tmp_link" "$WYPIE_BIN" || true; fi
  fi
  systemctl daemon-reload || true
  if [ -f "$OLD_ENV_BAK" ]; then
    systemctl restart "$SERVICE_NAME" || true
    prune_rules "$NEW_ENV" "$ENV_FILE"
  else
    systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
  fi
  rm -rf -- "$TMP_BACKUP"
  exit 1
}

if [ "$CONFIG_CHANGED" -eq 1 ] || [ "$BINARY_CHANGED" -eq 1 ] || ! systemctl is-active --quiet "$SERVICE_NAME" || ! runs_target_binary "$SERVICE_NAME"; then
  if command -v ss >/dev/null 2>&1; then
    for _ in $(seq 1 25); do
      holders="$(ss -Hulnp "sport = :${REMOTE_PORT}" 2>/dev/null || true)"
      if [ -z "$holders" ] || printf '%s' "$holders" | grep -Fq 'wypie'; then
        break
      fi
      sleep 0.2
    done
  fi
  systemctl daemon-reload || rollback_bridge_route
  systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || systemctl enable "$SERVICE_NAME" || rollback_bridge_route
  systemctl restart "$SERVICE_NAME" || rollback_bridge_route
  route_healthy "$SERVICE_NAME" "$ROUTE_ID" || rollback_bridge_route
fi

if [ -f "$OLD_ENV_BAK" ]; then
  prune_rules "$OLD_ENV_BAK" "$ENV_FILE"
fi
rm -rf -- "$TMP_BACKUP"

if [ "$DISABLE_FRPS" -eq 1 ]; then
  if [ -x "$TOGGLE_FRPS_SCRIPT" ] || [ -f "$TOGGLE_FRPS_SCRIPT" ]; then
    bash "$TOGGLE_FRPS_SCRIPT" --disable
  else
    systemctl disable --now amnezia-frps.service 2>/dev/null || true
  fi
fi

echo "WyPie bridge route ${ROUTE_ID} active on 0.0.0.0:${REMOTE_PORT}/udp -> ${NODE_IP}:${TRANSPORT_PORT}/udp."
