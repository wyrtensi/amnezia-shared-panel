import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const scriptUrl = new URL("../scripts/agent-update.sh", import.meta.url);
const scriptPath = fileURLToPath(scriptUrl);

// Same guard as infra/prod/tests/panel-updater.test.mjs: the executing tests
// need bash, flock (util-linux) and /proc. They skip on the Windows dev box and
// run in the `infra` CI job.
const canExecute =
  process.platform === "linux" && spawnSync("flock", ["--version"]).status === 0;
const executing = { skip: canExecute ? false : "needs Linux bash + flock" };

const exists = (path) => lstat(path).then(() => true, () => false);

const REPO = "ghcr.io/owner/repo/node-agent";
const OLD_DIGEST = `sha256:${"1".repeat(64)}`;
const NEW_DIGEST = `sha256:${"2".repeat(64)}`;
const OLD_IMAGE = `${REPO}@${OLD_DIGEST}`;
const NEW_IMAGE = `${REPO}@${NEW_DIGEST}`;

const NODE_ENV_FILE = (image) =>
  [
    "# a comment the rewrite must keep",
    `NODE_AGENT_IMAGE=${image}`,
    "DOCKER_GID=999",
    "SERVER_MAX_PEERS=250",
    "",
  ].join("\n");

const COMPOSE_V1 = "services:\n  node-agent:\n    image: ${NODE_AGENT_IMAGE}\n";
const COMPOSE_V2 =
  "services:\n  node-agent:\n    image: ${NODE_AGENT_IMAGE}\n    environment:\n      NEW_KEY: 1\n";

/**
 * A throwaway node directory, spool, lock dir and a fake `docker` on PATH.
 *
 * The fake records every invocation in $DOCKER_LOG and answers the handful of
 * queries the updater makes. `images/<digest hex>/compose.yaml` in the fixture
 * stands for the deployment files an image ships; a missing directory stands
 * for an image built before those files were added, which the updater must
 * still be able to install.
 */
const fixture = async ({
  envImage = OLD_IMAGE,
  compose = COMPOSE_V1,
  health = "healthy",
  pullFails = false,
  shipped = {},
} = {}) => {
  const root = await mkdtemp(join(tmpdir(), "node-agent-update-"));
  const nodeDir = join(root, "node");
  const spool = join(root, "spool");
  const lockDir = join(root, "lock");
  const bin = join(root, "bin");
  const images = join(root, "images");
  await mkdir(nodeDir, { recursive: true });
  await mkdir(spool, { recursive: true });
  await mkdir(bin, { recursive: true });
  await writeFile(join(nodeDir, ".env"), NODE_ENV_FILE(envImage), { mode: 0o600 });
  await writeFile(join(nodeDir, "compose.yaml"), compose);

  for (const [digest, files] of Object.entries(shipped)) {
    const dir = join(images, digest.replace("sha256:", ""));
    await mkdir(dir, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content);
    }
  }

  const docker = `#!/usr/bin/env bash
# Fake docker for the updater tests. Records the call, then answers.
printf '%s\\n' "$*" >>"$DOCKER_LOG"
case "$1 $2" in
  "pull "*)
    [ -z "\${FAKE_PULL_FAILS:-}" ] || { echo "pull refused" >&2; exit 1; }
    exit 0 ;;
esac
case "$1" in
  image)
    # image inspect --format '{{.Os}}' / '{{.Architecture}}'
    case "$*" in
      *Os*) echo linux ;;
      *Architecture*) echo amd64 ;;
      *) echo "" ;;
    esac
    exit 0 ;;
  create)
    # create --name <name> <image>
    echo "$4" >"$FAKE_STATE/container-$3"
    echo "$3"
    exit 0 ;;
  cp)
    # cp <name>:<path> <dest>
    src="\${2%%:*}"; path="\${2#*:}"
    image="$(cat "$FAKE_STATE/container-$src" 2>/dev/null || true)"
    hex="\${image##*sha256:}"
    file="$FAKE_IMAGES/$hex/$(basename "$path")"
    [ -f "$file" ] || { echo "no such file in image" >&2; exit 1; }
    cp "$file" "$3"
    exit 0 ;;
  rm) exit 0 ;;
  inspect)
    # inspect --format '{{...Pid...}}' amnezia-awg3 or health check for agent
    case "$*" in
      *State.Pid*) echo "\${FAKE_AWG3_PID:-}" ;;
      *) echo "\${FAKE_HEALTH:-healthy}" ;;
    esac
    exit 0 ;;
  compose)
    [ -z "\${FAKE_COMPOSE_FAILS:-}" ] || exit 1
    exit 0 ;;
esac
exit 0
`;
  await writeFile(join(bin, "docker"), docker, { mode: 0o755 });
  await chmod(join(bin, "docker"), 0o755);

  const fakeState = join(root, "fake-state");
  await mkdir(fakeState, { recursive: true });

  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    AMNEZIA_NODE_DIR: nodeDir,
    NODE_UPDATE_SPOOL_DIR: spool,
    NODE_UPDATER_LOCK_DIR: lockDir,
    NODE_AGENT_UPDATE_REPO: REPO,
    DOCKER_LOG: join(root, "docker.log"),
    FAKE_STATE: fakeState,
    FAKE_IMAGES: images,
    FAKE_HEALTH: health,
    MARKER: join(root, "marker"),
  };
  if (pullFails) env.FAKE_PULL_FAILS = "1";

  const request = (body) => writeFile(join(spool, "request.json"), `${JSON.stringify(body)}\n`);
  const run = (extra = {}) =>
    spawnSync("bash", [scriptPath], { env: { ...env, ...extra }, encoding: "utf8" });
  const dockerCalls = async () =>
    (await readFile(env.DOCKER_LOG, "utf8").catch(() => "")).split("\n").filter(Boolean);
  const result = async () => JSON.parse(await readFile(join(spool, "result.json"), "utf8"));
  const envFile = () => readFile(join(nodeDir, ".env"), "utf8");
  const composeFile = () => readFile(join(nodeDir, "compose.yaml"), "utf8");

  return {
    root,
    nodeDir,
    spool,
    lockDir,
    env,
    request,
    run,
    dockerCalls,
    result,
    envFile,
    composeFile,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
};

