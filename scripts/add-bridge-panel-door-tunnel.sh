#!/bin/sh
# Open a dedicated supervised panel -> bridge reverse SSH tunnel for the
# bridge's HTTPS panel door (`panelDnsHostname`). Run ON THE PANEL HOST as root.
#
#   add-bridge-panel-door-tunnel.sh --bridge-id <uuid> --bridge-host <ipv4>
#       [--door-port 14443] [--panel-tls-target 127.0.0.1:443]
#       [--host-key-fingerprint <SHA256:...>] [--ssh-user root]
#       [--ssh-key <path>] [--dry-run]
#
#   add-bridge-panel-door-tunnel.sh --bridge-id <uuid> --remove [--dry-run]
#
# This unit (`panel-door-bridge-<bridge-id>.service`) is strictly isolated from
# the management tunnel (`panel-tunnel-bridge-<bridge-id>.service`). It binds
# ONLY on the bridge loopback interface (`-R 127.0.0.1:<door-port>:<target>`) so
# HAProxy on the bridge can forward SNI-matched HTTPS traffic back to the panel
# even when bridge -> foreign panel egress is blocked.
#
# Exit codes: 0 ok, 2 bad arguments, 40 host key missing/mismatch, 41 autossh
# missing, 42 remote listener check failed.
#
# Test seams (not for operators): AMNEZIA_SYSTEMD_DIR, AMNEZIA_PANEL_ETC,
# AMNEZIA_ALLOW_NONROOT, AMNEZIA_TUNNEL_WAIT.
set -eu

SYSTEMD_DIR="${AMNEZIA_SYSTEMD_DIR:-/etc/systemd/system}"
PANEL_ETC="${AMNEZIA_PANEL_ETC:-/etc/amnezia-panel}"
WAIT="${AMNEZIA_TUNNEL_WAIT:-20}"

info() { printf '%s\n' "$*"; }
plan() { printf 'PLAN: %s\n' "$*"; }
die() {
  code="$1"
  name="$2"
  shift 2
  printf 'ERROR[%s]: %s\n' "$name" "$*" >&2
  exit "$code"
}
usage_error() { die 2 E_USAGE "$*"; }

BRIDGE_ID=""
BRIDGE_HOST=""
DOOR_PORT=14443
PANEL_TLS_TARGET="127.0.0.1:443"
FINGERPRINT=""
SSH_USER=root
SSH_KEY="${PANEL_NODE_KEY:-/root/.ssh/panel_nodes_key}"
REMOVE=0
DRY_RUN=0

need_value() { [ "$#" -ge 2 ] || usage_error "$1 needs a value"; }
while [ "$#" -gt 0 ]; do
  case "$1" in
    --bridge-id) need_value "$@"; BRIDGE_ID="$2"; shift 2 ;;
    --bridge-host) need_value "$@"; BRIDGE_HOST="$2"; shift 2 ;;
    --door-port) need_value "$@"; DOOR_PORT="$2"; shift 2 ;;
    --panel-tls-target) need_value "$@"; PANEL_TLS_TARGET="$2"; shift 2 ;;
    --host-key-fingerprint) need_value "$@"; FINGERPRINT="$2"; shift 2 ;;
    --ssh-user) need_value "$@"; SSH_USER="$2"; shift 2 ;;
    --ssh-key) need_value "$@"; SSH_KEY="$2"; shift 2 ;;
    --remove) REMOVE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) usage_error "unknown argument: $1" ;;
  esac
done

printf '%s' "$BRIDGE_ID" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' ||
  usage_error "--bridge-id must be a lowercase UUID"

UNIT="panel-door-bridge-$BRIDGE_ID"
UNIT_FILE="$SYSTEMD_DIR/$UNIT.service"
KNOWN_HOSTS="$PANEL_ETC/bridge-known-hosts/$BRIDGE_ID"

if [ "$REMOVE" -eq 1 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    plan "disable and stop $UNIT"
    plan "remove $UNIT_FILE (leaving management tunnel and known_hosts untouched)"
    info "dry run: nothing was removed"
    exit 0
  fi
  if [ "${AMNEZIA_ALLOW_NONROOT:-0}" != 1 ] && [ "$(id -u)" -ne 0 ]; then
    die 2 E_USAGE "run as root (or use --dry-run to preview)"
  fi
  systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  info "removed $UNIT ($UNIT_FILE)"
  exit 0
fi

printf '%s' "$BRIDGE_HOST" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' ||
  usage_error "--bridge-host must be the bridge's IPv4 address"
case "$DOOR_PORT" in ''|*[!0-9]*) usage_error "--door-port must be an integer TCP port (1024..65535)" ;; esac
if [ "$DOOR_PORT" -lt 1024 ] || [ "$DOOR_PORT" -gt 65535 ]; then
  usage_error "--door-port must be in 1024..65535"
fi
case "$DOOR_PORT" in
  22|80|443|7000|7500|7600)
    usage_error "--door-port $DOOR_PORT conflicts with a reserved bridge port"
    ;;
esac
printf '%s' "$PANEL_TLS_TARGET" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5}$' ||
  usage_error "--panel-tls-target must be an IPv4:port literal (e.g. 127.0.0.1:443)"
TARGET_PORT="${PANEL_TLS_TARGET##*:}"
if [ "$TARGET_PORT" -lt 1 ] || [ "$TARGET_PORT" -gt 65535 ]; then
  usage_error "--panel-tls-target port must be in 1..65535"
