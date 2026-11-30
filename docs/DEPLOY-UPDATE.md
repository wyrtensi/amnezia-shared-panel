# Updating the panel from git (and restarting the stack)

This is the operator runbook for **updating the control plane** — pulling new
code from git, rebuilding the image, applying database migrations, and recreating
the Docker containers. It covers what "deploy an update" means for this repo, a
safe mechanism to run it, how to check the running version, roll back, and how the
**VPN node** is updated on a separate track.

> The straightforward-path rule applies: if an update cannot complete as written
> (a migration fails, a build breaks), **stop and report** rather than forcing
> containers up against a half-migrated database.

## What "update" means here

The control plane is the **`infra/dev` Compose stack** (`infra/dev/compose.yaml`):
`postgres`, a one-shot `migrate`, and three long-running services —
`control-api`, `worker`, `web` — all built into **one shared image**
(`amnezia-panel/app:dev`, from `infra/dev/Dockerfile`, build context = repo root).
It is a pnpm monorepo, so a code change anywhere in `apps/*` or `packages/*`
lands in that single image.

Updating the stack is therefore four steps, in order:

1. **`git pull`** the checkout on the control-plane host.
2. **Rebuild** the shared image (`docker compose build`).
3. **Apply migrations** (`packages/db` — the `migrate` service runs them).
4. **Recreate** the app containers so they run the new image
   (`docker compose up -d`).

Step 3 is not separate work you run by hand: `migrate` is a one-shot service that
`control-api`/`web` wait on (`depends_on … service_completed_successfully`), so a
single `up -d` runs migrations to completion **first**, then recreates the app
services. Postgres keeps its named volume (`postgres-data`) across the whole
thing, so state survives.

## The recommended mechanism: an operator-run command