// ---------------------------------------------------------------- static ----
// These run on every platform, including the Windows dev box, because they are
// the properties that were ported from panel-updater.sh and must not drift.

test("the lock lives outside the container-writable spool", async () => {
  const script = await readFile(scriptUrl, "utf8");

  assert.doesNotMatch(script, /exec 9>/, "the lock must not be opened for writing");
  assert.doesNotMatch(
    script,
    /SPOOL_DIR}\/\.lock/,
    "the lock must not be a spool path: the agent can swap anything there for a symlink",
  );
  assert.match(script, /NODE_UPDATER_LOCK_DIR:-\/run\/amnezia-node/);
  assert.match(script, /exec 9<"\$LOCK_DIR"/);
  assert.match(script, /chmod 0700 "\$LOCK_DIR"/, "the lock dir is tightened even if it pre-existed");
});

test("the request is verified through /proc after being opened once", async () => {
  const script = await readFile(scriptUrl, "utf8");

  assert.match(script, /exec 8<"\$REQUEST"/);
  assert.match(script, /\/proc\/\$\$\/fd\/8/, "the descriptor, not the path, is what gets checked");
});

test("the agent-only update never reaches for the AWG containers", async () => {
  const script = await readFile(scriptUrl, "utf8");

  assert.match(script, /--no-deps/);
  // node-agent declares depends_on: awg2, awg3. A `compose up` without
  // --no-deps therefore recreates both and drops every live tunnel, which is
  // the one thing this feature exists not to do.
  assert.doesNotMatch(
    script,
    /compose[^\n]*\bup\b(?![^\n]*--no-deps)/,
    "every compose up in this script must carry --no-deps",
  );
});

test("the .env rewrite is atomic and keeps the file private", async () => {
  const script = await readFile(scriptUrl, "utf8");

  // A truncated .env fails ${NODE_AGENT_IMAGE:?} in compose and takes the node
  // down at the next deploy, which is worse than a failed update.
  assert.match(script, /mv -f "\$env_tmp" "\$ENV_FILE"/);
  // `mv -f` carries the temp file's mode onto the target, so the mode has to be
  // set here - the same way a state file lost its 0600 in services/node-agent.
  assert.match(script, /chmod 600 "\$env_tmp"/);
});

test("the reference is re-validated from the spool, not trusted", async () => {
  const script = await readFile(scriptUrl, "utf8");

  assert.match(script, /NODE_AGENT_UPDATE_REPO/);
  assert.match(script, /sha256:\[0-9a-f\]\{64\}/, "only a full lowercase digest is accepted");
});

test("IPv6 forwarding sysctls are applied live via nsenter without restarting awg3", async () => {
  const script = await readFile(scriptUrl, "utf8");

  assert.match(script, /ensure_awg3_ipv6_forwarding/);
  assert.match(script, /nsenter --net="\/proc\/\$\{pid\}\/ns\/net" -- sysctl -w/);
  assert.match(script, /net\.ipv6\.conf\.all\.forwarding=1/);
  assert.match(script, /scripts\/awg3-entrypoint\.sh/);
  assert.match(script, /scripts\/agent-update\.sh/);
});

// ------------------------------------------------------------- executing ----

test("a symlinked request.json is refused before it is read", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const secret = join(f.root, "secret.json");
  await writeFile(secret, `{"id":"stolen","image":"${NEW_IMAGE}"}\n`);
  await symlink(secret, join(f.spool, "request.json"));

  const run = f.run();

  assert.equal(run.status, 1);
  assert.match(run.stderr, /refusing/);
  const refusal = await f.result();
  assert.equal(refusal.ok, false);
  assert.equal(refusal.id, "unknown", "the id is never parsed from a refused request");
  assert.doesNotMatch(refusal.message, /stolen/, "the target content must not reach the result");
  assert.equal(await exists(join(f.spool, "request.json")), false);
  assert.deepEqual(await f.dockerCalls(), [], "nothing is pulled or started for a refused request");
});

test("an image outside the configured repository is refused", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "req-evil", image: `ghcr.io/evil/repo/node-agent@${NEW_DIGEST}` });

  const run = f.run();

  assert.notEqual(run.status, 0);
  const refusal = await f.result();
  assert.equal(refusal.ok, false);
  assert.equal(refusal.id, "req-evil");
  assert.match(refusal.message, /repository|reference/i);
  assert.deepEqual(await f.dockerCalls(), [], "a refused reference is never pulled");
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
});

test("a mutable tag is refused even inside the configured repository", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "req-tag", image: `${REPO}:1.1.2` });

  const run = f.run();

  assert.notEqual(run.status, 0);
  assert.equal((await f.result()).ok, false);
  assert.deepEqual(await f.dockerCalls(), []);
});

test("the request is a no-op when the node already runs that digest", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "req-same", image: OLD_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr);
  const result = await f.result();
  assert.equal(result.ok, true);
  assert.equal(result.id, "req-same");
  assert.match(result.message, /already/i);
  // A re-sent request must not restart a healthy agent.
  assert.equal(
    (await f.dockerCalls()).some((call) => call.startsWith("compose")),
    false,
    "an already-current node is not recreated",
  );
});

