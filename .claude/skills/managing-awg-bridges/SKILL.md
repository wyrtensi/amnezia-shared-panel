---
name: managing-awg-bridges
description: Use when managing AWG 3.1 bridges, updating bridge-agent, switching bridge routes between FRP and WyTunnel (forward, reverse, or auto), fixing missing bridge transport.v1 or wytunnel.bidirectional.v1 capabilities, or configuring the bridge panel door reverse tunnel.
---

# Managing AWG bridges

## Overview

AWG 3.1 bridges run `amnezia-bridge-agent`, `amnezia-frps`, and per-route `amnezia-wytunnel-client@<route-id>` units sharing a single `/usr/local/bin/wytunnel_client` binary. Always operate through the owning panel's CLI (`docker compose -f compose.yaml -f compose.override.yaml exec -T control-api node apps/cli/dist/main.js <cmd>`), inspect live capabilities before cutovers, and account for shared-binary restarts across sibling routes.

If `FLEET.local.md` exists in the repo root, read it first for host addresses, panel ownership, co-tenants, and operator exclusions. Never write real hostnames, IPs, or domains from `FLEET.local.md` into git-tracked files.

## Pre-flight checks (read-only)

Run these before mutating any bridge or route:

```bash
CLI="docker compose -f compose.yaml -f compose.override.yaml exec -T control-api node apps/cli/dist/main.js"
$CLI bridges --json                # bridge IDs, agentVersion, agentCapabilities, routes, states
$CLI wytunnel-release --json       # verify >= v0.3.0 before using reverse/auto
$CLI nodes                         # verify target nodes are healthy and >= node-agent 1.3.x
```

Respect scope strictly:
- Filter routes by `state === "active"`. Do **not** touch `retiring` routes unless explicitly asked (existing imported user configs still depend on them).
- Never touch operator-excluded panels, bridges, or nodes.
- On the bridge host, verify no other process owns `reversePort/tcp` (`ss -Htlpn 'sport = :<port>'`) and `sysctl net.ipv4.ip_forward` is `1`.

## Updating `bridge-agent`

1. Preview without mutating:
   ```bash
   $CLI bridge-agent-update <bridge-id>
   ```
   If a newly published GHCR tag is not yet offered, wait for the worker's release poll or restart only `worker` (`docker compose -f compose.yaml -f compose.override.yaml restart worker`).
2. Apply and wait for `agentVersion` to advance:
   ```bash
   $CLI bridge-agent-update <bridge-id> --confirm
   $CLI bridge-agent-log <bridge-id>
   ```
