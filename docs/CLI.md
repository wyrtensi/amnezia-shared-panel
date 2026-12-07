# CLI & command reference

Every command an operator or developer runs, for both halves of the system:

- **[Panel (control plane)](#panel--control-plane)** — the `pnpm` monorepo that
  runs web + control-api + worker + postgres.
- **[Node (data plane)](#node--data-plane)** — a Linux box running AmneziaWG 3.1
  (`awg3`) plus the node-agent the panel talks to.

`<...>` are placeholders — never paste real secrets, IPs, or domains into a doc.
The panel and a node update **independently**; a panel release never touches a
node and vice-versa.

---

## Panel — control plane

Monorepo root holds the workspaces `apps/web` (`@amnezia/web`), `apps/control-api`
(`@amnezia/control-api`), `apps/worker` (`@amnezia/worker`), `apps/cli`
(`@amnezia/cli`), `packages/contracts`, `packages/db`. Package manager `pnpm`,
Node ≥ 24. Two Compose stacks build one shared image from `infra/dev/Dockerfile`:
`infra/dev/compose.yaml` (local/dev) and `infra/prod/compose.yaml` (production,
tiny-host, pulls the image from GHCR).

### Dev — run locally

| Command | Dir | Purpose |
| --- | --- | --- |
| `pnpm install` | root | Install all workspace deps |
| `pnpm dev` | root | web + control-api + worker together in watch mode |
| `pnpm --filter @amnezia/web dev` | root | Just the web dev server (`next dev`) |
| `pnpm --filter @amnezia/control-api dev` | root | Just the control-api (`tsx watch`) |
| `pnpm --filter @amnezia/worker dev` | root | Just the worker (`tsx watch`) |
| `docker compose --env-file .env up --build` | `infra/dev` | Whole containerized dev stack; app at `http://127.0.0.1:3000` |

Local auth: the dev stack sets `ALLOW_DEV_IDENTITY=true` + `DEV_USER_EMAIL`
(default `admin@example.com`), so the web injects `x-dev-user-email` and you need
neither Cloudflare Access nor the Google login to sign in.

### Build / test / lint / typecheck

Run from the repo root; each fans out to every workspace (`pnpm -r --if-present`):

| Command | Purpose |
| --- | --- |
| `pnpm build` | Build all workspaces |
| `pnpm test` | Run all test suites |
| `pnpm test:coverage` | Tests with coverage |
| `pnpm lint` | ESLint everywhere |
| `pnpm typecheck` | `tsc --noEmit` everywhere |

Scope to one package with `pnpm --filter <name> <script>`, e.g.
`pnpm --filter @amnezia/web build`. CI (`.github/workflows/ci.yml`) runs
`lint → typecheck → build → db:migrate → test`; run those four before pushing.

### Database (Drizzle + Postgres)

Schema `packages/db/src/schema.ts`, migrations `packages/db/migrations/`.

| Command | Dir | Purpose |
| --- | --- | --- |
| `pnpm --filter @amnezia/db db:generate` | root | Generate a new SQL migration from schema changes |
| `pnpm --filter @amnezia/db db:migrate` | root | Apply forward-only migrations (needs `DATABASE_URL`) |

In a Compose stack a one-shot `migrate` service runs the compiled migrator
(`node dist/migrate.js`) to completion before control-api/web start — you rarely
call it by hand. Migrations are **forward-only**; undoing a destructive one means
a DB restore, not a down-migration.

### Deploy / update (production)

The live host runs `infra/prod` and **pulls** the published image
(`PANEL_IMAGE=ghcr.io/<owner>/amnezia-shared-panel:latest`). A release is cut by
tagging the public repo `vX.Y.Z`, which builds + pushes the image via
`.github/workflows/release.yml` (the tag is stamped into `GET /api/admin/version`).

| Command | Where | Purpose |
| --- | --- | --- |
| `bash infra/prod/update.sh` | server, repo root | **The update.** Backup DB → down → drop old image → pull → migrate → up → ps (data-safe; volumes untouched) |
| `docker compose -f infra/prod/compose.yaml ps` | server | Service status / health |
| `docker compose -f infra/prod/compose.yaml logs -f --tail 100 <svc>` | server | Follow logs for `web`/`control-api`/`worker`/`postgres` |
| `docker compose -f infra/prod/compose.yaml up -d <svc>` | server | Recreate one service (e.g. after editing `.env`) |

The **in-panel "Update" button** (Administration → Overview) does the same
`update.sh` via a host systemd worker, so admins never touch SSH. Install it once:

| Command | Where | Purpose |
| --- | --- | --- |
| `sudo bash infra/prod/install-updater.sh` | server, root | Install the `panel-updater.{service,path}` watcher + spool (one-time) |
| `systemctl status panel-updater.path` | server | Check the update watcher is armed |
| `journalctl -u panel-updater.service -n 50` | server | Read the last updater run |

Mechanism: `POST /api/admin/update` writes a trigger file to a spool the
control-api can write but that carries no Docker socket; a `systemd` path unit
sees it and runs `update.sh`. See [`UPDATE-MECHANISM.md`](./UPDATE-MECHANISM.md).

The dev-stack git-pull runbook (rebuild instead of pull) lives in
[`DEPLOY-UPDATE.md`](./DEPLOY-UPDATE.md); `scripts/deploy.sh [--build]` is its
safe wrapper (backup → pull/build → migrate → up).

### Ops — backup / restore

| Command | Dir | Purpose |
| --- | --- | --- |
| `scripts/backup-db.sh [out-dir]` | root | Timestamped gzipped `pg_dump` (default `./backups`) |
| `scripts/restore-db.sh <dump.sql.gz>` | root | Restore a dump into the running postgres |
| `COMPOSE_DIR=infra/prod bash scripts/backup-db.sh` | root | Back up a specific stack explicitly (rarely needed, see below) |

Overridable env: `COMPOSE_DIR`, `POSTGRES_USER`/`POSTGRES_DB` (default
`amnezia_panel`), `BACKUP_KEEP_COUNT` (default `14` newest dumps kept by
`backup-db.sh`; `0` disables pruning). Both scripts automatically pass
`compose.override.yaml` alongside `compose.yaml` when present, and
`restore-db.sh` stops `control-api` and `worker`, restores into a new database
and swaps it in, keeping the previous one (see `DEPLOY-UPDATE.md`). Both start
again only on a database that is confirmed live. An explicit
`COMPOSE_DIR` always wins; otherwise the script
auto-detects the deployed stack from which of `infra/prod/.env` /
`infra/dev/.env` exists on this host (both are git-ignored, so this is the
same signal `docker compose` itself needs to run) and prints which one it
picked. If neither — or both — exist, it refuses to guess and tells you to
set `COMPOSE_DIR` explicitly, rather than risk `pg_dump`/`psql` running
against the wrong database. `backups/` is git-ignored. Dumps are written
`0600` inside a `0700` directory (the script sets `umask 077` and tightens
`out-dir`), because a dump carries every user, email, role and traffic row.

### Ops — one-time cleanup after the whitelist profile was removed

`scripts/cleanup-whitelist-profile.sh` empties what migration `0035` refuses to
run over. That guard counts **every** `vpn_keys` row naming `ru_whitelist`,
`revoked` ones included, because deleting a row whose peer is still on a node
strands that peer: reconcile finds an orphan by the label the row carries, so
with the row gone nothing on the panel knows the peer exists. A key therefore
has to be revoked *and* purged before the upgrade, not merely revoked.

| Command | Dir | Purpose |
| --- | --- | --- |
| `bash scripts/cleanup-whitelist-profile.sh` | root | Report only: which keys still name the profile, and whether `.env` does |
| `bash scripts/cleanup-whitelist-profile.sh --confirm` | root | Revoke each key, wait for its node to confirm, purge the row, then clean `.env` |
| `bash scripts/cleanup-whitelist-profile.sh --confirm --timeout=300` | root | Same, waiting longer for a slow or briefly unreachable node |

It writes nothing to the database itself: every change goes through
`key-revoke` and `key-purge` on the panel's own admin API, run inside the
control-api container where `PANEL_IDENTITY_SECRET` already is, so no
credential has to be passed in. A key that does not reach `revoked` keeps its
row and is reported with its last job error — the script exits non-zero rather
than purging on hope.

**Run it before upgrading past v0.9.35.** The *running* panel performs the
revoke, and one older than v0.9.35 cannot finish a revoke whose peer is already
gone: it turns the node's `404` into a failed job and leaves the key in
`revoking` forever. On such a host, upgrade to v0.9.35 first, let the worker
drain, then run this.

The `.env` half removes a `ru_whitelist` entry from `RULE_FEEDS` and drops the
dead `RU_WHITELIST_POC_APPROVED`, after a timestamped backup, leaving every
other feed and variable untouched. If the removed profile is the *only* one in
`RULE_FEEDS` it refuses: an empty `RULE_FEEDS=[]` means "fetch nothing" while
deleting the variable hands the worker its built-in defaults, and choosing
between those is the operator's call, not a cleanup's.

### Bootstrap & admin CLI

Use `nodes --endpoints` to list the public IPv4 listeners and their independent
reachability. Add one with
`node-update <node-id> --endpoint-ip=<ipv4> [--endpoint-name=<name>]`.
Rename an address, disable it for new keys, or change its reachability and bridge settings with
`node-update <node-id> --endpoint-id=<address-id> [--endpoint-name=<name>] [--endpoint-enabled=true|false] [--endpoint-reachability=true|false] [--endpoint-bridge-mode=inherit|direct|bridge]`.
The bridge is configured on the node. An explicit key choice takes precedence over the address setting.
`inherit` follows the owner's policy, `direct` uses the node address, and `bridge` uses the node's active bridge when available. Without an active bridge, configs use a direct connection.
Keys without an explicit address follow the primary address's setting. Download and re-import the config to apply the change to an existing client.
Addresses on the same node share its per-user quota in per-node mode and its
physical peer capacity in both modes. Global mode caps the user's keys across all nodes.
Configure per-IP server order and availability via
`policy-set --endpointOrder=<uuid,…|none> --recommendedEndpointIds=<uuid,…|none> --allowedEndpointIds=<uuid,…|null>`
and per-user IP availability via `user-limit <user> <limit> --allowed-endpoints=<uuid,…|all|none>`.
Select an IP for an AWG 3.1 key with
`user-create-key <user> --node=<node-id> --endpoint=<address-id>`.

For a clipboard handoff, `GET /api/keys/:id/config?format=vpn&clipboard=true`
checks the final text length against the AmneziaVPN paste limit. A
`422 KEY_CLIPBOARD_TOO_LONG` response leaves the applied rule version unchanged.
The regular `.vpn` download remains available.

The **first admin** is provisioned by env, not a command: the first login by any
address in `BOOTSTRAP_ADMIN_EMAILS` becomes `admin`.

`apps/cli` (binary `amnezia-panel`) is a thin admin client over the control-api.
Build with `pnpm --filter @amnezia/cli... build`, then run `node apps/cli/dist/main.js
<cmd>` (or `pnpm --filter @amnezia/cli dev -- <cmd>`). It authenticates as an admin
via `CONTROL_API_URL` plus one of, in priority order:

1. **`PANEL_IDENTITY_SECRET`** (+ `CLI_ADMIN_EMAIL`, or the first `BOOTSTRAP_ADMIN_EMAILS`)
   — the CLI mints the same `x-panel-identity` token the web issues after login, so a
   **co-located operator is admin in production** without a browser. The panel host
   already holds this secret; run the CLI where it is set (e.g. inside the control-api
   container). This is the recommended production path.
2. A Cloudflare Access **service token** (`CF_ACCESS_CLIENT_ID` + `CF_ACCESS_CLIENT_SECRET`)
   when the CLI reaches the API **through** Cloudflare (the service token must be allowed
   by the app's policy and map to an admin).
3. `PANEL_ADMIN_EMAIL` (dev `x-dev-user-email`) — honoured only when the API runs in dev.

**Read** (add `--json` to any):

| Command | Purpose |
| --- | --- |
| `overview` / `users [--domain=<domain>]` / `keys [--device-type=<value>] [--node=<id>] [--needs-profile-warning] [--stale [--stale-days=N]]` / `nodes [--hosts]` / `audit [--limit=N] [--actor=people\|system] [--category=<subject>]` / `policy` | State snapshots. `users` has a `mode` column with each user's **effective** key-limit mode — `per_node` (the number is per server) or `global` (one shared total across every server) — and a `*` marks a mode set on that user rather than inherited from the panel-wide `keyLimitMode`; it is what says whether the `limit` beside it is a per-server number or a pool. Next to `mode`, the `bridge` column shows each user's **effective** AWG 3.1 bridge routing (`on`/`off`, with `*` marking an explicit per-user `useBridge` override set via `user-bridge` or the Users page rather than inherited from `policy-set --useBridge=`). `users --domain=<domain>` keeps only the users whose address sits on one email domain — the shell half of the Users page's domain picker, and the way to ask "is anyone from this company still in the panel" before a `cf-domains --remove`. `@company.tld` and `company.tld` are the same filter, so a domain pasted out of the Cloudflare dashboard's "emails ending in @company.tld" works as typed; the match is on the whole domain, so `company.tld` never admits `notcompany.tld` or `mail.company.tld`. The filter runs before `--json` as well as before the table, and a domain nobody is on prints `(none)` rather than failing — with no list of existing domains in a shell, "nobody" is the answer to the question. `keys` shows each key's stored **platform** beside the free-text device label — they can disagree, and after the T14 migration a key labelled `Laptop` legitimately reads platform `—` (`unspecified`) until someone re-classifies it — plus a `bridge` column showing whether the key routes through a bridge route or direct (policy vs pinned/direct override). `keys --device-type=<value>` filters to one platform (including `unspecified`), which is how to count what still needs re-classifying without opening `psql`. `keys --node=<id>` lists only the keys on one node — the non-destructive way to count what a `node-remove --with-keys` would take with it, without invoking that command for its refusal message. `keys --needs-profile-warning` lists the keys that pair a device whose client ignores route profiles with a split-tunnel profile; the listing adds a `route` column so each row shows the profile it was matched on. Since the create-key wizard stopped gating profiles by platform, and the key card's warning about that pair was removed with it, **any user can make this combination for themselves and nothing in the panel says so** — expect the count to grow, and treat this filter and the warning `user-create-key` prints as the only two places the pair is still visible. `keys --stale` lists the keys **nobody is using**, judged one key at a time on that key's own last handshake rather than on its owner's activity, and adds a `why` and a `stale` column so a listed row shows what it was matched on: `why=idle` is a key that has been used, last time more than 30 days ago (`--stale-days=N` moves the window); `why=never` is a key nobody has *ever* connected with **and** that is itself older than the window. A key issued this week that has not connected yet is deliberately **not** listed — it has no handshake for the same reason an abandoned key does, and flagging it would put every freshly provisioned key on the cleanup list. `--json` carries the ids plus `activity` and `staleFor` per key. `nodes` has an `address` column with the public address clients actually connect to — the node-agent's own `SERVER_PUBLIC_HOST` and, in brackets, the IPv4 address the panel resolved it to. A DNS name that resolved reads `vpn.example.com (203.0.113.10)`, one the panel could not resolve reads `vpn.example.com (unresolved)` (the same state the node card flags), a node configured with a bare IP reads just that IP, and `—` means the node runs an agent old enough not to report the field at all. `nodes --json` carries `publicHost`, `publicIp` and `publicIpResolvedAt` in full — the last is a diagnostic saying when the panel learned the address, not a freshness signal: the address is resolved once and kept. `nodes` also lists servers **in the order users see them** — `#` is that position and `-` marks a server nobody has placed, which therefore sorts last and cannot be recommended — with `rec` marking the recommended prefix and an `id` column so ids paste straight into `policy-set --nodeOrder=`. `policy` prints `(all)` for an unrestricted `allowedNodeIds` but `(none)` for an empty recommended list or server order, and ends with an `order check` line that re-validates the stored recommended-must-be-a-prefix rule: the API only checks it when accepting a write, so a row edited in SQL can violate it silently. `nodes` also carries an `agent` column: the node-agent version each node reported on the last poll, `—` for an agent old enough not to report it (before 1.1.14) or a node the panel has not polled yet. `nodes --hosts` answers the other half of that question — how the **panel** reaches each agent (`apiBaseUrl`), classified `ip`, `docker-local` (a compose service name or `host.docker.internal`, resolved by Docker rather than public DNS), `dns` or `unknown`. A `dns` row is the finding: the panel host resolves that name before every poll, and a resolver failure is indistinguishable from an unhealthy node. This is the audit in `docs/NODE-CONNECT.md`, "Use the IP address, not a DNS name", run as one command. `audit --actor=system` shows only the panel's own background work (the reconcile loop, the Access sync) and `--actor=people` only what a person did — on a quiet day the first outnumbers the second, which is what makes the log hard to read. `--category=<subject>` narrows to one subject and **folds the two spellings the table stores**: an `admin.<resource>.<verb>` event writes the REST resource name (`keys`, `users`) while a domain event writes the entity name (`vpn_key`, `user`), so `--category=keys` matches both and no operator has to know which spelling a given action happened to use. Both filters run before `--json` as well as before the table, and both are ANDed |
| `stale-keys [--days=N] [--all]` | **Who** is holding keys nobody uses, and how many each — the shell half of the admin overview's stale-key block, and the list to work down before running the cleanup below. One row per user with at least one stale key (`--all` keeps everyone, so the finding has a denominator), worst first: `stale` (= `idle` + `never`), `keys` — how many of their keys hold a peer on a node at all, `fresh` — how many are too young to have connected yet and therefore never counted as stale, and `oldest`, how long the longest-stale one has been that way. Counted per key on purpose: a user with one live phone and five abandoned laptop keys is active by every owner-level reading, and those five peers are exactly what this is for |
| `periods` | Every background period the panel runs on: what is set, the built-in default an unset one falls back to, and the range each accepts. See [Background periods](#background-periods) |
| `global-routes` | Admin-wide route additions / exclusions per split-tunnel profile. Site names left in a stored payload are listed marked `INACTIVE` |
| `rules [--profile=ru_blacklist]` | Every fetched route-rule version, grouped by profile: which feeds supply it, whether the profile is pinned, and each version's id, status, counts, fetch time and publish time. The provider name is derived from the version's stored `source_url`, so a version merged from several feeds names all of them. See [Route rule versions](#route-rule-versions) |
| `quota [--all]` | Key-limit requests (pending by default; `--all` = every state), with ids, the **target** server (its name, or `all servers`), `current → requested`, and date. Both the target and the `current → requested` numbers are reported **in that user's own key-limit mode**: under a global (shared) limit the per-server limits are dormant, so `current` is the pool and a request that named a server reads `all servers (request named …)` — approving it raises the total, not that server |
| `version` | Panel version + commit of the running control-api, the repository the image was built from, plus `awg3-client-floor` — the AmneziaVPN client release an AWG 3.1 key needs, served by the panel so the CLI and the install guide cannot disagree |
| `traffic [--days=N]` | Aggregate traffic series across all users (JSON) |
| `client-releases` | What the panel currently hands users as AmneziaVPN download links, per platform: the resolved release version, each link's kind (`store` / `installer` / `releasePage`), file name and size, plus the Android APK that backs the Google Play button and iOS's two alternate App Store listings (AmneziaVPN, then AmneziaWG — a separate, plain WireGuard-style client). Also shows `resolvedAt` and whether the panel is serving the **offline fallback** because it could not reach GitHub |

**User management** (every command below takes a user **id or email**):

| Command | Purpose |
| --- | --- |
| `user-create <email> [name] [--admin]` | Create a user or admin |
| `user-role <id\|email> <admin\|user>` | Promote / demote (the last admin is protected) |
| `user-limit <id\|email> <n\|default> [--node-limits=<uuid>:<n>,…\|none] [--allowed-nodes=all\|none\|uuid,…] [--mode=per_node\|global\|inherit]` | Set the user's key quota. The positional value is the flat limit (`default` clears the override). `--node-limits` **replaces** the per-node limits (`none`/empty clears them; `0` means no keys on that node); `--allowed-nodes` sets node availability (`all` clears the per-user override so the global list applies, `none` allows no node). `--mode` overrides **how the number is counted** for this user (`inherit` clears the override and the panel-wide `keyLimitMode` applies again): in `global` mode the number is one total across every server, and per-server limits are kept in the database but not applied — so a `--node-limits=` written in that mode is stored dormant and the command says so. An omitted flag leaves that part unchanged, and `--allowed-nodes`/`--mode` merge into the per-user policy override instead of replacing it |
| `user-disable <id\|email>` | Offboard: disable the user and revoke their keys |
| `user-enable <id\|email>` | Reinstate a disabled user |
| `user-notices-reset <id\|email> [--notice=install\|update]` | Put one user back in front of the panel's two interruptions: the **install step** after a new key, and the **update poster** in front of an existing one (the signature sheet on the QR, the clipboard and both config files). Both unless `--notice=` names one. These are counted on the user row (`install_notice_acks`, `update_notice_acks`), which is the point of the command — the counters are monotonic, nothing else lowers them, and before they existed the only way to make the install step reappear was to delete the person's key rows. That is also the bug they fix: the install step used to be inferred from the key's per-owner number, which is `max + 1` and therefore **falls** when an admin purges that owner's revoked rows, so a routine cleanup handed somebody on their fortieth key a first-key warning. Reachable from the Users page as well. **It cannot clear the browser's own quiet period**: after somebody signs, the update notice stays down for ten minutes in that browser, and a reset inside that window looks to them like nothing happened — the counter really is back to zero, the poster returns once those ten minutes are up |
| `user-delete <id\|email> --confirm` | **Rung two of the Delete-button ladder** — permanently removes an account already offboarded by `user-disable`. Refused with a distinct error unless the account is `disabled` (offboard it first) and unless it holds no key that could still hold a peer on a node — the same "live" state set `offboarded-purge` uses, never a second copy of it (revoke or purge the key first). Unlike `offboarded-purge`, it does **not** wait out `offboardedUserRetentionDays`: that window governs the panel acting on its own, not an admin naming one account and confirming. Deletes the user row and its revoked keys and writes `user.deleted` naming the admin who asked. Without `--confirm` it prints what it would do and deletes nothing |
| `user-policy <id\|email> [--json]` | Show a user's per-user `policyOverride` fields alongside the global defaults they override |
| `user-policy-set <id\|email> --<field>=<value\|inherit> …` | Merge partial per-user overrides into `policyOverride` without wiping unrelated keys. Supports every boolean `policy-set` field except panel-wide `autoPurgeOffboardedUsers`, plus `allowedProtocols`, `allowedNodeIds`, `allowedEndpointIds`, and `keyLimitMode`. Passing `inherit` or `default` removes that single field override so the user falls back to global policy |
| `user-nodes <id\|email> <all\|none\|uuid,…>` | Per-user node availability — `all` = every node, overriding the global allowed-node list (this is how an admin sees every node while regular users are limited). Merges only `allowedNodeIds` into `policyOverride` so `useBridge`, `keyLimitMode`, and other overrides stay intact |
| `user-bridge <id\|email> <true\|false\|inherit>` | Override whether this user's AWG 3.1 keys inherit a node's active bridge route (`true`/`on`, `false`/`off`, or `inherit`/`default` to fall back to `policy-set --useBridge=`). Merges only `useBridge` into the user's `policyOverride` so `allowedNodeIds`, `keyLimitMode`, and other overrides stay intact |
| `user-routes <id\|email> [--bl-cidrs=]` | Replace a user's custom routes. **Addresses only** — `--bl-domains` is refused with the reason; see “Route rules take addresses, not site names” below |
| `user-create-key <id\|email> --node=<uuid> [--device=] [--protocol=awg3] [--route=full_tunnel] [--bridge=inherit\|direct\|route] [--bridge-route=<route-uuid>] [--device-type=android\|ios\|macos\|windows\|linux\|other] [--name-server=] [--name-label=] [--name-number=]` | Provision a key on behalf of a user. `--bridge` sets the AWG 3.1 bridge routing mode for this key: `inherit` (follow the selected address setting and then the owner's effective `useBridge` policy), `direct` (always bypass bridges), or `route` pinned to `--bridge-route=<route-uuid>` (supplying `--bridge-route=` implies `--bridge=route`). `--device-type` names the platform the key is for — `ios` covers both iPhone and iPad. The retired values `desktop`, `laptop`, `phone`, `tablet` and `iphone` are refused with the replacement named. `unspecified` is also accepted, for a scripted import that genuinely does not know the platform; omitting the flag stores the same thing. Pairing `--device-type=ios` with a `--route=` other than `full_tunnel` prints a warning to stderr and **still creates the key**. The observed failure is the **Default VPN** app — the listing the Russian App Store offers, because AmneziaVPN itself is hidden from it: there a route profile imports, connects, and then applies none of its rules, so the key sends every packet outside the tunnel. AmneziaVPN on iOS is a different app and was never observed failing, which is why this is a warning and not a refusal. The panel's create-key wizard no longer gates the choice at all — it cannot tell which client a device runs, so it offers every profile on every platform and this line is the only place the caveat survives. The same key also works normally if it is opened on a desktop. The `--name-*` flags (`true`/`false`) choose which parts the VPN client shows as the connection name — default server + device label, no number. For `--route=ru_blacklist` (Outside Runet), the panel offers clipboard import up to AmneziaVPN’s 32,767-character paste limit. To send a `.vpn` file, pass the printed key ID to `key-config <key-id> --format=vpn --save`. The split profile has no QR code in the panel |
| `quota-approve <req-id> [note]` | Approve a quota request. In `per_node` mode the grant follows the request's own target: a per-server request sets that node's per-node limit, an all-servers request sets the flat override **and clears the user's per-node limits** so the granted number cannot be shadowed. In `global` mode any request raises the **total** and leaves per-server limits untouched; a request that still names a server is approved as a total raise and marked `targetCoerced` in the audit log — run `quota` first, its `target` cell shows that coercion before you approve. Approval never widens node availability, and it never changes the mode |
| `quota-reject <req-id> [note]` | Reject a quota request |

**Keys / nodes / config:**

| Command | Purpose |
| --- | --- |
| `key-purge <id> --confirm` | **Delete a revoked key from the panel** — the row itself, its traffic history and any pending jobs. Accepted only for a key in `revoked`, the one state where the node has confirmed the peer is gone; anything else is refused with `409 KEY_NOT_PURGEABLE`, because the row is what remembers the peer's label and reconcile finds an orphan by that label. Irreversible: afterwards only the audit event `admin.keys.purge` says the key ever existed, which is why it carries the owner, node, labels and dates. Without `--confirm` it prints what would be lost and does nothing |
| `keys-purge-revoked [<id\|email>] [--confirm]` | **The bulk half of `key-purge`**, and the shell half of the panel's "Purge revoked" buttons — with no user named it sweeps the whole panel, with one it sweeps that person. Revoking deliberately keeps the row (reconcile finds an orphaned peer by the label that row holds), so on a panel that has been running a while the rows accumulate; this is what clears them. It purges only keys already in `revoked`, and each one goes through the same per-key route as `key-purge`, in order, so every purge is validated and audited separately and a key whose state moved under you is refused rather than forced; the command exits non-zero if any did. Irreversible: afterwards only the `admin.keys.purge` events say those keys existed. Without `--confirm` it prints the whole list — id, owner, device, note, node — and changes nothing |
| `stale-keys-revoke <id\|email> [--days=N] [--confirm]` | **The per-user cleanup of stale keys**, and the shell half of the panel's "Stale (N)" button. Revokes every key of that user with no handshake for more than N days (default 30) — the same set `keys --stale` lists for them. It **revokes, it never purges**: the peer is deleted from its node, the slot is freed, and the key row, its traffic history and the audit trail all stay, so the user can issue a new key straight away (`key-purge` is the irreversible one and is not reachable from here). Each key is revoked with its own call to the ordinary per-key route, in order, so every one is validated and audited separately; a key whose state moved under you is refused by the API and reported rather than forced, and the command exits non-zero if any did. Without `--confirm` it prints the exact keys — id, device, internal note, node, state, why and how long — and changes nothing. It will not touch a key used inside the window, a key too young to have connected yet, or a key in any state other than `active`/`disabled`. Pick individual keys out instead with `key-revoke <id>`, or in the panel, where every key in the dialog can be unticked |
| `offboarded-purge [--confirm]` | **The deliberate, manual counterpart to the automatic sweep** — the only other way an offboarded account is ever removed, and the one that still works while `autoPurgeOffboardedUsers` is off (the default — see `policy-set` above). Reports the accounts currently eligible — disabled, past `offboardedUserRetentionDays`, and with no key that could still hold a peer on a node (the exact same rule the automatic sweep uses, never a second copy of it) — with each one's email, when it was disabled, and how many revoked keys go with it. Without `--confirm` it lists them and deletes nothing; with it, it hard-deletes exactly that set — the user row and its revoked keys — and the audit event names the admin who asked, unlike the automatic sweep's, which has no actor |
| `key-revoke <id>` · `key-disable <id>` · `key-enable <id>` | Key lifecycle. `key-revoke` is also the **retry** for a delete that did not go through: a key left in `revoking` because its node was unreachable, or one stuck in `failed` by a panel from before that was fixed. Every call queues a fresh job, and the node-side delete is idempotent, so repeating it is safe. `docs/KEY-STATES.md` has the full state model |
| `key-internal-name <id> --name="<text>"` | Set the operator-only note on a key — who it was really issued to, what it replaced, why it exists. Up to 80 characters; `--name=` with nothing after it clears it. It is **never** returned to a regular user — not on any key, not even their own — and **never** part of a generated config, which is what makes it safe to write a person's name in. The one exception is an **administrator looking at their own key**: `/api/keys` carries the note for them, and only for them, so an admin sees it on their own card in the ordinary panel too. The rule is enforced in the payload, not in the page: for anybody else the `internalName` property is absent from the response entirely (`internalNameFor` in control-api's `keyView.ts`), and owner-facing routes only ever return the caller's own keys, so no route reaches another user's note without going through the admin API. Distinct from the device label the user typed, which does feed the connection name their client shows. It appears in the `keys` table's `internal` column and, in the admin panel, on the key's row under Users and on an administrator's own key card — the note itself is a framed chip, and the **Internal name** button beside it opens the editor, which repeats who can see the field, names the key it is annotating, shows the 80-character budget as you type, and keeps Clear (remove the note) apart from Cancel (change nothing) |
| `key-rename <id> --label="<text>"` | **Rename YOUR OWN key** — there is no admin path here, ever: `/api/keys/:id/rename` checks the caller's own id against the key's owner with no bypass, the same as the self-service rotate and delete routes, so this reaches only a key the CLI's own identity holds. It sets the device label and, in the same request, queues a re-issue **only when the new label actually changes the connection name the client shows** — computed with the key's own `nameDisplay` flags (server / label / number), the same `composeKeyDisplayName` the exported config uses. That name is composed fresh into every download already, so a re-issue is not what makes the new name appear in the *next* one; a plain label update already does that. What a re-issue is actually for: the config the owner *already downloaded* keeps working, under the old name, forever otherwise — re-issuing replaces the peer, so that stale file stops connecting and the owner is pushed to fetch the one with the new name. The command says plainly which happened. A label that plays no part in the displayed name, or new text that composes to the same name as before, is a plain update instead: the key's state does not move and nothing already working is disturbed. Works for a `full_tunnel` key, unlike the plain `rotate` button, which refuses one — renaming rotates for a different reason (forcing a stale name out of circulation) that has nothing to do with refreshing routing rules. Refused with `KEY_DISABLED_BY_ADMIN` on a key an administrator disabled, same as the plain rotate route — a re-issue always comes back `active`, so neither path may be the thing that quietly reverses that decision; only an administrator re-enabling the key first can clear it |
| `key-config <id> [--format=vpn\|conf\|qr\|qr-svg\|qr-frames\|qr-conf] [--out=<path>] [--save] [--confirm]` | Download one key's config. `vpn` (default) and `conf` print to stdout; `qr` writes the PNG a user downloads (to `<id>.png` unless `--out` is given), `qr-svg` the SVG the panel displays to a camera app, `qr-conf` the SVG QR of the plain WireGuard `.conf` text for the AmneziaWG app, and `qr-frames` the in-app-scanner series as `<id>.frame-N.svg`, read by a VPN app's own scanner. `--save` writes the file under the name the panel serves it as — the key's own connection name, e.g. `Frankfurt Main laptop #3.vpn` — instead of printing it; `--out` still wins over it, and it is a no-op for `qr-frames`, which always writes files. Reading another user's key requires an administrator and is audited as `vpn_key.private_config_viewed`; the legacy `--confirm` flag remains accepted |
| `key-rotate <id> [--json]` | Queue a wireguard keypair rotation (`POST /api/keys/:id/rotate`) for a key you own. Rotates the peer credentials and puts the key back into provisioning until nodes apply it |
| `key-config-refresh <id> [--status] [--json]` | Check AWG 3.1 config refresh eligibility (`--status` — never prints `refreshToken` in text or JSON) or consume the status token to POST `/api/keys/:id/config-refresh` for an eligible key |
| `node-add --name= --api-url= --api-key-file=<path\|-> [--public-name=] [--protocol=awg3] [--max-peers=N] [--enabled-protocols=awg3,awg2] [--disabled]` | Register a node. `--api-key-file=-` reads the key from stdin; the legacy `--api-key=<key>` still works but exposes the key in `ps` and shell history |
| `node-update <id> --<field>=<value> …` | Edit a node (`name`, `api-url`, `api-key-file` / `api-key`, `public-name`, `protocol`, `max-peers`, `enabled`, `enabled-protocols`, `--egress-block-smtp=true\|false` [default `true`, blocks outbound TCP port `25` while leaving `465`/`587` open], `--egress-isolate-private=true\|false` [default `true`], `--egress-default-ip-id=<uuid\|null>`). Endpoint mutations accept `--endpoint-ip=` (add), `--endpoint-id=` (update), `--endpoint-remove` (with `--reassign-endpoint-id=`), `--endpoint-entry-name=`, `--endpoint-custom-name=`, `--endpoint-egress-id=`, and `--endpoint-protocols=<awg3,awg2\|inherit>` (per-variant protocol subset, or `inherit` to follow the node), `--endpoint-auto-rotate=true\|false`, and `--endpoint-auto-rotate-pool=<uuid,uuid\|clear>` (automatically switch an unavailable entry to another active Exit IP from the pool on outage alert). `--clear-public-ip` forgets the resolved public IP so the worker re-resolves it |
| `node-notify-key-update <node> [--exit=<id\|ipv4>] [--endpoint=<id>] [--note=<text>] [--clear] [--json]` | Takes exactly one node and refuses unknown flags, so a mistyped target cannot notify the whole node. Set (or `--clear`) a manual "important server changes — please re-download your key" notice for keys on a node, one Exit IP, or one Entry→Exit variant. Only keys issued/downloaded before `notifiedAt` see the banner, and it clears automatically when the key owner views or downloads their own config (admin exports of another user's key never clear it). Regular users never see internal Exit IPs or internal node names |
| `node-egress <node>` | Inspect a node's egress mode (`masquerade` / `routed`), `modeDrift` flag, `egress-daemon` state, observed host interfaces/IPs, and configured Exit IPs |
| `node-host-ips <node> [--unassigned] [--json]` | List all IPv4 addresses discovered by `node-agent` (`hostNetworkReport`) with NIC, CIDR, detected gateway/table, and current registration role (`both` / `entry` / `exit` / `unassigned`). Says so when the host report was cut short |
| `node-ip-attach <node> (--ip=<ipv4> \| --all-unassigned) --role=<entry\|exit\|both> [flags]` | Attach discovered host IP(s) as Entry endpoint and/or Exit IP, auto-filling `interfaceName` and `detectedGatewayIpv4`, skipping already-registered roles idempotently, defaulting `allowAsEntry: true` and binding `egressIpId` on the endpoint when `--role=both`. Reports each IP, exits non-zero if any fails, and prints the `--role=both` command that finishes a half-attached IP; `--all-unassigned` skips existing exit-only IPs. Flags: `--label=`, `--entry-name=`, `--custom-name=`, `--dns1=1.1.1.1`, `--dns2=1.0.0.1`, `--allow-as-entry=true\|false`, `--dry-run`, `--json` |
| `node-egress-mode <node> <masquerade\|routed>` | Queue an egress mode transition (`--block-smtp=true\|false` [port 25, default on], `--isolate-private=true\|false` [default on]) |
| `node-egress-adopt <node>` | Adopt the node's observed host egress mode into the panel DB (resolves `modeDrift` after a DB restore) |
| `node-exit-add <node> --ip=<ipv4>` | Register an Exit IP (`--label=`, `--interface=`, `--gateway=`, `--table=200..219`, `--dns1=`, `--dns2=`, `--amnezia-dns-dnat=`, `--enforce-dns-dnat=`, `--allow-as-entry=`, `--disabled`) |
| `node-exit-update <node> <ip-id> [flags]` | Edit Exit IP metadata, routing table, DNS, or enablement |
| `node-exit-remove <node> <ip-id> --confirm` | Remove an Exit IP, clearing references from endpoints and queueing `node.sync-egress` |
| `node-exit-swap <node> <ip-id> --ip=<new-ipv4>` | Swap an Exit IPv4 address in place while preserving endpoint assignments (omitted `--interface=`/`--gateway=` reset stale overrides so `amnezia-egressd` auto-discovers the new IP's interface and gateway; omitted `--label=` preserves the label) |
| `node-exit-verify <node> <ip-id>` | Live-verify HTTP source-bound egress IP and UDP DNS resolution via `node-agent` (`--probe-url=`, `--dns-domain=`, `--timeout-ms=`) |
| `key-reassign-endpoint <key-id> --endpoint-id=<uuid>` | Reassign an AWG 3.1 key to another Entry/Exit variant on the same node without regenerating keys or `tunnel_ipv4` |
| `node-remove <id>` | Delete a node. Refused with `409 NODE_HAS_KEYS` while it still has keys (revoked ones count) — disable it, or use the form below |
| `node-remove <id> --with-keys --confirm=<node name>` | Delete a node **and every key ever issued on it**, in one transaction. Irreversible. Without a matching `--confirm` the command only prints what it would destroy. Note that peers already configured on a still-running node keep working — the panel cannot reach a node it is deleting, so wipe the server itself too |
| `node-reconcile <id>` | Queue a read-only inventory check: the worker compares the node's live peers against the keys the panel manages (matched by public key first, the deterministic label only as a fallback) and never deletes anything itself. The command only confirms the job was queued — the summary (managed/observed/matched/missing/orphan counts) lands in the audit log (`audit`) as a `node.reconcile` event once the worker runs it, usually within a few seconds. Keys stuck in `revoking` (a delete that never completed) are counted separately there as `revokingKeyCount` and `strandedRevokingPeerCount`; a non-zero `strandedRevokingPeerCount` means the peer is still on the node — retry the delete on that key rather than waiting on reconcile, which only ever reports it |
| `node-capacity <id> [--set=<peers>] [--confirm]` | Show or change how many peers that node accepts (`SERVER_MAX_PEERS`). Without `--set` it prints the panel's limit, the state of the last change and the applier's log. With `--set` and without `--confirm` it prints what would change and changes nothing. The node rewrites its own `.env` and recreates **only** the agent (`--no-deps`), so no tunnel drops and no peer is lost; if the agent does not come back healthy the previous value is restored automatically. 1..500 — 500 is the validated ceiling, and an unvalidated capacity above it stays a shell decision (`scripts/set-capacity.sh <n> --force` on the node). Requires the host-side applier (`infra/node/scripts/install-capacity-applier.sh`); without it the node answers 501 |
| `node-ipv6-stub <id> [--enabled=true\|false] [--prefix=<ula/64>]` | Inspect or toggle the per-node AWG 3.1 IPv6 active-reject stub (`PUT /api/admin/nodes/:id/ipv6-reject-stub`); `nodes` also shows the current `ipv6-stub` state column per node. Passing `--prefix=` alone keeps the node's current `enabled` state. When enabled on a node whose `amnezia-awg3` container has the IPv6 forwarding sysctls from `infra/node/compose.yaml`, the node binds `<ula>::1/64` on `awg0`, installs `ip -6 route replace prohibit 2000::/3`, and appends deterministic `<ula>::<offset>/128` to active peers via `awg syncconf` with zero IPv4 downtime. Exports inject the peer ULA on iOS/Android `vpn://` and all `.conf`/`qr-conf` downloads while keeping desktop `vpn://` strictly IPv4-only. Toggling OFF strips peer IPv6 entries and deletes the `prohibit` route cleanly so existing keys keep working over IPv4 without urgent reissue |
| `node-agent-update <id> [--image=<repo@sha256:…>] [--confirm]` | Replace that node's agent (and bundled host `amnezia-egressd` daemon + systemd unit) with the image the panel currently offers. Without `--confirm` it prints what is running, what would be installed and when that release was resolved, and changes nothing. Only a **digest** in the published repository is accepted — a tag is mutable, so what you confirmed would not be what the node installs. The node pulls the image, updates/bootstraps `amnezia-egressd.service`, and recreates **only** the agent (`--no-deps`), so no tunnel drops; if either fails its health gate, both `node-agent` and `amnezia-egressd` roll back to the previous release. One node at a time on purpose: a bad image taken by the whole fleet at once removes the panel's management path to every node simultaneously, and the panel is what you would use to notice. Requires the host-side updater (`infra/node/scripts/install-agent-updater.sh`); without it the node answers 501. It also **requires node-agent 1.1.9 or newer**: the route shipped in 1.1.3, but 1.1.3 through 1.1.8 answer `500` on both `/server/update` routes — the container could not construct the service behind them, a DI defect fixed only in 1.1.9 — so the first hop to 1.1.9 has to be made over SSH, and this command works for every version after it. That `500` is invisible from the panel: the worker's job fails on the POST, before the node is marked `requested`, so the node card's state never moves and `node-agent-log` stays silent; the reason lands in `job_outbox.last_error` and nowhere else. `nodes` has an `agent` column with the version each node reported, which is the answer to "which nodes are still behind" without an SSH session per host — a dash there is an agent older than 1.1.14, which does not report one, and is itself the answer. See [`NODE-CONNECT.md`](./NODE-CONNECT.md) §5 for the troubleshooting row |
| `node-agent-log <id>` | The node's own record of its last agent update: state, image, when it finished, and the updater's log — which is what explains a failure (a locally edited `compose.yaml`, a missing `.env` key, a health gate) without opening an SSH session |
| `policy-set --<field>=<value> …` | Set portal-policy fields (e.g. `--defaultKeyLimit=10`). `--useBridge=true\|false` controls whether users' AWG 3.1 keys inherit a node's active bridge route by default (**off by default**; override per user with `user-bridge` or per key with `user-create-key --bridge=`). `--nodeOrder=<id>,<id>` is the order users see servers in; `--recommendedNodeIds=<id>` badges servers as recommended and **must be the top of that order** (`none` clears either list). Send both in one call when a reorder would leave a badged server out of the top — the API validates them together and otherwise rejects the reorder, naming the server that is out of place, rather than silently un-recommending it. `--keyLimitMode=per_node\|global` is the panel-wide default for how every key limit is counted (`user-limit --mode=` overrides it for one user); there is no `inherit` here, since this **is** the value everyone inherits. `--defaultKeyLimit` is per server in `per_node` mode and the shared total in `global` mode — the number does not move, its meaning does, so switching the mode re-reads every existing limit without writing a row. `--showNodeAddress=true` also shows ordinary users the public address of each node they may use, under the node's name on their dashboard; it is **off by default**, because a node's address is operational information about the fleet and switching it on should be an operator's decision rather than something an upgrade does on their behalf. Admins always see it in `nodes` and on the node card regardless. Users get one collapsed string (the resolved IP, or the reported host when it never resolved) and never the host/IP pair or the resolution timestamp. `--showInstallReminder=false` switches off the step the panel puts in front of a **regular** user after their first key — the dialog that says AmneziaVPN has to be installed, or the copy they already have updated, before the key they were just issued can work. It is **on by default**, and that default is deliberate: every key this panel hands out is an AmneziaWG 3.1 key, a client older than the floor `version` reports cannot read one, and the old client fails silently — it starts, it looks healthy, and it never connects. The dialog names that floor version and gates its **Next** button behind a checkbox, twice: the first press of **Next** does not open the guide, it unticks the box and asks again, and only the second press hands over. There is no "Later" — the ✕ and Esc close it, and it returns on their next key until they have been through it once. So switching this off is a decision to stop telling people, not a cosmetic one. Administrators never see it whatever this is set to (they create keys constantly and know what the client is), and the count is of keys **ever created** — the key's own per-owner number — so a user who revokes as they go is not reminded again on the replacement key. It can also be overridden per user on the Users page, like the other flags in that list. `--showUpdateNotice=false` switches off the poster the panel puts in front of a finished key. **On by default**, and aimed at a different moment from the reminder above: that one fires once, right after a key is created, and the people who break their install are the ones who come back to a key they made weeks ago with a client they never updated. The first **two** times a regular user reaches for a key — the QR, the clipboard, either config file — the panel shows the notice and will not run the action until they **sign** it: a scribble on a signature pad, not a checkbox, because one reflex tap is exactly the failure a checkbox does not prevent. There is a checkbox behind “cannot sign?” for keyboards and screen readers. Closing it with ✕ or Esc runs nothing and spends no showing. The two showings land on two separate occasions rather than on two consecutive clicks: after a signature the notice stays down for ten minutes in that browser, so reaching for the QR and then the `.conf` file of the same key asks once. Administrators never see it. The count lives on the user row and is reset with `user-notices-reset`; it can also be overridden per user on the Users page. `--autoPurgeOffboardedUsers=true` lets the maintenance sweep hard-delete a disabled account (and its revoked keys) once `offboardedUserRetentionDays` has passed. It is **off by default**, including on a panel that was already doing this before the flag existed — the automatic sweep stops on upgrade, because deleting an account is irreversible and a panel must not do that on a timer nobody explicitly asked for. `--video-desktop=`, `--video-android=`, `--video-ios=` attach the walkthrough video shown at the top of each audience's block in the in-panel connection guide (`none` clears one). They **merge** with the videos already set, so naming one audience does not clear the other two; until a URL is set that block shows a placeholder rather than a player. A **Google Drive share link** (the file must be readable by anyone with the link) is embedded as a Drive preview — Drive no longer serves files dependably to a plain `<video>` tag; any other http(s) URL plays as a direct file. A link the panel cannot play is refused when you type it. **These URLs are deployment settings: they live in your panel's database, never in this repository** — `scripts/tests/no-deployment-links.test.mjs` fails the build if one is committed. The nine background periods — `--telemetryPollSec=`, `--nodeMetricsSampleSec=`, `--nodeMetricsRetentionDays=`, `--peerSampleSec=`, `--maintenanceIntervalSec=`, `--agentReleaseRefreshSec=`, `--ruleFetchIntervalSec=`, `--accessReconcileSec=`, `--offboardedUserRetentionDays=` — are set the same way, in seconds (days for the two retention windows); `=default` hands one back to the worker. Out-of-range values are refused before anything is posted. See [Background periods](#background-periods) for the ranges, the defaults and how long a change takes to apply |
| `global-routes-set --profile=ru_blacklist [--add-cidrs=] [--exclude-cidrs=]` | Admin-wide route overrides for the split-tunnel profile. Each list given **replaces** that list; omitted lists stay as they were. **Addresses only** — `--add-domains` / `--exclude-domains` are refused, and a write clears any site names the stored payload still holds |
| `rules-refresh [--profile=ru_blacklist] [--status] [--json]` | Enqueue an immediate rule-feed fetch (`POST /api/admin/rules/:profile/refresh`), or inspect the latest refresh job status with `--status` |
| `rules-show <version-id> [--json]` | Inspect one rule version (`GET /api/admin/rules/:id`): metadata, validation report, and up to 20 sample CIDRs/domains (`--json` returns the full payload) |
| `rules-diff <base-id> <next-id> [--json]` | Diff added and removed CIDRs and domains between two rule versions (`GET /api/admin/rules/:baseId/diff/:nextId`) |
| `rules-import --version=<name> [--profile=ru_blacklist] [--cidrs=<csv>] [--cidrs-file=<path>] [--domains=<csv>] [--source-url=<url>] [--activate=true\|false] [--json]` | Import a custom rule version (`POST /api/admin/rules/:profile/import`), activating it immediately unless `--activate=false` |
| `rules-activate <version-id>` | Publish one fetched rule version — including rolling **back** to a `superseded` one. Also **pins** the profile to it, so the worker's next fetch cannot silently undo the choice. See [Route rule versions](#route-rule-versions) |
| `rules-follow <profile\|version-id>` | Release that pin and let the worker publish again. The active version is left exactly as it is; only the *next* version the worker fetches goes live |
| `node-metrics [--json]` | Host metrics per node — memory, swap, disk, CPU, the agent's cgroup task count, both AWG interfaces, the agent's own round trip, and how long ago a peer last completed a handshake. The `cpu` column is real utilisation across every core from the agent's `/proc/stat`, averaged over the poll interval (`23%`) — not load average, which on a small VPS is dominated by iowait and read 40-90 % of the cores on a host whose CPU was 12-20 % busy. An agent older than 1.1.17 does not report it, and its row falls back to `load 0.42/2` (load1 / cores). `--json` carries `cpuUsedPercent`, `cpuIowaitPercent`, `cpuStealPercent`, `cpuPerCorePercent` and `load1`/`load5`/`load15`; the admin card shows the same split in the CPU cell's hover. Unreported values are a dash, never a zero. Below the table it prints the panel's own warnings, using the same three thresholds the admin card paints red: 200 MiB MemAvailable, 85 % disk, 80 % of the task cap |
| `checks` | Every service check: what it targets, how often it runs, and what it asserts |
| `check-results [<id>]` | Each node's verdict, with the final URL and how long it has been failing. Three statuses, and they are not interchangeable: `ok` (the probe ran and every assertion held), `failed` (the probe ran and one did not), `error` (**the node could not look**, so nothing is known about the service) |
| `check-create --name= --url= <assertion flags>` | Add a check. At least one assertion is required — a check that asserts nothing is always green and looks exactly like one that is passing |
| `check-set <id> [--name=] [--url=] [--method=] [--interval-sec=] [--enabled=true\|false] [<assertion flags>]` | Change **only** the fields you name. Assertion flags replace the whole list. `--interval-sec=` is that check's own period (60..86400), separate from the panel-wide periods in [Background periods](#background-periods); the same number is editable in minutes on the check's row in the admin panel |
| `check-delete <id> [--confirm]` | Delete a check and every node's result for it |
| `check-run <id>` | Mark it due on every node. It does **not** run anything synchronously: the panel reaches nodes on the telemetry poll, so the reading appears after the next one |
| `check-reset <id>` / `check-reset --all` | Clear stored results. **Not destructive**: the result *is* the schedule, so a cleared check is due again and every node measures it afresh on the next poll — which is what you want after changing what a check asserts |
| `node-checks <node>` | What this node runs and what it last answered, check by check |
| `node-checks <node> --all=on\|off` | Take one node in or out of checking entirely — a different statement from "it skips every check today" |
| `node-checks <node> --enable=<check>` / `--disable=<check>` | Turn one check on or off **for this node only**. A check is defined once for the fleet; whether a given node runs it is a property of the node |
| `probe` | The external reachability probe's settings and health: label, address, control and egress URLs, period, thresholds, last result (and whether it is stale), last error. The API key is never printed. See [REACHABILITY-PROBE.md](REACHABILITY-PROBE.md) |
| `probe-set --label= --api-url= --api-key-file=<path\|-> --control-url= [--egress-url=] [--interval-sec=3600] [--fail-threshold=2] [--stale-after-sec=10800] [--time-zone=UTC] [--enabled=on\|off]` | Register the probe, or change **only** the fields you name. `--time-zone` is the IANA zone of the times in the alerts and the Telegram widget. The key is required the first time and kept when omitted afterwards. The label is how the vantage point reads in headings and alerts ("Checks from {label}") |
| `probe-delete [--confirm]` | Forget the probe and revoke every service key it used (their configs were handed to the probe host). Results stay until their node is deleted |
| `probe-run` | Ask for a run now. Like `check-run`, nothing runs synchronously: the worker starts it on its next tick and the probe takes seconds per node |
| `probe-results [<node>] [--json]` | Per node and protocol: `ping`, `tcp` (port 22 banner), `handshake`, `http` through the tunnel, the egress IP, and since when it is failing. `UNAVAILABLE` is a measurement (the control target worked, the tunnel did not); `unknown` means the probe could not look, and is never a block |
| `probe-history <node> [--limit=50] [--json]` | Recent external reachability history rows (`GET /api/admin/reachability/history?nodeId=...&limit=1..200`) for one node (accepted by UUID or name) |
| `bridge-probe <bridge-id> [--on\|--off]` | Show or toggle external reachability alerts (`reachabilityEnabled`) for one bridge |
| `node-probe <node> [--on\|--off]` | Whether the probe tests this node. On by default, disabled nodes included, so a recovery is noticed |
| `cf-config --account= --app= --policy=` | Set Cloudflare Access IDs |
| `cf-token <token>` · `cf-token --token-file=<path\|->` | Store the Cloudflare API token (encrypted at rest). Prefer the file/stdin form: a token passed as an argument is visible in `ps` and in shell history for as long as the process lives |
| `cf-sync [--status] [--json]` | Ask the outbox to reconcile the Cloudflare Access allowlist now, instead of waiting for the hourly timer or the next panel-side user change. Refuses up front, without queueing anything, when Cloudflare is not configured (`cf-config` / `cf-token`). `--status` shows the last run as one line, including a run that refused to act (Cloudflare unconfigured, or the blast-radius cap tripped) — that finishes as `failed` with the reason, same as any other failure; `--status --json` returns the raw status object. This is also where a **policy that is not attached to the Access application** surfaces: the panel reads a reusable policy fine but refuses to manage one that gates nothing, and says so here by name (see [`docs/CLOUDFLARE-ACCESS.md` §A.3.1](../docs/CLOUDFLARE-ACCESS.md)). Both policy kinds are written correctly — app-scoped through the application endpoint, reusable through the account one — so no setting distinguishes them |
| `cf-domains` · `cf-domains --add=<domain>` · `cf-domains --remove=<domain>` · `cf-domains --set=<a,b,…>` · `cf-domains --set=none` | List, or edit, the domains the panel keeps as `email_domain` rules in the Access policy (see `docs/CLOUDFLARE-ACCESS.md`). With no flag it prints the current list. `--add` and `--remove` change one domain at a time; `--set` replaces the whole list. Only one of the three may be given per call — combining them is refused rather than picking a winner. A bare `--set=` (nothing after the `=`, e.g. from an unset shell variable) is **refused**, not treated as "replace with an empty list" — that would silently wipe every domain rule the panel owns on the next sync. `--set=none` is the explicit way to clear the list. The CLI does a light trim/lower-case/strip-`@` locally and posts only `cfAccessAllowedDomains`, never the rest of the policy row; the API is the judge of what counts as a domain, and a rejection (e.g. an address instead of a domain, or a bare TLD) is printed with its own reason. `--remove` of a domain not currently in the list says so and posts nothing. **Any call that drops a domain — `--remove`, `--set=none`, or a `--set` that simply stops naming one — prints what it is dropping and what dropping it costs, before the request goes out**, the same two halves the Users page's removal dialog states: nobody with an active panel account is disabled and no keys are revoked, because the very same write re-emits every active user's own address rule; but everyone on that domain **without** an active panel account loses their only route through Cloudflare, is stopped before the login page, and is no longer auto-provisioned an account on first sign-in. `users --domain=<domain>` lists who is already in the panel on one, which is the check to run first; to undo a removal, add the domain back or add those people as users by address. An accepted change arms an immediate reconcile, the same as `cf-config` (`cf-sync --status` shows it) |
| `panel-update [--status] [--json]` | Trigger the in-panel update (backup → pull → migrate → restart), or show its status. `--status` prints a readable line — the pending request, and whether the last host run finished `ok` or `FAILED` with its reason; `--status --json` returns the raw status object unchanged |
| `client-releases --refresh` | Discard the cached release snapshot and resolve it again now (admin only). The panel otherwise re-checks every 6 hours after a success, and every 15 minutes after a failure — use this after restoring egress on a host that was serving the offline fallback |

**Bridges** (every write command takes UUIDs only and, without `--confirm`, prints the intended change and sends nothing):

| Command | Result |
| --- | --- |
| `bridges [--json]` | List AWG 3.1 bridges: management status (`stale` when the last successful poll is older than the stale window), bridge-agent version, frps version or `unreachable`, ports held/total, route count and last report. `--json` is the typed API list (no secrets, no management URL) with each route's `registration` (`online`/`offline`/`unknown`, never offline for a stale or uncovered observation) and `verification`: for draft and retiring routes `kind: candidate` (`none`/`valid`/`unknown`/`marker_changed`/`expired`/`failed`, 30-minute expiry), for active routes `kind: awg_path` (`ok`/`failed`/`unknown` from the node's regular AWG 3.1 reachability result, with `checkedAt`) |
| `bridge-enroll <bridge-id> --api-url=<url> --api-key-file=<path\|-> --confirm` | Connect the bridge-agent: the panel checks the agent's bridge id and `status.v1` capability, then stores the key encrypted. `--api-url` must be an origin on the panel's allowed management hosts (`VPN_BRIDGE_MANAGEMENT_HOSTS`), e.g. the forwarded `http://host.docker.internal:<port>` printed by `scripts/add-bridge-tunnel.sh`. The key comes only from a file (refused when group or others can read it) or stdin (`-`); there is no inline form. Without `--confirm` nothing is read or sent. Output is identity and capabilities only (never the URL or key). Errors: `BRIDGE_MANAGEMENT_URL_NOT_ALLOWED`, `BRIDGE_IDENTITY_MISMATCH`, `BRIDGE_AGENT_UNAUTHORIZED`, `BRIDGE_AGENT_UNREACHABLE`, `BRIDGE_UNSUPPORTED_CAPABILITY`. Run on the panel host (`scripts/add-bridge-tunnel.sh` prints it filled in): `ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/amnezia-panel/bridge-known-hosts/<id> -o GlobalKnownHostsFile=/dev/null root@<bridge> cat /etc/amnezia-bridge/agent/api-token \| docker compose exec -T -e CONTROL_API_URL=http://127.0.0.1:3001 control-api node /app/apps/cli/dist/main.js bridge-enroll <id> --api-url=http://host.docker.internal:<port> --api-key-file=- --confirm` (`-T` keeps the piped token on stdin) |
| `bridge-agent-update <bridge-id> [--confirm] [--json]` | Update the bridge-agent from the panel. Without `--confirm` it prints the installed agent version, the approved image on offer (the digest the worker resolved from `BRIDGE_AGENT_IMAGE_REPOSITORY`, never a tag), whether the agent reports `update.v1`, and the outstanding or last operation; nothing changes. With `--confirm` it requests exactly the currently offered digest (and prints the image); with nothing on offer it stops with a message. `POST /api/admin/vpn-bridges/<id>/agent-update` queues one operation (stable operation id, audit event, one outbox job) carrying `notAfter`, the pickup deadline (request time + 120 s) after which the agent and host updater never start it. One operation per bridge may be outstanding: repeating the request returns it, a different image meanwhile is `BRIDGE_UPDATE_IN_PROGRESS` (409). Other errors: `BRIDGE_JOBS_DISABLED` (`VPN_BRIDGE_JOBS_ENABLED` is off), `BRIDGE_UPDATE_NOT_OFFERED` (400), `BRIDGE_UPDATE_NOT_ENROLLED`, `BRIDGE_UNSUPPORTED_CAPABILITY` (the agent does not report `update.v1`; update it once by hand on the host). The worker sends the intent and follows it: `queued -> sent -> acknowledged -> running -> succeeded`, or `rolled_back` (the host restored and verified the previous agent), `rollback_failed` (it could not verify the previous agent: the bridge needs attention), `failed` (with a bounded code such as `AGENT_UPDATE_UNSUPPORTED`, `UPDATE_UNKNOWN_TO_AGENT` when the agent confirms it does not know the operation, `UPDATE_NEVER_SENT` when the panel never contacted the agent). An operation keeps the bridge's slot until a reachable agent confirms its fate. An unreachable agent is only an observation, `management contact lost since <time>`, at any stage, including before pickup: the panel never gives up on an operation it cannot ask about, because the host may still apply it. A reachable agent that still reports the request unstarted past `notAfter` shows `acknowledgement overdue since <time>`; the request stays outstanding and is never retried. `pickup_timeout` is recorded only when the agent confirms the request `expired` unstarted: it will not be applied, it is not retried automatically, and you can request again (check `systemctl status amnezia-bridge-agent-update.path` on the bridge host first). Only the agent is replaced; frps and the UDP forwards keep running |
| `bridge-agent-log <bridge-id> [--json]` | The current or last agent update (state, versions, bounded error code, finish time, lost-contact observation) and up to nine earlier operations. Same data as `GET /api/admin/vpn-bridges/<id>/agent-update` |
| `bridge-add --name= --ipv4= [--control-port=7000] [--udp-start=41000] [--udp-end=41031] [--default-transport=frp_tcp\|wytunnel] [--frps=on\|off] --confirm` | Register bridge metadata and print it with its host setup commands (`setupCommands.install` and `dryRun` for `/opt/amnezia-bridge/install-bridge.sh`, which installs frps unless `--frps=off` and, with `--agent-image <name@sha256:digest>`, the bridge-agent; built from the bridge id, control port and UDP range only; copy `infra/bridge/` there first, see `infra/bridge/README.md`). Set `--frps=off` on WyTunnel-only bridges so `amnezia-frps` is stopped/disabled and consumes zero RAM/CPU. Nothing is installed on the host and the CLI never uses SSH. Without `--confirm` it only prints the intended change. `BRIDGE_IPV4_CONFLICT` on a duplicate address |
| `bridge-rollback-preflight [--json]` | Read-only check before rolling the panel back to a release that predates bridges (`GET /api/admin/vpn-bridges/rollback-preflight`, admin only): nodes whose active endpoint is a bridge route (switch each to Direct first), bridge-agent updates still queued/sent/acknowledged/running, bridge jobs still pending or processing in the outbox (agent poll, agent update, route candidate check, counted per type), the `VPN_BRIDGE_JOBS_ENABLED` state as the control-api reads it, `readyForPreBridgeRollback` and `blockingReasons`. Ready is true only when the gate is off and all three counts are zero; otherwise `blockingReasons` lists `BRIDGE_JOBS_ENABLED`, `ACTIVE_ASSIGNMENTS`, `OUTSTANDING_AGENT_UPDATES` and/or `PENDING_BRIDGE_JOBS`. Failed jobs do not block. Exit code is 0 either way; script on `--json` and `readyForPreBridgeRollback`. See `docs/runbooks/AWG-BRIDGES.md` |
| `bridge-delete <bridge-id> --confirm` | Delete a bridge. Refused with `BRIDGE_HAS_ROUTES` while any draft, active or retiring route exists |
| `bridge-update <bridge-id> [--name=<name>] [--panel-dns=<host\|none>] [--panel-door-mode=direct\|tunnel\|auto] [--panel-door-port=<1024..65535>] [--reachability=on\|off] [--default-transport=frp_tcp\|wytunnel] [--frps=on\|off] [--json]` | Rename a bridge, set or clear `panelDnsHostname`, configure the HTTPS panel door failover mode (`direct`/`tunnel`/`auto`) and loopback port (printing the `add-bridge-panel-door-tunnel.sh` command and HAProxy snippet when `tunnel` or `auto`), toggle reachability alerts, change its default route transport (`frp_tcp` or `wytunnel`), or mark `frps` enabled/disabled, where `off` is refused unless live status shows it is unused (`PATCH /api/admin/vpn-bridges/:id`) |
| `bridge-eligibility <node-id> [--json]` | Count how many stored keys on a node are AWG 3.1 bridge-eligible vs Direct-only or unsupported (`GET /api/admin/nodes/:id/vpn-bridge-eligibility`) |
| `infrastructure [--json]` | Unified inventory of all VPN nodes and AWG 3.1 bridges together (`GET /api/admin/infrastructure`) |
| `bridge-routes <node-id> [--json]` | A node's endpoint: Direct or the active route, endpoint revision, drafts, retiring routes, transport (`frp_tcp` / `wytunnel`), live WyTunnel pool telemetry (healthy/target streams, RTT, rotations, failovers), observed state and verification |
| `wytunnel-release [--refresh] [--json]` | Show the active WyTunnel binary release resolved from GitHub Releases (or `WYTUNNEL_RELEASE_VERSION`), its amd64/arm64 tarballs and SHA-256 checksums; `--refresh` clears the cache and forces a live GitHub check |
| `bridge-route-prepare <node-id> <bridge-id> [--port=<udp>] [--transport=frp_tcp\|wytunnel] [--transport-port=<tcp>] [--connect-mode=forward\|reverse\|auto] [--reverse-port=<tcp\|auto>] [--preferred-direction=forward\|reverse] [--auto-failover-delay=<5..300>] [--auto-failback=on\|off] [--auto-failback-probe=<30..3600>] [--pool-size=<0..64>] [--pool-rotate-interval=<sec>] [--pool-rotate-drain=<sec>] [--keepalive=<sec>] [--fec=<data:parity\|off>] [--handshake=none\|tls_client_hello\|http_ws_upgrade\|custom] [--handshake-sni=<host\|clear>] [--handshake-path=<path\|clear>] [--handshake-data=<base64\|clear>] [--ebpf=on\|off] --confirm` | Reserve a bridge UDP port for a node (first free port, or `--port`). Defaults to the bridge's `defaultTransport` (for `wytunnel`, defaults to a persistent 10-tunnel pool with 45-minute seamless staggered auto-rotation). Prints the bridge IP, public UDP port, proxy name and host commands (`install`/`dryRun`/`checkTls`/`remove` for `frp_tcp`, or `install`/`dryRun`/`bridgeInstall`/`bridgeDryRun`/`disableFrpc`/`disableFrps` for `wytunnel`). Refused with `BRIDGE_NODE_NOT_AWG31` on a node without AWG 3.1. |
| `bridge-route-transport <route-id> --transport=<frp_tcp\|wytunnel> [--transport-port=<tcp>] [--connect-mode=forward\|reverse\|auto] [--reverse-port=<tcp\|auto>] [--preferred-direction=forward\|reverse] [--auto-failover-delay=<5..300>] [--auto-failback=on\|off] [--auto-failback-probe=<30..3600>] [--pool-size=<0..64>] [--pool-rotate-interval=<sec>] [--pool-rotate-drain=<sec>] [--keepalive=<sec>] [--fec=<data:parity\|off>] [--handshake=none\|tls_client_hello\|http_ws_upgrade\|custom] [--handshake-sni=<host\|clear>] [--handshake-path=<path\|clear>] [--handshake-data=<base64\|clear>] [--ebpf=on\|off] [--node-target-ip=<ipv4\|clear>] [--apply] --confirm` | Switch or tune a route's transport; only the named WyTunnel settings change (including bidirectional `forward`/`reverse`/`auto` mode), and FEC is limited to `64:16` (`PATCH /api/admin/vpn-bridge-routes/:id/transport`), optionally override `nodeTargetIp` on multi-IP nodes, and with `--apply` immediately execute live zero-key-change takeover (`POST /api/admin/vpn-bridge-routes/:id/transport/apply`); otherwise prints fallback commands |
| `bridge-route-apply <route-id> [--stop] [--node-target-ip=<ipv4>] [--json]` | Execute live transport cutover (`apply`, with automatic `frpc`/`wytunnel` rollback on bridge failure; a WyTunnel pool that is applied but not connected yet is reported without failing) or shut down both sides (`--stop`) via `POST /api/admin/vpn-bridge-routes/:id/transport/apply` |
| `bridge-frps <bridge-id> --on\|--off [--json]` | Enable or disable `amnezia-frps.service` live on the bridge host and update bridge state (`POST /api/admin/vpn-bridges/:id/frps/apply`); `--off` refuses while `defaultTransport` or any route uses `frp_tcp` |
| `bridge-tls-gate <bridge-id> baseline` / `bridge-tls-gate <bridge-id> verify <since-UTC>` | Machine interface for the [FRP certificate rotation verifier](../infra/bridge/README.md#certificate-monitoring-and-automatic-rotation). The baseline goes to stdout and verify reads it on stdin. Each phase requests its own probe run when active routes exist. Run on a trusted host with Control API admin credentials. |
| `bridge-route-activate <route-id> --confirm` | Switch the route's node onto it. The CLI finds the node from the bridge list, reads the node's current endpoint revision and sends it with the change; `BRIDGE_REVISION_CONFLICT` means someone changed it meanwhile. Needs a fresh bridge observation (`BRIDGE_OBSERVATION_STALE`) and a verification under 30 minutes old (`BRIDGE_ROUTE_UNVERIFIED`) |
| `bridge-route-direct <node-id> --confirm` | Switch a node back to Direct (no-op when it already is) |
| `bridge-route-release <route-id> --confirm` | Free a route's port. Refused with `BRIDGE_ROUTE_ACTIVE` or `BRIDGE_OBSERVATION_STALE`. This is also how a draft is canceled |
| `bridge-route-test-config <route-id> --key=<key-id> --out=<path>` | Download a test `.vpn` of **your own** active AWG 3.1 key on the route's node, rendered with the draft (or retiring) route's endpoint, to a new file created with mode 0600. It refuses an existing `--out` path, never prints the config, and leaves no file when the API refuses. It prints the route's observed frps registration marker, or warns on stderr when none has been observed yet. The preview follows the normal redownload policy and leaves the node's active assignment, the key's profile and its "rules delivered" state untouched; the API audits it with IDs only. Refused with `BRIDGE_TEST_KEY_WRONG_NODE` (key on another node), `BRIDGE_TEST_KEY_UNSUITABLE` (not active, or not AWG 3.1: AWG 2 and the 2.0 fallback stay direct), `KEY_NOT_FOUND` (not your key) and `BRIDGE_ROUTE_ACTIVE` (the active route needs no preview) |
| `bridge-route-verify <route-id> --confirm` | Queue an external probe check of a draft or retiring route, bound to its currently observed registration marker. The worker sends the node's AWG 3.1 service key with the draft endpoint through the probe, one run at a time with the regular checks, and a real handshake plus HTTP through the tunnel decides. The result (or a bounded failure code such as `AWG_HANDSHAKE_FAILED`) shows in `bridge-routes`; it never changes node status or alerts. A repeat while a check of the route is queued or running for the same marker reports that check instead of queuing another; one for an older marker is refused with `BRIDGE_CHECK_PENDING` until it settles. Needs `VPN_BRIDGE_JOBS_ENABLED=true` (`BRIDGE_JOBS_DISABLED`) and a probe with the bridge-measurement capability (`BRIDGE_UNSUPPORTED_CAPABILITY`) |
| `bridge-route-verify <route-id> --operator-verified --registration=<marker> --confirm` | Record that you saw a real AWG handshake and HTTP through the route from a client network, using the file from `bridge-route-test-config`, for the marker it printed. The marker must still be the one the bridge reports (`BRIDGE_OBSERVATION_STALE` otherwise). Activation then needs that same registration and a verification under 30 minutes old |

**Two config files, and only one of them keeps the key's name.** A key's
connection name — node, device label, `#N`, composed at creation — travels in the
`vpn://` payload's `description`. Every shape built from that payload carries it:
the `vpn://` text, both QR codes, and the frame series. The plain `.conf` does
not, and cannot:

- `--format=vpn` is the **file to hand a user who imports a file**. Saved as
  `<connection name>.vpn` it goes through the client's own "File with connection
  settings" flow — the picker offers `*.vpn *.ovpn *.conf *.json`, and the
  importer sniffs the file's content rather than its extension — and the
  connection appears under the name the panel gave it.
- `--format=conf` is the bare WireGuard/AmneziaWG config, for `awg-quick` and
  router firmwares. Imported into the AmneziaVPN client it always lands as
  "Server 1", "Server 2", …: `ImportController::extractWireGuardConfig` assigns
  `nextAvailableServerName()` unconditionally, the INI parser reads back only a
  fixed whitelist of WireGuard keys, and the file name is shown on the review
  screen but never used as the connection name. There is no comment or extra key
  that changes this, and inventing one would be actively harmful — the client
  sniffs the whole file for the words `containers`, `api_key` and `auth_data`
  *before* it looks for `[Interface]`, so a comment carrying one of those would
  fail the import outright. The panel therefore writes nothing into the file and
  only names the download after the connection, so the user knows what to rename
  "Server 1" to.

```sh
# the file a user should import into AmneziaVPN
amnezia-panel key-config <key-id> --format=vpn --save --confirm
# -> Frankfurt Main laptop #3.vpn
```

**Three scanners, four QR formats.** The panel offers a different code depending
on what the user will point at the screen, because the three scanners do not
read the same thing:

- **A VPN app's own "scan QR" button** does not read a `vpn://` URL at all. It
  expects the app's own frame format — a base64url blob behind an 8-byte header
  with a magic number — and silently ignores anything else, however large and
  sharp it is. That is `--format=qr-frames`, and it is the format the panel now
  ships for that scanner. A series of more than one frame is shown in the panel
  in one of two modes, animated or static. This format is confirmed against
  AmneziaVPN's scanner; `apps/control-api/src/qrFrames.ts` has the byte-level
  analysis and records what is (and is not) confirmed for any other client.
- **The AmneziaWG app** is a third, separate client: it reads neither the chunk
  envelope nor the `vpn://` link, only a plain WireGuard config. That is
  `--format=qr-conf`, a QR of the same text the `conf` file format serves.
- **An ordinary camera app** reads the QR as text, sees the `vpn://…` URL and
  hands it to the OS, which opens the app. That is `--format=qr` (PNG, for
  download) and `--format=qr-svg` (what the panel displays). A camera app cannot
  read `qr-frames` or `qr-conf` at all, so `qr`/`qr-svg` stay fully supported,
  and the config dialog keeps the camera code one labelled click away.

**Reproducing a "the QR does not scan" report.** First establish *which* scanner
the person used, because the three failures have nothing in common.

```sh
# what a camera app sees
amnezia-panel key-config <key-id> --format=qr --out=/tmp/key.png --confirm
amnezia-panel key-config <key-id> --format=qr-svg --confirm > /tmp/key.svg

# what the AmneziaWG app sees
amnezia-panel key-config <key-id> --format=qr-conf --confirm > /tmp/key-awg.svg

# what a VPN app's own in-app scanner sees
amnezia-panel key-config <key-id> --format=qr-frames --out=/tmp/key --confirm
```

If a code will not scan **with a camera app** off a monitor or a laptop screen,
it is an optical problem: the first thing to try is the full-screen button in the
config dialog, which sizes the symbol against the viewport rather than a fixed
pixel width and therefore survives a high-DPI display. The panel also picks the
error-correction level from the payload's measured symbol size, so a long
full-tunnel key gets a sparser, larger-module code than a short one. Changing
that level never changes the config itself — only how much redundancy is packed
around it. The inline code is large enough on coarse-pitch screens (a 1366×768
laptop, a 24″ 1080p monitor); on a 13″ 1080p laptop with OS scaling turned off,
or on any unscaled high-DPI monitor, the full-screen view is not optional.

If a code will not scan **from inside a VPN app**, size is irrelevant: check
that the person is looking at the right tab — "VPN app" for AmneziaVPN,
"AmneziaWG" for that app — and not the camera one; the dialog opens on the
"VPN app" code by default.

The QR is offered only for keys with the `full_tunnel` route profile. The
blacklist profile carries thousands of routes and is refused with
`422 QR_TOO_LARGE` for all four QR formats — that is expected, not a fault; the
CLI prints the refusal as one line and you should use `--format=conf`. The frame
series is capped the same way: a config that would need more than eight frames is
refused rather than handed over, because nobody scans eight codes.

**Co-located production example** — run inside the control-api container, which already
carries `PANEL_IDENTITY_SECRET` + `BOOTSTRAP_ADMIN_EMAILS`:

```sh
CID=$(docker compose -f infra/prod/compose.yaml ps -q control-api)
docker exec "$CID" node apps/cli/dist/main.js overview
# register the co-located node
docker exec -i "$CID" node apps/cli/dist/main.js \
  node-add --name=germany --api-url=http://amnezia-node-agent:4001 --api-key-file=- \
  < infra/node/secrets/node-agent-api-key
# wire two-way Cloudflare Access sync
docker exec "$CID" node apps/cli/dist/main.js cf-config --account=<id> --app=<id> --policy=<id>
docker exec -i "$CID" node apps/cli/dist/main.js cf-token --token-file=- < path/to/cf-api-token
# admit a whole company domain, on top of the users the panel adds automatically
docker exec "$CID" node apps/cli/dist/main.js cf-domains --add=<domain>
# cf-sync --status shows whether the last push landed
docker exec "$CID" node apps/cli/dist/main.js cf-sync --status
```

Dev example: `CONTROL_API_URL=http://127.0.0.1:3001 PANEL_ADMIN_EMAIL=admin@example.com
node apps/cli/dist/main.js overview`. Typical flow to grant more keys:
`… quota` (copy the request id) → `… quota-approve <req-id>`.

#### AWG 3.1 client settings

| Command | Purpose |
| --- | --- |
| `config-presets` | List preset IDs, labels and descriptions |
| `config-show <level> <id>` | Show the stored profile and MTU at the selected level. At the address and user levels it includes device rules. For a key it also shows the effective profile, MTU and their sources |
| `config-set <level> <id> <options>` | Change the named profile or MTU fields, or edit one address or user device rule |
| `config-params key <key-id> [--json]` | Show the key's exported parameters and the node-issued values wherever they differ |
| `config-params node <node-id> [--endpoint=<address-id>] [--json]` | Show the probe service key's client parameters at the node or selected address. A node without a sample key returns `SAMPLE_KEY_NOT_FOUND` |
| `config-pin <key-id> --to=user\|device` | Copy the effective profile and MTU to the key's owner or to the owner's rule for the key's device type |
| `user-create-key <id\|email> --node=<node-id> [--preset=<id>] [--mtu=<1280-1420>]` | Set initial client overrides when creating an AWG 3.1 key |

`<level>` is `node`, `address`, `user` or `key`. Use the endpoint ID from
`nodes --endpoints` for an address. A user can be identified by ID or email.
On a key, profile and MTU each take the nearest level that sets them, in order
from the key to the owner's device rule, owner, address's device rule, address,
and node.

`config-set` accepts these options.

- `--preset=<id>` applies a preset. `--profile=inherit` clears a profile.
  `--settings-file=<path|->` reads a complete generator settings object with
  `"preset": "custom"` from a JSON file or standard input. Choose one of those
  three profile options.
- `--randomize=true|false` adjusts the selected preset or the profile already
  set at that level. Use the JSON `randomizeKeys` field for Custom settings read
  from a file.
- `--mtu=<1280-1420>` sets a client MTU override. `--mtu=inherit` clears it.
- `--device=<type>` edits the address or user's rule for one of `android`,
  `ios`, `macos`, `windows`, `linux`, or `other`. `--clear` removes the named
  device rule. Other device types keep the values read before the update.

A pin writes a concrete MTU and profile, including the `issued` preset when
the key uses the node-issued profile. Existing device rules still take
precedence over a user-level pin for their device types. A device pin requires
a key with a specified device type. Parameter inspection is read-only.
See [AWG generator settings](./AWG-GENERATOR.md) for the settings format.

#### Clearing out stale keys

Three commands, widest to narrowest. Nothing before the last one changes
anything, so the whole audit is safe to run on a live fleet.

```sh
# who is holding keys nobody uses, worst first
amnezia-panel stale-keys
# which keys, and why each one was matched (why=idle / why=never)
amnezia-panel keys --stale
# what a cleanup for one user would take - prints and stops
amnezia-panel stale-keys-revoke someone@company.tld
# do it
amnezia-panel stale-keys-revoke someone@company.tld --confirm
```

`--days=N` (`--stale-days=N` on `keys`) moves the 30-day window on all three; a
value that is not a positive integer is refused rather than quietly restored to
the default, since that would report a different set of keys than the one about
to be revoked.

Two things this deliberately does not do. It never **purges**: revoking removes
the peer from the node, and the row, its traffic history and the audit trail all
survive, so a user who turns out to still need the key can be issued a new one
(`docs/KEY-STATES.md` has the state model, and `key-purge` — irreversible, and
legal only for a key already `revoked` — is not reachable from any of this). And
it never counts a key that is simply **new**: a key issued this week has no
handshake for exactly the same reason an abandoned one does, so a never-used key
is only ever stale once the key itself is older than the window.

To keep one key out of a cleanup, revoke the rest individually with
`key-revoke <id>` (the ids are in `stale-keys-revoke`'s dry run and in
`keys --stale --json`), or use the panel's dialog, where every key can be
unticked before confirming.

#### Client download links

The in-panel install guide never hardcodes a download URL: control-api resolves
the newest `amnezia-vpn/amnezia-client` release, caches it for 6 hours (15
minutes after a failed lookup, which is always retried) and serves it to every
user, so a user whose network cannot reach GitHub still gets working buttons.

```sh
amnezia-panel client-releases
amnezia-panel client-releases --refresh      # force a re-resolve now
amnezia-panel client-releases --json         # exactly what the web dialog receives
```

`state: OFFLINE FALLBACK` means the panel has never managed to reach GitHub since
it started: every non-store link then points at the releases page rather than a
direct installer. Check the host's outbound access and run `--refresh`.

The **client version floor** is a separate number and lives on `version`:

```sh
amnezia-panel version
# version: 1.4.0   commit: abc1234   awg3-client-floor: 5.0.1.5   repo: https://github.com/wyrtensi/amnezia-shared-panel
```

`repo` is the repository the running image was built from, stamped at build
time (`APP_REPO_URL`) by `.github/workflows/release.yml` and by
`scripts/deploy.sh`, which reads the checkout's own `origin`. It is what the
version in the admin sidebar and on the update card link to — the release tag
for a tagged build, the commit for anything else. Set `APP_REPO_URL` in the
stack's `.env` to point those links elsewhere; a build stamped by neither path
falls back to the upstream repository named in `apps/control-api/src/app.ts`.

`awg3-client-floor` is the client release the panel tells users an AWG 3.1 key
needs. It is the same constant the install guide interpolates, served from the
panel rather than copied into the CLI, so the two cannot disagree. A user on an
older client sees a key that imports and then fails to connect — check this
number first.

#### Answering with a link — the panel's help dialogs

Support does not have to say "log in and find the button". The user panel's two
help dialogs open from the URL, so an answer can be one link to exactly the
right instruction. The base is the panel's own `PANEL_PUBLIC_URL`:

| Link | Opens |
| --- | --- |
| `https://<panel>/?help=install` | **Как подключиться** — the connect guide, on its device chooser |
| `https://<panel>/?help=install&os=desktop` | …already on Windows / macOS / Linux |
| `https://<panel>/?help=install&os=android` | …already on Android |
| `https://<panel>/?help=install&os=ios` | …already on iPhone / iPad |
| `https://<panel>/?help=key` | **Не понятно как создать ключ** — the create-key form explained field by field |

`os` values are the chooser's own three groups and are the only ones that mean
anything; `os` is ignored on `?help=key`, which has no chooser. Everything fails
soft, because these links get retyped by hand: an `os` the panel does not know
(`os=windows`, `os=`, a typo) opens the guide on its chooser, and a `help` it
does not know opens the plain dashboard. Nothing produces an error page.

There is nothing to copy out of the CLI — the address bar **is** the source.
Open a dialog in the panel, pick a device, and the URL already says
`?help=install&os=android`; it clears itself when the dialog closes, and each
step replaces the entry rather than pushing one, so Back leaves the panel
instead of walking through the clicks. Both links open only once the panel knows
who the visitor is, so an unauthenticated visitor gets the login first and the
dialog after.

#### Global route overrides

### Background periods

Every period the panel runs a background loop on is an **admin setting**, not a
container-level one. They live as nullable columns on `portal_policy`, so they
are edited in **Administration → policy → Background periods**, or from here:

```bash
# what is set, what an unset period falls back to, and each one's range
amnezia-panel periods
amnezia-panel periods --json      # adds min/max/unit per period

# change one (seconds, except the retention window in days)
amnezia-panel policy-set --telemetryPollSec=120
# hand one back to the worker's default
amnezia-panel policy-set --ruleFetchIntervalSec=default
```

| Period | Default | Range | What it is |
| --- | --- | --- | --- |
| `telemetryPollSec` | 60 s | 30..86400 | The server-status poll: one health + server + load + client-list fan-out to **every** node, plus the service checks that are due. The requests are not the binding cost: an active key re-handshakes about every 2 min, so nearly every poll writes it a `peer_samples` row — the poll period **is** the growth rate of that table, and maintenance loads a whole retention window of it into the worker's heap. Hence the 30 s floor |
| `nodeMetricsSampleSec` | 300 s | 30..86400 | How often a poll keeps a `node_metrics_samples` row. Never below the poll period — only a poll can write a row, so a shorter setting keeps no extra history; the API refuses the pair and names both numbers |
| `nodeMetricsRetentionDays` | 7 days | 1..3650 | How long that history is kept. Nothing else prunes the table |
| `peerSampleSec` | 300 s | 60..86400 | Floor for a peer whose state has **not** moved (one that did is always recorded). One row per key, so the table grows with keys × fleet — hence a higher floor than the poll. Never below the poll period either, for the same reason as `nodeMetricsSampleSec`: only a poll writes the row |
| `maintenanceIntervalSec` | 3600 s | 3600..604800 | Traffic roll-ups plus pruning — and, in the same run, two more consequential steps: when `autoPurgeOffboardedUsers` is on (**off by default** — see `policy-set` above), it hard-deletes disabled accounts past `offboardedUserRetentionDays` (`purgeOffboardedUsers`); it also always re-arms keys stuck in `revoking` whose revoke exhausted its retries (`rearmStuckRevokes`), which is unrelated to that toggle. Lengthening this period also lengthens how promptly those two act, not just the roll-up cadence. Every run loads **every** `peer_samples` row in the raw retention window into the worker's heap at once and walks it twice; the container runs under a 160 MB `mem_limit`. The floor is the hour this loop always ran on, and it stays there until the roll-up aggregates in SQL |
| `agentReleaseRefreshSec` | 1800 s | 300..604800 | Re-resolves the node-agent release the panel offers. Each run is three ghcr.io requests — pull token, tag list, manifest HEAD — so 300 s is 36 registry calls an hour (the 60/hour limit is `api.github.com`'s, which this loop never calls) |
| `ruleFetchIntervalSec` | 21600 s | 900..604800 | Route-rule feed download. Each run pulls the external feeds in full; they publish daily at best |
| `accessReconcileSec` | 3600 s | 300..604800 | The Cloudflare Access reconcile timer. A panel-side user change already arms an immediate run, so a faster timer only adds API calls |
| `offboardedUserRetentionDays` | 30 days | 1..3650 | How long a disabled account (and its revoked keys) is kept before it becomes eligible for deletion, measured from `disabled_at`. Only ever hard-deletes it automatically (`purgeOffboardedUsers`) when `autoPurgeOffboardedUsers` is on (**off by default**). Exists so the Restore button and `reinstate` stay usable for a while after an offboard. A row with no `disabled_at` (disabled before this column existed) is **never** purged, regardless of this window, and a key still `revoking` still blocks the purge the same as it always did — see [Cloudflare Access](./CLOUDFLARE-ACCESS.md) for the reinstate flow itself |
| `completedJobRetentionDays` | 30 days | 1..3650 | How long a `completed` `job_outbox` row is kept before `deleteCompletedJobsBefore` removes it, measured from `completed_at`. A `failed`, `pending` or `processing` row is never touched by this window — a failed row is the evidence an operator reads to see what went wrong, and the stuck-revoke re-arm sweep below counts them. The `rules.refresh` and `access.sync` singleton rows are always kept regardless of status or age; deleting either would make the admin UI report those jobs as idle and lose the last run's error |

**Unset means "the worker's default", and that is the upgrade guarantee.** Every
column starts null, so a panel that is upgraded keeps exactly the periods it had.
Four of these still read an environment variable when nothing is set here —
`TELEMETRY_POLL_SEC`, `NODE_METRICS_SAMPLE_SEC`, `NODE_METRICS_RETENTION_DAYS`
and `ACCESS_RECONCILE_INTERVAL_MS` (still **milliseconds**, unlike everything
else) — and for those the worker's own environment is the default, so the
`default` column above is the *built-in* number and a host configured otherwise
uses its own. A value set in the panel wins over both. The other five periods
never had a variable and are panel-only.

**When a change takes effect, precisely.** No container restart, and not
instantly either: the worker asks for each period before every wait, so a loop
that is already waiting out the old period finishes that wait first. A change
therefore applies **from the next cycle — up to one OLD period away**, plus a
few seconds of the worker's settings cache. Lowering the poll from 6 h to 1 min
can take up to 6 h to show up; the fast way to test a change is to lower the
period, wait one cycle, and read `node-metrics` or the node cards.

**Bounds are enforced three times, on purpose.** The CLI refuses an
out-of-range number locally (so you are told which number, not which field), the
control API refuses the write, and the worker clamps whatever it reads — which
is what covers a row edited in SQL or restored from a panel with different
bounds. The table has a `CHECK` per column as well. The relation between periods
— both `nodeMetricsSampleSec` and `peerSampleSec` must be `>= telemetryPollSec`,
since only a poll writes either row — is refused on the write path with both
numbers in the message and additionally clamped by the worker, because the API
cannot see a `TELEMETRY_POLL_SEC` set in that worker's environment. Refusing the
write is what stops the panel *displaying* a sample period that is not the one
running; the clamp is what stops it *running* one.

Per-check periods are separate and always were: a service check has its own
`intervalSec` (`check-set --interval-sec=`, or the minutes field on the check's
row in the admin panel).

### Service checks

A check is a **probe** (what to do) and a list of **assertions** (what must be
true of the result); all of them must hold. Both sets are open — adding a rule
is one entry in the node-agent's registry, not a migration. `docs/SERVICE-CHECKS.md`
has the full list and the rules for deriving a new one.

Assertion flags, repeatable:

```
--status-in=200,204                        the status is one of these
--contains=<text>                          the body contains it
--omits=<text>                             the body does not
--contains-all=<a>,<b>                     the body contains every one
--contains-any=<a>,<b>                     the body contains at least one
--contains-at-least=<count>:<text>         it appears at least <count> times
--bytes-at-least=<n>                       at least <n> bytes were read (cap 64 KiB)
--final-url-contains=<text>                where the request landed contains it
--final-url-omits=<text>                   it does not
--header-contains=<name>:<text>            a response header contains it
```

```bash
# The seeded Gemini check, written out: a SUCCESS marker plus an independent
# failure marker. Measured across two captures - 20 occurrences on a working
# page, 0 on a blocked one - which is why it is a count rather than "contains".
amnezia-panel check-create --name="Google Gemini" \
  --url=https://gemini.google.com/ \
  --status-in=200 \
  --contains-at-least=10:conversation-container \
  --omits=account-rejected
```

A `HEAD` probe reads no body, so a body assertion against one is refused rather
than left to fail silently in the direction that reads as "blocked".

`global-routes` / `global-routes-set` edit an admin-wide layer applied to every
split-tunnel profile:

1. Writing `global-routes-set` (or saving in Administration → Rules) immediately
   re-arms the worker's `rules.refresh` job so the worker bakes the exclusions
   (as exact un-expanded direct shields) and additions (as highest-precedence
   inclusions) into a freshly compacted `route_rule_versions` snapshot — bumping
   the active version so existing keys flag `rulesOutdated`.
2. At export time (`routeMerge.ts`), the same precedence still applies directly
   on top of the active feed payload (instant fallback before the worker tick
   finishes, without duplicating additions already covered by the compacted
   snapshot):
   - the active feed payload's addresses;
   - **minus** the admin exclusions (CIDR-aware: punches exact holes out of any
     enclosing supernet while keeping unrelated prefixes verbatim);
   - **plus** the admin additions not already covered;
   - **plus** the owner's own custom routes — applied last on purpose, so a user
     who lists an excluded entry in `user-routes` opts back into it.

```sh
amnezia-panel global-routes
amnezia-panel global-routes-set --profile=ru_blacklist \
  --exclude-cidrs=203.0.113.0/24 --add-cidrs=198.51.100.0/24
```

Entries are validated exactly like per-user custom routes (bare IPs normalized
to host routes), with a 2000-entry cap per list. The audit log records only the
resulting counts, never the entries.

#### Route rules take addresses, not site names

`--bl-domains`, `--add-domains` and `--exclude-domains` are
**refused**, with the reason and the alternative printed:

```
$ amnezia-panel user-routes ann@company.tld --bl-domains=example.com
--bl-domains: no longer accepted.
Route rules take addresses only.
A site name in a route rule never reaches the client: a profile becomes a WireGuard
AllowedIPs list, which takes prefixes, and the panel resolves nothing.
For rules by site name, hand out a full_tunnel key and add the sites in the
AmneziaVPN app itself: Settings -> Connection -> Site-based split tunnelling.
```

They are refused rather than accepted-and-ignored because a script that
"succeeds" and changes nothing is worse than one that stops. The control API
refuses the same payload, so this is only the earlier, clearer half of it.

A deployment that stored site names before this rule keeps them: `global-routes`
lists them marked `INACTIVE`, and the next `global-routes-set` on that profile —
or the next `user-routes` for that user — clears them. Nothing resolves them in
the meantime; they route nothing either way.

### Route rule versions

The worker fetches the split-tunnel profile's list from the feeds in
`RULE_FEEDS` (or, unset, from the built-in defaults) and stores every fetch as a
row in `route_rule_versions`. Out of the box `ru_blacklist` is built from
ipdeny's Russian IPv4/IPv6 space (subtracted) together with protected service
ranges (`itdoginfo` IPv4/IPv6 subnets, `/24`-capped Re-filter-lists `ipsum.lst`,
`RULE_EXTRAS`, optional `RULE_EXTRA_INCLUDE_URLS` / `RULE_EXTRA_EXCLUDE_URLS`,
and panel `global_route_overrides`) and compacted by default in `compact_world`
(E-Core) mode with direct shields for Apple and Valve AS32590 SteamCache (see
[`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md#route-profiles-and-rule-feeds)).
Nothing in the panel names a provider in a shared label — each version is
attributed from its own stored `source_url`, and `rules` prints the IPv4/IPv6
count breakdown alongside `compactionMode` when recorded in `validationReport`.

```sh
# what feeds each profile, what is live, and every version's id
amnezia-panel rules
amnezia-panel rules --profile=ru_blacklist
amnezia-panel rules --json          # raw rows, including pinnedAt
```

A version merged from several feeds stores its source URLs space-joined in one
column, so `rules` prints all of them (`allow-domains · Re-filter-lists ·
ipdeny`, plus any custom `RULE_EXTRA_*` hosts), each name once even when
several files share it. The short
name is **derived** from the URL — the repository for a forge or git CDN URL,
the host's own label otherwise — rather than looked up in a table of known
providers, which would go stale the moment `RULE_FEEDS` is repointed. The full
URL is on the row beneath the name (and on hover in the admin panel).

#### Activating a version, and what the worker does next

```sh
# roll back to a superseded version (ids come from `rules`)
amnezia-panel rules-activate 6f1c…-…

# hand the profile back to the feed
amnezia-panel rules-follow ru_blacklist
```

`rules-activate` publishes that version and **pins the profile to it**. The pin
is the answer to the obvious question — *what happens when the worker fetches a
newer list five minutes later?*

- The worker keeps fetching on its normal period (`ruleFetchIntervalSec`).
- It keeps **recording** every new version it finds, stored `superseded` with
  no `published_at`, so the admin can see it and diff it against what is live.
- It publishes **none** of them while the pin holds. The active version stays
  exactly what the admin chose.

Without that, the pinned choice would survive only until the next fetch tick and
the activate control would be a lie. The trade is stated plainly in both
surfaces: a pinned profile stops taking list updates, including the ones that
matter, until someone releases it. The admin page shows the pin as a badge on
the profile and on the row, and says when a newer version is sitting behind it;
`rules` prints the same thing as a `pinned:` line.

`rules-follow` clears the pin and **changes nothing else** — un-pinning is not a
rollback, so whatever is serving traffic keeps serving it until the worker
publishes something newer. Both actions land in the audit log
(`admin.rules.activate` / `admin.rules.follow`).

At most one version per profile may be pinned; a partial unique index on
`route_rule_versions` enforces it, because the pin is what the worker reads to
decide whether it may publish at all.

Quarantined versions are a separate thing and are never held back by a pin: a
payload that fails validation is quarantined whether or not the profile is
pinned.

### Direct-login (server-side Google) operator notes

The direct path (a DNS-only host with the panel's own Google login, for users who
can't reach Cloudflare) is env + edge only — see
[`INSTALL.md` §3.5](./INSTALL.md). Its env lives in `infra/prod/.env`
(`PANEL_IDENTITY_SECRET`, `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `PANEL_PUBLIC_URL`,
`AUTH_ALLOWED_DOMAINS`); after editing, `docker compose -f infra/prod/compose.yaml
up -d web control-api`. Pre-create a user who is not on an allowed domain in
Administration → Users (or `amnezia-panel user-create <email>`).

Self-registration on this door is **not** governed by `AUTH_ALLOWED_DOMAINS`
alone: it is the union of that env and the panel-managed Access domain list
(`cf-domains`, stored in `portal_policy.cf_access_allowed_domains`). The panel
list is read on every login, so adding a domain with `cf-domains --add` admits
it at both doors immediately; the env is read once at boot and still needs the
recreate above. The corollary is that `cf-domains --remove` closes both doors
for anyone on that domain without an account — which is what the command prints
before it writes.

---

## Node — data plane

A node runs three containers from `infra/node/compose.yaml` (project
`amnezia-node`): `amnezia-awg2` (UDP 51889), `amnezia-awg3` (UDP 51890, the
primary), and `amnezia-node-agent` (loopback `127.0.0.1:4001`). The awg3 image is
a pinned `amneziavpn/amneziawg-go:3.1.x` userspace daemon (no host kernel module).
The node-agent shells into the container as `docker exec amnezia-awg3 sh -lc
'<cmd>'` — every `awg` command below runs **inside** the container that way.

> **Never run raw `docker compose up` in production** — use `scripts/deploy.sh`,
> which preflights, takes a pre-deploy backup, and gates on health. Peer changes
> never restart the interface (see the syncconf note), so day-to-day the VPN is
> never interrupted.

### Install / provision (`infra/node`)

Operator scripts under `infra/node/scripts/` wrap Compose with preflight + backup
+ health gates. Typical first bring-up (details in
[`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md) and `infra/node/README.md`):

| Command | Purpose |
| --- | --- |
| `install -m 600 .env.example .env` | Seed the node `.env` (0600) |
| `install -d -m 700 secrets state/amnezia-awg2 state/amnezia-awg3 backups` | Create the state/secret/backup layout |
| `(umask 077; openssl rand -base64 48 > secrets/node-agent-api-key)` | Generate the node-agent API key (≥ 32 bytes) |
| `stat -c '%g' /var/run/docker.sock` | Read the Docker socket GID → `DOCKER_GID` in `.env` |
| `sh scripts/build-node-agent.sh` | Build + pin the node-agent image; prints the `sha256:` for `.env` |
| `sh scripts/preflight.sh` | Gate: amd64, Docker/TUN, image pins, perms, port conflicts, disk/RAM |
| `sh scripts/deploy.sh` | **Production deploy**: preflight → pull/verify images → backup → up → health |
| `sh scripts/set-capacity.sh <peers> [--force]` | Change this node's `SERVER_MAX_PEERS` and put it into effect. Checks the preflight RAM gate for the **new** number first and refuses if the host cannot carry it; then recreates **only** `amnezia-node-agent` (`--no-deps`, after asserting the data plane is healthy), so AWG tunnels stay up, existing peers keep passing traffic and **no peer state is touched** — it lives in the AWG containers' bind mounts, not in the agent. Above 500 peers needs `--force` (unvalidated; 1000 is the hard bound of the /22 address pool). Rollback: run it again with the previous number — a failed health gate restores it automatically. |

> `set-capacity.sh` is the one supported exception to "always deploy through
> `scripts/deploy.sh`": `deploy.sh` stops the AWG containers for its pre-deploy
> backup, which drops every tunnel — far more than a one-line `.env` change
> needs. `set-capacity.sh` still runs `preflight.sh`, takes the same deploy
> lock, and gates on health. It requires `amnezia-awg3` to be healthy, and
> `amnezia-awg2` only on a node where `PROTOCOLS_ENABLED` includes it.

`PROTOCOLS_ENABLED` selects protocols (`amneziawg3` for a 3.1-only node). The awg3
entrypoint randomises the obfuscation headers and writes `awg0.conf` with
`HeaderProtectionKey` + `RandomTrailers = on` — the markers that prove genuine
3.1 (a 2.0 config can't carry them).

### AmneziaWG (`awg`) — inside the awg3 container

Run as `docker exec amnezia-awg3 sh -lc '<cmd>'`:

| `<cmd>` | Purpose |
| --- | --- |
| `awg show awg0` | Human-readable interface + peer status (handshakes) |
| `awg show awg0 dump` | Machine dump — per-peer handshake/traffic/endpoint |
| `awg syncconf awg0 <(awg-quick strip /opt/amnezia/awg/awg0.conf)` | **Apply peer add/remove/enable/disable live, without dropping users** |
| `awg genkey` / `awg pubkey` / `awg genpsk` | Key material (server/client keys, PSK / header-protection key) |

Peer add = append a `[Peer]` block to `awg0.conf` then `syncconf`; disable = set
that peer's `AllowedIPs = 0.0.0.0/32` then `syncconf` (keys preserved); delete =
drop the block then `syncconf`. The node-agent does this for you; the interface is
never restarted for a peer change.

### Docker (host)

| Command | Purpose |
| --- | --- |
| `docker compose --project-directory <node-dir> --env-file .env -f compose.yaml ps` | Stack status / health |
| `docker compose … logs -f --tail 200 <svc>` | Follow a service (`awg3`, `node-agent`, `awg2`) |
| `docker compose … stop --timeout 30 node-agent awg2 awg3` | Graceful stop (backup/rollback consistency) |
| `docker compose … start awg3` | Start a specific service back up |
| `docker port amnezia-node-agent 4001/tcp` | Confirm the agent is bound **only** to `127.0.0.1:4001` |
| `docker logs amnezia-awg3` | Raw container logs (bounded: 10 MB × 3) |

### Node-agent (the HTTP API the panel calls)

The agent is Fastify on `127.0.0.1:4001`, authenticated with `x-api-key`; it has
**no CLI** — the panel's control-api drives it. Key env (`infra/node/.env`):
`FASTIFY_API_KEY`, `PROTOCOLS_ENABLED`, `SERVER_ID`, `SERVER_PUBLIC_HOST`,
`DOCKER_GID`. API surface (full list in `services/node-agent/README.md`):

- `GET /clients`, `POST /clients` (create → returns `vpn://` config), `PATCH
  /clients`, `POST /clients/qr`, `DELETE /clients`
- `GET /server`, `GET /server/load`, `GET|POST /server/backup`, `POST /server/reboot`
- `GET /healthz`, `GET /metrics`, `GET /docs` (unauthenticated)

Register the node in the panel (Administration → Nodes) with its `apiBaseUrl` and
the API key; see [`NODE-CONNECT.md`](./NODE-CONNECT.md).

### Health / logs / backup

| Command | Purpose |
| --- | --- |
| `docker compose --env-file .env ps` | All three containers should read `healthy` |
| `docker exec amnezia-awg3 sh -lc 'awg show awg0 dump'` | Verify handshakes / per-peer traffic by hand |
| `docker port amnezia-node-agent 4001/tcp` → `127.0.0.1:4001` | Confirm loopback-only (no public exposure) |
| `ss -H -lun 'sport = :51890'` | Check the awg3 UDP port isn't hijacked by a stale forward |
| `sh scripts/backup.sh` | Consistent snapshot (briefly stops the stack — announce first) |
| `sha256sum -c <archive>.sha256` | Verify a backup before restoring |
| `sh scripts/rollback.sh <abs-path>.tar.gz` | Validated restore with a safety backup + health gates |

> A **backup briefly interrupts the VPN** to snapshot a consistent
> `awg0.conf` + `clientsTable`; peer edits do not. Keep TCP 4001 loopback-only —
> the agent mounts the Docker socket, so exposing it is host-level access.

---

See also: [`INSTALL.md`](./INSTALL.md) (end-to-end runbook),
[`OPERATIONS.md`](./OPERATIONS.md) (which document owns which job, and the day-2
procedures these commands are run for),
[`HOSTING.md`](./HOSTING.md), [`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md),
[`NODE-CONNECT.md`](./NODE-CONNECT.md), [`UPDATE-MECHANISM.md`](./UPDATE-MECHANISM.md).
