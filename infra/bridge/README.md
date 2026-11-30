# Bridge host (frps)

`install-bridge.sh` sets up a whole AWG 3.1 node bridge host: it runs
`install-frps.sh` (the single frp server) and then installs the bridge-agent as
the Docker Compose service in `compose.yaml`. The panel prints the exact command
(and a `--dry-run` variant) when you add a bridge: `bridge-add` in the CLI,
`setupCommands` in the API. `install-frps.sh` keeps its own interface and can
still be run alone.

## Install location

The bridge has no deployer. Copy this directory to the host once (and again
after updates; the tests directory is not needed):

```sh
rsync -a --exclude tests infra/bridge/ root@<bridge-host>:/opt/amnezia-bridge/
# or: scp -r infra/bridge root@<bridge-host>:/opt/amnezia-bridge
```

Nodes need nothing extra: `scripts/add-node.sh` copies `infra/node`
(including `scripts/install-frpc.sh`) to `/opt/amnezia-panel-node/`; re-run it
to sync an existing node.

## Run

```sh
sudo sh /opt/amnezia-bridge/install-bridge.sh --bridge-id <id> --control-port 7000 --udp-start 41000 --udp-end 41031 \
  --agent-image <name@sha256:digest> [--no-network-tuning] [--dry-run]
```

The panel's setup command already carries `--agent-image <repo>@sha256:<digest>`:
the Control API puts the newest compatible image of the approved bridge-agent
repository there (`BRIDGE_AGENT_IMAGE_REPOSITORY` on the panel; its worker
resolves the tag to a digest). When none is available the command has no
`--agent-image` and the UI and `bridge-add` say so; you can also pass the image
by hand with `--agent-image` or `BRIDGE_AGENT_IMAGE`. The image must be pinned by
digest (a tag is refused, exit 2) and come from the approved repository: exactly
`--agent-repository` / `BRIDGE_AGENT_IMAGE_REPOSITORY` when given, else any
`ghcr.io/<path>/bridge-agent`. Without an image the frps is installed, the
output says `bridge-agent NOT installed` and the script exits 60: run it again
with the image. The agent step runs after, and never rolls back or restarts, a
working frps.

With an image the installer first checks the host prerequisites (docker, the
compose plugin, systemd and systemctl, curl, sha256sum, and bash and flock for the
updater) and refuses with exit 61 before it touches anything, then runs frps,
creates the update spool, pulls the digest, starts the service and, once
`/healthz` answers, writes the **pin file** `/etc/amnezia-bridge/agent/image.pin`
(mode 0600: `BRIDGE_AGENT_IMAGE_REPOSITORY` and `BRIDGE_AGENT_IMAGE`). The pin
records the repository and the digest that was last verified running. Which file
is authoritative: `agent.env` holds the image Compose RUNS; `image.pin` holds the
last known-good one (the rollback target). The setup command passes
`--agent-repository`, so the pin records the repository the panel approved. The
bridge-agent updater takes the approved repository from its own unit and the
digest from the panel's request, never from the pin's repository line, and uses the pin only
to restore the previous image (see "bridge-agent updates" below).

## The bridge-agent image

`services/bridge-agent/Dockerfile` builds it (multi-stage, pinned bases, `dist`
plus `package.json`, healthcheck on the unauthenticated `/healthz`; non-root by
default and run as root by `compose.yaml`, see below). It carries the label
`io.amnezia.bridge-agent.api-version`, which the panel checks against the API
versions it supports. Its version is the `services/bridge-agent/package.json`
version, released independently of the panel and the node-agent: push the tag
`bridge-agent-vX.Y.Z` (it must equal that version; the workflow refuses a
mismatch) and `.github/workflows/release-bridge-agent.yml` builds and pushes
`ghcr.io/<owner>/<repo>/bridge-agent:X.Y.Z` (no `latest`, tags only, no GitHub
Release). Set `BRIDGE_AGENT_IMAGE_REPOSITORY=ghcr.io/<owner>/<repo>/bridge-agent`
in `infra/prod/.env`; the worker offers the newest tag at or above 0.1.0 whose
API version label is supported (an image without the label is judged by the
version alone).

Run `--dry-run` first: it reads the real listeners and unit state, prints
`PLAN:` lines and the firewall rules, and changes nothing. A repeat with the
same inputs is a no-op; a different bridge id, control port or pool on a host
that already has a config stops with the conflicting field (exit 20).

