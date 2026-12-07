import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Runs the real installers against stubs, as wytunnel-restart-rollback.test.mjs
// does. The systemctl stub records which binary each service was started with.
const executing = { skip: process.platform === "linux" ? false : "needs Linux bash and GNU coreutils" };
const ROUTE = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-2222-4333-8444-555555555555";
const THIRD = "33333333-2222-4333-8444-555555555555";
const VERSION = "v9.9.9";

const installers = [
  {
    side: "bridge",
    role: "client",
    script: fileURLToPath(new URL("../../bridge/scripts/install-wytunnel-bridge.sh", import.meta.url)),
    args: ["--node-ip", "198.51.100.20", "--remote-port", "41004"],
    canStage: true,
  },
  {
    side: "node",
    role: "server",
    script: fileURLToPath(new URL("../scripts/install-wytunnel-node.sh", import.meta.url)),
    args: ["--bridge-ip", "203.0.113.50", "--node-primary-ip", "198.51.100.20", "--remote-port", "41004"],
    canStage: false,
  },
];

// A service's PID is the first character of its route ID.
const SYSTEMCTL = `#!/bin/sh
echo "$*" >>"$STUB_DIR/calls"
for unit in "$@"; do :; done
id="\${unit#*@}"; pid="$(printf '%.1s' "$id")"
case "$1" in
  show) [ -L "$WYTUNNEL_PROC_DIR/$pid/exe" ] && echo "$pid" || echo 0 ;;
  is-active) [ -L "$WYTUNNEL_PROC_DIR/$pid/exe" ] ;;
  list-units)
    for exe in "$WYTUNNEL_PROC_DIR"/*/exe; do
      [ -L "$exe" ] && cat "\${exe%/exe}/unit" | sed 's/$/ loaded active running x/'
    done ;;
  restart)
    target="$(readlink -f "$WYTUNNEL_BIN")"
    if [ -f "$STUB_DIR/fail-$pid" ] && [ "$target" != "$OLD_BINARY" ]; then exit 1; fi
    mkdir -p "$WYTUNNEL_PROC_DIR/$pid"
    echo "$unit" >"$WYTUNNEL_PROC_DIR/$pid/unit"
    ln -sfn "$target" "$WYTUNNEL_PROC_DIR/$pid/exe" ;;
esac
`;

const fixture = async (t, installer) => {
  const root = await mkdtemp(join(tmpdir(), "wt-"));
  const binary = `wytunnel_${installer.role}`;
  const dir = (name) => join(root, name);
  for (const name of ["bin", "stub", "proc", "opt/old", `opt/${VERSION}`, "etc", "run", "systemd", "tmpfiles", "libexec", "usr"]) {
    await mkdir(dir(name), { recursive: true });
  }
  const oldBinary = join(dir("opt/old"), binary);
  const newBinary = join(dir(`opt/${VERSION}`), binary);
  const link = join(dir("usr"), binary);
  await writeFile(oldBinary, "old", { mode: 0o755 });
  // Already downloaded and verified, so nothing is fetched.
  await writeFile(newBinary, "new", { mode: 0o755 });
  await writeFile(`${newBinary}.sha256`, `${"a".repeat(64)}\n`);
  await symlink(oldBinary, link);

  const stubs = {
    systemctl: SYSTEMCTL,
    curl: `#!/bin/sh\necho '{"role":"${installer.role}"}'\n`,
  };
  for (const name of ["ss", "ip", "sleep", "iptables"]) stubs[name] = "#!/bin/sh\nexit 0\n";
  for (const [name, text] of Object.entries(stubs)) {
    await writeFile(join(dir("bin"), name), text, { mode: 0o755 });
  }
  const sockets = [];
  for (const id of [ROUTE, OTHER, THIRD]) {
    const server = createServer();
    await new Promise((resolve) => server.listen(join(dir("run"), `${installer.role}-${id}.sock`), resolve));
    sockets.push(server);
  }
  t.after(async () => {
    await Promise.all(sockets.map((server) => new Promise((resolve) => server.close(resolve))));
    await rm(root, { recursive: true, force: true });
  });

  const env = {
    PATH: `${dir("bin")}:/usr/bin:/bin`,
    TMPDIR: root,
    STUB_DIR: dir("stub"),
    OLD_BINARY: oldBinary,
    WYTUNNEL_PROC_DIR: dir("proc"),
    WYTUNNEL_BIN: link,
    WYTUNNEL_OPT_DIR: dir("opt"),
    WYTUNNEL_ETC_DIR: dir("etc"),
    WYTUNNEL_RUN_DIR: dir("run"),
    WYTUNNEL_FW_HELPER: join(dir("libexec"), "fw.sh"),
    WYTUNNEL_SYSTEMD_DIR: dir("systemd"),
    WYTUNNEL_TMPFILES_DIR: dir("tmpfiles"),
    WYTUNNEL_TOGGLE_FRPS: join(root, "none.sh"),
  };
  const service = (id) => `amnezia-wytunnel-${installer.role}@${id}.service`;
  const callsFile = join(dir("stub"), "calls");
  return {
    oldBinary,
    newBinary,
    service,
    liveLink: () => readlink(link),
    running: (id) => readlink(join(dir("proc"), id[0], "exe")),
    start: (id) => spawnSync(join(dir("bin"), "systemctl"), ["restart", service(id)], { env }),
    failOnNewBinary: (id) => writeFile(join(dir("stub"), `fail-${id[0]}`), ""),
    stage: () =>
      spawnSync("bash", [installer.script, "--download-only", "--version", VERSION], { env, encoding: "utf8" }),
    apply: (version = VERSION) =>
      spawnSync(
        "bash",
        [installer.script, "--route-id", ROUTE, ...installer.args, "--wan-if", "eth0", "--version", version],
        { env, encoding: "utf8" },
      ),
    restarts: async () =>
      (await readFile(callsFile, "utf8").catch(() => ""))
        .split("\n")
        .filter((call) => call.startsWith("restart "))
        .map((call) => call.slice("restart ".length)),
    clearCalls: () => rm(callsFile, { force: true }),
  };
};