test("the happy path pulls, rewrites .env and recreates only the agent", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "req-ok", image: NEW_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr + run.stdout);
  const result = await f.result();
  assert.equal(result.ok, true);
  assert.equal(result.image, NEW_IMAGE);

  const calls = await f.dockerCalls();
  assert.ok(calls.some((c) => c.startsWith(`pull --platform linux/amd64 ${NEW_IMAGE}`)), calls.join("\n"));
  const up = calls.find((c) => c.includes(" up "));
  assert.ok(up, "the agent is recreated");
  assert.match(up, /--no-deps/);
  assert.match(up, /node-agent$/, "exactly one service is named");

  const envText = await f.envFile();
  assert.ok(envText.split("\n").includes(`NODE_AGENT_IMAGE=${NEW_IMAGE}`), "the digest line is rewritten whole");
  assert.doesNotMatch(envText, /sha256:1{64}/, "the old digest is gone");
  assert.match(envText, /# a comment the rewrite must keep/);
  assert.match(envText, /SERVER_MAX_PEERS=250/, "the rest of .env survives");
  assert.equal((await lstat(join(f.nodeDir, ".env"))).mode & 0o777, 0o600);

  assert.equal(await exists(join(f.spool, "update.log")), true, "the log the panel reads is written");
});

test("a failed health gate rolls .env back and restarts the old agent", executing, async (t) => {
  const f = await fixture({ health: "unhealthy" });
  t.after(f.cleanup);
  await f.request({ id: "req-bad", image: NEW_IMAGE });

  const run = f.run();

  assert.notEqual(run.status, 0);
  const result = await f.result();
  assert.equal(result.ok, false);
  assert.match(result.message, /health|rolled back/i);

  // A node whose agent will not start has lost its management path entirely,
  // and the panel is the tool you would use to notice.
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
  const ups = (await f.dockerCalls()).filter((c) => c.includes(" up "));
  assert.equal(ups.length, 2, "the old agent is brought back");
  assert.match(ups[1], /--no-deps/);
});

test("a failed pull changes nothing on the node", executing, async (t) => {
  const f = await fixture({ pullFails: true });
  t.after(f.cleanup);
  await f.request({ id: "req-pull", image: NEW_IMAGE });

  const run = f.run();

  assert.notEqual(run.status, 0);
  assert.equal((await f.result()).ok, false);
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
  assert.equal((await f.dockerCalls()).some((c) => c.includes(" up ")), false);
});

test("concurrent runs are serialised and the second request is left queued", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "first", image: NEW_IMAGE });

  // Make the first run hang inside `docker compose up` so the lock is held.
  const slowDocker = { ...f.env, FAKE_SLEEP: "3" };
  await writeFile(
    join(f.root, "bin", "docker"),
    `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$DOCKER_LOG"
if [ "$1" = compose ]; then echo started >"$MARKER"; sleep "\${FAKE_SLEEP:-0}"; exit 0; fi
case "$1" in
  image) case "$*" in *Os*) echo linux ;; *Architecture*) echo amd64 ;; esac ;;
  inspect) echo "\${FAKE_HEALTH:-healthy}" ;;
  cp) exit 1 ;;
  create) echo "$3" ;;
esac
exit 0
`,
    { mode: 0o755 },
  );

  const first = spawn("bash", [scriptPath], { env: slowDocker });
  const firstDone = new Promise((resolve) => first.on("close", resolve));
  for (let i = 0; i < 100 && !(await exists(f.env.MARKER)); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(await exists(f.env.MARKER), "the first run never reached compose");

  await f.request({ id: "second", image: NEW_IMAGE });
  const second = f.run();

  assert.equal(second.status, 0);
  assert.match(second.stdout, /another run holds the lock/);
  // PathExists= is level-triggered, so leaving the file is what retries it.
  assert.equal(await exists(join(f.spool, "request.json")), true);
  assert.equal(await firstDone, 0);
  assert.equal((await f.result()).id, "first");
});

// --------------------------------------------------- compose reconciliation --

test("an image that ships no compose still installs (the image-only path)", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.request({ id: "req-nofiles", image: NEW_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr);
  assert.equal((await f.result()).ok, true);
  assert.equal(await f.composeFile(), COMPOSE_V1, "nothing to reconcile, nothing changed");
});

test("a new compose the running image cannot vouch for is reported, not blocked", executing, async (t) => {
  // Every node in the fleet runs an image built before deployment files were
  // shipped, so its compose.yaml has no provenance. Refusing here would make the
  // first update impossible on exactly the nodes that need it.
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: { [NEW_DIGEST]: { "compose.yaml": COMPOSE_V2 } },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-unknown", image: NEW_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await f.composeFile(), COMPOSE_V1, "an unvouched file is never overwritten");
  const log = await readFile(join(f.spool, "update.log"), "utf8");
  assert.match(log, /cannot be shown to be unmodified/);
  assert.match(log, /NEW_KEY/, "the operator is shown what to reconcile by hand");
});

test("an unchanged node compose is upgraded to the one the new image ships", executing, async (t) => {
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: { "compose.yaml": COMPOSE_V2 },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-compose", image: NEW_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await f.composeFile(), COMPOSE_V2, "the node's file was provably untouched, so it is upgraded");
});