3. **Host transport applier readiness (`.applier-ready`):**
   `bridge-agent >= 0.3.0` advertises `transport.v1` and `wytunnel.bidirectional.v1` only when `/var/lib/amnezia-bridge/transport/results/.applier-ready` exists inside the mounted `results/` spool (not the parent `/var/lib/amnezia-bridge/transport/` directory).
   - If a bridge upgraded from `< 0.3.0` already has `amnezia-bridge-transport.path` enabled/active, verify `/opt/amnezia-bridge/scripts/transport-apply.sh` and `install-wytunnel-bridge.sh` were reconciled from the new bundle (`grep -c -- '--connect-mode' /opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh`), then run:
     ```bash
     sudo systemctl start amnezia-bridge-transport.service
     ```
     This proves the systemd unit executes cleanly and atomically writes `/var/lib/amnezia-bridge/transport/results/.applier-ready` (`0644`). Do not blindly `touch` the marker without verifying the host scripts first.
   - Verify live capabilities immediately without leaking the bearer token into argv (the panel's `bridges --json` refreshes cached capabilities on agent version change or its 10-minute poll; `bridge-route-apply` checks live `/v1/identity`):
     ```bash
     printf 'header = "Authorization: Bearer %s"\n' "$(cat /etc/amnezia-bridge/agent/api-token)" \
       | curl -fsS -K - http://127.0.0.1:7600/v1/identity
     ```

## Switching route transport and `connectMode`

Apply **one active route at a time** (the panel serializes transport ops per bridge):

```bash
# 1. Dry-run (prints plan, changes nothing)
$CLI bridge-route-transport <route-id> --transport=wytunnel --connect-mode=auto

# 2. Persist and apply in one command (or omit --apply and run bridge-route-apply separately)
$CLI bridge-route-transport <route-id> --transport=wytunnel --connect-mode=auto --apply --confirm

# Optional standalone apply / stop / multi-IP target override:
$CLI bridge-route-apply <route-id> [--node-target-ip=<ipv4>] --json
$CLI bridge-route-apply <route-id> --stop --json
```

Useful `bridge-route-transport` flags:
- `--connect-mode=forward|reverse|auto` (`reverse`/`auto` require `wytunnel.bidirectional.v1` on both bridge and node, WyTunnel `>= v0.3.0`, and `poolSize >= 1`)
- `--reverse-port=<port|auto>`, `--preferred-direction=forward|reverse`, `--auto-failover-delay=<5..300>`, `--auto-failback=on|off`, `--auto-failback-probe=<30..3600>`
- `--node-target-ip=<ipv4|clear>` — pins a route on a multi-IP (`routed`) node to a specific public IPv4 without touching AWG or other routes
- `--handshake=none|tls_client_hello|http_ws_upgrade|custom`, `--fec=<K:M|off>` (max `64:16`)

### Shared-binary and offline-bridge rules

- **Shared binary ripple:** Every WyTunnel route on a bridge executes `/usr/local/bin/wytunnel_client`. Upgrading the first route from `v0.2.0` to `v0.3.0` swaps that symlink and restarts all other active `amnezia-wytunnel-client@*` units onto `v0.3.0` (`update_other_routes()`).
  - Require **`bridge-agent >= 0.3.2`** before upgrading a multi-route bridge from `v0.2.0` -> `v0.3.0` (earlier `0.3.0`/`0.3.1` scripts did not auto-migrate pre-v0.3.0 sibling `.env` files that lacked `--remote` in `EXTRA_ARGS`).
  - Warn the operator if an excluded node shares the same bridge: its bridge client will briefly restart onto `v0.3.0` (staying in `forward` mode; its node host is not touched).
- **Offline / blocked-GitHub bridge:** Pre-stage the verified binary manually before `bridge-route-apply`:
  ```bash
  sudo bash /opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh \
    --download-only --binary-dir /tmp/wt-bin --version v0.3.0 --sha256 <64-hex>
  ```

## Panel door reverse tunnel (`panelDoorMode`)

When a bridge proxies the panel HTTPS door (`panelDns`) and direct `bridge -> panel:443` is degraded or blocked:

```bash
# Modes: direct | auto (tunnel active + direct backup) | tunnel (tunnel only)
$CLI bridge-update <bridge-id> --panel-door-mode=auto --panel-door-port=14443 --confirm
$CLI bridges --json   # read panelDoorSetup.tunnelCommand and haproxyBackendSnippet
```

On the panel host, preview first with `--dry-run` before installing `scripts/add-bridge-panel-door-tunnel.sh`, then update HAProxy on the bridge using `infra/bridge/haproxy-panel-door.cfg.example`. Never overwrite unrelated HAProxy frontends or listeners.

## Post-change verification

Do not stop at exit code `0`. Pool-mode `bridge-route-apply` can return `ok: true` with `connected: false` while streams are still negotiating or failing over (`autoFailoverDelaySec`, default 15s). Wait 20 seconds, then verify:

1. `$CLI bridges --json`: confirm `version`, `connectMode`, `activeDirection` (`forward` / `reverse`), `healthyStreams === targetStreams`, `registration.status === "online"`.
2. Worker logs: `docker logs --since 5m amnezia-panel-worker-1 2>&1 | grep -c '"level":50'` equals `0`.
3. Excluded routes, `retiring` routes, `amnezia-frps`, `amnezia-awg3` (`StartedAt` and `conf == live` peers), and co-tenant containers remain intact.
4. If a route stays `0/10` / `dir=none`, run the `probing-bridge-connectivity` skill before retrying or changing modes.

## Common mistakes

| Mistake | Fix |
|---|---|
| Creating `.applier-ready` in `/var/lib/amnezia-bridge/transport/` | Container mounts only `requests/` and `results/`; marker belongs at `results/.applier-ready` via `systemctl start amnezia-bridge-transport.service` |
| Assuming `bridges --json` updates capabilities immediately | Worker caches capabilities up to 10 min unless `agentVersion` changed; verify live `/v1/identity` on `127.0.0.1:7600` |
| Upgrading a multi-route bridge from `v0.2.0` -> `v0.3.0` on `bridge-agent < 0.3.2` | Update `bridge-agent` to `>= 0.3.2` first so legacy sibling `.env` files are migrated atomically |
| Running `bridge-route-apply` on `retiring` routes | Filter strictly to `state === "active"` and respect operator exclusions |
| Passing bearer token on `curl -H` command line | Pipe `header = "Authorization: Bearer ..."` into `curl -K -` via stdin |
| Running `docker compose up` without `--no-deps` | Always pass `--no-deps` on both panel and bridge/node hosts to avoid touching `postgres`, `amnezia-awg3`, or co-tenants |
