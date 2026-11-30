import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Runs the real installers with every path inside a temporary directory and
// every host command they call replaced by a stub.
const executing = { skip: process.platform === "linux" ? false : "needs Linux bash and GNU coreutils" };
const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

const installers = [
  {
    side: "bridge",
    script: fileURLToPath(new URL("../../bridge/scripts/install-wytunnel-bridge.sh", import.meta.url)),
    binary: "wytunnel_client",
    unit: "amnezia-wytunnel-client@",
    args: ["--node-ip", "198.51.100.20", "--remote-port", "41004"],
  },
  {
    side: "node",
    script: fileURLToPath(new URL("../scripts/install-wytunnel-node.sh", import.meta.url)),
    binary: "wytunnel_server",
    unit: "amnezia-wytunnel-server@",
    args: ["--bridge-ip", "203.0.113.50", "--node-primary-ip", "198.51.100.20", "--remote-port", "41004"],
  },
];

// The first restart fails, as when ExecStartPre fails; later ones succeed.
const SYSTEMCTL = `#!/bin/sh
echo "$*" >>"$STUB_DIR/calls"
case "$1" in
  is-active) exit 3 ;;
  restart) [ -f "$STUB_DIR/restarted" ] || { : >"$STUB_DIR/restarted"; exit 1; } ;;
esac
exit 0
`;

const fixture = async (t, installer) => {
  const root = await mkdtemp(join(tmpdir(), "amnezia-wytunnel-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = (name) => join(root, name);
  for (const name of ["bin", "stub", "new", "opt/old", "etc", "run", "systemd", "tmpfiles", "libexec", "usr"]) {
    await mkdir(dir(name), { recursive: true });
  }
  const stubs = { systemctl: SYSTEMCTL, curl: "#!/bin/sh\nexit 7\n" };
  for (const name of ["ss", "ip", "sleep", "iptables"]) stubs[name] = "#!/bin/sh\nexit 0\n";
  for (const [name, body] of Object.entries(stubs)) {
    await writeFile(join(dir("bin"), name), body, { mode: 0o755 });
  }
  await writeFile(join(dir("new"), installer.binary), "new binary", { mode: 0o755 });

  const link = join(dir("usr"), installer.binary);
  return {
    link,
    oldBinary: join(dir("opt/old"), installer.binary),
    env: join(dir("etc"), `${ROUTE_ID}.env`),
    unit: join(dir("systemd"), `${installer.unit}.service`),
    service: `${installer.unit}${ROUTE_ID}.service`,
    calls: async () => (await readFile(join(dir("stub"), "calls"), "utf8")).split("\n").filter(Boolean),
    run: () =>
      spawnSync(
        "bash",
        [
          installer.script, "--route-id", ROUTE_ID, ...installer.args,
          "--wan-if", "eth0", "--binary-dir", dir("new"),
        ],
        {
          encoding: "utf8",
          env: {
            PATH: `${dir("bin")}:/usr/bin:/bin`,
            TMPDIR: root,
            STUB_DIR: dir("stub"),
            WYTUNNEL_BIN: link,
            WYTUNNEL_OPT_DIR: dir("opt"),
            WYTUNNEL_ETC_DIR: dir("etc"),
            WYTUNNEL_RUN_DIR: dir("run"),
            WYTUNNEL_FW_HELPER: join(dir("libexec"), "fw.sh"),
            WYTUNNEL_SYSTEMD_DIR: dir("systemd"),
            WYTUNNEL_TMPFILES_DIR: dir("tmpfiles"),
            WYTUNNEL_TOGGLE_FRPS: join(root, "no-toggle-frps.sh"),
          },
        },
      ),
  };
};

for (const installer of installers) {
  test(`${installer.side}: a failed restart restores the working route`, executing, async (t) => {
    const f = await fixture(t, installer);
    await writeFile(f.oldBinary, "old binary", { mode: 0o755 });
    await symlink(f.oldBinary, f.link);
    await writeFile(f.env, "OLD=env\n");
    await writeFile(f.unit, "# old unit\n");

    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /rolling back/);
    assert.equal(await readFile(f.env, "utf8"), "OLD=env\n");
    assert.equal(await readFile(f.unit, "utf8"), "# old unit\n");
    assert.equal(await readlink(f.link), f.oldBinary);
    const restarts = (await f.calls()).filter((call) => call === `restart ${f.service}`);
    assert.equal(restarts.length, 2, "the old route must be started again");
  });

  test(`${installer.side}: a failed restart on a first install disables the unit`, executing, async (t) => {
    const f = await fixture(t, installer);
    assert.equal(existsSync(f.env), false);
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /rolling back/);
    assert.equal((await f.calls()).at(-1), `disable --now ${f.service}`);
  });
}
