#!/usr/bin/env bash
# Host-side worker for panel-initiated node bridge-route transport operations
# (WyTunnel server lifecycle + frpc cutover). Mirror of capacity-apply.sh.
set -uo pipefail

NODE_DIR="${AMNEZIA_NODE_DIR:-/opt/amnezia-node}"
SPOOL_DIR="${NODE_TRANSPORT_SPOOL_DIR:-/var/lib/amnezia-node/transport}"
LOCK_DIR="${NODE_TRANSPORT_LOCK_DIR:-/run/amnezia-node-transport}"
RESULT_STAGING_DIR="${NODE_TRANSPORT_STAGING_DIR:-$(dirname -- "$SPOOL_DIR")}"
REQUEST="${SPOOL_DIR}/request.json"
RESULT="${SPOOL_DIR}/result.json"
LOG_PUBLIC="${SPOOL_DIR}/apply.log"

UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
SNI_RE='^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$'
PATH_RE='^/[A-Za-z0-9._~:@+%,/-]{0,127}$'
PSK_RE='^([0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43,44}={0,2})$'
SPKI_PIN_RE='^([0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43}=?)$'
WYTUNNEL_ETC_DIR="${WYTUNNEL_ETC_DIR:-/etc/amnezia-node/wytunnel}"
WYPIE_ETC_DIR="${WYPIE_ETC_DIR:-/etc/amnezia-node/wypie}"

ID="unknown"
ACTION="unknown"

LOG="$(mktemp)"
TOK_TMP=""
cleanup() {
  rm -f -- "$LOG"
  if [ -n "$TOK_TMP" ] && [ -e "$TOK_TMP" ]; then
    rm -f -- "$TOK_TMP"
  fi
}
trap cleanup EXIT

log() { printf '%s\n' "$*" >>"$LOG"; }

publish() {
  local src="$1" dest="$2" tmp
  [ "$(stat -c %d "$RESULT_STAGING_DIR")" = "$(stat -c %d "$SPOOL_DIR")" ] || return 1
  tmp="$(mktemp "${RESULT_STAGING_DIR}/publish.XXXXXX")" || return 1
  cat "$src" >"$tmp" || { rm -f "$tmp"; return 1; }
  chmod 0644 "$tmp" || { rm -f "$tmp"; return 1; }
  mv -f "$tmp" "$dest" || { rm -f "$tmp"; return 1; }
}

write_result() {
  local ok="$1" msg="$2" ts tmp
  ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  msg="${msg//\\/\\\\}"
  msg="${msg//\"/\\\"}"
  msg="${msg//$'\n'/ }"
  msg="${msg//$'\r'/ }"
  if [ "$(stat -c %d "$RESULT_STAGING_DIR")" != "$(stat -c %d "$SPOOL_DIR")" ]; then
    echo "transport-apply: $RESULT_STAGING_DIR and $SPOOL_DIR are on different filesystems; result not written" >&2
    return 1
  fi
  tmp="$(mktemp "${RESULT_STAGING_DIR}/result.XXXXXX")" || return 1
  printf '{"id":"%s","action":"%s","finishedAt":"%s","ok":%s,"message":"%s"}\n' \
    "$ID" "$ACTION" "$ts" "$ok" "${msg:0:450}" >"$tmp" || { rm -f "$tmp"; return 1; }
  chmod 0644 "$tmp" || { rm -f "$tmp"; return 1; }
  mv -f "$tmp" "$RESULT" || { rm -f "$tmp"; return 1; }
  publish "$LOG" "$LOG_PUBLIC" || true
}

fail_out() {
  log "ERROR: $1"
  write_result false "$1"
  exit 1
}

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