On the node side, `install-frpc.sh` normally needs no overrides. If Docker
publishes the AWG port on a specific IPv4 address, append
`--local-ip <that address>`; `--local-udp-port <udp>` must equal the observed
host port. Both are checked against `docker port amnezia-awg3`.

## Network tuning (BBR, `fq`, and socket buffers)

FRP carries AWG UDP datagrams over a long-lived TLS/TCP control/work connection
(`transport.tls`, with a 6 MiB Yamux stream window in FRP 0.50+). On stock Linux
defaults (`cubic`, `pfifo_fast` or `fq_codel`, 208 KiB socket buffers, and
`tcp_slow_start_after_idle = 1`), cross-border packet reordering and short idle
gaps between video chunks can collapse `cwnd` to a few segments and stall media
downloads even when link bandwidth is plentiful.

By default, both `install-frps.sh` (bridge host) and `install-frpc.sh` (node
host) write `/etc/modules-load.d/amnezia-bbr.conf` and
`/etc/sysctl.d/99-amnezia-network-tuning.conf`, load `tcp_bbr`, apply `sysctl`,
and replace the default-route NIC qdisc with `fq` before starting or restarting
`frps`/`frpc` (without touching `amnezia-awg3`):

| Parameter | Bridge (`install-frps.sh`) | Node (`install-frpc.sh`) | Purpose |
| --- | --- | --- | --- |
| `net.core.default_qdisc` + live `tc` on NIC | `fq` | `fq` | Enables BBR pacing on the active NIC without a reboot |
| `net.ipv4.tcp_congestion_control` | `bbr` | `bbr` | Avoids `cubic` throughput collapses on packet reordering |
| `net.core.rmem_max` / `wmem_max` | `16777216` (16 MiB) | `16777216` (16 MiB) | Covers `amneziawg-go`'s 7 MiB UDP buffer request and TCP autotuning |
| `net.core.rmem_default` / `wmem_default` | `2097152` (2 MiB) | `2097152` (2 MiB) | Gives `frps`/`frpc`/`docker-proxy` UDP sockets burst headroom |
| `net.ipv4.tcp_rmem` / `tcp_wmem` | `4096 131072 16777216` / `4096 65536 16777216` | same | Lets the FRP TCP tunnel exceed Yamux's 6 MiB window on 50–160 ms links while keeping idle sockets small |
| `net.core.netdev_max_backlog` | `8192` | `4096` | Reduces ingress queue drops during video bursts |
| `net.ipv4.tcp_slow_start_after_idle` | `0` | `0` | Keeps the long-lived FRP TCP window warm across chunk pauses |
| `net.ipv4.tcp_notsent_lowat` | `16384` | `16384` | Bounds kernel send-queue bufferbloat inside the FRP stream |
| `net.ipv4.tcp_mtu_probing` / `tcp_no_metrics_save` | `1` / `1` | `1` / `1` | Handles PMTU drops and avoids caching stale low `ssthresh` |

Live kernel steps (`modprobe`, `sysctl -p`, `tc qdisc replace`) warn and
continue if a VPS kernel lacks `tcp_bbr` or `tc` so installs never abort on
limited kernels.

### Choosing defaults vs `--no-network-tuning`

| Host profile | Recommendation |
| --- | --- |
| Dedicated bridge host or standard 1 GiB+ VPN node | **Keep the default.** Linux allocates socket buffers lazily only when queued packets exist, and a node only opens a handful of UDP sockets (`amneziawg-go`, `docker-proxy`, `frpc`), while the kernel's `udp_mem`/`tcp_mem` ceilings still cap total memory. |
| Very tight 512 MiB VPS or multi-tenant host running many unrelated UDP services | Pass **`--no-network-tuning`** (or edit `/etc/sysctl.d/99-amnezia-network-tuning.conf` to `rmem_default`/`wmem_default = 1048576` and `tcp_rmem`/`tcp_wmem` max `8388608`, then pass `--no-network-tuning` on future installer re-runs so your custom values stay intact). |
| Host with existing operator-managed `sysctl` / `tc` rules | Pass **`--no-network-tuning`** to `install-bridge.sh`, `install-frps.sh`, and/or `install-frpc.sh` so neither file is written or applied. |