fi
if [ -n "$FINGERPRINT" ]; then
  printf '%s' "$FINGERPRINT" | grep -Eq '^SHA256:[A-Za-z0-9+/]+$' ||
    usage_error "--host-key-fingerprint must look like SHA256:..."
fi
printf '%s' "$SSH_USER" | grep -Eq '^[a-z_][a-z0-9_-]*$' ||
  usage_error "--ssh-user is not a valid user name"
printf '%s' "$SSH_KEY" | grep -Eq '^/[A-Za-z0-9._/-]+$' ||
  usage_error "--ssh-key must be an absolute path without spaces"

if [ "$DRY_RUN" -eq 0 ] && [ "${AMNEZIA_ALLOW_NONROOT:-0}" != 1 ] && [ "$(id -u)" -ne 0 ]; then
  die 2 E_USAGE "run as root (or use --dry-run to preview)"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  if [ -f "$KNOWN_HOSTS" ]; then
    plan "reuse pinned host key file $KNOWN_HOSTS"
  elif [ -n "$FINGERPRINT" ]; then
    plan "scan ed25519 host key of $BRIDGE_HOST, require $FINGERPRINT, and write $KNOWN_HOSTS"
  else
    die 40 E_HOSTKEY "pinned host key file $KNOWN_HOSTS not found; pass --host-key-fingerprint SHA256:..."
  fi
  plan "write $UNIT_FILE: autossh -R 127.0.0.1:$DOOR_PORT:$PANEL_TLS_TARGET $SSH_USER@$BRIDGE_HOST, StrictHostKeyChecking=yes"
  plan "enable and start $UNIT"
  info "dry run: nothing was written or started"
  exit 0
fi

command -v autossh >/dev/null 2>&1 ||
  die 41 E_AUTOSSH "autossh is not installed on the panel host (apt-get install autossh)"

if [ ! -f "$KNOWN_HOSTS" ]; then
  [ -n "$FINGERPRINT" ] ||
    die 40 E_HOSTKEY "pinned host key file $KNOWN_HOSTS not found; pass --host-key-fingerprint SHA256:..."
  scanned="$(ssh-keyscan -t ed25519 -T 10 "$BRIDGE_HOST" 2>/dev/null || true)"
  [ -n "$scanned" ] || die 40 E_HOSTKEY "could not read the ed25519 host key of $BRIDGE_HOST"
  found="$(printf '%s\n' "$scanned" | ssh-keygen -lf - 2>/dev/null | awk '{print $2}' | head -n 1)"
  [ "$found" = "$FINGERPRINT" ] ||
    die 40 E_HOSTKEY "host key of $BRIDGE_HOST is ${found:-unreadable}, expected $FINGERPRINT; nothing was written"
  mkdir -p "$PANEL_ETC/bridge-known-hosts"
  printf '%s\n' "$scanned" >"$KNOWN_HOSTS"
  chmod 0644 "$KNOWN_HOSTS"
fi

cat >"$UNIT_FILE" <<UNITFILE
[Unit]
Description=Panel -> bridge HTTPS door reverse tunnel ($BRIDGE_ID)
After=network-online.target
Wants=network-online.target

[Service]
Environment=AUTOSSH_GATETIME=0
ExecStart=/usr/bin/autossh -M 0 -N \\
  -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \\
  -o ExitOnForwardFailure=yes \\
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$KNOWN_HOSTS \\
  -o GlobalKnownHostsFile=/dev/null \\
  -o IdentitiesOnly=yes -i $SSH_KEY \\
  -R 127.0.0.1:$DOOR_PORT:$PANEL_TLS_TARGET $SSH_USER@$BRIDGE_HOST
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNITFILE
chmod 0644 "$UNIT_FILE"
systemctl daemon-reload
systemctl enable --now "$UNIT" >/dev/null 2>&1
systemctl restart "$UNIT"

waited=0
until ssh -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$KNOWN_HOSTS" -o GlobalKnownHostsFile=/dev/null \
  -o IdentitiesOnly=yes -i "$SSH_KEY" "$SSH_USER@$BRIDGE_HOST" \
  "ss -H -ltn 'sport = :$DOOR_PORT' | grep -q '127\.0\.0\.1:$DOOR_PORT'" >/dev/null 2>&1; do
  [ "$waited" -lt "$WAIT" ] ||
    die 42 E_TUNNEL "bridge loopback listener 127.0.0.1:$DOOR_PORT did not appear (check: systemctl status $UNIT)"
  sleep 2
  waited=$((waited + 2))
done

info "panel door tunnel $UNIT active: $BRIDGE_HOST:127.0.0.1:$DOOR_PORT -> panel $PANEL_TLS_TARGET"
info "Update /etc/haproxy/haproxy.cfg on $BRIDGE_HOST (backend panel_host):"
info "  backend panel_host"
info "      mode tcp"
info "      server panel_tunnel 127.0.0.1:$DOOR_PORT check inter 5s fall 2 rise 2"
info "      server panel_direct <PANEL_PUBLIC_IP>:443 check inter 30s backup"
info "Tip: ensure sshd on $BRIDGE_HOST sets ClientAliveInterval 15 and ClientAliveCountMax 3 so 127.0.0.1:$DOOR_PORT releases within ~45s after a link drop."
