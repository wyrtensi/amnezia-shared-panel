import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Runs the real installers and their real firewall helper against stubs. Like
// systemd, the systemctl stub reads the env file again for every command, so
// stopping a route after its settings changed uses the new ones.
const executing = { skip: process.platform === "linux" ? false : "needs Linux bash and GNU coreutils" };
const ROUTE = "11111111-2222-4333-8444-555555555555";

const installers = [
  {
    side: "bridge",
    role: "client",
    script: fileURLToPath(new URL("../../bridge/scripts/install-wytunnel-bridge.sh", import.meta.url)),
    args: (peer) => ["--node-ip", peer, "--remote-port", "41004"],
    helperArgs: '"$TUN_NAME" "$TUN_PEER" "$NODE_IP" "$TRANSPORT_PORT" "$WAN_IF" "${CONNECT_MODE:-forward}" "${REVERSE_PORT:-$TRANSPORT_PORT}" "${BRIDGE_LOCAL_IP:--}" "${WIRE_MASK:-faketcp}"',
    // The MASQUERADE rule does not name the port, so a port change keeps it.
    sharedOnPortChange: 1,
  },
  {
    side: "node",
    role: "server",
    script: fileURLToPath(new URL("../scripts/install-wytunnel-node.sh", import.meta.url)),
    args: (peer) => ["--bridge-ip", peer, "--node-primary-ip", "198.51.100.20", "--remote-port", "41004"],
    helperArgs: '"$TUN_NAME" "$TUN_PEER" "$BRIDGE_IP" "$TRANSPORT_PORT" "$WAN_IF" "$NODE_PRIMARY_IP" "${CONNECT_MODE:-forward}" "${REVERSE_PORT:-$TRANSPORT_PORT}" "${SLOT:-0}" "${ROUTE_TABLE:--}" "${WIRE_MASK:-faketcp}"',
    sharedOnPortChange: 0,
  },
];

const IPTABLES = `#!/bin/bash
table=filter
[ "$1" = "-w" ] && shift 2
[ "$1" = "-t" ] && { table="$2"; shift 2; }
action="$1"; chain="$2"; shift 2
[ "$action" = "-I" ] && [ "$1" = "1" ] && shift
rule="$table $chain $*"
echo "$action $rule" >>"$STUB_DIR/iptables"
case "$action" in
  -I) echo "$rule" >>"$STUB_DIR/rules" ;;
  -D)
    grep -Fxq -e "$rule" "$STUB_DIR/rules" 2>/dev/null || exit 1
    awk -v r="$rule" '$0 == r && !done { done = 1; next } { print }' "$STUB_DIR/rules" >"$STUB_DIR/rules.new"
    mv "$STUB_DIR/rules.new" "$STUB_DIR/rules" ;;
esac
`;