test("new .env keys the compose reads are reported, never invented", executing, async (t) => {
  const composeWithOption = [
    "services:",
    "  node-agent:",
    "    environment:",
    "      NEW_OPTION: ${NEW_OPTION:-a-default}",
    "",
  ].join("\n");
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: { "compose.yaml": composeWithOption },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-keys", image: NEW_IMAGE });

  const run = f.run();

  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  const log = await readFile(join(f.spool, "update.log"), "utf8");
  assert.match(log, /NEW_OPTION/, "an operator who never hears about a key cannot set it");
  // A ${KEY:-default} is not a failure and the updater has no site-specific
  // value to put there, so it reports and moves on.
  assert.doesNotMatch(await f.envFile(), /NEW_OPTION/);
});

test("a required .env key the new compose adds stops the update", executing, async (t) => {
  const composeWithRequired =
    [
      "services:",
      "  node-agent:",
      "    environment:",
      "      MUST_SET: ${MUST_SET:?MUST_SET is required}",
      "",
    ].join("\n");
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: { "compose.yaml": composeWithRequired },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-required", image: NEW_IMAGE });

  const run = f.run();

  assert.notEqual(run.status, 0);
  const result = await f.result();
  assert.equal(result.ok, false);
  assert.match(result.message, /MUST_SET/);
  // Starting a container that compose itself declares under-configured would
  // fail at once and cost the node its agent for the round trip.
  assert.equal((await f.dockerCalls()).some((c) => c.includes(" up ")), false);
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
});

test("a locally edited node compose stops the update and reports it", executing, async (t) => {
  const edited = `${COMPOSE_V1}    # this node runs on a shared host\n`;
  const f = await fixture({
    compose: edited,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: { "compose.yaml": COMPOSE_V2 },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-edited", image: NEW_IMAGE });

  const run = f.run();

  assert.notEqual(run.status, 0);
  const result = await f.result();
  assert.equal(result.ok, false);
  assert.match(result.message, /compose/i);
  // Never merge, never overwrite: a node's compose may carry deliberate local
  // changes and silently replacing it is how a node loses its configuration.
  assert.equal(await f.composeFile(), edited);
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
  assert.equal((await f.dockerCalls()).some((c) => c.includes(" up ")), false);
  const log = await readFile(join(f.spool, "update.log"), "utf8");
  assert.match(log, /shared host/, "the log the panel shows carries the diff");
});

test("untouched awg3-entrypoint.sh is upgraded and live IPv6 sysctls are applied via nsenter", executing, async (t) => {
  const composeWithIpv6 = [
    "services:",
    "  awg3:",
    "    sysctls:",
    '      net.ipv6.conf.all.forwarding: "1"',
    "  node-agent:",
    "    image: ${NODE_AGENT_IMAGE}",
    "",
  ].join("\n");
  const entryV1 = "#!/bin/sh\necho old-entrypoint\n";
  const entryV2 = "#!/bin/sh\necho new-entrypoint\n";
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "awg3-entrypoint.sh": entryV1,
      },
      [NEW_DIGEST]: {
        "compose.yaml": composeWithIpv6,
        "awg3-entrypoint.sh": entryV2,
      },
    },
  });
  t.after(f.cleanup);

  await mkdir(join(f.nodeDir, "scripts"), { recursive: true });
  await writeFile(join(f.nodeDir, "scripts", "awg3-entrypoint.sh"), entryV1, { mode: 0o755 });

  // Fake nsenter + sysctl on PATH; point FAKE_AWG3_PID at our own PID so
  // /proc/$pid/ns/net exists on Linux.
  const nsenterLog = join(f.root, "nsenter.log");
  await writeFile(
    join(f.root, "bin", "nsenter"),
    `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"${nsenterLog}"
case "$*" in
  *"sysctl -n net.ipv6.conf.all.forwarding"*) echo 0 ;;
  *"sysctl -w"*) exit 0 ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  await writeFile(join(f.root, "bin", "sysctl"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

  await f.request({ id: "req-ipv6", image: NEW_IMAGE });
  const run = f.run({ FAKE_AWG3_PID: String(process.pid) });

  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await f.composeFile(), composeWithIpv6);
  assert.equal(
    await readFile(join(f.nodeDir, "scripts", "awg3-entrypoint.sh"), "utf8"),
    entryV2,
    "untouched awg3-entrypoint.sh is reconciled from the new image",
  );
  const calls = (await readFile(nsenterLog, "utf8")).split("\n").filter(Boolean);
  assert.ok(
    calls.some((line) => line.includes("net.ipv6.conf.all.forwarding=1")),
    `expected live sysctl write via nsenter, got:\n${calls.join("\n")}`,
  );
  // AWG3 must NEVER be recreated by agent-update.sh
  assert.equal(
    (await f.dockerCalls()).some((line) => line.includes("compose") && line.includes("awg3")),
    false,
  );
});

test("agent-update.sh syncs amnezia-egressd.service with daemon-reload before restart and rolls back cleanly", async () => {
  const upd = await readFile(scriptPath, "utf8");
  assert.match(upd, /IMAGE_DEPLOY_DIR="\$\{NODE_AGENT_IMAGE_DEPLOY_DIR:-\/opt\/node-agent\/deploy\}"/);
  assert.match(upd, /extract_from_new "systemd\/amnezia-egressd\.service"/);
  assert.match(upd, /systemctl daemon-reload/);
  const reloadIdx = upd.indexOf("systemctl daemon-reload", upd.indexOf("if [ \"$UPDATE_EGRESSD_UNIT\" -eq 1 ]; then"));
  const restartIdx = upd.indexOf("systemctl restart amnezia-egressd.service", reloadIdx);
  assert.ok(reloadIdx > 0 && restartIdx > reloadIdx, "daemon-reload must run before restarting amnezia-egressd.service");
});

test("missing stock helper scripts are installed even when compose.yaml did not change", executing, async (t) => {
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "switch-egress-mode.sh": "#!/bin/sh\necho switch\n",
        "cotenants.sh": "#!/bin/sh\necho cotenants\n",
        "awg3-geometry.sh": "#!/bin/sh\necho geom\n",
      },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-missing-helpers", image: NEW_IMAGE });

  const run = f.run();
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await readFile(join(f.nodeDir, "scripts", "switch-egress-mode.sh"), "utf8"), "#!/bin/sh\necho switch\n");
  assert.equal(await readFile(join(f.nodeDir, "scripts", "cotenants.sh"), "utf8"), "#!/bin/sh\necho cotenants\n");
  assert.equal(await readFile(join(f.nodeDir, "scripts", "awg3-geometry.sh"), "utf8"), "#!/bin/sh\necho geom\n");
});

const COMMON_GROUP = [
  "common.sh", "backup.sh", "deploy.sh", "install-egressd.sh", "install-host-services.sh",
  "preflight.sh", "rollback.sh", "set-capacity.sh", "switch-egress-mode.sh",
];
const body = (name, version) => `#!/bin/sh\necho ${name} ${version}\n`;
const groupFixture = async (t, { local = {}, health } = {}) => {
  const shipped = (version) =>
    Object.fromEntries([...COMMON_GROUP, "cotenants.sh"].map((name) => [name, body(name, version)]));
  const f = await fixture({
    ...(health ? { health } : {}),
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1, ...shipped("v1") },
      [NEW_DIGEST]: { "compose.yaml": COMPOSE_V1, ...shipped("v2") },
    },
  });
  t.after(f.cleanup);
  await mkdir(join(f.nodeDir, "scripts"), { recursive: true });
  // As on an older node: no switch script yet.
  for (const name of ["common.sh", "backup.sh", "cotenants.sh"]) {
    await writeFile(join(f.nodeDir, "scripts", name), local[name] ?? body(name, "v1"), { mode: 0o755 });
  }
  await f.request({ id: "req-group", image: NEW_IMAGE });
  return { ...f, script: (name) => readFile(join(f.nodeDir, "scripts", name), "utf8") };
};