for (const installer of installers) {
  const { side } = installer;

  if (installer.canStage) {
    test(`${side}: staging leaves the live binary alone, and apply then restarts the route`, executing, async (t) => {
      const g = await fixture(t, installer);
      await prepareOldVersion(g);
      assert.equal(g.apply("old").status, 0);
      assert.equal(await g.running(ROUTE), g.oldBinary);

      const staged = g.stage();
      assert.equal(staged.status, 0, staged.stderr);
      assert.equal(await g.liveLink(), g.oldBinary);

      const applied = g.apply();
      assert.equal(applied.status, 0, applied.stderr);
      assert.equal(await g.running(ROUTE), g.newBinary);
    });
  }

  test(`${side}: a route still running the old binary is restarted although the link is current`, executing, async (t) => {
    const f = await fixture(t, installer);
    await prepareOldVersion(f);
    assert.equal(f.apply("old").status, 0);
    // As an installer from before this fix left it: link moved, route not restarted.
    await rm(linkPath(f));
    await symlink(f.newBinary, linkPath(f));
    const result = f.apply();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await f.running(ROUTE), f.newBinary);
  });

  test(`${side}: an update restarts every route that shares the binary, once`, executing, async (t) => {
    const f = await fixture(t, installer);
    for (const id of [OTHER, THIRD]) f.start(id);
    await f.clearCalls();
    const result = f.apply();
    assert.equal(result.status, 0, result.stderr);
    for (const id of [ROUTE, OTHER, THIRD]) assert.equal(await f.running(id), f.newBinary);
    assert.deepEqual((await f.restarts()).sort(), [ROUTE, OTHER, THIRD].map(f.service).sort());
    assert.equal((await f.restarts())[0], f.service(ROUTE), "the requested route goes first");

    await f.clearCalls();
    assert.equal(f.apply().status, 0);
    assert.deepEqual(await f.restarts(), [], "nothing is restarted when all are current");
  });

  test(`${side}: if another route fails, every changed route goes back to the old binary`, executing, async (t) => {
    const f = await fixture(t, installer);
    await prepareOldVersion(f);
    assert.equal(f.apply("old").status, 0);
    for (const id of [OTHER, THIRD]) f.start(id);
    await f.failOnNewBinary(THIRD);
    const result = f.apply();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /rolling back/);
    assert.equal(await f.liveLink(), f.oldBinary);
    for (const id of [ROUTE, OTHER, THIRD]) assert.equal(await f.running(id), f.oldBinary);
  });

  test(`${side}: if the requested route fails, the other routes are never touched`, executing, async (t) => {
    const f = await fixture(t, installer);
    await prepareOldVersion(f);
    assert.equal(f.apply("old").status, 0);
    f.start(OTHER);
    await f.clearCalls();
    await f.failOnNewBinary(ROUTE);
    assert.notEqual(f.apply().status, 0);
    assert.equal(await f.liveLink(), f.oldBinary);
    assert.equal(await f.running(ROUTE), f.oldBinary);
    assert.equal((await f.restarts()).includes(f.service(OTHER)), false);
  });

  test(`${side}: migrates pre-v0.3.0 sibling env files before restarting them and restores them on rollback`, executing, async (t) => {
    const f = await fixture(t, installer);
    await prepareOldVersion(f);
    assert.equal(f.apply("old").status, 0);
    const etcDir = join(f.oldBinary, "..", "..", "..", "etc");
    const legacyOther = side === "bridge"
      ? "ROUTE_ID=22222222-2222-4333-8444-555555555555\nNODE_IP=198.51.100.20\nREMOTE_PORT=41005\nTRANSPORT_PORT=14105\nTUN_NAME=ptc-5\nTUN_LOCAL=10.250.5.1\nTUN_PEER=10.250.5.2\nWAN_IF=eth0\nEXTRA_ARGS=--pool-size 10 --handshake-mode tls13\n"
      : "ROUTE_ID=22222222-2222-4333-8444-555555555555\nBRIDGE_IP=203.0.113.50\nNODE_PRIMARY_IP=198.51.100.20\nTRANSPORT_PORT=14105\nLOCAL_IP=127.0.0.1\nLOCAL_UDP_PORT=51890\nTUN_NAME=pts-5\nTUN_LOCAL=10.251.5.1\nTUN_PEER=10.251.5.2\nWAN_IF=eth0\nEXTRA_ARGS=--pool-mode --handshake-mode tls13\n";
    await writeFile(join(etcDir, `${OTHER}.env`), legacyOther);
    f.start(OTHER);

    const ok = f.apply();
    assert.equal(ok.status, 0, ok.stderr);
    const migrated = await readFile(join(etcDir, `${OTHER}.env`), "utf8");
    assert.match(migrated, /^CONNECT_MODE=forward$/m);
    assert.match(migrated, /^REVERSE_PORT=14105$/m);
    if (side === "bridge") {
      assert.match(migrated, /^EXTRA_ARGS=--remote 198\.51\.100\.20:14105 --pool-size 10 --handshake-mode tls13$/m);
    } else {
      assert.match(migrated, /^EXTRA_ARGS=--local 0\.0\.0\.0:14105 --pool-mode --handshake-mode tls13$/m);
    }

    // Rollback must restore legacy sibling env if a third sibling fails
    const f2 = await fixture(t, installer);
    await prepareOldVersion(f2);
    assert.equal(f2.apply("old").status, 0);
    const etcDir2 = join(f2.oldBinary, "..", "..", "..", "etc");
    await writeFile(join(etcDir2, `${OTHER}.env`), legacyOther);
    for (const id of [OTHER, THIRD]) f2.start(id);
    await f2.failOnNewBinary(THIRD);
    const fail = f2.apply();
    assert.notEqual(fail.status, 0);
    assert.equal(await readFile(join(etcDir2, `${OTHER}.env`), "utf8"), legacyOther);
  });
}

// "--version old" resolves to opt/old; give it the checksum a download leaves.
async function prepareOldVersion(f) {
  await writeFile(`${f.oldBinary}.sha256`, `${"b".repeat(64)}\n`);
}

function linkPath(f) {
  return join(f.oldBinary, "..", "..", "..", "usr", f.oldBinary.split("/").pop());
}

test("the bridge agent bundles the same scripts as infra/bridge", async () => {
  for (const name of ["install-wytunnel-bridge.sh", "toggle-frps.sh", "transport-apply.sh"]) {
    const [source, bundled] = await Promise.all([
      readFile(new URL(`../../bridge/scripts/${name}`, import.meta.url), "utf8"),
      readFile(new URL(`../../../services/bridge-agent/bundle/scripts/${name}`, import.meta.url), "utf8"),
    ]);
    assert.equal(bundled, source, name);
  }
});