Run the update from a shell on the control-plane host (interactively, or from
cron / a systemd timer / your CI runner's deploy step). The whole thing is four
commands from `infra/dev`:

```sh
cd /opt/amnezia-panel/infra/dev          # the checkout on the control-plane host

git -C ../.. fetch --tags                # get new commits/tags
git -C ../.. pull --ff-only              # fast-forward only; never a surprise merge

docker compose --env-file .env build     # rebuild amnezia-panel/app:dev from new code
docker compose --env-file .env up -d     # migrate runs, then control-api/worker/web recreate
```

`up -d` recreates only the containers whose image or config changed, so after a
`build` the three app services restart onto the new image while `postgres` stays
up. Match the `--env-file .env` invocation the rest of the repo uses (see
[`AGENT-HOST-SETUP.md` Part C](./AGENT-HOST-SETUP.md)).

### Optional convenience wrapper

If you want one command, add a small **operator-owned** script and call it — it is
just the sequence above with a guard rail or two. Create
`scripts/deploy.sh` in the repo (operator convenience; nothing in the app calls
it):

```sh
#!/usr/bin/env sh
# Update the control-plane stack from git. Run on the control-plane host only.
set -eu
cd "$(dirname "$0")/.."                   # repo root

echo "Current: $(git rev-parse --short HEAD)"
git fetch --tags
git pull --ff-only
echo "Now at:  $(git rev-parse --short HEAD)"

cd infra/dev
docker compose --env-file .env build
docker compose --env-file .env up -d
docker compose --env-file .env ps
```

Then `chmod +x scripts/deploy.sh` and run `sh scripts/deploy.sh`. You may also
expose it as a root `package.json` script (`"deploy": "sh scripts/deploy.sh"` →
`pnpm run deploy`) if you prefer the pnpm entry point — but keep the logic in the
shell script, not in application code (see the next section for why).

`set -e` makes the script **fail closed**: if `git pull` or the image build fails,
it stops before touching running containers; if a migration fails, `up -d` exits
non-zero and leaves the previous app containers in place.

## Why this is a CLI/cron action and NOT a web button

**Do not add a "Update / Deploy" button to the panel UI that runs these commands.**
`git pull` + `docker compose build/up` are **host shell commands**. Wiring them to
an HTTP handler means the web/control-api process can execute arbitrary host
operations — and to recreate containers it would need the **Docker socket**, which
[`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md) already flags as **host-level
compromise**. A single injection, a bug in an admin route, or a stolen session
would then become **remote code execution and container escape** on the
control-plane host. The deploy path must stay **outside the request path**:

- **Keep it operator-driven** — an SSH shell, a cron job, a systemd timer, or your
  CI runner's deploy step. The credential to deploy is "can log into the host,"
  not "has an admin session in the panel."
- **If you ever want a UI/remote trigger**, it must go through a **separate,
  locked-down** deployer — a CI pipeline (e.g. a self-hosted GitHub Actions
  runner) or a tiny signed-webhook service that runs the script — with its **own**
  authentication, authorization, and audit trail, and **no** coupling to the panel
  process. The panel may at most *link* to that system; it must never *be* it.

This mirrors the node-side rule against privileged automation
([`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md): "Never … touch an update
automation"; Watchtower/`latest` are refused there for the same reason).

## Check the running version

```sh
git -C /opt/amnezia-panel rev-parse --short HEAD   # commit the checkout is on
git -C /opt/amnezia-panel log -1 --oneline         # + subject line
git -C /opt/amnezia-panel describe --tags --always # nearest release tag
docker compose -f infra/dev/compose.yaml --env-file infra/dev/.env ps  # services up
```

Tag releases (`git tag -a v0.2.0 -m …`) so "what is in production" is a name, not
a bare SHA — it also makes rollback (below) a checkout of a known-good tag.

## Before you update: confirm the host has not skipped a migration

Drizzle applies a journal entry from `packages/db/migrations/meta/_journal.json`
only when its recorded timestamp is **newer** than the newest one already in
`drizzle.__drizzle_migrations` on that database — never by file name or
content hash. If a journal entry was ever committed with a timestamp **older**
than one already applied (an out-of-order edit to the journal), a host that
never ran that entry keeps skipping it on every future update, silently, even
while a later migration's generated snapshot already assumes its columns
exist — at which point regenerating a migration can no longer re-add what was
skipped, because the generator no longer sees it as missing.

Check before updating to a release with new migrations:

```sql
select count(*) from drizzle.__drizzle_migrations;
```

and compare the count against the number of entries in
`packages/db/migrations/meta/_journal.json` for the commit you are deploying —
or check directly for a column a specific migration adds. For example,
migration `0027` adds `nodes.capacity_state`:

```sql
select column_name from information_schema.columns
  where table_name = 'nodes' and column_name = 'capacity_state';
```

One such case is known: `0042a_reachability_widget_sent_at` (adds
`reachability_probe.widget_sent_at`) was slotted in before `0043` after the
bridge migrations `0043`–`0051` already existed. A database that ran those
before `0042a` was added (a dev or test database migrated from this branch)
skips it; production got `0042a` first, in v0.14.0. Its SQL is
`ADD COLUMN IF NOT EXISTS`, so applying it by hand is safe.

If a migration the count implies should be applied is missing, do not deploy
past it yet: apply that migration's SQL by hand first (from
`packages/db/migrations/`), confirm the column now exists, and only then
continue with the steps below.

## Before migration `0035`: clearing the removed `ru_whitelist` profile

The panel once offered a second split-tunnel profile alongside `ru_blacklist`.
It was never confirmed to work and has since been removed entirely — the enum
value, the feed, the inversion logic, the UI and the CLI. Migration
`0035_drop_whitelist_profile` is the removal, and it
**refuses to run** while any `vpn_keys` row still uses the profile — deleting
those rows here would strand their peers on the nodes with nothing in the panel
pointing at them. So before deploying past `0035`:

```bash
bash scripts/cleanup-whitelist-profile.sh            # report: what still blocks 0035
bash scripts/cleanup-whitelist-profile.sh --confirm  # revoke, wait, purge, clean .env
```