test("scripts that source common.sh are updated together with it", executing, async (t) => {
  const f = await groupFixture(t);
  const run = f.run();
  assert.equal(run.status, 0, run.stderr + run.stdout);
  for (const name of COMMON_GROUP) assert.equal(await f.script(name), body(name, "v2"));
});

test("a local edit to one of them holds back the whole set, including new scripts", executing, async (t) => {
  const edited = "#!/bin/sh\necho my own common\n";
  const f = await groupFixture(t, { local: { "common.sh": edited } });
  const run = f.run();
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(await f.script("common.sh"), edited);
  assert.equal(await f.script("backup.sh"), body("backup.sh", "v1"));
  assert.equal(await exists(join(f.nodeDir, "scripts", "switch-egress-mode.sh")), false);
  assert.equal(await f.script("cotenants.sh"), body("cotenants.sh", "v2"), "unrelated scripts still update");
  assert.match(run.stdout + run.stderr + (await readFile(join(f.spool, "update.log"), "utf8").catch(() => "")),
    /holding back .*scripts\/switch-egress-mode\.sh/);
});

test("the common.sh released before shipped scripts counts as unmodified", executing, async () => {
  const updater = await readFile(scriptPath, "utf8");
  const fn = /^is_known_stock_script\(\) \{\n[\s\S]*?^\}\n/m.exec(updater)?.[0];
  assert.ok(fn);
  const known = (hash) =>
    spawnSync("bash", ["-c", `${fn}\nis_known_stock_script scripts/common.sh ${hash}`]).status === 0;
  assert.equal(known("2454f007af3427e71eff1ae92a0f4b93d509aefa7c3ab483a66c26a019b4248a"), true);
  assert.equal(known("0".repeat(64)), false);
});

test("the common.sh set lists every managed script that sources it", async () => {
  const updater = await readFile(scriptPath, "utf8");
  const list = (name) =>
    new RegExp(`^${name}=\\(\\n([\\s\\S]*?)^\\)`, "m").exec(updater)?.[1].trim().split(/\s+/) ?? [];
  const sourcing = [];
  for (const rel of list("MANAGED_SCRIPTS").filter((entry) => entry.startsWith("scripts/"))) {
    const text = await readFile(new URL(`../${rel}`, import.meta.url), "utf8");
    if (rel === "scripts/common.sh" || /^\. "\$SCRIPT_DIR\/common\.sh"/m.test(text)) sourcing.push(rel);
  }
  assert.deepEqual(list("COMMON_SCRIPTS").sort(), sourcing.sort());
});

test("the node-agent image ships every file the updater manages", async () => {
  const updater = await readFile(scriptPath, "utf8");
  const managed = /^MANAGED_SCRIPTS=\(\n([\s\S]*?)^\)/m.exec(updater)[1].trim().split(/\s+/);
  const dockerfile = await readFile(
    new URL("../../../services/node-agent/Dockerfile", import.meta.url),
    "utf8",
  );
  const copied = new Set(dockerfile.split(/\s+/));
  assert.deepEqual(managed.filter((rel) => !copied.has(rel)), []);
  for (const rel of [
    "scripts/transport-apply.sh",
    "scripts/install-transport-applier.sh",
    "systemd/amnezia-node-transport.service",
    "systemd/amnezia-node-transport.path",
  ]) {
    assert.ok(managed.includes(rel), rel);
    assert.ok(copied.has(rel), rel);
  }
});