is_ipv6_anyip_prefix() {
  local val="$1" addr prefix_len
  [[ "$val" == */* ]] || return 1
  addr="${val%/*}"
  prefix_len="${val#*/}"
  [[ "$addr" != */* ]] || return 1
  if [ "$prefix_len" != "48" ] && [ "$prefix_len" != "64" ]; then
    return 1
  fi
  is_ipv6 "$addr"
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

validate_l35_protos() {
  local csv="$1" raw_p p seen="," count=0
  [ -n "$csv" ] || return 0
  IFS=',' read -ra _items <<<"$csv"
  for raw_p in "${_items[@]}"; do
    p="$(printf '%s' "$raw_p" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
    [ -n "$p" ] || continue
    case "$p" in
      esp|gre|l2tpv3|mpls|sit|ipip|udplite|sctp|ipcomp|rohc|wesp|dccp|ah|etherip|hip|shim6) ;;
      *) return 1 ;;
    esac
    if [[ "$seen" == *",${p},"* ]]; then
      return 1
    fi
    seen="${seen}${p},"
    count=$((count + 1))
    [ "$count" -le 16 ] || return 1
  done
  return 0
}

[ -e "$REQUEST" ] || exit 0

mkdir -p "$LOCK_DIR"
chmod 0700 "$LOCK_DIR"
exec 9<"$LOCK_DIR"
if ! flock -n 9; then
  echo "transport-apply: another run holds the lock; skipping"
  exit 0
fi

if ! exec 8<"$REQUEST"; then
  exit 0
fi
EXPECTED="$(readlink -f -- "$SPOOL_DIR")/request.json"
OPENED="$(readlink -- "/proc/$$/fd/8")"
if [ "$OPENED" != "$EXPECTED" ] || [ ! -f "/proc/$$/fd/8" ]; then
  echo "transport-apply: request file is not a regular spool file - refusing" >&2
  exec 8<&-
  rm -f "$REQUEST"
  write_result false "request file is not a regular spool file"
  exit 1
fi
BODY="$(head -c 8192 <&8)"
exec 8<&-
rm -f "$REQUEST"

json_string() {
  printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n1
}
json_number() {
  printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\1/p" | head -n1
}
json_bool() {
  printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\(true\|false\).*/\1/p" | head -n1
}
json_str_array() {
  printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p" | head -n1 | tr -d '"[:space:]'
}

RAW_ID="$(json_string id)"
[ -n "$RAW_ID" ] && ID="$RAW_ID"
RAW_ACTION="$(json_string action)"
[ -n "$RAW_ACTION" ] && ACTION="$RAW_ACTION"
ROUTE_ID="$(json_string routeId)"

if [[ ! "$ROUTE_ID" =~ $UUID_RE ]]; then
  fail_out "routeId must be a lowercase UUID"
fi

log "transport-apply ${ID}: action=${ACTION} routeId=${ROUTE_ID}"

case "$ACTION" in
  download_wytunnel)
    [ -f "${NODE_DIR}/scripts/install-wytunnel-node.sh" ] || fail_out "missing scripts/install-wytunnel-node.sh"
    VERSION="$(json_string version)"
    REPO="$(json_string repo)"
    if [[ ! "$VERSION" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]]; then
      fail_out "invalid WyTunnel version"
    fi
    if [ -n "$REPO" ] && [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
      fail_out "invalid WyTunnel repo"
    fi
    cmd=(bash "${NODE_DIR}/scripts/install-wytunnel-node.sh" --download-only --version "$VERSION")
    [ -n "$REPO" ] && cmd+=(--repo "$REPO")
    if ! "${cmd[@]}" >>"$LOG" 2>&1; then
      tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
      fail_out "${tail_msg:-install-wytunnel-node.sh --download-only failed}"
    fi
    write_result true "WyTunnel node server ${VERSION} downloaded"
    ;;

  stage_wytunnel)
    [ -f "${NODE_DIR}/scripts/install-wytunnel-node.sh" ] || fail_out "missing scripts/install-wytunnel-node.sh"
    BRIDGE_IP="$(json_string bridgeIp)"
    NODE_PRIMARY_IP="$(json_string nodePrimaryIp)"
    REMOTE_PORT="$(json_number remotePort)"
    TRANSPORT_PORT="$(json_number transportPort)"
    UDP_POOL_START="$(json_number udpPoolStart)"
    POOL_MODE="$(json_bool poolMode)"
    CONNECT_MODE="$(json_string connectMode)"
    REVERSE_PORT="$(json_number reverseTransportPort)"
    POOL_SIZE="$(json_number poolSize)"
    ROTATE_INTERVAL="$(json_number poolRotateIntervalSec)"
    ROTATE_DRAIN="$(json_number poolRotateDrainSec)"
    AUTO_PREFERRED="$(json_string autoPreferredDirection)"
    AUTO_FAILOVER_DELAY="$(json_number autoFailoverDelaySec)"
    AUTO_FAILBACK="$(json_bool autoFailback)"
    AUTO_FAILBACK_PROBE="$(json_number autoFailbackProbeSec)"
    TX_TRANSPORT="$(json_string txTransport)"
    RX_TRANSPORT="$(json_string rxTransport)"
    FALLBACK_TX="$(json_str_array fallbackTxTransports)"
    FALLBACK_RX="$(json_str_array fallbackRxTransports)"
    FALLBACK_DELAY="$(json_number fallbackDelaySec)"
    FALLBACK_FAILBACK="$(json_bool fallbackFailback)"
    FALLBACK_PROBE="$(json_number fallbackProbeSec)"
    CIPHER="$(json_string cipher)"
    PSK="$(json_string psk)"
    KEEPALIVE="$(json_number keepaliveSec)"
    HANDSHAKE_MODE="$(json_string handshakeMode)"
    HANDSHAKE_SNI="$(json_string handshakeSni)"
    HANDSHAKE_PATH="$(json_string handshakePath)"
    HANDSHAKE_DATA="$(json_string handshakePacketData)"
    EBPF_ENABLED="$(json_bool ebpfEnabled)"
    VERSION="$(json_string version)"
    REPO="$(json_string repo)"
    FEC_SPEC="$(printf '%s' "$BODY" | sed -n 's/.*"fec"[[:space:]]*:[[:space:]]*{[^}]*"k"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\)[^}]*"m"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\1:\2/p' | head -n1)"
    if [ -z "$FEC_SPEC" ]; then
      FEC_SPEC="$(printf '%s' "$BODY" | sed -n 's/.*"fec"[[:space:]]*:[[:space:]]*{[^}]*"m"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\)[^}]*"k"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\2:\1/p' | head -n1)"
    fi

    is_ipv4 "$BRIDGE_IP" || fail_out "invalid bridgeIp"
    if [ -n "$NODE_PRIMARY_IP" ]; then
      is_ipv4 "$NODE_PRIMARY_IP" || fail_out "invalid nodePrimaryIp"
    fi
    is_port "$REMOTE_PORT" || fail_out "invalid remotePort"
    is_port "$TRANSPORT_PORT" || fail_out "invalid transportPort"
    is_port "$UDP_POOL_START" || fail_out "invalid udpPoolStart"
    [[ "$KEEPALIVE" =~ ^[0-9]+$ ]] || fail_out "invalid keepaliveSec"
    if [ "$HANDSHAKE_MODE" != "none" ] && [ "$HANDSHAKE_MODE" != "tls_client_hello" ] && [ "$HANDSHAKE_MODE" != "http_ws_upgrade" ] && [ "$HANDSHAKE_MODE" != "custom" ]; then
      fail_out "invalid handshakeMode"
    fi
    if [ -n "$HANDSHAKE_SNI" ] && { [ "${#HANDSHAKE_SNI}" -gt 253 ] || [[ ! "$HANDSHAKE_SNI" =~ $SNI_RE ]]; }; then
      fail_out "invalid handshakeSni"
    fi
    if [ -n "$HANDSHAKE_PATH" ] && [[ ! "$HANDSHAKE_PATH" =~ ^/[A-Za-z0-9._~:@+%,/-]{0,127}$ ]]; then
      fail_out "invalid handshakePath"
    fi
    if [ -n "$HANDSHAKE_DATA" ] && { [ "${#HANDSHAKE_DATA}" -lt 2 ] || [ "${#HANDSHAKE_DATA}" -gt 808 ] || [[ ! "$HANDSHAKE_DATA" =~ ^[A-Za-z0-9+/_-]+={0,2}$ ]]; }; then
      fail_out "invalid handshakePacketData"
    fi
    if [ -n "$TX_TRANSPORT" ] && [ "$TX_TRANSPORT" != "faketcp" ] && [ "$TX_TRANSPORT" != "esp" ] && [ "$TX_TRANSPORT" != "l2tpv3" ]; then
      fail_out "invalid txTransport"
    fi
    if [ -n "$RX_TRANSPORT" ] && [ "$RX_TRANSPORT" != "faketcp" ] && [ "$RX_TRANSPORT" != "esp" ] && [ "$RX_TRANSPORT" != "l2tpv3" ]; then
      fail_out "invalid rxTransport"
    fi
    if [ -n "$CIPHER" ] && [ "$CIPHER" != "chacha20poly1305" ] && [ "$CIPHER" != "none" ]; then
      fail_out "invalid cipher"
    fi
    if [ -n "$PSK" ] && [[ ! "$PSK" =~ $PSK_RE ]]; then
      fail_out "invalid psk"
    fi

    cmd=(
      bash "${NODE_DIR}/scripts/install-wytunnel-node.sh"
      --route-id "$ROUTE_ID"
      --bridge-ip "$BRIDGE_IP"
      --remote-port "$REMOTE_PORT"
      --transport-port "$TRANSPORT_PORT"
      --udp-pool-start "$UDP_POOL_START"
      --keepalive "$KEEPALIVE"
      --handshake-mode "$HANDSHAKE_MODE"
      --keep-frpc
    )
    [ -n "$NODE_PRIMARY_IP" ] && cmd+=(--node-primary-ip "$NODE_PRIMARY_IP")
    if [ "$POOL_MODE" = "false" ]; then
      cmd+=(--direct-mode)
    else
      cmd+=(--pool-mode)
    fi
    [ -n "$HANDSHAKE_SNI" ] && cmd+=(--handshake-sni "$HANDSHAKE_SNI")
    [ -n "$HANDSHAKE_PATH" ] && cmd+=(--handshake-path "$HANDSHAKE_PATH")
    [ -n "$HANDSHAKE_DATA" ] && cmd+=(--handshake-packet-data "$HANDSHAKE_DATA")
    [ -n "$FEC_SPEC" ] && cmd+=(--fec "$FEC_SPEC")
    [ "$EBPF_ENABLED" = "false" ] && cmd+=(--no-ebpf)
    if [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ]; then
      if [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
        fail_out "invalid connectMode"
      fi
      cmd+=(--connect-mode "$CONNECT_MODE")
      if [ -n "$REVERSE_PORT" ]; then
        is_port "$REVERSE_PORT" || fail_out "invalid reverseTransportPort"
        cmd+=(--reverse-port "$REVERSE_PORT")
      fi
      [ -n "$POOL_SIZE" ] && cmd+=(--pool-size "$POOL_SIZE")
      [ -n "$ROTATE_INTERVAL" ] && cmd+=(--pool-rotate-interval "$ROTATE_INTERVAL")
      [ -n "$ROTATE_DRAIN" ] && cmd+=(--pool-rotate-drain "$ROTATE_DRAIN")
      if [ -n "$AUTO_PREFERRED" ]; then
        if [ "$AUTO_PREFERRED" != "forward" ] && [ "$AUTO_PREFERRED" != "reverse" ]; then
          fail_out "invalid autoPreferredDirection"
        fi
        cmd+=(--auto-preferred "$AUTO_PREFERRED")
      fi
      [ -n "$AUTO_FAILOVER_DELAY" ] && cmd+=(--auto-failover-delay "$AUTO_FAILOVER_DELAY")
      [ "$AUTO_FAILBACK" = "false" ] && cmd+=(--no-auto-failback)
      [ -n "$AUTO_FAILBACK_PROBE" ] && cmd+=(--auto-failback-probe "$AUTO_FAILBACK_PROBE")
    elif [ -n "$REVERSE_PORT" ]; then
      is_port "$REVERSE_PORT" || fail_out "invalid reverseTransportPort"
      cmd+=(--reverse-port "$REVERSE_PORT")
    fi
    [ -n "$TX_TRANSPORT" ] && cmd+=(--tx-transport "$TX_TRANSPORT")
    [ -n "$RX_TRANSPORT" ] && cmd+=(--rx-transport "$RX_TRANSPORT")
    [ -n "$FALLBACK_TX" ] && cmd+=(--fallback-tx "$FALLBACK_TX")
    [ -n "$FALLBACK_RX" ] && cmd+=(--fallback-rx "$FALLBACK_RX")
    [ -n "$FALLBACK_DELAY" ] && cmd+=(--fallback-delay "$FALLBACK_DELAY")
    [ "$FALLBACK_FAILBACK" = "false" ] && cmd+=(--no-fallback-failback)
    [ -n "$FALLBACK_PROBE" ] && cmd+=(--fallback-probe-interval "$FALLBACK_PROBE")
    [ -n "$CIPHER" ] && cmd+=(--cipher "$CIPHER")
    if [ -n "$PSK" ]; then
      mkdir -p "$WYTUNNEL_ETC_DIR" || fail_out "failed to create ${WYTUNNEL_ETC_DIR}"
      PSK_PATH="${WYTUNNEL_ETC_DIR}/${ROUTE_ID}.psk"
      psk_tmp="$(mktemp "${WYTUNNEL_ETC_DIR}/.${ROUTE_ID}.psk.XXXXXX")" || fail_out "failed to stage psk file"
      if ! printf '%s\n' "$PSK" >"$psk_tmp" || ! chmod 0600 "$psk_tmp" || ! mv -f "$psk_tmp" "$PSK_PATH"; then
        rm -f -- "$psk_tmp"
        fail_out "failed to write psk file ${PSK_PATH}"
      fi
      cmd+=(--psk-file "$PSK_PATH")
    fi
    [ -n "$VERSION" ] && cmd+=(--version "$VERSION")
    [ -n "$REPO" ] && cmd+=(--repo "$REPO")

    if ! "${cmd[@]}" >>"$LOG" 2>&1; then
      tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
      fail_out "${tail_msg:-install-wytunnel-node.sh failed}"
    fi
    write_result true "WyTunnel node server staged on port ${TRANSPORT_PORT}"
    ;;

  stop_frpc)
    systemctl disable --now "amnezia-frpc@${ROUTE_ID}.service" >>"$LOG" 2>&1 || true
    write_result true "frpc route ${ROUTE_ID} stopped"
    ;;

  start_frpc)
    REMOVE_WYTUNNEL="$(json_bool removeWytunnel)"
    REMOVE_WYPIE="$(json_bool removeWypie)"
    if [ ! -f "/etc/amnezia-frpc/${ROUTE_ID}.toml" ] && ! systemctl cat "amnezia-frpc@${ROUTE_ID}.service" >/dev/null 2>&1; then
      fail_out "FRPC_UNIT_NOT_INSTALLED"
    fi
    if ! systemctl enable --now "amnezia-frpc@${ROUTE_ID}.service" >>"$LOG" 2>&1; then
      tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
      fail_out "${tail_msg:-failed to enable/start amnezia-frpc@${ROUTE_ID}.service}"
    fi
    if [ "$REMOVE_WYTUNNEL" = "true" ] && [ -f "${NODE_DIR}/scripts/install-wytunnel-node.sh" ]; then
      bash "${NODE_DIR}/scripts/install-wytunnel-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1 || true
    fi
    if [ "$REMOVE_WYPIE" = "true" ] && [ -f "${NODE_DIR}/scripts/install-wypie-node.sh" ]; then
      bash "${NODE_DIR}/scripts/install-wypie-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1 || true
    fi
    write_result true "frpc route ${ROUTE_ID} active"
    ;;

  download_wypie)
    [ -f "${NODE_DIR}/scripts/install-wypie-node.sh" ] || fail_out "missing scripts/install-wypie-node.sh"
    VERSION="$(json_string version)"
    REPO="$(json_string repo)"
    DOWNLOAD_BASE_URL="$(json_string downloadBaseUrl)"
    DOWNLOAD_TOKEN="$(json_string downloadToken)"
    SHA256_AMD64="$(json_string sha256Amd64)"
    SHA256_ARM64="$(json_string sha256Arm64)"
    if [[ ! "$VERSION" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]]; then
      fail_out "invalid WyPie version"
    fi
    if [ -n "$REPO" ] && [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
      fail_out "invalid WyPie repo"
    fi
    if [ -n "$DOWNLOAD_BASE_URL" ] && [[ ! "$DOWNLOAD_BASE_URL" =~ ^https://[^[:space:]\"\'\<\>]+$ ]]; then
      fail_out "invalid WyPie downloadBaseUrl"
    fi
    if [ -n "$DOWNLOAD_TOKEN" ] && [[ ! "$DOWNLOAD_TOKEN" =~ ^[A-Za-z0-9._-]+$ ]]; then
      fail_out "invalid WyPie downloadToken"
    fi
    cmd=(bash "${NODE_DIR}/scripts/install-wypie-node.sh" --download-only --version "$VERSION")
    [ -n "$REPO" ] && cmd+=(--repo "$REPO")
    if [ -n "$DOWNLOAD_BASE_URL" ]; then
      case "$(uname -m)" in
        x86_64|amd64) ARCH="amd64"; EXPECTED_SHA="$SHA256_AMD64" ;;
        aarch64|arm64) ARCH="arm64"; EXPECTED_SHA="$SHA256_ARM64" ;;
        *) fail_out "unsupported host architecture $(uname -m)" ;;
      esac
      if [[ ! "$EXPECTED_SHA" =~ ^[0-9a-fA-F]{64}$ ]]; then
        fail_out "missing valid sha256 for host arch ${ARCH}"
      fi
      cmd+=(--download-url "${DOWNLOAD_BASE_URL%/}/${ARCH}" --sha256 "$EXPECTED_SHA")
      if [ -n "$DOWNLOAD_TOKEN" ]; then
        old_umask="$(umask)"
        umask 077
        TOK_TMP="$(mktemp)"
        printf '%s\n' "$DOWNLOAD_TOKEN" >"$TOK_TMP"
        chmod 0600 "$TOK_TMP"
        umask "$old_umask"
        cmd+=(--download-token-file "$TOK_TMP")
      fi
    fi
    dl_rc=0
    "${cmd[@]}" >>"$LOG" 2>&1 || dl_rc=$?
    if [ -n "$TOK_TMP" ]; then
      rm -f -- "$TOK_TMP"
      TOK_TMP=""
    fi
    if [ "$dl_rc" -ne 0 ]; then
      tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
      fail_out "${tail_msg:-install-wypie-node.sh --download-only failed}"
    fi
    write_result true "WyPie node binary ${VERSION} downloaded"
    ;;

  stage_wypie)
    [ -f "${NODE_DIR}/scripts/install-wypie-node.sh" ] || fail_out "missing scripts/install-wypie-node.sh"
    BRIDGE_IP="$(json_string bridgeIp)"
    NODE_PRIMARY_IP="$(json_string nodePrimaryIp)"
    REMOTE_PORT="$(json_number remotePort)"
    TRANSPORT_PORT="$(json_number transportPort)"
    PSK="$(json_string psk)"
    ENABLE_ESP="$(json_bool enableEsp)"
    ENABLE_TCP2="$(json_bool enableTcp2)"
    TCP2_START="$(json_number tcp2PortStart)"
    TCP2_END="$(json_number tcp2PortEnd)"
    CITADEL_SLOTS="$(json_number citadelSlots)"
    WORKHORSE_SLOTS="$(json_number workhorseSlots)"
    DUTY_QUANTUM="$(json_number dutyQuantumBytes)"
    RATCHET_INTERVAL="$(json_number ratchetIntervalSecs)"
    ENABLE_CANARY="$(json_bool enableCanary)"
    CANARY_INTERVAL="$(json_number canaryIntervalMs)"
    GRANT_PPS="$(json_number grantPps)"
    CONNECT_MODE="$(json_string connectMode)"
    REVERSE_PORT="$(json_number reverseTransportPort)"
    AUTO_PREFERRED="$(json_string autoPreferredDirection)"
    AUTO_FAILOVER_DELAY="$(json_number autoFailoverDelaySec)"
    AUTO_FAILBACK="$(json_bool autoFailback)"
    AUTO_FAILBACK_PROBE="$(json_number autoFailbackProbeSec)"
    ENABLE_SYNAPSE="$(json_bool enableSynapse)"
    L35_PROTOS="$(json_str_array l35Protos)"
    ENABLE_ICMP_REPLY="$(json_bool enableIcmpReply)"
    ENABLE_STUN_MORPH="$(json_bool enableStunMorph)"
    TLS_LISTEN="$(json_string tlsListen)"
    TLS_REMOTE="$(json_string tlsRemote)"
    TLS_DECOY="$(json_string tlsDecoy)"
    TLS_SNI="$(json_string tlsSni)"
    QUIC_BIND="$(json_string quicBind)"
    QUIC_REMOTE="$(json_string quicRemote)"
    QUIC_DECOY="$(json_string quicDecoy)"
    ALT_TLS_LISTEN="$(json_string altTlsListen)"
    ALT_TLS_REMOTE="$(json_string altTlsRemote)"
    SRTP_BIND="$(json_string srtpBind)"
    SRTP_REMOTE="$(json_string srtpRemote)"
    SSH_LISTEN="$(json_string sshListen)"
    SSH_REMOTE="$(json_string sshRemote)"
    SSH_DECOY="$(json_string sshDecoy)"
    TCP2_MODE="$(json_string tcp2Mode)"
    CDN_WS_LISTEN="$(json_string cdnWsListen)"
    CDN_WS_REMOTE="$(json_string cdnWsRemote)"
    CDN_WS_HOST="$(json_string cdnWsHost)"
    CDN_WS_PATH="$(json_string cdnWsPath)"
    CDN_WS_TLS="$(json_bool cdnWsTls)"
    CDN_WS_SPKI_PIN="$(json_string cdnWsSpkiPin)"
    TURN_BIND="$(json_string turnBind)"
    TURN_RELAY="$(json_string turnRelay)"
    TURN_CHANNEL="$(json_number turnChannel)"
    IPV6_ANYIP_PREFIX="$(json_string ipv6AnyipPrefix)"
    IPV6_ANYIP_PEER_PREFIX="$(json_string ipv6AnyipPeerPrefix)"
    IPV6_ANYIP_PEER_ADDR="$(json_string ipv6AnyipPeerAddr)"
    IPV6_ANYIP_ZERO_HEADER="$(json_bool ipv6AnyipZeroHeader)"
    CHIRAL_BIPARTITE_AF="$(json_bool chiralBipartiteAf)"
    PQ_HYBRID="$(json_bool pqHybrid)"
    TLS_PQ_CLIENT_HELLO="$(json_bool tlsPqClientHello)"
    TLS_STREAM_QUANTUM_BYTES="$(json_number tlsStreamQuantumBytes)"
    ADAPT_PROBE_SECS="$(json_number adaptProbeSecs)"
    MIRAGE_MODE="$(json_string mirageMode)"
    MORPH_PROFILE="$(json_string morphProfile)"
    PARASITE_PROFILE="$(json_string parasiteProfile)"
    FIREWALL_PEER_IPV6="$(json_string firewallPeerIpv6)"
    FIREWALL_TURN_RELAY_IP="$(json_string firewallTurnRelayIp)"
    VERSION="$(json_string version)"
    REPO="$(json_string repo)"
    is_ipv4 "$BRIDGE_IP" || fail_out "invalid bridgeIp"
    if [ -n "$NODE_PRIMARY_IP" ]; then
      is_ipv4 "$NODE_PRIMARY_IP" || fail_out "invalid nodePrimaryIp"
    fi
    is_port "$TRANSPORT_PORT" || fail_out "invalid transportPort"
    if [ -z "$PSK" ] || [[ ! "$PSK" =~ $PSK_RE ]]; then
      fail_out "invalid psk"
    fi
    if [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ] && [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
      fail_out "invalid connectMode"
    fi
    if [ -n "$REVERSE_PORT" ]; then
      is_port "$REVERSE_PORT" || fail_out "invalid reverseTransportPort"
    fi
    if [ -n "$AUTO_PREFERRED" ] && [ "$AUTO_PREFERRED" != "forward" ] && [ "$AUTO_PREFERRED" != "reverse" ]; then
      fail_out "invalid autoPreferredDirection"
    fi
    if [ -n "$L35_PROTOS" ] && ! validate_l35_protos "$L35_PROTOS"; then
      fail_out "invalid l35Protos"
    fi
    for _pair in \
      "tlsListen:${TLS_LISTEN}" "tlsRemote:${TLS_REMOTE}" "tlsDecoy:${TLS_DECOY}" \
      "quicBind:${QUIC_BIND}" "quicRemote:${QUIC_REMOTE}" "quicDecoy:${QUIC_DECOY}" \
      "altTlsListen:${ALT_TLS_LISTEN}" "altTlsRemote:${ALT_TLS_REMOTE}" \
      "srtpBind:${SRTP_BIND}" "srtpRemote:${SRTP_REMOTE}" \
      "sshListen:${SSH_LISTEN}" "sshRemote:${SSH_REMOTE}" "sshDecoy:${SSH_DECOY}" \
      "cdnWsListen:${CDN_WS_LISTEN}" "cdnWsRemote:${CDN_WS_REMOTE}" \
      "turnBind:${TURN_BIND}" "turnRelay:${TURN_RELAY}"; do
      _name="${_pair%%:*}"
      _val="${_pair#*:}"
      if [ -n "$_val" ] && ! is_socket_addr "$_val"; then
        fail_out "invalid ${_name}"
      fi
    done
    if [ -n "$TLS_SNI" ] && { [ "${#TLS_SNI}" -gt 253 ] || [[ ! "$TLS_SNI" =~ $SNI_RE ]]; }; then
      fail_out "invalid tlsSni"
    fi
    if [ -n "$TCP2_MODE" ] && [ "$TCP2_MODE" != "stateful" ] && [ "$TCP2_MODE" != "phantom" ] && [ "$TCP2_MODE" != "half-chiral" ]; then
      fail_out "invalid tcp2Mode"
    fi
    if [ -n "$CDN_WS_HOST" ] && { [ "${#CDN_WS_HOST}" -gt 253 ] || [[ ! "$CDN_WS_HOST" =~ $SNI_RE ]]; }; then
      fail_out "invalid cdnWsHost"
    fi
    if [ -n "$CDN_WS_PATH" ] && [[ ! "$CDN_WS_PATH" =~ $PATH_RE ]]; then
      fail_out "invalid cdnWsPath"
    fi
    if [ -n "$CDN_WS_SPKI_PIN" ] && [[ ! "$CDN_WS_SPKI_PIN" =~ $SPKI_PIN_RE ]]; then
      fail_out "invalid cdnWsSpkiPin"
    fi
    if [ "$CDN_WS_TLS" = "true" ] && [ -z "$CDN_WS_SPKI_PIN" ]; then
      fail_out "cdnWsSpkiPin is required when cdnWsTls is true"
    fi
    if [ "$CDN_WS_TLS" != "true" ] && [ -n "$CDN_WS_SPKI_PIN" ]; then
      fail_out "cdnWsTls must be true when cdnWsSpkiPin is set"
    fi
    if [ -n "$TURN_CHANNEL" ]; then
      if ! [[ "$TURN_CHANNEL" =~ ^[0-9]+$ ]] || [ "$TURN_CHANNEL" -lt 16384 ] || [ "$TURN_CHANNEL" -gt 32767 ]; then
        fail_out "invalid turnChannel"
      fi
    fi
    if [ -n "$IPV6_ANYIP_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PREFIX"; then
      fail_out "invalid ipv6AnyipPrefix"
    fi
    if [ -n "$IPV6_ANYIP_PEER_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PEER_PREFIX"; then
      fail_out "invalid ipv6AnyipPeerPrefix"
    fi
    if [ -n "$IPV6_ANYIP_PEER_ADDR" ] && ! is_ipv6 "$IPV6_ANYIP_PEER_ADDR"; then
      fail_out "invalid ipv6AnyipPeerAddr"
    fi
    if [ "$IPV6_ANYIP_ZERO_HEADER" = "true" ] && { [ -z "$IPV6_ANYIP_PREFIX" ] || [ -z "$IPV6_ANYIP_PEER_PREFIX" ]; }; then
      fail_out "ipv6AnyipZeroHeader requires both ipv6AnyipPrefix and ipv6AnyipPeerPrefix"
    fi
    if [ -n "$TLS_STREAM_QUANTUM_BYTES" ]; then
      if ! [[ "$TLS_STREAM_QUANTUM_BYTES" =~ ^[0-9]+$ ]] || { [ "$TLS_STREAM_QUANTUM_BYTES" -ne 0 ] && { [ "$TLS_STREAM_QUANTUM_BYTES" -lt 65536 ] || [ "$TLS_STREAM_QUANTUM_BYTES" -gt 134217728 ]; }; }; then
        fail_out "invalid tlsStreamQuantumBytes"
      fi
    fi
    if [ -n "$ADAPT_PROBE_SECS" ]; then
      if ! [[ "$ADAPT_PROBE_SECS" =~ ^[0-9]+$ ]] || [ "$ADAPT_PROBE_SECS" -lt 5 ] || [ "$ADAPT_PROBE_SECS" -gt 3600 ]; then
        fail_out "invalid adaptProbeSecs"
      fi
    fi
    if [ -n "$MIRAGE_MODE" ] && [ "$MIRAGE_MODE" != "off" ] && [ "$MIRAGE_MODE" != "citadel" ] && [ "$MIRAGE_MODE" != "full" ]; then
      fail_out "invalid mirageMode"
    fi
    if [ -n "$MORPH_PROFILE" ] && [ "$MORPH_PROFILE" != "auto" ] && [ "$MORPH_PROFILE" != "uniform" ] && [ "$MORPH_PROFILE" != "srtp" ] && [ "$MORPH_PROFILE" != "quic" ] && [ "$MORPH_PROFILE" != "dns-edns0" ]; then
      fail_out "invalid morphProfile"
    fi
    if [ -n "$PARASITE_PROFILE" ] && [ "$PARASITE_PROFILE" != "off" ] && [ "$PARASITE_PROFILE" != "openssh-git" ] && [ "$PARASITE_PROFILE" != "webrtc-720p" ] && [ "$PARASITE_PROFILE" != "dot-853" ]; then
      fail_out "invalid parasiteProfile"
    fi
    if [ -n "$FIREWALL_PEER_IPV6" ] && ! is_ipv6 "$FIREWALL_PEER_IPV6"; then
      fail_out "invalid firewallPeerIpv6"
    fi
    if [ -n "$FIREWALL_TURN_RELAY_IP" ] && ! is_ipv4 "$FIREWALL_TURN_RELAY_IP" && ! is_ipv6 "$FIREWALL_TURN_RELAY_IP"; then
      fail_out "invalid firewallTurnRelayIp"
    fi
    mkdir -p "$WYPIE_ETC_DIR" || fail_out "failed to create ${WYPIE_ETC_DIR}"
    PSK_PATH="${WYPIE_ETC_DIR}/${ROUTE_ID}.psk"
    psk_tmp="$(mktemp "${WYPIE_ETC_DIR}/.${ROUTE_ID}.psk.XXXXXX")" || fail_out "failed to stage psk file"
    if ! printf '%s\n' "$PSK" >"$psk_tmp" || ! chmod 0600 "$psk_tmp" || ! mv -f "$psk_tmp" "$PSK_PATH"; then
      rm -f -- "$psk_tmp"
      fail_out "failed to write psk file ${PSK_PATH}"
    fi
    cmd=(
      bash "${NODE_DIR}/scripts/install-wypie-node.sh"
      --route-id "$ROUTE_ID"
      --bridge-ip "$BRIDGE_IP"
      --transport-port "$TRANSPORT_PORT"
      --psk-file "$PSK_PATH"
      --keep-frpc
    )
    if [ -n "$NODE_PRIMARY_IP" ] && command -v ip >/dev/null 2>&1 && ip -4 addr show 2>/dev/null | grep -Fq "inet ${NODE_PRIMARY_IP}/"; then
      cmd+=(--bind-ip "$NODE_PRIMARY_IP")
    fi
    [ -n "$REMOTE_PORT" ] && cmd+=(--remote-port "$REMOTE_PORT")
    [ "$ENABLE_ESP" = "true" ] && cmd+=(--enable-esp)
    [ "$ENABLE_TCP2" = "true" ] && cmd+=(--enable-tcp2)
    [ -n "$TCP2_START" ] && cmd+=(--tcp2-port-start "$TCP2_START")
    [ -n "$TCP2_END" ] && cmd+=(--tcp2-port-end "$TCP2_END")
    if [ "$ENABLE_TCP2" = "true" ] && [ -n "$TCP2_MODE" ] && [ "$TCP2_MODE" != "stateful" ]; then
      cmd+=(--tcp2-mode "$TCP2_MODE")
    fi
    [ -n "$CITADEL_SLOTS" ] && cmd+=(--citadel-slots "$CITADEL_SLOTS")
    [ -n "$WORKHORSE_SLOTS" ] && cmd+=(--workhorse-slots "$WORKHORSE_SLOTS")
    [ -n "$DUTY_QUANTUM" ] && cmd+=(--duty-quantum-bytes "$DUTY_QUANTUM")
    [ -n "$RATCHET_INTERVAL" ] && cmd+=(--ratchet-interval-secs "$RATCHET_INTERVAL")
    [ "$ENABLE_CANARY" = "false" ] && cmd+=(--no-canary)
    [ -n "$CANARY_INTERVAL" ] && cmd+=(--canary-interval-ms "$CANARY_INTERVAL")
    [ -n "$GRANT_PPS" ] && cmd+=(--grant-pps "$GRANT_PPS")
    if [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ]; then
      cmd+=(--connect-mode "$CONNECT_MODE")
      [ -n "$REVERSE_PORT" ] && cmd+=(--reverse-port "$REVERSE_PORT")
      [ -n "$AUTO_PREFERRED" ] && cmd+=(--preferred-direction "$AUTO_PREFERRED")
      [ -n "$AUTO_FAILOVER_DELAY" ] && cmd+=(--auto-failover-delay "$AUTO_FAILOVER_DELAY")
      if [ "$AUTO_FAILBACK" = "false" ]; then
        cmd+=(--no-auto-failback)
      elif [ "$AUTO_FAILBACK" = "true" ]; then
        cmd+=(--auto-failback)
      fi
      [ -n "$AUTO_FAILBACK_PROBE" ] && cmd+=(--auto-failback-probe "$AUTO_FAILBACK_PROBE")
    fi
    [ "$ENABLE_SYNAPSE" = "true" ] && cmd+=(--enable-synapse)
    [ -n "$L35_PROTOS" ] && cmd+=(--l35-protos "$L35_PROTOS")
    [ "$ENABLE_ICMP_REPLY" = "true" ] && cmd+=(--enable-icmp-reply)
    [ "$ENABLE_STUN_MORPH" = "true" ] && cmd+=(--enable-stun-morph)
    [ -n "$TLS_LISTEN" ] && cmd+=(--tls-listen "$TLS_LISTEN")
    [ -n "$TLS_REMOTE" ] && cmd+=(--tls-remote "$TLS_REMOTE")
    [ -n "$ALT_TLS_LISTEN" ] && cmd+=(--alt-tls-listen "$ALT_TLS_LISTEN")
    [ -n "$ALT_TLS_REMOTE" ] && cmd+=(--alt-tls-remote "$ALT_TLS_REMOTE")
    if [ -n "$TLS_LISTEN" ] || [ -n "$TLS_REMOTE" ] || [ -n "$ALT_TLS_LISTEN" ] || [ -n "$ALT_TLS_REMOTE" ]; then
      [ -n "$TLS_DECOY" ] && cmd+=(--tls-decoy "$TLS_DECOY")
      [ -n "$TLS_SNI" ] && cmd+=(--tls-sni "$TLS_SNI")
      [ "$TLS_PQ_CLIENT_HELLO" = "true" ] && cmd+=(--tls-pq-client-hello)
      if [ -n "$TLS_STREAM_QUANTUM_BYTES" ] && [ "$TLS_STREAM_QUANTUM_BYTES" -gt 0 ]; then
        cmd+=(--tls-stream-quantum-bytes "$TLS_STREAM_QUANTUM_BYTES")
      fi
    fi
    [ -n "$QUIC_BIND" ] && cmd+=(--quic-bind "$QUIC_BIND")
    [ -n "$QUIC_REMOTE" ] && cmd+=(--quic-remote "$QUIC_REMOTE")
    [ -n "$QUIC_DECOY" ] && cmd+=(--quic-decoy "$QUIC_DECOY")
    [ -n "$SRTP_BIND" ] && cmd+=(--srtp-bind "$SRTP_BIND")
    [ -n "$SRTP_REMOTE" ] && cmd+=(--srtp-remote "$SRTP_REMOTE")
    [ -n "$SSH_LISTEN" ] && cmd+=(--ssh-listen "$SSH_LISTEN")
    [ -n "$SSH_REMOTE" ] && cmd+=(--ssh-remote "$SSH_REMOTE")
    [ -n "$SSH_DECOY" ] && cmd+=(--ssh-decoy "$SSH_DECOY")
    [ -n "$CDN_WS_LISTEN" ] && cmd+=(--cdn-ws-listen "$CDN_WS_LISTEN")
    [ -n "$CDN_WS_REMOTE" ] && cmd+=(--cdn-ws-remote "$CDN_WS_REMOTE")
    [ -n "$CDN_WS_HOST" ] && cmd+=(--cdn-ws-host "$CDN_WS_HOST")
    [ -n "$CDN_WS_PATH" ] && cmd+=(--cdn-ws-path "$CDN_WS_PATH")
    if [ "$CDN_WS_TLS" = "true" ]; then
      cmd+=(--cdn-ws-tls)
      [ -n "$CDN_WS_SPKI_PIN" ] && cmd+=(--cdn-ws-spki-pin "$CDN_WS_SPKI_PIN")
    fi
    [ -n "$TURN_BIND" ] && cmd+=(--turn-bind "$TURN_BIND")
    [ -n "$TURN_RELAY" ] && cmd+=(--turn-relay "$TURN_RELAY")
    if [ -n "$TURN_CHANNEL" ] && { [ -n "$TURN_BIND" ] || [ -n "$TURN_RELAY" ]; }; then
      cmd+=(--turn-channel "$TURN_CHANNEL")
    fi
    [ -n "$IPV6_ANYIP_PREFIX" ] && cmd+=(--ipv6-anyip-prefix "$IPV6_ANYIP_PREFIX")
    [ -n "$IPV6_ANYIP_PEER_PREFIX" ] && cmd+=(--ipv6-anyip-peer-prefix "$IPV6_ANYIP_PEER_PREFIX")
    [ -n "$IPV6_ANYIP_PEER_ADDR" ] && cmd+=(--ipv6-anyip-peer-addr "$IPV6_ANYIP_PEER_ADDR")
    [ "$IPV6_ANYIP_ZERO_HEADER" = "true" ] && cmd+=(--ipv6-anyip-zero-header)
    [ "$CHIRAL_BIPARTITE_AF" = "true" ] && cmd+=(--chiral-bipartite-af)
    [ "$PQ_HYBRID" = "true" ] && cmd+=(--pq-hybrid)
    if [ -n "$ADAPT_PROBE_SECS" ] && [ "$ADAPT_PROBE_SECS" -ne 30 ]; then
      cmd+=(--adapt-probe-secs "$ADAPT_PROBE_SECS")
    fi
    [ -n "$MIRAGE_MODE" ] && [ "$MIRAGE_MODE" != "off" ] && cmd+=(--mirage-mode "$MIRAGE_MODE")
    [ -n "$MORPH_PROFILE" ] && [ "$MORPH_PROFILE" != "auto" ] && cmd+=(--morph-profile "$MORPH_PROFILE")
    [ -n "$PARASITE_PROFILE" ] && [ "$PARASITE_PROFILE" != "off" ] && cmd+=(--parasite-profile "$PARASITE_PROFILE")
    [ -n "$FIREWALL_PEER_IPV6" ] && cmd+=(--firewall-peer-ipv6 "$FIREWALL_PEER_IPV6")
    [ -n "$FIREWALL_TURN_RELAY_IP" ] && cmd+=(--firewall-turn-relay-ip "$FIREWALL_TURN_RELAY_IP")
    [ -n "$VERSION" ] && cmd+=(--version "$VERSION")
    [ -n "$REPO" ] && cmd+=(--repo "$REPO")
    if ! "${cmd[@]}" >>"$LOG" 2>&1; then
      tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
      fail_out "${tail_msg:-install-wypie-node.sh failed}"
    fi
    write_result true "WyPie node exit staged on port ${TRANSPORT_PORT}"
    ;;

  stop_wypie)
    if [ -f "${NODE_DIR}/scripts/install-wypie-node.sh" ]; then
      if ! bash "${NODE_DIR}/scripts/install-wypie-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1; then
        tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
        fail_out "${tail_msg:-failed to remove WyPie exit}"
      fi
    fi
    write_result true "WyPie exit ${ROUTE_ID} stopped"
    ;;

  stop_wytunnel)
    if [ -f "${NODE_DIR}/scripts/install-wytunnel-node.sh" ]; then
      if ! bash "${NODE_DIR}/scripts/install-wytunnel-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1; then
        tail_msg="$(tail -n 5 "$LOG" 2>/dev/null | tr '\n' ' ')"
        fail_out "${tail_msg:-failed to remove WyTunnel server}"
      fi
    fi
    write_result true "WyTunnel server ${ROUTE_ID} stopped"
    ;;

  stop_all)
    systemctl disable --now "amnezia-frpc@${ROUTE_ID}.service" >>"$LOG" 2>&1 || true
    if [ -f "${NODE_DIR}/scripts/install-wytunnel-node.sh" ]; then
      bash "${NODE_DIR}/scripts/install-wytunnel-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1 || true
    fi
    if [ -f "${NODE_DIR}/scripts/install-wypie-node.sh" ]; then
      bash "${NODE_DIR}/scripts/install-wypie-node.sh" --route-id "$ROUTE_ID" --remove >>"$LOG" 2>&1 || true
    fi
    write_result true "route ${ROUTE_ID} stopped on node"
    ;;

  *)
    fail_out "unsupported action ${ACTION}"
    ;;
esac