const fixture = async (t, installer) => {
  const root = await mkdtemp(join(tmpdir(), "wf-"));
  const binary = `wytunnel_${installer.role}`;
  const dir = (name) => join(root, name);
  for (const name of ["bin", "stub", "proc/7", "new", "opt", "etc", "run", "systemd", "tmpfiles", "libexec", "usr"]) {
    await mkdir(dir(name), { recursive: true });
  }
  await writeFile(join(dir("new"), binary), "new", { mode: 0o755 });
  await writeFile(join(dir("stub"), "rules"), "");
  const SYSTEMCTL = `#!/bin/bash
helper() {
  ( . "$WYTUNNEL_ETC_DIR/${ROUTE}.env" 2>/dev/null
    "$WYTUNNEL_FW_HELPER" "$1" ${installer.side} ${ROUTE} ${installer.helperArgs} )
}
active="$STUB_DIR/active"
case "$1" in
  show) [ -f "$active" ] && echo 7 || echo 0 ;;
  is-active) [ -f "$active" ] ;;
  disable) [ -f "$active" ] && helper down; rm -f "$active" ;;
  restart)
    echo restart >>"$STUB_DIR/iptables"
    [ -f "$active" ] && helper down
    helper up
    if [ -f "$STUB_DIR/fail-once" ]; then rm -f "$STUB_DIR/fail-once"; : >"$active"; exit 1; fi
    ln -sfn "$(readlink -f "$WYTUNNEL_BIN")" "$WYTUNNEL_PROC_DIR/7/exe"
    : >"$active" ;;
esac
exit $?
`;
  const stubs = {
    iptables: IPTABLES,
    systemctl: SYSTEMCTL,
    curl: `#!/bin/sh\necho '{"role":"${installer.role}"}'\n`,
  };
  for (const name of ["ss", "ip", "sleep"]) stubs[name] = "#!/bin/sh\nexit 0\n";
  for (const [name, text] of Object.entries(stubs)) {
    await writeFile(join(dir("bin"), name), text, { mode: 0o755 });
  }
  const server = createServer();
  await new Promise((resolve) => server.listen(join(dir("run"), `${installer.role}-${ROUTE}.sock`), resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const link = join(dir("usr"), binary);
  const env = {
    PATH: `${dir("bin")}:/usr/bin:/bin`,
    TMPDIR: root,
    STUB_DIR: dir("stub"),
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
  const lines = async (name) =>
    (await readFile(join(dir("stub"), name), "utf8").catch(() => "")).split("\n").filter(Boolean);
  return {
    root,
    dir,
    env,
    link,
    rules: async () => (await lines("rules")).sort(),
    log: () => lines("iptables"),
    clearLog: () => rm(join(dir("stub"), "iptables"), { force: true }),
    failNextRestart: () => writeFile(join(dir("stub"), "fail-once"), ""),
    apply: ({ peer = "203.0.113.50", port = "14104", extra = [], omitWanIf = false } = {}) =>
      spawnSync(
        "bash",
        [
          installer.script, "--route-id", ROUTE, ...installer.args(peer), "--transport-port", port,
          ...(omitWanIf ? [] : ["--wan-if", "eth0"]),
          "--binary-dir", dir("new"), ...extra,
        ],
        { env, encoding: "utf8" },
      ),
    remove: () =>
      spawnSync("bash", [installer.script, "--route-id", ROUTE, "--remove"], { env, encoding: "utf8" }),
  };
};

for (const installer of installers) {
  const { side } = installer;

  for (const [name, change] of [["port", { port: "14105" }], ["peer", { peer: "203.0.113.51" }]]) {
    test(`${side}: a ${name} change removes the old rules and no rule still in use`, executing, async (t) => {
      const f = await fixture(t, installer);
      const first = f.apply();
      assert.equal(first.status, 0, first.stderr);
      const before = await f.rules();
      assert.equal(before.length, 3);

      await f.clearLog();
      const changed = f.apply(change);
      assert.equal(changed.status, 0, changed.stderr);
      const after = await f.rules();
      assert.equal(after.length, 3);
      const shared = after.filter((rule) => before.includes(rule));
      assert.equal(shared.length, name === "port" ? installer.sharedOnPortChange : 0);

      // Once the route is back up, no current rule may be deleted, even briefly.
      const log = await f.log();
      const lastInsert = log.findLastIndex((entry) => entry.startsWith("-I "));
      for (const rule of after) assert.equal(log.slice(lastInsert).includes(`-D ${rule}`), false, rule);
    });
  }

  test(`${side}: a change that does not touch the rules deletes none after the restart`, executing, async (t) => {
    const f = await fixture(t, installer);
    assert.equal(f.apply().status, 0);
    const before = await f.rules();
    await f.clearLog();
    assert.equal(f.apply({ extra: ["--keepalive", "30"] }).status, 0);
    assert.deepEqual(await f.rules(), before);
    const log = await f.log();
    const lastInsert = log.findLastIndex((entry) => entry.startsWith("-I "));
    assert.deepEqual(log.slice(lastInsert + 1).filter((entry) => entry.startsWith("-D ")), []);
  });

  test(`${side}: a rollback leaves exactly the old rules`, executing, async (t) => {
    const f = await fixture(t, installer);
    assert.equal(f.apply().status, 0);
    const before = await f.rules();
    await f.failNextRestart();
    assert.notEqual(f.apply({ port: "14105" }).status, 0);
    assert.deepEqual(await f.rules(), before);
  });

  test(`${side}: rolling back a binary that was a regular file restores it`, executing, async (t) => {
    const f = await fixture(t, installer);
    await writeFile(f.link, "manually installed", { mode: 0o755 });
    await f.failNextRestart();
    const result = f.apply();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /rolling back/);
    assert.notEqual(await readlink(f.link).catch(() => ""), f.link, "must not link to itself");
    assert.equal(await readFile(f.link, "utf8"), "manually installed");
  });

  test(`${side}: switching from faketcp to esp installs proto 50 INPUT + ICMP protocol-unreachable DROP and prunes old FakeTCP rules`, executing, async (t) => {
    const f = await fixture(t, installer);
    assert.equal(f.apply().status, 0);
    assert.equal((await f.rules()).length, 3);

    const pskPath = join(f.dir("etc"), `${ROUTE}.psk`);
    await writeFile(pskPath, `${"a".repeat(64)}\n`, { mode: 0o600 });

    const switched = f.apply({
      extra: ["--tx-transport", "esp", "--rx-transport", "esp", "--psk-file", pskPath],
    });
    assert.equal(switched.status, 0, switched.stderr);
    const after = await f.rules();
    assert.equal(after.length, 2);
    assert.ok(after.some((r) => /filter INPUT .* -p 50 -j ACCEPT/.test(r)), after.join("\n"));
    assert.ok(
      after.some((r) => /filter OUTPUT .* -p icmp --icmp-type protocol-unreachable -j DROP/.test(r)),
      after.join("\n"),
    );

    const removed = f.remove();
    assert.equal(removed.status, 0, removed.stderr);
    await assert.rejects(() => readFile(pskPath), /ENOENT/);
  });

  test(`${side}: l2tpv3 installs proto 115 INPUT + ICMP protocol-unreachable DROP`, executing, async (t) => {
    const f = await fixture(t, installer);
    const pskPath = join(f.dir("etc"), `${ROUTE}.psk`);
    await writeFile(pskPath, `${"b".repeat(64)}\n`, { mode: 0o600 });

    const res = f.apply({
      extra: ["--tx-transport", "l2tpv3", "--rx-transport", "l2tpv3", "--psk-file", pskPath],
    });
    assert.equal(res.status, 0, res.stderr);
    const after = await f.rules();
    assert.equal(after.length, 2);
    assert.ok(after.some((r) => /filter INPUT .* -p 115 -j ACCEPT/.test(r)), after.join("\n"));
    assert.ok(
      after.some((r) => /filter OUTPUT .* -p icmp --icmp-type protocol-unreachable -j DROP/.test(r)),
      after.join("\n"),
    );
  });

  test(`${side}: asymmetric uni_rx_tcp installs INPUT TCP + OUTPUT RST DROP without DNAT`, executing, async (t) => {
    const f = await fixture(t, installer);
    const pskPath = join(f.dir("etc"), `${ROUTE}.psk`);
    await writeFile(pskPath, `${"c".repeat(64)}\n`, { mode: 0o600 });

    const res = f.apply({
      extra: ["--tx-transport", "esp", "--rx-transport", "faketcp", "--psk-file", pskPath],
    });
    assert.equal(res.status, 0, res.stderr);
    const after = await f.rules();
    assert.equal(after.length, 2);
    assert.ok(after.some((r) => /filter INPUT .* -p tcp --dport 14104 -j ACCEPT/.test(r)), after.join("\n"));
    assert.ok(
      after.some((r) => /filter OUTPUT .* -p tcp --sport 14104 --tcp-flags RST RST -j DROP/.test(r)),
      after.join("\n"),
    );
    assert.equal(after.some((r) => /DNAT/.test(r)), false);
  });
}

test("node: routed multi-IP auto-discovers --raw-fwmark and WAN_IF via nftables", executing, async (t) => {
  const nodeInstaller = installers.find((i) => i.side === "node");
  const f = await fixture(t, nodeInstaller);
  await writeFile(
    join(f.dir("bin"), "nft"),
    `#!/bin/sh
cat <<'EOF'
table ip amnezia_egress {
  chain mangle_prerouting {
    ip daddr 198.51.100.20 ct mark set 0xae01
  }
}
EOF
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(f.dir("bin"), "ip"),
    `#!/bin/sh
case "$*" in
  *"route get"*) echo "203.0.113.50 via 198.51.100.1 dev eth0 src 198.51.100.20" ;;
  *"route show table 201"*) echo "default via 198.51.100.1 dev eth1 proto 99 onlink" ;;
  *) exit 0 ;;
esac
`,
    { mode: 0o755 },
  );
  const pskPath = join(f.dir("etc"), `${ROUTE}.psk`);
  await writeFile(pskPath, `${"d".repeat(64)}\n`, { mode: 0o600 });

  const res = f.apply({
    omitWanIf: true,
    extra: ["--tx-transport", "esp", "--rx-transport", "esp", "--psk-file", pskPath],
  });
  assert.equal(res.status, 0, res.stderr);
  const envFile = await readFile(join(f.dir("etc"), `${ROUTE}.env`), "utf8");
  assert.match(envFile, /^WAN_IF=eth1$/m);
  assert.match(envFile, /^ROUTE_TABLE=201$/m);
  assert.match(envFile, /--raw-fwmark 44545\b/);
});