test("transport units are added as plain files, kept when edited, and removed on rollback", executing, async (t) => {
  const unit = "[Unit]\nDescription=Transport\n";
  const make = (health) =>
    fixture({
      health,
      shipped: {
        [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
        [NEW_DIGEST]: {
          "compose.yaml": COMPOSE_V1,
          "amnezia-node-transport.service": unit,
          "amnezia-node-transport.path": unit,
        },
      },
    });
  const ok = await make("healthy");
  t.after(ok.cleanup);
  const units = join(ok.nodeDir, "systemd");
  await mkdir(units, { recursive: true });
  await writeFile(join(units, "amnezia-node-transport.path"), "[Unit]\nDescription=Mine\n");
  await ok.request({ id: "req-units", image: NEW_IMAGE });
  const run = ok.run();
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(await readFile(join(units, "amnezia-node-transport.service"), "utf8"), unit);
  assert.equal((await lstat(join(units, "amnezia-node-transport.service"))).mode & 0o777, 0o644);
  assert.match(await readFile(join(units, "amnezia-node-transport.path"), "utf8"), /Mine/);

  const bad = await make("unhealthy");
  t.after(bad.cleanup);
  await bad.request({ id: "req-units-bad", image: NEW_IMAGE });
  bad.run({ NODE_UPDATE_HEALTH_ATTEMPTS: "1" });
  assert.equal((await bad.result()).ok, false);
  assert.equal(await exists(join(bad.nodeDir, "systemd", "amnezia-node-transport.service")), false);
});

test("missing systemd/amnezia-egressd.service is installed into node dir and removed on rollback", executing, async (t) => {
  const unitV2 = "[Unit]\nDescription=Test egressd\n[Service]\nExecStart=/usr/local/bin/amnezia-egressd\n";
  const f = await fixture({
    compose: COMPOSE_V1,
    health: "unhealthy",
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "amnezia-egressd.service": unitV2,
      },
    },
  });
  t.after(f.cleanup);
  await f.request({ id: "req-unit-rollback", image: NEW_IMAGE });

  const run = f.run();
  assert.notEqual(run.status, 0);
  assert.equal((await f.result()).ok, false);
  assert.equal(await exists(join(f.nodeDir, "systemd", "amnezia-egressd.service")), false, "newly added unit template is removed on rollback");
});

test("amnezia-egressd update rolls back binary, unit, and .env when egressd health gate fails", executing, async (t) => {
  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "amnezia-egressd": "old-bin\n",
        "amnezia-egressd.service": "[Unit]\nDescription=old\n[Service]\nExecStart=/usr/local/bin/amnezia-egressd\n",
      },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "amnezia-egressd": "new-bin\n",
        "amnezia-egressd.service": "[Unit]\nDescription=new\n[Service]\nExecStart=/usr/local/bin/amnezia-egressd\n",
      },
    },
  });
  t.after(f.cleanup);

  const egressBin = join(f.root, "egressd-bin");
  const egressUnit = join(f.root, "egressd.service");
  const nodeUnitDir = join(f.nodeDir, "systemd");
  await mkdir(nodeUnitDir, { recursive: true });
  await writeFile(egressBin, "old-bin\n", { mode: 0o755 });
  await chmod(egressBin, 0o755);
  await writeFile(egressUnit, "[Unit]\nDescription=old\n[Service]\nExecStart=" + egressBin + "\n", { mode: 0o644 });
  await writeFile(join(nodeUnitDir, "amnezia-egressd.service"), "[Unit]\nDescription=old\n[Service]\nExecStart=/usr/local/bin/amnezia-egressd\n", { mode: 0o644 });

  // Stub systemctl that reports active/enabled, but no unix socket exists so egressd_healthy fails fast.
  await writeFile(
    join(f.root, "bin", "systemctl"),
    "#!/usr/bin/env bash\nexit 0\n",
    { mode: 0o755 },
  );
  // Speed up sleep during the 5x2s egressd health poll.
  await writeFile(join(f.root, "bin", "sleep"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

  await f.request({ id: "req-egress-fail", image: NEW_IMAGE });
  const run = f.run({
    AMNEZIA_EGRESSD_DEST: egressBin,
    AMNEZIA_EGRESSD_UNIT_DEST: egressUnit,
    NODE_EGRESS_SOCKET: join(f.root, "missing.sock"),
  });

  assert.notEqual(run.status, 0);
  const res = await f.result();
  assert.equal(res.ok, false);
  assert.match(res.message, /egressd.*rolled back/i);
  assert.equal(await readFile(egressBin, "utf8"), "old-bin\n");
  assert.match(await readFile(egressUnit, "utf8"), /Description=old/);
  assert.ok((await f.envFile()).includes(`NODE_AGENT_IMAGE=${OLD_IMAGE}`));
});

test("serializes with .deploy.lock and rejects overlapping operations cleanly", executing, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await mkdir(join(f.nodeDir, ".deploy.lock"));
  await f.request({ id: "req-locked", image: NEW_IMAGE });

  const run = f.run({ NODE_DEPLOY_LOCK_WAIT_SEC: "1" });
  assert.notEqual(run.status, 0);
  const res = await f.result();
  assert.equal(res.ok, false);
  assert.match(res.message, /\.deploy\.lock/);
  assert.equal(await exists(join(f.nodeDir, ".deploy.lock")), true, "pre-existing .deploy.lock is preserved");
});

test("result.json and update.log are staged outside the container-writable spool", async () => {
  const script = await readFile(scriptUrl, "utf8");
  assert.match(script, /RESULT_STAGING_DIR="\$\{NODE_UPDATER_STAGING_DIR:-\$\(dirname -- "\$SPOOL_DIR"\)\}"/);
  assert.match(script, /stat -c %d "\$RESULT_STAGING_DIR"/);
  assert.match(script, /mktemp "\$\{RESULT_STAGING_DIR\}\/result\.XXXXXX"/);
  assert.match(script, /chmod 0644 "\$tmp"/);
  assert.match(script, /mv -f "\$tmp" "\$RESULT"/);
  assert.doesNotMatch(script, />"\$RESULT"/);
});

