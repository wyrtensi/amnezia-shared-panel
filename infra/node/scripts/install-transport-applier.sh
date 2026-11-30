#!/usr/bin/env bash
# Idempotent install of the host-side transport applier behind panel-driven
# WyTunnel / frpc cutovers on a VPN node. Run as root from the node directory:
#
#   sudo bash scripts/install-transport-applier.sh
#
# Then recreate only node-agent so it mounts the spool:
#
#   docker compose --env-file .env -f compose.yaml up -d --no-deps node-agent
set -euo pipefail

NODE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SPOOL_DIR="${NODE_TRANSPORT_SPOOL_DIR:-/var/lib/amnezia-node/transport}"
CONTAINER_UID="${NODE_AGENT_CONTAINER_UID:-10001}"
UNIT_DIR="${AMNEZIA_UNIT_DIR:-/etc/systemd/system}"
UNIT_SEARCH_DIRS="${AMNEZIA_UNIT_SEARCH_DIRS:-${UNIT_DIR} /run/systemd/system /usr/lib/systemd/system}"

validate_script() {
  [ -x /bin/bash ] || { echo "!! /bin/bash is missing or not executable"; exit 1; }
  { [ -f "$1" ] && [ -r "$1" ]; } || { echo "!! $1 is not readable"; exit 1; }
  /bin/bash -n "$1" || { echo "!! $1 has a Bash syntax error"; exit 1; }
}

reject_execstart_override() {
  local unit="$1" dir conf
  for dir in $UNIT_SEARCH_DIRS; do
    for conf in "$dir/$unit.d/"*.conf; do
      [ -f "$conf" ] || continue
      if grep -Eq '^[[:space:]]*ExecStart[[:space:]]*=' "$conf"; then
        echo "!! ${unit}: drop-in ${conf} overrides ExecStart"
        exit 1
      fi
    done
  done
}

verify_effective_execstart() {
  local unit="$1" script="$2" effective
  effective="$(systemctl show -p ExecStart --value "$unit" 2>/dev/null || true)"
  case "$effective" in
    *"argv[]=/bin/bash ${script} ;"*) ;;
    *) echo "!! ${unit}: effective ExecStart mismatch (${effective:-unreadable})"; exit 1 ;;
  esac
}

if [ "$(id -u)" -ne 0 ]; then
  echo "!! must run as root (sudo)"; exit 1
fi
[ -f "$NODE_DIR/compose.yaml" ] || { echo "!! no compose.yaml in ${NODE_DIR}"; exit 1; }
[ -f "$NODE_DIR/.env" ] || { echo "!! no .env in ${NODE_DIR}"; exit 1; }

APPLIER_SCRIPT="${NODE_DIR}/scripts/transport-apply.sh"
validate_script "$APPLIER_SCRIPT"
reject_execstart_override amnezia-node-transport.service

mkdir -p "$SPOOL_DIR"
chown "${CONTAINER_UID}:${CONTAINER_UID}" "$SPOOL_DIR"
chmod 0770 "$SPOOL_DIR"

mkdir -p "$UNIT_DIR"
svc_tmp="$(mktemp "${UNIT_DIR}/.amnezia-node-transport.service.XXXXXX")"
sed -e "s#/opt/amnezia-node#${NODE_DIR}#g" \
    -e "s#/var/lib/amnezia-node/transport#${SPOOL_DIR}#g" \
    "${NODE_DIR}/systemd/amnezia-node-transport.service" \
    >"$svc_tmp"
chmod 0644 "$svc_tmp"
mv -f "$svc_tmp" "${UNIT_DIR}/amnezia-node-transport.service"

path_tmp="$(mktemp "${UNIT_DIR}/.amnezia-node-transport.path.XXXXXX")"
sed -e "s#/var/lib/amnezia-node/transport#${SPOOL_DIR}#g" \
    "${NODE_DIR}/systemd/amnezia-node-transport.path" \
    >"$path_tmp"
chmod 0644 "$path_tmp"
mv -f "$path_tmp" "${UNIT_DIR}/amnezia-node-transport.path"

systemctl daemon-reload
verify_effective_execstart amnezia-node-transport.service "$APPLIER_SCRIPT"
systemctl enable --now amnezia-node-transport.path

echo "==> Installed amnezia-node-transport.path (${SPOOL_DIR} -> ${APPLIER_SCRIPT})"