That script is the whole procedure; see
[`CLI.md`](./CLI.md#ops--one-time-cleanup-after-the-whitelist-profile-was-removed).
Done by hand it is two steps per key, and **both are needed**:

1. `key-revoke <id>` — removes the peer from its node properly, which a
   migration cannot do;
2. `key-purge <id> --confirm` once the key reads `revoked` — the guard counts
   **every** row naming the profile, `revoked` ones included, so a revoked key
   still blocks the migration. The API refuses to purge in any earlier state,
   which is what makes the order safe: `revoked` is the panel's record that the
   node confirmed the peer is gone, and only then is the row free to go.

**Do this before upgrading past v0.9.35**, because the *running* panel performs
the revoke. Older than that, a revoke whose peer is already gone cannot finish:
the node answers `404`, the worker treats it as a failure, and the key sits in
`revoking` — which is exactly the state such a host is likely to be in already.
Upgrade to v0.9.35 first, let the worker drain those, then clean up and go on.

Only once that list is empty will `0035` apply. If it is not, the migration
raises a readable error naming how many keys are still stuck rather than
silently deleting rows.

## After v0.9.60: a host with its own `RULE_FEEDS` keeps its old feed

v0.9.60 changed the built-in `ru_blacklist` feed: it adds the itdoginfo
provider ranges and subtracts Russian address space (see
[`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md#route-profiles-and-rule-feeds)).
Those are **defaults**, so a host whose `infra/prod/.env` sets `RULE_FEEDS`
gets neither; it gets only the compaction every feed now goes through. Check:

```bash
grep '^RULE_FEEDS=' /opt/amnezia-panel/infra/prod/.env
```

If the line is there and you did not mean to diverge, back up `.env`, delete
the line, and recreate the worker. A feed still pointing at Re:filter's
`ipsum.lst` is worth removing in any case: its ~27k CIDRs exceed the 6800-route
budget, so every key on that profile has been exporting as a full tunnel. To
keep a custom feed instead, add the exclusion source to it by hand:
`{"url":"https://www.ipdeny.com/ipblocks/data/aggregated/ru-aggregated.zone","format":"cidr-lines","exclude":true}`.

The worker fetches every 6 h; **Проверить обновления** on the admin rules page
(`POST /api/admin/rules/global/refresh`) fetches at once. The new version flags existing keys
as outdated, and a key keeps its old routing until its owner re-downloads it.

## After v0.9.64: IPv6 in the blacklist feed, and how to take it back out

v0.9.64 adds iplist's IPv6 list to the built-in `ru_blacklist` feed and
subtracts ipdeny's Russian IPv6 zone (see
[`AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md#route-profiles-and-rule-feeds)).
The first fetch after the update publishes a version of ~4,600 routes instead
of ~3,800. A host with its own `RULE_FEEDS` is unaffected.

Note the active version id **before** updating, so a rollback has a target:

```bash
amnezia-panel rules --profile=ru_blacklist
```

To roll back without a redeploy, pin that version; to resume, follow the feed:

```bash
amnezia-panel rules-activate <id-of-the-last-version-without-ipv6>
```
```bash
amnezia-panel rules-follow ru_blacklist
```

Versions are never pruned, so the target stays available. Keys downloaded
while IPv6 was live keep it until they are downloaded again.

## Zero-downtime caveats

There are **no strong zero-downtime guarantees** on this single-host Compose
stack:

- `up -d` **recreates** `control-api`, `worker`, and `web` — a **brief restart
  gap** (seconds) while each new container boots and its healthcheck passes. There
  is no blue-green or rolling second replica.
- Migrations run **before** the new app starts, but old app containers may still
  be serving for a moment during recreate. Prefer **backward-compatible
  (additive) migrations** so an old container and a new schema can briefly
  coexist; avoid destructive column drops/renames in the same release that needs
  overlap.
- **The VPN data plane is unaffected.** The panel is a control plane; restarting
  it does **not** drop anyone's VPN — active keys keep working on the node, which
  is a separate deployment. Provisioning of *new* keys pauses only for the seconds
  the `worker`/`control-api` are recreating.

For a clean update, pick a low-traffic window; the restart is short but not
invisible.

## Rollback

Roll the **code** back to a known-good commit/tag and rebuild:

```sh
cd /opt/amnezia-panel
git checkout <previous-tag-or-sha>        # e.g. v0.1.0
cd infra/dev
docker compose --env-file .env build
docker compose --env-file .env up -d
```

Caveat — **migrations are forward-only.** Checking out older code does **not**
un-apply a migration. A rollback is safe only to a commit whose schema the current
database still satisfies:

- Additive migrations (new nullable column/table) → old code ignores them → safe
  to roll back.
- A migration that **dropped or renamed** something the old code needs → rolling
  the code back will break against the migrated DB. In that case restore from a
  postgres backup taken before the update, or roll **forward** with a fix instead.

So: back up postgres before a release that includes a destructive migration, and
keep releases tagged so you always have a named target.

## Updating the VPN node (separate track)

**A control-plane `git pull` does not update the VPN node.** The node
(`<NODE_HOST>`) is an independent deployment (`infra/node`) with **immutable,
digest-pinned** images and its own lifecycle — mutable `latest` tags and
Watchtower are explicitly forbidden and fail preflight. Update it only via its own
scripts, and never as a side effect of a panel update:

- Rebuild the node-agent with `sh scripts/build-node-agent.sh`, pin the new
  `NODE_AGENT_IMAGE=sha256:…`, then `sh scripts/deploy.sh` (re-runs preflight,
  digest-verifies the AWG images, health-gates each container). Full steps:
  [`AGENT-HOST-SETUP.md` Part A](./AGENT-HOST-SETUP.md).
- **Never stop `amnezia-awg2`/`amnezia-awg3` on a live node** and never touch
  another tenant's containers — the hard safety rules in
  [`AGENT-HOST-SETUP.md` Part D](./AGENT-HOST-SETUP.md) apply to every node
  update.

Keep the two clocks separate: the panel (control plane) and each node (data
plane) are versioned and deployed independently.

## The `amnezia-panel` CLI already covers version and update

`apps/cli` (binary `amnezia-panel`, [`apps/cli/README.md`](../apps/cli/README.md))
ships both of these today — see [`docs/CLI.md`](./CLI.md):

- **`amnezia-panel version`** — the running build (git SHA / tag), plus the
  control-api and DB migration versions, from `GET /api/admin/version`.
- **`amnezia-panel panel-update [--status] [--json]`** — trigger the in-panel
  update mechanism below, or read its status, so a co-located operator can drive
  it without the web UI.

## Backups and data persistence (data is never reset)

Updating **never** wipes data: all state lives in **named volumes and host
files**, not in the images. `docker compose pull|build && up -d` recreates
containers but leaves volumes intact.

- **Panel database** → the `postgres-data` volume. Additive, forward-only
  migrations only add/alter, never drop your data.
- **Secrets & the encryption keyring** → host `.env` / `secrets/` (not in the
  image). The keyring **must stay identical across versions** — changing it makes
  encrypted secrets (node API keys, the Cloudflare token) unreadable.
- **VPN node / AWG server keys + peers** → the node's `./state/amnezia-awg2|3`
  volumes. Updating the AWG image keeps the same state → same server keys, peers
  reconnect; only a brief interface blip for that node's clients.

**Scripts** (operator/updater-run):

```bash
scripts/backup-db.sh [dir]          # gzipped pg_dump into ./backups (git-ignored, keeps 14 by default)
scripts/restore-db.sh <dump.sql.gz> # restore into a new database, swap, migrate, restart writers
scripts/deploy.sh [--build]         # backup → pull/build → migrate → up (safe)
```

Both `backup-db.sh` and `restore-db.sh` include `compose.override.yaml` when
present. `backup-db.sh` prunes old dumps beyond `BACKUP_KEEP_COUNT` (default
`14`, set `0` to disable pruning). `restore-db.sh` stops `control-api` and
`worker`, restores into a new database, swaps it in by renaming, runs `migrate`
from the configured image, and starts both again. Set `PANEL_IMAGE` to the
version you want to run **before** restoring. It needs free space for a second
copy of the database: the previous one is kept as
`<db>_before_restore_<time>` until you drop it. On an error the original is put
back first; if that cannot be confirmed, both services stay stopped and the
script prints how to recover. If a node's host egress mode drifted since the backup, reconcile with
`amnezia-panel node-reconcile <id>` and `amnezia-panel node-egress-adopt <id>`.

`scripts/deploy.sh` **backs up the DB before every update** and refuses any
destructive flag (`down`, `-v`, `--volumes`, `prune`). For the VPN node, snapshot
its server state via the node-agent's `GET /server/backup` (import with the
matching endpoint) plus the `infra/node/scripts/backup.sh` / `rollback.sh`.

> **`GET /server/backup` needs node-agent 1.1.13 or newer, on both ends.**
> Earlier agents answer `200` with content missing, silently:
>
> - On an **AmneziaWG 3.1** node the protocol block was absent entirely — the
>   response is a well-formed JSON object with no server state in it at all. A
>   backup taken that way restores nothing.
> - On **every** protocol, `amnezia` and `amneziaWg2` included, each peer's
>   allocated address (`userData.allowedIp`) was dropped. Those backups look
>   complete and are not: a node restored from one cannot return a disabled peer
>   to the address its issued config expects.
>
> **Retake every backup made before 1.1.13**, on every node, once both ends are
> upgraded.
>
> Two asymmetries to know before you restore:
>
> - **The target matters as much as the source.** Importing a 1.1.13 backup into
>   an agent at 1.1.12 or older strips `allowedIp` again — that agent does not
>   declare the field, so its validator removes it — and still answers `200`.
>   Upgrade the node you restore *onto*, not only the one you back up *from*.
> - **An old backup is now refused, and that is correct.** A pre-1.1.13 backup of
>   an AWG 3.1 node names the protocol but carries no payload for it, so 1.1.13
>   rejects it with `400` where an older agent would have half-applied it. That
>   is the intended failure, not a regression in the new release.

Hard invariants the updater keeps: **never** `docker compose down -v` /
`--volumes` / `volume prune` / `system prune -a`; keyring stable; AWG containers
untouched by a control-plane update.

## In-panel "Update" button (shipped)

The panel exposes its build version (`GET /api/admin/version`, shown in the
admin sidebar) and a one-click **Обновить панель** button on the
Administration overview. The button keeps the app process out of the deploy:
it only writes a request file, and a separate host-side systemd worker (not
control-api, so the control plane never needs Docker-socket access) runs
`infra/prod/update.sh`. See [`docs/UPDATE-MECHANISM.md`](./UPDATE-MECHANISM.md)
for the full flow, the pieces, and how to install the host worker
(`infra/prod/install-updater.sh`).

Still unbuilt: an **auto-update toggle** that runs this on a schedule instead
of only on demand — see UPDATE-MECHANISM.md's "Not built" section.

## Related documents

- [`docs/OPERATIONS.md`](./OPERATIONS.md) — day-2 operations: proving a node
  change will not reset users' keys, moving the data plane to a new engine
  build, disk and swap on a live host, and the panel → node tunnels.
- [`docs/AGENT-HOST-SETUP.md`](./AGENT-HOST-SETUP.md) — node + control-plane
  install; node-agent build/deploy and the node safety rules.
- [`docs/HOSTING.md`](./HOSTING.md) — production topology and the public edge.
- [`apps/cli/README.md`](../apps/cli/README.md) — the `amnezia-panel` admin CLI.