test("containerd shim override validates SHA-256 and never sources shim-override.env", async () => {
  const script = await readFile(scriptUrl, "utf8");
  assert.match(script, /dpkg-divert --package "\$SHIM_DIVERT_PACKAGE"/);
  assert.match(script, /sha256_file "\$NEW_SHIM_BIN"/);
  assert.match(script, /reconcile_containerd_shim/);
  assert.doesNotMatch(script, /(source|\.)\s+"?\$NEW_SHIM_ENV"?/);
  assert.ok(
    script.indexOf("reconcile_containerd_shim", script.indexOf("ensure_awg3_ipv6_forwarding")) <
      script.indexOf("agent_up", script.indexOf("reconcile_containerd_shim")),
    "reconcile_containerd_shim must run before agent_up so health failures roll back the shim",
  );
});

const setupShimHost = async (f, { containerdVersion = "2.2.1", stockText = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: 2.2.1'\n" } = {}) => {
  const shimSysBin = join(f.root, "usr-bin-shim");
  const shimDivertTarget = `${shimSysBin}.upstream`;
  const shimOverrideDir = join(f.root, "override-dir");
  const divertState = join(f.root, "divert.state");

  await writeFile(shimSysBin, stockText, { mode: 0o755 });
  await chmod(shimSysBin, 0o755);

  await writeFile(
    join(f.root, "bin", "containerd"),
    `#!/usr/bin/env bash\necho "containerd github.com/containerd/containerd/v2 ${containerdVersion}"\n`,
    { mode: 0o755 },
  );

  await writeFile(
    join(f.root, "bin", "dpkg-divert"),
    `#!/usr/bin/env bash
set -eu
state="${divertState}"
pkg="" action="" divert_to="" target=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --package) pkg="$2"; shift 2 ;;
    --add) action="add"; shift ;;
    --remove) action="remove"; shift ;;
    --divert) divert_to="$2"; shift 2 ;;
    --listpackage) action="listpackage"; target="$2"; shift 2 ;;
    --rename) shift ;;
    *) target="$1"; shift ;;
  esac
done
case "$action" in
  listpackage)
    if [ -f "$state" ]; then
      IFS='|' read -r cur_pkg cur_target cur_divert <"$state"
      [ "$cur_target" = "$target" ] && printf '%s\\n' "$cur_pkg"
    fi
    ;;
  add)
    mv "$target" "$divert_to"
    printf '%s|%s|%s\\n' "$pkg" "$target" "$divert_to" >"$state"
    ;;
  remove)
    [ -f "$state" ] || exit 1
    IFS='|' read -r cur_pkg cur_target cur_divert <"$state"
    [ "$cur_pkg" = "$pkg" ] && [ "$cur_target" = "$target" ] || exit 1
    mv "$cur_divert" "$target"
    rm -f "$state"
    ;;
esac
`,
    { mode: 0o755 },
  );

  return {
    shimSysBin,
    shimDivertTarget,
    shimOverrideDir,
    divertState,
    env: {
      AMNEZIA_SHIM_ALLOW_NONROOT: "1",
      AMNEZIA_SHIM_SYSTEM_BIN: shimSysBin,
      AMNEZIA_SHIM_DIVERT_TARGET: shimDivertTarget,
      AMNEZIA_SHIM_OVERRIDE_DIR: shimOverrideDir,
      AMNEZIA_CONTAINERD_BIN: join(f.root, "bin", "containerd"),
    },
  };
};

test("SHIM_MODE=override installs verified shim via dpkg-divert and SHIM_MODE=upstream restores stock", executing, async (t) => {
  const overrideBin = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: v2.2.10+ttrpc241'\n";
  const overrideSha = createHash("sha256").update(overrideBin).digest("hex");
  const stockText = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: 2.2.1'\n";
  const THIRD_DIGEST = `sha256:${"3".repeat(64)}`;
  const THIRD_IMAGE = `${REPO}@${THIRD_DIGEST}`;

  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "shim-override.env": `SHIM_MODE=override\nSHIM_REF=ttrpc-pr241-test\nSHIM_SHA256_2_2=${overrideSha}\n`,
        "containerd-shim-runc-v2-2.2": overrideBin,
      },
      [THIRD_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "shim-override.env": "SHIM_MODE=upstream\n",
      },
    },
  });
  t.after(f.cleanup);

  const host = await setupShimHost(f, { containerdVersion: "2.2.1", stockText });

  await f.request({ id: "req-shim-on", image: NEW_IMAGE });
  const installRun = f.run(host.env);
  assert.equal(installRun.status, 0, installRun.stderr + installRun.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await readlink(host.shimSysBin), join(host.shimOverrideDir, "containerd-shim-runc-v2"));
  assert.equal(await readFile(host.shimDivertTarget, "utf8"), stockText);
  assert.match(await readFile(join(host.shimOverrideDir, "shim-override.meta"), "utf8"), /SHIM_REF=ttrpc-pr241-test/);

  await f.request({ id: "req-shim-off", image: THIRD_IMAGE });
  const revertRun = f.run(host.env);
  assert.equal(revertRun.status, 0, revertRun.stderr + revertRun.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal((await lstat(host.shimSysBin)).isSymbolicLink(), false);
  assert.equal(await readFile(host.shimSysBin, "utf8"), stockText);
  assert.equal(await exists(join(host.shimOverrideDir, "containerd-shim-runc-v2")), false);
  assert.equal(await exists(host.divertState), false);
});