*Transport note:* FRP stays on forced TLS/TCP by default because cross-border
filters frequently throttle or drop raw UDP and QUIC between bridge and node
datacenters. BBR + `fq` + `tcp_slow_start_after_idle = 0` + expanded buffers
mitigate most TCP-over-TCP stalls while preserving TLS transit compatibility and
`bridge-agent` telemetry.

## The bridge-agent service

`compose.yaml` runs one service (`amnezia-bridge-agent`) with
`docker compose --project-name amnezia-bridge-agent --env-file /etc/amnezia-bridge/agent/agent.env -f /opt/amnezia-bridge/compose.yaml`.
The fixed parts are interface requirements for the image:

- `network_mode: host`, no published ports: the agent listens on
  `127.0.0.1:7600` only (`BRIDGE_AGENT_LISTEN`), which only a host-network
  container exposes to the host's SSH forwarding.
- It runs as uid 0 with all capabilities dropped, a read-only root filesystem and
  `no-new-privileges`: the agent refuses token and dashboard-credential files that
  group or others can read, and `install-frps.sh` requires `dashboard.env` to stay
  `0600` and root-owned, so the container must read both as root.
- Mounted read-only: `/etc/amnezia-bridge/agent/api-token` and
  `/etc/amnezia-bridge/frp/dashboard.env`. The image must ship `package.json`
  next to `dist/` (the agent reads its version from it).
