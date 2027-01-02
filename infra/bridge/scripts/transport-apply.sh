#!/usr/bin/env bash
# Host-side worker for panel-initiated bridge route transport & frps operations.
# Triggered by amnezia-bridge-transport.path whenever bridge-agent writes a
# validated JSON request under /var/lib/amnezia-bridge/transport/requests/<opId>.json.
set -uo pipefail

BRIDGE_DIR="${AMNEZIA_BRIDGE_DIR:-/opt/amnezia-bridge}"
SPOOL_DIR="${BRIDGE_TRANSPORT_SPOOL_DIR:-/var/lib/amnezia-bridge/transport}"
LOCK_DIR="${BRIDGE_TRANSPORT_LOCK_DIR:-/run/amnezia-bridge-transport}"
REQUESTS_DIR="${SPOOL_DIR}/requests"
RESULTS_DIR="${SPOOL_DIR}/results"

UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
SNI_RE='^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$'
PATH_RE='^/[A-Za-z0-9._~:@+%,/-]{0,127}$'
PSK_RE='^([0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43,44}={0,2})$'
SPKI_PIN_RE='^([0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43}=?)$'
WYTUNNEL_ETC_DIR="${WYTUNNEL_ETC_DIR:-/etc/amnezia-bridge/wytunnel}"
WYPIE_ETC_DIR="${WYPIE_ETC_DIR:-/etc/amnezia-bridge/wypie}"
TOK_TMP=""
cleanup_tmp() {
  if [ -n "$TOK_TMP" ] && [ -e "$TOK_TMP" ]; then
    rm -f -- "$TOK_TMP"
  fi
}
trap cleanup_tmp EXIT

log() { printf 'bridge-transport-apply: %s\n' "$*"; }

atomic_write() {
  local dest="$1" mode="$2" tmp
  tmp="$(mktemp "$(dirname -- "$dest")/.$(basename -- "$dest").XXXXXX")" || return 1
  if ! cat >"$tmp" || ! chmod "$mode" "$tmp" || ! mv -f "$tmp" "$dest"; then
    rm -f -- "$tmp"
    return 1
  fi
}

json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/ }"
  s="${s//$'\r'/ }"
  printf '%s' "$s"
}

write_result() {
  local op_id="$1" action="$2" state="$3" ok="$4" msg="$5" ts
  [ -d "$RESULTS_DIR" ] || mkdir -p "$RESULTS_DIR"
  ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '{"operationId":"%s","action":"%s","state":"%s","ok":%s,"message":"%s","finishedAt":"%s"}\n' \
    "$op_id" "$(json_escape "$action")" "$state" "$ok" "$(json_escape "${msg:0:450}")" "$ts" |
    atomic_write "${RESULTS_DIR}/${op_id}.json" 0644 || true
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
    [[ "$seen" != *",${p},"* ]] || return 1
    seen="${seen}${p},"
    count=$((count + 1))
    [ "$count" -le 16 ] || return 1
  done
  return 0
}

mkdir -p "$LOCK_DIR" "$RESULTS_DIR"
chmod 0700 "$LOCK_DIR"
if [ ! -f "${RESULTS_DIR}/.applier-ready" ]; then
  printf 'ready\n' | atomic_write "${RESULTS_DIR}/.applier-ready" 0644 || true
fi
exec 9<"$LOCK_DIR"
if ! flock -n 9; then
  log "another run holds the lock; deferring"
  exit 0
fi

[ -d "$REQUESTS_DIR" ] || exit 0
REQ_DIR_REAL="$(readlink -f -- "$REQUESTS_DIR" 2>/dev/null || true)"
[ -n "$REQ_DIR_REAL" ] || exit 1