test("SHIM_MODE=override rolls back diversion when new node-agent fails health gate", executing, async (t) => {
  const overrideBin = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: v2.2.10+ttrpc241'\n";
  const overrideSha = createHash("sha256").update(overrideBin).digest("hex");
  const stockText = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: 2.2.1'\n";

  const f = await fixture({
    compose: COMPOSE_V1,
    health: "unhealthy",
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "shim-override.env": `SHIM_MODE=override\nSHIM_REF=ttrpc-pr241-test\nSHIM_SHA256_2_2=${overrideSha}\n`,
        "containerd-shim-runc-v2-2.2": overrideBin,
      },
    },
  });
  t.after(f.cleanup);

  const host = await setupShimHost(f, { containerdVersion: "2.2.1", stockText });

  await f.request({ id: "req-shim-fail", image: NEW_IMAGE });
  const run = f.run(host.env);
  assert.notEqual(run.status, 0);
  assert.equal((await f.result()).ok, false);
  assert.equal((await lstat(host.shimSysBin)).isSymbolicLink(), false);
  assert.equal(await readFile(host.shimSysBin, "utf8"), stockText);
  assert.equal(await exists(host.divertState), false);
});

test("SHIM_MODE=override skips fail-safely on containerd version mismatch or checksum mismatch", executing, async (t) => {
  const overrideBin = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: v2.2.10+ttrpc241'\n";
  const wrongSha = "0".repeat(64);
  const stockText = "#!/usr/bin/env bash\necho 'containerd-shim-runc-v2: Version: 2.9.0'\n";

  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "shim-override.env": `SHIM_MODE=override\nSHIM_REF=ttrpc-pr241-test\nSHIM_SHA256_2_2=${wrongSha}\n`,
        "containerd-shim-runc-v2-2.2": overrideBin,
      },
    },
  });
  t.after(f.cleanup);

  const host = await setupShimHost(f, { containerdVersion: "2.2.1", stockText });

  await f.request({ id: "req-shim-bad-sha", image: NEW_IMAGE });
  const run = f.run(host.env);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal((await lstat(host.shimSysBin)).isSymbolicLink(), false);
  assert.equal(await readFile(host.shimSysBin, "utf8"), stockText);
  assert.equal(await exists(host.divertState), false);
});

test("bootstraps amnezia-node-transport.path, units, and spool directory on OTA from legacy image", executing, async (t) => {
  const transportSvc =
    "[Unit]\nDescription=test\n[Service]\nEnvironment=AMNEZIA_NODE_DIR=/opt/amnezia-node\nEnvironment=NODE_TRANSPORT_SPOOL_DIR=/var/lib/amnezia-node/transport\nExecStart=/bin/bash /opt/amnezia-node/scripts/transport-apply.sh\n";
  const transportPath =
    "[Unit]\nDescription=watch\n[Path]\nPathExists=/var/lib/amnezia-node/transport/request.json\nUnit=amnezia-node-transport.service\n";
  const transportScript = "#!/usr/bin/env bash\necho ok\n";

  const f = await fixture({
    compose: COMPOSE_V1,
    shipped: {
      [OLD_DIGEST]: { "compose.yaml": COMPOSE_V1 },
      [NEW_DIGEST]: {
        "compose.yaml": COMPOSE_V1,
        "transport-apply.sh": transportScript,
        "amnezia-node-transport.service": transportSvc,
        "amnezia-node-transport.path": transportPath,
      },
    },
  });
  t.after(f.cleanup);

  const unitDir = join(f.root, "systemd-units");
  const runtimeDir = join(f.root, "run-systemd");
  const transportSpool = join(f.root, "transport-spool");
  const systemctlLog = join(f.root, "systemctl.log");
  await mkdir(unitDir, { recursive: true });
  await mkdir(runtimeDir, { recursive: true });
  const fakeSystemctl = `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${systemctlLog}"\nexit 0\n`;
  await writeFile(join(f.root, "bin", "systemctl"), fakeSystemctl, { mode: 0o755 });

  await f.request({ id: "req-transport-bootstrap", image: NEW_IMAGE });
  const run = f.run({
    AMNEZIA_UNIT_DIR: unitDir,
    AMNEZIA_SYSTEMD_DIR: runtimeDir,
    NODE_TRANSPORT_SPOOL_DIR: transportSpool,
    AMNEZIA_TRANSPORT_ALLOW_NONROOT: "1",
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal((await f.result()).ok, true);
  assert.equal(await exists(join(f.nodeDir, "scripts", "transport-apply.sh")), true);
  assert.equal(await exists(join(f.nodeDir, "systemd", "amnezia-node-transport.service")), true);
  assert.equal(await exists(join(f.nodeDir, "systemd", "amnezia-node-transport.path")), true);
  assert.equal(await exists(transportSpool), true);
  const renderedSvc = await readFile(join(unitDir, "amnezia-node-transport.service"), "utf8");
  const renderedPath = await readFile(join(unitDir, "amnezia-node-transport.path"), "utf8");
  assert.match(renderedSvc, new RegExp(`AMNEZIA_NODE_DIR=${f.nodeDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(renderedSvc, new RegExp(`NODE_TRANSPORT_SPOOL_DIR=${transportSpool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(renderedPath, new RegExp(`PathExists=${transportSpool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/request\\.json`));
  const scLog = await readFile(systemctlLog, "utf8");
  assert.match(scLog, /daemon-reload/);
  assert.match(scLog, /enable --now amnezia-node-transport\.path/);
});