- Environment from the env file: `BRIDGE_ID`, `BRIDGE_APPLIED_CONTROL_PORT`,
  `BRIDGE_APPLIED_UDP_START`, `BRIDGE_APPLIED_UDP_END`,
  `BRIDGE_AGENT_IMAGE_REPOSITORY` (the approved repository: `--agent-repository`,
  else the image's own), plus the fixed token and dashboard paths,
  `BRIDGE_FRPS_URL=http://127.0.0.1:7500` and the update spool path.
- The only read-write mount is the update spool's `requests/` directory; its
  `results/` directory is mounted read-only. No Docker socket.

`/etc/amnezia-bridge/agent/api-token` (mode 0600) is generated on the host the
first time and never again; its value is never printed or passed as an argument.
`agent.env` holds no secret. When the agent listens on `127.0.0.1:<port>` and
`GET /healthz` answers, the installer prints only the bridge id, the listener,
the token file path and the host's ed25519 SSH fingerprint.

## bridge-agent updates (host updater)

The panel's **Update agent** (Bridges tab) and `bridge-agent-update --confirm`
reach the agent's `POST /v1/update`; the agent never touches Docker. The host's
systemd updater does the replacement:

| Piece | Where | Owner |
| --- | --- | --- |
| Request spool | `/var/lib/amnezia-bridge/update/requests/<operation id>.json` | written by the agent (its one read-write mount), read and removed by the updater |
| Results | `/var/lib/amnezia-bridge/update/results/<operation id>.json` | written by the updater, read-only to the agent (so a replaced agent still answers `GET /v1/update`) |
| Journal | `/var/lib/amnezia-bridge/updater/journal` (+ the previous pin) | updater only, root, never mounted |
| Lock | `/run/amnezia-bridge-updater` (flock on the directory) | updater only |
| Units | `amnezia-bridge-agent-update.path` / `.service` (`ExecStart=/bin/bash /opt/amnezia-bridge/bridge-agent-update.sh`) | installed and enabled by `install-bridge.sh` after the pin exists |

`amnezia-bridge-agent-update.path` starts the service while a `*.json` request
or a journal exists. `bridge-agent-update.sh`, under the lock:

1. Re-validates the request independently: the file name and body name the same
   operation id, the repository equals the unit's `BRIDGE_AGENT_UPDATE_REPO`
   (never the pin's repository line), the digest is a full `sha256`, `notAfter`
   is a valid time. A refused request ends `failed` with a fixed code.
2. Reads the clock; past `notAfter` the intent ends `expired` and is never
   claimed. Otherwise it **claims** it (result `queued`, journal), reads the
   clock again, and only then starts (`picked_up`). The agent reports a result
   verbatim and judges only an unclaimed request by the clock, so an `expired`
   answer is never followed by a start. An operation id that has any result is
   never applied again (replays are removed).
3. `staging`: needs a known-good pin (`image.pin`) to roll back to, then
   `docker pull --platform linux/amd64 <repo>@<digest>`. No image is ever removed.
4. `replacing`: rewrites `BRIDGE_AGENT_IMAGE` in `agent.env` (whole file, renamed)
   and runs `docker compose --project-name amnezia-bridge-agent ... up --detach
   --no-deps --no-build bridge-agent`. frps (a host service) is never touched.
5. `health_check`: the container `amnezia-bridge-agent` runs exactly the
   requested reference and image id, `/v1/identity` names the enrolled bridge id
   (from `agent.env`) and lists the `update.v1` capability, and an authenticated `/v1/status` answers for it with
   `frps.reachable=true` (30 attempts, 2 s apart). The token is passed to curl on
   stdin, never as an argument.
6. Pass: the pin moves to the candidate, result `succeeded`. Fail: `agent.env` and
   the pin are restored to the previous known-good image, the agent is recreated
   the same way. Rollback verifies the image, identity and FRP health even if the
   previous image lacks `update.v1`. The result is `rolled_back` with the
   candidate failure code or `rollback_failed` if verification fails.
   A request for the digest that already runs recreates nothing and succeeds only
   if the checks pass (else `failed CURRENT_AGENT_UNHEALTHY`).

An interrupted run (crash, reboot, the unit's 900 s timeout) leaves the journal and
the request, so the unit starts again: before the replacement the operation ends
`failed UPDATE_INTERRUPTED`; after it the running agent is checked and either
accepted or rolled back. Nothing is applied twice.

Error codes in results are fixed (`DIGEST_INVALID`, `REPOSITORY_NOT_APPROVED`,
`OPERATION_MISMATCH`, `NOT_AFTER_INVALID`, `UPDATER_NOT_CONFIGURED`,
`NO_KNOWN_GOOD_PIN`, `PULL_FAILED`, `IMAGE_PLATFORM_MISMATCH`,
`CANDIDATE_START_FAILED`, `HEALTH_IMAGE_MISMATCH`, `HEALTH_AGENT_UNREACHABLE`,
`HEALTH_IDENTITY_MISMATCH`, `HEALTH_CAPABILITY_MISSING`, `HEALTH_STATUS_FAILED`, `HEALTH_FRPS_UNREACHABLE`,
`ROLLBACK_START_FAILED`, `ROLLBACK_VERIFICATION_FAILED`, `UPDATE_INTERRUPTED`,
...); details, including docker output, are only in
`journalctl -u amnezia-bridge-agent-update.service`.

Check on the host: `systemctl status amnezia-bridge-agent-update.path`,
`ls /var/lib/amnezia-bridge/update/requests`, `cat /var/lib/amnezia-bridge/update/results/<id>.json`.
Re-running `install-bridge.sh` reinstalls the image given on its command line: after
an update, pass the image from `image.pin`.

If systemd reports a start-limit-hit for the updater (repeated failing starts),
clear it with `systemctl reset-failed amnezia-bridge-agent-update.service amnezia-bridge-agent-update.path`
and re-check the path unit.

## Management tunnel and enrollment

The panel reaches the agent over a supervised SSH forward on the panel host, the
same pattern as the node tunnels (`docs/NODE-CONNECT.md`). On the **panel host**:

```sh
sudo sh scripts/add-bridge-tunnel.sh --bridge-id <id> --bridge-host <bridge ipv4> \
  --host-key-fingerprint SHA256:<printed by the installer> [--ssh-key <panel->bridge key>] [--dry-run]
```

It scans the bridge's ed25519 host key, requires the fingerprint to match what the
installer printed, writes a dedicated known_hosts file and an autossh unit
`panel-tunnel-bridge-<id>` with `StrictHostKeyChecking=yes`, allocating the local
port from the same pool as the node tunnels, then checks the agent's `/healthz`
through it. The panel host's key must be authorized for the bridge host. It prints
the management URL (`http://host.docker.internal:<port>`) and the enrollment
command, which pipes the token from the bridge host into the CLI's stdin:

```sh
cd /opt/amnezia-panel/infra/prod && \
ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/amnezia-panel/bridge-known-hosts/<id> \
    -o GlobalKnownHostsFile=/dev/null -i <panel->bridge key> root@<bridge ip> \
    cat /etc/amnezia-bridge/agent/api-token | \
  docker compose exec -T -e CONTROL_API_URL=http://127.0.0.1:3001 control-api \
    node /app/apps/cli/dist/main.js bridge-enroll <id> \
    --api-url=http://host.docker.internal:<port> --api-key-file=- --confirm
```

`-T` keeps the piped token on the CLI's stdin inside the container; the script
prints this command with your values filled in. With a workstation CLI the
equivalent is `... | amnezia-panel bridge-enroll ... --api-key-file=- --confirm`.

The management URL must be allowed by `VPN_BRIDGE_MANAGEMENT_HOSTS`.

## Lab verification (real hosts)

Automated tests cover the scripts with stubs and the agent, poller and read model
with fakes. Before the first production bridge, run once on real hosts: two node
routes registered on one bridge (two `install-frpc.sh` units); stop one frpc and
check only that route's registration changes in `bridges --json`; stop the
management tunnel unit and check the bridge turns `down`/`stale` while the active
route's clients still pass traffic; restart the bridge-agent
(`docker restart amnezia-bridge-agent`) and check both routes report again. Keep
public management-port checks (TCP 7600 and 7500 must not be reachable from the
internet; TCP 7000 only from trusted node addresses) separate from the user UDP probe.

**bridge-agent update and rollback with real traffic** (not automated; the
updater is tested with stubs and was exercised against real Docker with a local
registry and a fake frps dashboard only). With two node routes active on one
bridge and an AWG client connected through each:

- [ ] Before: record `systemctl show amnezia-frps -p MainPID -p ActiveEnterTimestamp`
      and both routes' registration markers (`bridges --json`).
- [ ] Keep traffic running through both routes (for example `ping -i 0.2` through
      the tunnel, or a long download) for the whole procedure.
- [ ] Upgrade to a new approved digest from the panel. Expect the operation to
      pass `acknowledged`/`running` (contact may be lost while the agent is
      replaced) and end `succeeded`; `docker inspect amnezia-bridge-agent` shows the
      new digest; `image.pin` and `agent.env` carry it.
- [ ] Request a deliberately bad candidate (an approved-repository digest whose
      container does not answer, prepared for the lab only). Expect `rolled_back`
      with a `HEALTH_*` code, the previous digest running, `image.pin` unchanged.
- [ ] Optional (the automated tests cover it): a failed rollback needs the
      previous image to fail too without touching frps, for example remove it
      locally (`docker image rm <previous>`) and block registry egress while the bad
      candidate is checked. Expect `rollback_failed ROLLBACK_START_FAILED`, then
      reinstall the pinned image with `install-bridge.sh`.
- [ ] After each step: frps `MainPID` and `ActiveEnterTimestamp` unchanged, both
      registration markers unchanged, no traffic gap on either route beyond the
      agent's own management contact.
- [ ] Interrupt an update during `replacing` (`systemctl kill -s KILL
      amnezia-bridge-agent-update.service`): the unit starts again from the journal
      and ends `rolled_back UPDATE_INTERRUPTED` or `succeeded`, never applies twice.

## What it does

- Pins frp v0.72.0 (linux amd64 or arm64), downloads it from the official
  GitHub release and checks the SHA-256 digests hard-coded in the script
  (`sha256sum -c`) before extracting to `/opt/amnezia-frp/0.72.0/frps`.
- Writes `/etc/amnezia-bridge/frp/frps.toml` to a temp file, runs
  `frps verify`, then moves it into place and enables `amnezia-frps.service`.
  If validation or start fails, the previous config stays or is restored.
- frps settings: token auth from a file, `transport.tls.force = true`,
  `allowPorts` = the UDP pool, dashboard on `127.0.0.1:7500` only.

## Files you provide (trusted channel, before the first run)

| File | Mode | Content |
| --- | --- | --- |
| `/etc/amnezia-bridge/frp/token` | 0600 | the shared bridge token (copied to each trusted node as `/etc/amnezia-node/frp/<bridge-id>/token`) |
| `/etc/amnezia-bridge/frp/server.key` | 0600 | frps TLS private key |
| `/etc/amnezia-bridge/frp/server.crt` | 0644 | frps certificate signed by the bridge CA, with the bridge IPv4 as a SAN |

The bridge CA certificate goes to each node as `/etc/amnezia-node/frp/<bridge-id>/ca.crt`
(0644); frpc verifies the frps certificate against it. Secrets never appear in
command arguments, configs or script output.

The operator issues the server certificate with the bridge CA before installing
frps. Keep the CA private key off the bridge and nodes. The route's **Check bridge
TLS certificate** command uses OpenSSL 3 and the installed CA on the node to verify
the certificate currently served by frps. It checks the chain and bridge IP,
prints the expiry, and warns within 30 days of expiry without changing services.
When renewing with the same CA, replace the server certificate and key, restart
frps in a maintenance window, then verify from a trusted node. frps loads the
certificate at startup. When changing CAs, distribute a bundle with both CAs to
the nodes before switching the server certificate, then remove the old CA after
verification.

### Creating them for a new bridge (OpenSSL 3)

Run on a trusted operator machine, not on the bridge or a node: the CA key
stays there (or offline) and is only needed to issue or renew the bridge
certificate. Keep the directory mode 0700 and out of any repository.

```sh
umask 077
mkdir -p bridge-<name> && cd bridge-<name>
BRIDGE_IP=203.0.113.10        # the bridge's registered public IPv4

# Bridge CA: EC P-256, 10 years.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 \
  -subj "/CN=Amnezia bridge CA <name>" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout ca.key -out ca.crt

# frps certificate: the bridge IPv4 as an IP SAN; clientAuth as well as
# serverAuth so the same leaf can later enroll for automatic rotation.
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -subj "/CN=<name>" -keyout server.key -out server.csr
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth,clientAuth\nsubjectAltName=IP:%s\n' "$BRIDGE_IP" > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 1095 -extfile server.ext -out server.crt
rm -f server.csr server.ext

# Shared frp token.
head -c 48 /dev/urandom | base64 | tr -d '\n=+/' | head -c 56 > token

openssl verify -CAfile ca.crt server.crt
```

Place the files through SSH stdin, so no secret is ever an argument:

```sh
b() { ssh root@"$BRIDGE_IP" "$@"; }
b 'install -d -m 0755 /etc/amnezia-bridge && install -d -m 0700 /etc/amnezia-bridge/frp'
b 'umask 077; cat > /etc/amnezia-bridge/frp/token'      < token
b 'umask 077; cat > /etc/amnezia-bridge/frp/server.key' < server.key
b 'cat > /etc/amnezia-bridge/frp/server.crt; chmod 644 /etc/amnezia-bridge/frp/server.crt' < server.crt
# Optional, for the agent's certificate monitoring (see below):
b 'install -d -m 0755 /etc/amnezia-bridge/frp-trust && cat > /etc/amnezia-bridge/frp-trust/ca.crt' < ca.crt
b "printf '%s\n' $BRIDGE_IP > /etc/amnezia-bridge/frp-trust/public-ip"
```

Each node then gets `token` (0600) and `ca.crt` (0644) in
`/etc/amnezia-node/frp/<bridge-id>/` the same way. Verify from a node with the
route's `checkTls` command before installing frpc.

## Certificate monitoring and automatic rotation

For monitoring, create the root-owned directory `/etc/amnezia-bridge/frp-trust`
with mode 0755. Place the public CA bundle in `ca.crt` and the bridge's registered
IPv4 in `public-ip`, both root-owned and mode 0644. Update the agent with the
matching Compose file so it can read the public trust directory. The bridge card
reports the certificate served on the FRP control listener independently of the
dashboard. The same check works with certificates issued manually.

To enable rotation, provision these components once:

1. **Issuer.** Set up a dedicated [Smallstep CA](https://smallstep.com/docs/step-ca/getting-started/)
   with an [intermediate under the existing root](https://smallstep.com/docs/tutorials/intermediate-ca-new-ca/).
   Keep the root signing key offline and restrict issuance to the bridge IPs
   you administer. Enroll the bridge's first leaf with its exact IPv4 SAN and
   both `serverAuth` and `clientAuth`. For an existing bridge, generate the new
   leaf key and CSR on the bridge, sign the CSR on the trusted issuer host, and
   return the certificate chain. Apply the pair with `--apply-pending` below.
   Subsequent rotations use `step ca rekey` over mTLS. Install the Smallstep CLI
   on the bridge. Set the CA leaf lifetime longer than the renewal threshold,
   and the threshold longer than the interval between maintenance windows.
2. **Verifier.** Put the current `amnezia-panel` CLI on a trusted host with its
   normal Control API admin credentials and a working bridge-capable probe.
   Create a dedicated SSH identity for the bridge, pin the verifier's host key,
   and restrict the public key on the verifier to the following forced command.
   The account needs the CLI on its trusted `PATH`. The bridge holds its SSH
   identity, while Control API credentials stay on the verifier.

   ```text
   restrict,command="/bin/sh /opt/amnezia-bridge/frps-tls-gate-command.sh <bridge-id>" <bridge-verifier-public-key>
   ```

   Put the private SSH identity at `/etc/amnezia-bridge/frp-verify/id_ed25519`
   and the verified host key at `/etc/amnezia-bridge/frp-verify/known_hosts`.
   Probe checks run before and after restart on the currently active routes.
   If a registration changes during the probe run, verification fails.
   A retiring route can still serve old exports, so automatic rotation waits
   until those routes have been retired. Stagger maintenance windows across
   bridges sharing a probe.
3. **Timer.** Install OpenSSL 3 and the OpenSSH client on the bridge. Copy the
   rotation scripts and systemd units from this directory to
   `/opt/amnezia-bridge` and `/etc/systemd/system` respectively. Install
   `frps-tls-issue.sh` and `frps-tls-gate-ssh.sh` executable and root-owned. Create
   `/etc/amnezia-bridge/frp-tls-rotate.env` as root with mode 0600 and fill in the
   values for this bridge. For example:

   ```dotenv
   FRPS_TLS_CA_URL=https://issuer.example.invalid:9000
   BRIDGE_TLS_GATE=/opt/amnezia-bridge/frps-tls-gate-ssh.sh
   BRIDGE_TLS_GATE_REMOTE=frp-verify@verifier.example.invalid
   BRIDGE_TLS_RENEW_BEFORE_SEC=1209600
   BRIDGE_TLS_WINDOW_UTC=03:00-03:30
   ```

   Run `sudo systemctl daemon-reload` and enable the boot guard with
   `sudo systemctl enable --now amnezia-frps-tls-boot-restore.service`. It selects
   the previous certificate before frps starts if a reboot interrupted rotation.
   After confirming the maintenance window, enable the schedule with
   `sudo systemctl enable --now amnezia-frps-tls-rotate.timer`. Each rotation
   stops frps briefly and verifies the new live certificate and a newly
   requested AWG run before committing. If checks fail, it restores the
   previous pair and checks recovery. Monitor
   `journalctl -u amnezia-frps-tls-rotate.service` for issuance, verification, and
   rollback results.

To apply a pre-issued pair, place its chain and key in the root-only
`/etc/amnezia-bridge/frp/.tls-pending` directory as `server.crt` and `server.key`
(key mode 0600). Enable the boot guard and run the rotation script with
`--apply-pending` and the same settings in the maintenance window:

```sh
sudo systemd-run --wait --collect \
  --property=EnvironmentFile=/etc/amnezia-bridge/frp-tls-rotate.env \
  /bin/bash /opt/amnezia-bridge/frps-tls-rotate.sh --apply-pending
```

Use `--recover` with the same settings to recover an interrupted transaction.
The same verification and rollback gates apply. If the previous certificate
has already expired, recover it through an operator maintenance window before
enabling automatic rotation.

The installer creates `/etc/amnezia-bridge/frp/dashboard.env` once (mode 0600,
`FRPS_DASHBOARD_USER` and `FRPS_DASHBOARD_PASSWORD`, random). frps reads it as
its unit environment file, and the bridge-agent uses the same credentials with
basic auth against `http://127.0.0.1:7500/api/serverinfo` and
`/api/proxy/udp`.

The bridge card shows the last fresh CPU, free RAM and filesystem sample from
the bridge agent. Disk usage describes the filesystem holding the agent token
mount. The FRP counters cover the current day as reported by frps and reset
when frps restarts.

## Firewall (the script prints these, it changes none)

- Control TCP port: allow only the trusted node source addresses.
- UDP pool: open to VPN clients.
- TCP 7500: keep closed (loopback only).

Allow each node's **outgoing** address, which is not always its public VPN
address: on each node `ip -4 route get <bridge-ip>` shows the `src` it uses.
For example, with ufw (SSH first, so the session survives):

```sh
ufw allow 22/tcp
ufw allow 41000:41031/udp
for ip in 198.51.100.11 198.51.100.12; do   # every node's outgoing IPv4
  ufw allow proto tcp from "$ip" to any port 7000
done
ufw default deny incoming && ufw default allow outgoing && ufw --force enable
```

Check from a host that is not a node that the control port does not answer,
and from a node that it does. A node that cannot reach the bridge at all can
use a relay (`install-frpc.sh --control-via`, see the bridges runbook).

## WyTunnel transport (optional FRP replacement)

Bridges support two per-route transports: **`frp_tcp`** (classic FRP over forced TLS/TCP) and **`wytunnel`** ([`wyrtensi/wytunnel`](https://github.com/wyrtensi/wytunnel) — Rust FakeTCP UDP tunnel with optional persistent multi-tunnel pool, seamless staggered auto-rotation, and zero TCP-over-TCP meltdown).

- **Multi-tunnel pool (default 10 tunnels/node):** each WyTunnel route keeps `N` FakeTCP streams warm between bridge and node (`--pool-size 10`), sticky-routes client sessions across healthy streams with sub-millisecond failover, and gracefully rotates individual streams on schedule (`--pool-rotate-interval 2700`, `--pool-rotate-drain 5`) so no single FakeTCP flow lives forever and users notice zero interruption.
- **Bridge side:** `sudo bash /opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh --route-id <id> --remote-port <udp> --node-ip <node-ip> --transport-port <tcp> --udp-pool-start <udp-start> --pool-size 10 --pool-rotate-interval 2700 --pool-rotate-drain 5 [--dry-run]`. Creates `amnezia-wytunnel-client@<route-id>.service`, writes a metadata file atomically under `/run/amnezia-wytunnel/` (mounted read-only into `amnezia-bridge-agent`), and binds a root-accessible Unix metrics socket (`/run/amnezia-wytunnel/client-<route-id>.sock`) that `bridge-agent` polls for live pool health, RTT, rotations, and failovers.
- **Node side:** `sudo bash /opt/amnezia-panel-node/scripts/install-wytunnel-node.sh --route-id <id> --bridge-ip <bridge-ip> --remote-port <udp> --transport-port <tcp> --udp-pool-start <udp-start> --pool-mode [--local-udp-port <awg-udp>] [--dry-run]`. Creates `amnezia-wytunnel-server@<route-id>.service` deriving its TUN interface from `--transport-port` and forwarding straight to the local AWG 3.1 UDP listener.
- **Zero-overhead inactive FRP:** when switching a node route from `frp_tcp` to `wytunnel`, stop and disable the unused `frpc` unit on the node (`systemctl disable --now amnezia-frpc@<route-id>`). When a bridge has no FRP routes left, mark `frpsEnabled = false` in the panel (or `bridge-update <id> --frps=off`) and run `sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --disable` on the bridge host so `amnezia-frps.service` consumes **0 RAM / 0 CPU** and the panel does not raise false `FRPS_UNREACHABLE` alerts.

- **Updating the binary:** both installers default to the WyTunnel release in their `--version` help. `--download-only` stages a release without changing the live one. Otherwise, if the running process is not the target binary, the installer restarts the requested route, then every other active route that shares the binary, one at a time, and checks each. This briefly interrupts each of them. If one fails, the old binary is put back and every changed route is restarted.

## Exit codes

0 success or no-op, 2 bad arguments, 11 protected file missing or unsafe,
12 download or checksum failure, 13 `frps verify` rejected the config,
20 conflict with the existing install, 21 a needed local port is already bound,
50 frps did not start or listen. `install-bridge.sh` adds 60 (no agent image: frps installed, agent not), 61 (a host prerequisite missing: docker, compose, systemd/systemctl, curl, sha256sum, bash, flock, or the updater files), 62 (token or env file unsafe), 63 (pull or compose start failed), 64 (agent not listening on loopback or `/healthz` failing), 65 (the updater units could not be installed or enabled; the agent runs). The node-side helper
`infra/node/scripts/install-frpc.sh` documents its own codes in its header.

## Tests

`node --test infra/bridge/tests/*.mjs scripts/tests/add-bridge-tunnel.test.mjs` (PATH stubs, no real frp binary, Docker or systemd runs).
`bridge-agent-update.test.mjs` drives the real updater with stub `docker`, `curl`,
`systemctl` and `date`; `bridge-agent-update-contract.test.mjs` pins the agent's
update states to the panel's contract and the updater's codes and fields.