shopt -s nullglob
for req in "${REQUESTS_DIR}"/*.json; do
  fname="$(basename -- "$req")"
  stem="${fname%.json}"
  if [[ ! "$stem" =~ $UUID_RE ]]; then
    log "ignoring non-UUID request file ${fname}"
    rm -f -- "$req"
    continue
  fi
  if [ -e "${RESULTS_DIR}/${stem}.json" ]; then
    rm -f -- "$req"
    continue
  fi

  if ! exec 8<"$req"; then
    continue
  fi
  opened="$(readlink -- "/proc/$$/fd/8" 2>/dev/null || true)"
  if [ "$opened" != "${REQ_DIR_REAL}/${fname}" ] || [ ! -f "/proc/$$/fd/8" ]; then
    log "refusing unsafe request file ${fname}"
    exec 8<&-
    rm -f -- "$req"
    write_result "$stem" "unknown" "failed" "false" "request file is not a regular spool file"
    continue
  fi
  BODY="$(head -c 8192 <&8)"
  exec 8<&-
  rm -f -- "$req"

  json_str() {
    printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n1
  }
  json_num() {
    printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\1/p" | head -n1
  }
  json_bool() {
    printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\(true\|false\).*/\1/p" | head -n1
  }
  json_str_array() {
    printf '%s' "$BODY" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p" | head -n1 | tr -d '"[:space:]'
  }

  OP_ID="$(json_str operationId)"
  ACTION="$(json_str action)"
  if [ "$OP_ID" != "$stem" ]; then
    write_result "$stem" "${ACTION:-unknown}" "failed" "false" "operationId mismatch"
    continue
  fi

  OUT_MSG=""
  RC=0
  case "$ACTION" in
    stage_wytunnel)
      VERSION="$(json_str version)"
      REPO="$(json_str repo)"
      if [[ ! "$VERSION" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]]; then
        OUT_MSG="invalid WyTunnel version"
        RC=2
      elif [ -n "$REPO" ] && [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
        OUT_MSG="invalid WyTunnel repo"
        RC=2
      else
        cmd=(bash "${BRIDGE_DIR}/scripts/install-wytunnel-bridge.sh" --download-only --version "$VERSION")
        [ -n "$REPO" ] && cmd+=(--repo "$REPO")
        OUT_MSG="$("${cmd[@]}" 2>&1)" || RC=$?
      fi
      ;;

    apply_wytunnel)
      ROUTE_ID="$(json_str routeId)"
      REMOTE_PORT="$(json_num remotePort)"
      NODE_IP="$(json_str nodeIp)"
      TRANSPORT_PORT="$(json_num transportPort)"
      UDP_POOL_START="$(json_num udpPoolStart)"
      POOL_SIZE="$(json_num poolSize)"
      ROTATE_INTERVAL="$(json_num poolRotateIntervalSec)"
      ROTATE_DRAIN="$(json_num poolRotateDrainSec)"
      KEEPALIVE="$(json_num keepaliveSec)"
      HANDSHAKE_MODE="$(json_str handshakeMode)"
      HANDSHAKE_SNI="$(json_str handshakeSni)"
      HANDSHAKE_PATH="$(json_str handshakePath)"
      HANDSHAKE_DATA="$(json_str handshakePacketData)"
      EBPF_ENABLED="$(json_bool ebpfEnabled)"
      CONNECT_MODE="$(json_str connectMode)"
      BRIDGE_IP="$(json_str bridgeIp)"
      REVERSE_PORT="$(json_num reverseTransportPort)"
      AUTO_PREFERRED="$(json_str autoPreferredDirection)"
      AUTO_FAILOVER_DELAY="$(json_num autoFailoverDelaySec)"
      AUTO_FAILBACK="$(json_bool autoFailback)"
      AUTO_FAILBACK_PROBE="$(json_num autoFailbackProbeSec)"
      TX_TRANSPORT="$(json_str txTransport)"
      RX_TRANSPORT="$(json_str rxTransport)"
      FALLBACK_TX="$(json_str_array fallbackTxTransports)"
      FALLBACK_RX="$(json_str_array fallbackRxTransports)"
      FALLBACK_DELAY="$(json_num fallbackDelaySec)"
      FALLBACK_FAILBACK="$(json_bool fallbackFailback)"
      FALLBACK_PROBE="$(json_num fallbackProbeSec)"
      CIPHER="$(json_str cipher)"
      PSK="$(json_str psk)"
      VERSION="$(json_str version)"
      REPO="$(json_str repo)"
      FEC_SPEC="$(printf '%s' "$BODY" | sed -n 's/.*"fec"[[:space:]]*:[[:space:]]*{[^}]*"k"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\)[^}]*"m"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\1:\2/p' | head -n1)"
      if [ -z "$FEC_SPEC" ]; then
        FEC_SPEC="$(printf '%s' "$BODY" | sed -n 's/.*"fec"[[:space:]]*:[[:space:]]*{[^}]*"m"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\)[^}]*"k"[[:space:]]*:[[:space:]]*\([0-9]\{1,\}\).*/\2:\1/p' | head -n1)"
      fi

      if [[ ! "$ROUTE_ID" =~ $UUID_RE ]] || ! is_port "$REMOTE_PORT" || ! is_ipv4 "$NODE_IP" || ! is_port "$TRANSPORT_PORT" || ! is_port "$UDP_POOL_START"; then
        OUT_MSG="invalid route/port/nodeIp fields"
        RC=2
      elif ! [[ "$POOL_SIZE" =~ ^[0-9]+$ ]] || [ "$POOL_SIZE" -gt 64 ] || ! [[ "$ROTATE_INTERVAL" =~ ^[0-9]+$ ]] || ! [[ "$ROTATE_DRAIN" =~ ^[0-9]+$ ]] || ! [[ "$KEEPALIVE" =~ ^[0-9]+$ ]]; then
        OUT_MSG="invalid pool/keepalive bounds"
        RC=2
      elif [ "$HANDSHAKE_MODE" != "none" ] && [ "$HANDSHAKE_MODE" != "tls_client_hello" ] && [ "$HANDSHAKE_MODE" != "http_ws_upgrade" ] && [ "$HANDSHAKE_MODE" != "custom" ]; then
        OUT_MSG="invalid handshakeMode"
        RC=2
      elif [ -n "$HANDSHAKE_SNI" ] && { [ "${#HANDSHAKE_SNI}" -gt 253 ] || [[ ! "$HANDSHAKE_SNI" =~ $SNI_RE ]]; }; then
        OUT_MSG="invalid handshakeSni"
        RC=2
      elif [ -n "$HANDSHAKE_PATH" ] && [[ ! "$HANDSHAKE_PATH" =~ ^/[A-Za-z0-9._~:@+%,/-]{0,127}$ ]]; then
        OUT_MSG="invalid handshakePath"
        RC=2
      elif [ -n "$HANDSHAKE_DATA" ] && { [ "${#HANDSHAKE_DATA}" -lt 2 ] || [ "${#HANDSHAKE_DATA}" -gt 808 ] || [[ ! "$HANDSHAKE_DATA" =~ ^[A-Za-z0-9+/_-]+={0,2}$ ]]; }; then
        OUT_MSG="invalid handshakePacketData"
        RC=2
      elif [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ] && [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
        OUT_MSG="invalid connectMode"
        RC=2
      elif [ -n "$BRIDGE_IP" ] && ! is_ipv4 "$BRIDGE_IP"; then
        OUT_MSG="invalid bridgeIp"
        RC=2
      elif [ -n "$REVERSE_PORT" ] && ! is_port "$REVERSE_PORT"; then
        OUT_MSG="invalid reverseTransportPort"
        RC=2
      elif [ -n "$AUTO_PREFERRED" ] && [ "$AUTO_PREFERRED" != "forward" ] && [ "$AUTO_PREFERRED" != "reverse" ]; then
        OUT_MSG="invalid autoPreferredDirection"
        RC=2
      elif [ -n "$TX_TRANSPORT" ] && [ "$TX_TRANSPORT" != "faketcp" ] && [ "$TX_TRANSPORT" != "esp" ] && [ "$TX_TRANSPORT" != "l2tpv3" ]; then
        OUT_MSG="invalid txTransport"
        RC=2
      elif [ -n "$RX_TRANSPORT" ] && [ "$RX_TRANSPORT" != "faketcp" ] && [ "$RX_TRANSPORT" != "esp" ] && [ "$RX_TRANSPORT" != "l2tpv3" ]; then
        OUT_MSG="invalid rxTransport"
        RC=2
      elif [ -n "$CIPHER" ] && [ "$CIPHER" != "chacha20poly1305" ] && [ "$CIPHER" != "none" ]; then
        OUT_MSG="invalid cipher"
        RC=2
      elif [ -n "$PSK" ] && [[ ! "$PSK" =~ $PSK_RE ]]; then
        OUT_MSG="invalid psk"
        RC=2
      else
        cmd=(
          bash "${BRIDGE_DIR}/scripts/install-wytunnel-bridge.sh"
          --route-id "$ROUTE_ID"
          --remote-port "$REMOTE_PORT"
          --node-ip "$NODE_IP"
          --transport-port "$TRANSPORT_PORT"
          --udp-pool-start "$UDP_POOL_START"
          --pool-size "$POOL_SIZE"
          --pool-rotate-interval "$ROTATE_INTERVAL"
          --pool-rotate-drain "$ROTATE_DRAIN"
          --keepalive "$KEEPALIVE"
          --handshake-mode "$HANDSHAKE_MODE"
        )
        [ -n "$HANDSHAKE_SNI" ] && cmd+=(--handshake-sni "$HANDSHAKE_SNI")
        [ -n "$HANDSHAKE_PATH" ] && cmd+=(--handshake-path "$HANDSHAKE_PATH")
        [ -n "$HANDSHAKE_DATA" ] && cmd+=(--handshake-packet-data "$HANDSHAKE_DATA")
        [ -n "$FEC_SPEC" ] && cmd+=(--fec "$FEC_SPEC")
        [ "$EBPF_ENABLED" = "false" ] && cmd+=(--no-ebpf)
        if [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ]; then
          cmd+=(--connect-mode "$CONNECT_MODE")
          [ -n "$BRIDGE_IP" ] && cmd+=(--bridge-ip "$BRIDGE_IP")
          [ -n "$REVERSE_PORT" ] && cmd+=(--reverse-port "$REVERSE_PORT")
          [ -n "$AUTO_PREFERRED" ] && cmd+=(--auto-preferred "$AUTO_PREFERRED")
          [ -n "$AUTO_FAILOVER_DELAY" ] && cmd+=(--auto-failover-delay "$AUTO_FAILOVER_DELAY")
          [ "$AUTO_FAILBACK" = "false" ] && cmd+=(--no-auto-failback)
          [ -n "$AUTO_FAILBACK_PROBE" ] && cmd+=(--auto-failback-probe "$AUTO_FAILBACK_PROBE")
        elif [ -n "$REVERSE_PORT" ]; then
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
        PSK_STAGE_OK=1
        if [ -n "$PSK" ]; then
          PSK_PATH="${WYTUNNEL_ETC_DIR}/${ROUTE_ID}.psk"
          if ! mkdir -p "$WYTUNNEL_ETC_DIR" || ! printf '%s\n' "$PSK" | atomic_write "$PSK_PATH" 0600; then
            OUT_MSG="failed to stage psk file ${PSK_PATH}"
            RC=1
            PSK_STAGE_OK=0
          else
            cmd+=(--psk-file "$PSK_PATH")
          fi
        fi
        if [ "$PSK_STAGE_OK" -eq 1 ]; then
          [ -n "$VERSION" ] && cmd+=(--version "$VERSION")
          [ -n "$REPO" ] && cmd+=(--repo "$REPO")
          OUT_MSG="$("${cmd[@]}" 2>&1)" || RC=$?
        fi
      fi
      ;;

    stop_wytunnel)
      ROUTE_ID="$(json_str routeId)"
      if [[ ! "$ROUTE_ID" =~ $UUID_RE ]]; then
        OUT_MSG="invalid routeId"
        RC=2
      else
        OUT_MSG="$(bash "${BRIDGE_DIR}/scripts/install-wytunnel-bridge.sh" --route-id "$ROUTE_ID" --remove 2>&1)" || RC=$?
      fi
      ;;

    stage_wypie)
      VERSION="$(json_str version)"
      REPO="$(json_str repo)"
      DOWNLOAD_BASE_URL="$(json_str downloadBaseUrl)"
      DOWNLOAD_TOKEN="$(json_str downloadToken)"
      SHA256_AMD64="$(json_str sha256Amd64)"
      SHA256_ARM64="$(json_str sha256Arm64)"
      if [[ ! "$VERSION" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]]; then
        OUT_MSG="invalid WyPie version"
        RC=2
      elif [ -n "$REPO" ] && [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
        OUT_MSG="invalid WyPie repo"
        RC=2
      elif [ -n "$DOWNLOAD_BASE_URL" ] && [[ ! "$DOWNLOAD_BASE_URL" =~ ^https://[^[:space:]\"\'\<\>]+$ ]]; then
        OUT_MSG="invalid WyPie downloadBaseUrl"
        RC=2
      elif [ -n "$DOWNLOAD_TOKEN" ] && [[ ! "$DOWNLOAD_TOKEN" =~ ^[A-Za-z0-9._-]+$ ]]; then
        OUT_MSG="invalid WyPie downloadToken"
        RC=2
      else
        cmd=(bash "${BRIDGE_DIR}/scripts/install-wypie-bridge.sh" --download-only --version "$VERSION")
        [ -n "$REPO" ] && cmd+=(--repo "$REPO")
        TOK_TMP=""
        if [ -n "$DOWNLOAD_BASE_URL" ]; then
          case "$(uname -m)" in
            x86_64|amd64) ARCH="amd64"; EXPECTED_SHA="$SHA256_AMD64" ;;
            aarch64|arm64) ARCH="arm64"; EXPECTED_SHA="$SHA256_ARM64" ;;
            *) ARCH=""; EXPECTED_SHA="" ;;
          esac
          if [ -z "$ARCH" ] || [[ ! "$EXPECTED_SHA" =~ ^[0-9a-fA-F]{64}$ ]]; then
            OUT_MSG="missing valid sha256 for host arch"
            RC=2
          else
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
        fi
        if [ "$RC" -eq 0 ]; then
          OUT_MSG="$("${cmd[@]}" 2>&1)" || RC=$?
        fi
        if [ -n "$TOK_TMP" ]; then
          rm -f -- "$TOK_TMP"
          TOK_TMP=""
        fi
      fi
      ;;

    apply_wypie)
      ROUTE_ID="$(json_str routeId)"
      REMOTE_PORT="$(json_num remotePort)"
      NODE_IP="$(json_str nodeIp)"
      BRIDGE_IP="$(json_str bridgeIp)"
      TRANSPORT_PORT="$(json_num transportPort)"
      PSK="$(json_str psk)"
      ENABLE_ESP="$(json_bool enableEsp)"
      ENABLE_TCP2="$(json_bool enableTcp2)"
      TCP2_START="$(json_num tcp2PortStart)"
      TCP2_END="$(json_num tcp2PortEnd)"
      CITADEL_SLOTS="$(json_num citadelSlots)"
      WORKHORSE_SLOTS="$(json_num workhorseSlots)"
      DUTY_QUANTUM="$(json_num dutyQuantumBytes)"
      RATCHET_INTERVAL="$(json_num ratchetIntervalSecs)"
      ENABLE_CANARY="$(json_bool enableCanary)"
      CANARY_INTERVAL="$(json_num canaryIntervalMs)"
      GRANT_PPS="$(json_num grantPps)"
      CONNECT_MODE="$(json_str connectMode)"
      REVERSE_PORT="$(json_num reverseTransportPort)"
      AUTO_PREFERRED="$(json_str autoPreferredDirection)"
      AUTO_FAILOVER_DELAY="$(json_num autoFailoverDelaySec)"
      AUTO_FAILBACK="$(json_bool autoFailback)"
      AUTO_FAILBACK_PROBE="$(json_num autoFailbackProbeSec)"
      ENABLE_SYNAPSE="$(json_bool enableSynapse)"
      L35_PROTOS="$(json_str_array l35Protos)"
      ENABLE_ICMP_REPLY="$(json_bool enableIcmpReply)"
      ENABLE_STUN_MORPH="$(json_bool enableStunMorph)"
      TLS_LISTEN="$(json_str tlsListen)"
      TLS_REMOTE="$(json_str tlsRemote)"
      TLS_DECOY="$(json_str tlsDecoy)"
      TLS_SNI="$(json_str tlsSni)"
      QUIC_BIND="$(json_str quicBind)"
      QUIC_REMOTE="$(json_str quicRemote)"
      QUIC_DECOY="$(json_str quicDecoy)"
      ALT_TLS_LISTEN="$(json_str altTlsListen)"
      ALT_TLS_REMOTE="$(json_str altTlsRemote)"
      SRTP_BIND="$(json_str srtpBind)"
      SRTP_REMOTE="$(json_str srtpRemote)"
      SSH_LISTEN="$(json_str sshListen)"
      SSH_REMOTE="$(json_str sshRemote)"
      SSH_DECOY="$(json_str sshDecoy)"
      TCP2_MODE="$(json_str tcp2Mode)"
      CDN_WS_LISTEN="$(json_str cdnWsListen)"
      CDN_WS_REMOTE="$(json_str cdnWsRemote)"
      CDN_WS_HOST="$(json_str cdnWsHost)"
      CDN_WS_PATH="$(json_str cdnWsPath)"
      CDN_WS_TLS="$(json_bool cdnWsTls)"
      CDN_WS_SPKI_PIN="$(json_str cdnWsSpkiPin)"
      TURN_BIND="$(json_str turnBind)"
      TURN_RELAY="$(json_str turnRelay)"
      TURN_CHANNEL="$(json_num turnChannel)"
      IPV6_ANYIP_PREFIX="$(json_str ipv6AnyipPrefix)"
      IPV6_ANYIP_PEER_PREFIX="$(json_str ipv6AnyipPeerPrefix)"
      IPV6_ANYIP_PEER_ADDR="$(json_str ipv6AnyipPeerAddr)"
      IPV6_ANYIP_ZERO_HEADER="$(json_bool ipv6AnyipZeroHeader)"
      CHIRAL_BIPARTITE_AF="$(json_bool chiralBipartiteAf)"
      PQ_HYBRID="$(json_bool pqHybrid)"
      TLS_PQ_CLIENT_HELLO="$(json_bool tlsPqClientHello)"
      TLS_STREAM_QUANTUM_BYTES="$(json_num tlsStreamQuantumBytes)"
      ADAPT_PROBE_SECS="$(json_num adaptProbeSecs)"
      MIRAGE_MODE="$(json_str mirageMode)"
      MORPH_PROFILE="$(json_str morphProfile)"
      PARASITE_PROFILE="$(json_str parasiteProfile)"
      FIREWALL_PEER_IPV6="$(json_str firewallPeerIpv6)"
      FIREWALL_TURN_RELAY_IP="$(json_str firewallTurnRelayIp)"
      VERSION="$(json_str version)"
      REPO="$(json_str repo)"
      if [[ ! "$ROUTE_ID" =~ $UUID_RE ]] || ! is_port "$REMOTE_PORT" || ! is_ipv4 "$NODE_IP" || ! is_port "$TRANSPORT_PORT"; then
        OUT_MSG="invalid route/port/nodeIp fields"
        RC=2
      elif [ -n "$BRIDGE_IP" ] && ! is_ipv4 "$BRIDGE_IP"; then
        OUT_MSG="invalid bridgeIp"
        RC=2
      elif [ -z "$PSK" ] || [[ ! "$PSK" =~ $PSK_RE ]]; then
        OUT_MSG="invalid psk"
        RC=2
      elif [ -n "$CONNECT_MODE" ] && [ "$CONNECT_MODE" != "forward" ] && [ "$CONNECT_MODE" != "reverse" ] && [ "$CONNECT_MODE" != "auto" ]; then
        OUT_MSG="invalid connectMode"
        RC=2
      elif [ -n "$REVERSE_PORT" ] && ! is_port "$REVERSE_PORT"; then
        OUT_MSG="invalid reverseTransportPort"
        RC=2
      elif [ -n "$AUTO_PREFERRED" ] && [ "$AUTO_PREFERRED" != "forward" ] && [ "$AUTO_PREFERRED" != "reverse" ]; then
        OUT_MSG="invalid autoPreferredDirection"
        RC=2
      elif [ -n "$L35_PROTOS" ] && ! validate_l35_protos "$L35_PROTOS"; then
        OUT_MSG="invalid l35Protos"
        RC=2
      elif [ -n "$TLS_LISTEN" ] && ! is_socket_addr "$TLS_LISTEN"; then
        OUT_MSG="invalid tlsListen"
        RC=2
      elif [ -n "$TLS_REMOTE" ] && ! is_socket_addr "$TLS_REMOTE"; then
        OUT_MSG="invalid tlsRemote"
        RC=2
      elif [ -n "$TLS_DECOY" ] && ! is_socket_addr "$TLS_DECOY"; then
        OUT_MSG="invalid tlsDecoy"
        RC=2
      elif [ -n "$TLS_SNI" ] && { [ "${#TLS_SNI}" -gt 253 ] || [[ ! "$TLS_SNI" =~ $SNI_RE ]]; }; then
        OUT_MSG="invalid tlsSni"
        RC=2
      elif [ -n "$QUIC_BIND" ] && ! is_socket_addr "$QUIC_BIND"; then
        OUT_MSG="invalid quicBind"
        RC=2
      elif [ -n "$QUIC_REMOTE" ] && ! is_socket_addr "$QUIC_REMOTE"; then
        OUT_MSG="invalid quicRemote"
        RC=2
      elif [ -n "$QUIC_DECOY" ] && ! is_socket_addr "$QUIC_DECOY"; then
        OUT_MSG="invalid quicDecoy"
        RC=2
      elif [ -n "$ALT_TLS_LISTEN" ] && ! is_socket_addr "$ALT_TLS_LISTEN"; then
        OUT_MSG="invalid altTlsListen"
        RC=2
      elif [ -n "$ALT_TLS_REMOTE" ] && ! is_socket_addr "$ALT_TLS_REMOTE"; then
        OUT_MSG="invalid altTlsRemote"
        RC=2
      elif [ -n "$SRTP_BIND" ] && ! is_socket_addr "$SRTP_BIND"; then
        OUT_MSG="invalid srtpBind"
        RC=2
      elif [ -n "$SRTP_REMOTE" ] && ! is_socket_addr "$SRTP_REMOTE"; then
        OUT_MSG="invalid srtpRemote"
        RC=2
      elif [ -n "$SSH_LISTEN" ] && ! is_socket_addr "$SSH_LISTEN"; then
        OUT_MSG="invalid sshListen"
        RC=2
      elif [ -n "$SSH_REMOTE" ] && ! is_socket_addr "$SSH_REMOTE"; then
        OUT_MSG="invalid sshRemote"
        RC=2
      elif [ -n "$SSH_DECOY" ] && ! is_socket_addr "$SSH_DECOY"; then
        OUT_MSG="invalid sshDecoy"
        RC=2
      elif [ -n "$TCP2_MODE" ] && [ "$TCP2_MODE" != "stateful" ] && [ "$TCP2_MODE" != "phantom" ] && [ "$TCP2_MODE" != "half-chiral" ]; then
        OUT_MSG="invalid tcp2Mode"
        RC=2
      elif [ -n "$CDN_WS_LISTEN" ] && ! is_socket_addr "$CDN_WS_LISTEN"; then
        OUT_MSG="invalid cdnWsListen"
        RC=2
      elif [ -n "$CDN_WS_REMOTE" ] && ! is_socket_addr "$CDN_WS_REMOTE"; then
        OUT_MSG="invalid cdnWsRemote"
        RC=2
      elif [ -n "$CDN_WS_HOST" ] && { [ "${#CDN_WS_HOST}" -gt 253 ] || [[ ! "$CDN_WS_HOST" =~ $SNI_RE ]]; }; then
        OUT_MSG="invalid cdnWsHost"
        RC=2
      elif [ -n "$CDN_WS_PATH" ] && [[ ! "$CDN_WS_PATH" =~ $PATH_RE ]]; then
        OUT_MSG="invalid cdnWsPath"
        RC=2
      elif [ -n "$CDN_WS_SPKI_PIN" ] && [[ ! "$CDN_WS_SPKI_PIN" =~ $SPKI_PIN_RE ]]; then
        OUT_MSG="invalid cdnWsSpkiPin"
        RC=2
      elif [ "$CDN_WS_TLS" = "true" ] && [ -z "$CDN_WS_SPKI_PIN" ]; then
        OUT_MSG="cdnWsTls requires cdnWsSpkiPin"
        RC=2
      elif [ -n "$CDN_WS_SPKI_PIN" ] && [ "$CDN_WS_TLS" != "true" ]; then
        OUT_MSG="cdnWsSpkiPin requires cdnWsTls"
        RC=2
      elif [ -n "$TURN_BIND" ] && ! is_socket_addr "$TURN_BIND"; then
        OUT_MSG="invalid turnBind"
        RC=2
      elif [ -n "$TURN_RELAY" ] && ! is_socket_addr "$TURN_RELAY"; then
        OUT_MSG="invalid turnRelay"
        RC=2
      elif [ -n "$TURN_CHANNEL" ] && { ! [[ "$TURN_CHANNEL" =~ ^[0-9]+$ ]] || [ "$TURN_CHANNEL" -lt 16384 ] || [ "$TURN_CHANNEL" -gt 32767 ]; }; then
        OUT_MSG="invalid turnChannel"
        RC=2
      elif [ -n "$IPV6_ANYIP_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PREFIX"; then
        OUT_MSG="invalid ipv6AnyipPrefix"
        RC=2
      elif [ -n "$IPV6_ANYIP_PEER_PREFIX" ] && ! is_ipv6_anyip_prefix "$IPV6_ANYIP_PEER_PREFIX"; then
        OUT_MSG="invalid ipv6AnyipPeerPrefix"
        RC=2
      elif [ -n "$IPV6_ANYIP_PEER_ADDR" ] && ! is_ipv6 "$IPV6_ANYIP_PEER_ADDR"; then
        OUT_MSG="invalid ipv6AnyipPeerAddr"
        RC=2
      elif [ "$IPV6_ANYIP_ZERO_HEADER" = "true" ] && { [ -z "$IPV6_ANYIP_PREFIX" ] || [ -z "$IPV6_ANYIP_PEER_PREFIX" ]; }; then
        OUT_MSG="ipv6AnyipZeroHeader requires ipv6AnyipPrefix and ipv6AnyipPeerPrefix"
        RC=2
      elif [ -n "$TLS_STREAM_QUANTUM_BYTES" ] && { ! [[ "$TLS_STREAM_QUANTUM_BYTES" =~ ^[0-9]+$ ]] || { [ "$TLS_STREAM_QUANTUM_BYTES" -ne 0 ] && { [ "$TLS_STREAM_QUANTUM_BYTES" -lt 65536 ] || [ "$TLS_STREAM_QUANTUM_BYTES" -gt 134217728 ]; }; }; }; then
        OUT_MSG="invalid tlsStreamQuantumBytes"
        RC=2
      elif [ -n "$ADAPT_PROBE_SECS" ] && { ! [[ "$ADAPT_PROBE_SECS" =~ ^[0-9]+$ ]] || [ "$ADAPT_PROBE_SECS" -lt 5 ] || [ "$ADAPT_PROBE_SECS" -gt 3600 ]; }; then
        OUT_MSG="invalid adaptProbeSecs"
        RC=2
      elif [ -n "$MIRAGE_MODE" ] && [ "$MIRAGE_MODE" != "off" ] && [ "$MIRAGE_MODE" != "citadel" ] && [ "$MIRAGE_MODE" != "full" ]; then
        OUT_MSG="invalid mirageMode"
        RC=2
      elif [ -n "$MORPH_PROFILE" ] && [ "$MORPH_PROFILE" != "auto" ] && [ "$MORPH_PROFILE" != "uniform" ] && [ "$MORPH_PROFILE" != "srtp" ] && [ "$MORPH_PROFILE" != "quic" ] && [ "$MORPH_PROFILE" != "dns-edns0" ]; then
        OUT_MSG="invalid morphProfile"
        RC=2
      elif [ -n "$PARASITE_PROFILE" ] && [ "$PARASITE_PROFILE" != "off" ] && [ "$PARASITE_PROFILE" != "openssh-git" ] && [ "$PARASITE_PROFILE" != "webrtc-720p" ] && [ "$PARASITE_PROFILE" != "dot-853" ]; then
        OUT_MSG="invalid parasiteProfile"
        RC=2
      elif [ -n "$FIREWALL_PEER_IPV6" ] && ! is_ipv6 "$FIREWALL_PEER_IPV6"; then
        OUT_MSG="invalid firewallPeerIpv6"
        RC=2
      elif [ -n "$FIREWALL_TURN_RELAY_IP" ] && ! is_ipv4 "$FIREWALL_TURN_RELAY_IP" && ! is_ipv6 "$FIREWALL_TURN_RELAY_IP"; then
        OUT_MSG="invalid firewallTurnRelayIp"
        RC=2
      else
        PSK_PATH="${WYPIE_ETC_DIR}/${ROUTE_ID}.psk"
        if ! mkdir -p "$WYPIE_ETC_DIR" || ! printf '%s\n' "$PSK" | atomic_write "$PSK_PATH" 0600; then
          OUT_MSG="failed to stage psk file ${PSK_PATH}"
          RC=1
        else
          cmd=(
            bash "${BRIDGE_DIR}/scripts/install-wypie-bridge.sh"
            --route-id "$ROUTE_ID"
            --remote-port "$REMOTE_PORT"
            --node-ip "$NODE_IP"
            --transport-port "$TRANSPORT_PORT"
            --psk-file "$PSK_PATH"
          )
          [ -n "$BRIDGE_IP" ] && cmd+=(--bridge-ip "$BRIDGE_IP")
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
          [ "$CDN_WS_TLS" = "true" ] && cmd+=(--cdn-ws-tls)
          [ -n "$CDN_WS_SPKI_PIN" ] && cmd+=(--cdn-ws-spki-pin "$CDN_WS_SPKI_PIN")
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
          if [ -n "$MIRAGE_MODE" ] && [ "$MIRAGE_MODE" != "off" ]; then
            cmd+=(--mirage-mode "$MIRAGE_MODE")
          fi
          if [ -n "$MORPH_PROFILE" ] && [ "$MORPH_PROFILE" != "auto" ]; then
            cmd+=(--morph-profile "$MORPH_PROFILE")
          fi
          if [ -n "$PARASITE_PROFILE" ] && [ "$PARASITE_PROFILE" != "off" ]; then
            cmd+=(--parasite-profile "$PARASITE_PROFILE")
          fi
          [ -n "$FIREWALL_PEER_IPV6" ] && cmd+=(--firewall-peer-ipv6 "$FIREWALL_PEER_IPV6")
          [ -n "$FIREWALL_TURN_RELAY_IP" ] && cmd+=(--firewall-turn-relay-ip "$FIREWALL_TURN_RELAY_IP")
          [ -n "$VERSION" ] && cmd+=(--version "$VERSION")
          [ -n "$REPO" ] && cmd+=(--repo "$REPO")
          OUT_MSG="$("${cmd[@]}" 2>&1)" || RC=$?
        fi
      fi
      ;;

    stop_wypie)
      ROUTE_ID="$(json_str routeId)"
      if [[ ! "$ROUTE_ID" =~ $UUID_RE ]]; then
        OUT_MSG="invalid routeId"
        RC=2
      else
        OUT_MSG="$(bash "${BRIDGE_DIR}/scripts/install-wypie-bridge.sh" --route-id "$ROUTE_ID" --remove 2>&1)" || RC=$?
      fi
      ;;

    set_frps)
      ENABLED="$(json_bool enabled)"
      if [ "$ENABLED" = "true" ]; then
        OUT_MSG="$(bash "${BRIDGE_DIR}/scripts/toggle-frps.sh" --enable 2>&1)" || RC=$?
      elif [ "$ENABLED" = "false" ]; then
        OUT_MSG="$(bash "${BRIDGE_DIR}/scripts/toggle-frps.sh" --disable 2>&1)" || RC=$?
      else
        OUT_MSG="enabled must be true or false"
        RC=2
      fi
      ;;

    *)
      OUT_MSG="unsupported action ${ACTION:-empty}"
      RC=2
      ;;
  esac

  if [ "$RC" -eq 0 ]; then
    log "op ${OP_ID} (${ACTION}) succeeded: ${OUT_MSG}"
    write_result "$OP_ID" "$ACTION" "succeeded" "true" "${OUT_MSG:-ok}"
  else
    log "op ${OP_ID} (${ACTION}) failed (rc=${RC}): ${OUT_MSG}"
    write_result "$OP_ID" "$ACTION" "failed" "false" "${OUT_MSG:-failed (rc=${RC})}"
  fi
done
