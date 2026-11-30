import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Runs the real switch-egress-mode.sh. docker, iptables, amnezia-egressd and
// every other host tool it could change state with are stubs, so nothing
// outside the temporary directory is touched.
const executing = { skip: process.platform === "linux" ? false : "needs a Linux POSIX sh" };
const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));

const MASQUERADE = "nat POSTROUTING -s 10.90.0.0/22 -o eth0 -j MASQUERADE";
const BLOCK = "filter FORWARD -s 10.90.0.0/22 -j DROP";

// Keeps the container's rules as lines of "<table> <chain> <rule>".
const IPTABLES = `#!/bin/sh
table=filter
[ "$1" = "-t" ] && { table="$2"; shift 2; }
action="$1"; chain="$2"; shift 2
[ "$action" = "-I" ] && [ "$1" = "1" ] && shift
rule="$table $chain $*"
echo "$action $rule" >>"$STUB_DIR/calls"
[ -f "$STUB_DIR/fail-iptables" ] && grep -Fxq -e "$action $rule" "$STUB_DIR/fail-iptables" && exit 4
case "$action" in
  -C) grep -Fxq -e "$rule" "$STUB_DIR/rules" ;;
  -A|-I) echo "$rule" >>"$STUB_DIR/rules" ;;
  -D)
    grep -Fxq -e "$rule" "$STUB_DIR/rules" || exit 1
    awk -v r="$rule" '$0 == r && !done { done = 1; next } { print }' "$STUB_DIR/rules" >"$STUB_DIR/rules.new"
    mv "$STUB_DIR/rules.new" "$STUB_DIR/rules"
    ;;
  *) exit 2 ;;
esac
`;

const DOCKER = `#!/bin/sh
case "$1" in
  inspect)
    case "$*" in
      *State.Running*) echo true ;;
      *IPAddress*) echo "amnezia-node_awg_egress 172.30.90.2" ;;
      *NetworkSettings*) echo amnezia-node_awg_egress ;;
      *State.Pid*) echo 0 ;;
    esac
    ;;
  exec) shift 2; exec "$@" ;;
  *) echo "unexpected docker $*" >&2; exit 9 ;;
esac
`;

const EGRESSD = `#!/bin/sh
echo "egressd $1" >>"$STUB_DIR/calls"
[ ! -f "$STUB_DIR/fail-$1" ]
`;

const fixture = async (t, { mode, rules }) => {
  const root = await mkdtemp(join(tmpdir(), "amnezia-switch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const node = join(root, "node");
  const bin = join(root, "bin");
  const stub = join(root, "stub");
  const state = join(node, "state", "amnezia-awg3");
  for (const dir of [join(node, "scripts"), state, bin, stub]) await mkdir(dir, { recursive: true });
  for (const name of ["common.sh", "switch-egress-mode.sh"]) {
    await copyFile(join(scripts, name), join(node, "scripts", name));
  }
  await writeFile(join(node, ".env"), `AWG3_EGRESS_MODE=${mode}\n`);
  await writeFile(join(node, "compose.yaml"), "services: {}\n");
  await writeFile(join(state, "egress-mode"), `${mode}\n`);
  await writeFile(join(stub, "rules"), rules.map((rule) => `${rule}\n`).join(""));

  const stubs = {
    docker: DOCKER,
    iptables: IPTABLES,
    "amnezia-egressd": EGRESSD,
    nft: "#!/bin/sh\nexit 0\n",
    conntrack: "#!/bin/sh\nexit 0\n",
    nsenter: "#!/bin/sh\nexit 0\n",
  };
  for (const [name, body] of Object.entries(stubs)) {
    await writeFile(join(bin, name), body, { mode: 0o755 });
  }

  return {
    failWhen: (name, body = "") => writeFile(join(stub, name), body),
    recover: (name) => rm(join(stub, name)),
    failCotenantCheck: () =>
      writeFile(join(node, "scripts", "cotenants.sh"), '[ "$1" = snapshot ] && { : >"$2"; exit 0; }\nexit 1\n'),
    run: (target) =>
      spawnSync("sh", [join(node, "scripts", "switch-egress-mode.sh"), target], {
        encoding: "utf8",
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          TMPDIR: root,
          STUB_DIR: stub,
          EGRESS_STATE_FILE: join(root, "no-state.json"),
          PREFLIGHT_DISK_MIN_KB: "1",
        },
      }),
    rules: async () => (await readFile(join(stub, "rules"), "utf8")).split("\n").filter(Boolean),
    calls: async () => (await readFile(join(stub, "calls"), "utf8")).split("\n").filter(Boolean),
    mode: async () => [
      (await readFile(join(node, ".env"), "utf8")).trim(),
      (await readFile(join(state, "egress-mode"), "utf8")).trim(),
    ],
  };
};

const ROUTED = ["AWG3_EGRESS_MODE=routed", "routed"];

test("a failed teardown reverts to routed without leaving container MASQUERADE", executing, async (t) => {
  const f = await fixture(t, { mode: "routed", rules: [] });
  await f.failWhen("fail-teardown");
  const result = f.run("masquerade");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /teardown failed/);
  assert.deepEqual(await f.mode(), ROUTED);
  assert.deepEqual(await f.rules(), []);

  const calls = await f.calls();
  assert.ok(
    calls.indexOf("egressd reconcile") < calls.indexOf(`-D ${MASQUERADE}`),
    "the host rules must be restored before container MASQUERADE is removed",
  );
});

test("a failed co-tenant check reverts to routed without leaving container MASQUERADE", executing, async (t) => {
  const f = await fixture(t, { mode: "routed", rules: [] });
  await f.failCotenantCheck();
  const result = f.run("masquerade");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /another tenant/);
  assert.deepEqual(await f.mode(), ROUTED);
  assert.deepEqual(await f.rules(), []);
});

test("tunnel traffic is blocked when reconcile fails during the revert, until a switch succeeds", executing, async (t) => {
  const f = await fixture(t, { mode: "routed", rules: [] });
  await f.failWhen("fail-teardown");
  await f.failWhen("fail-reconcile");
  const result = f.run("masquerade");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /VPN traffic is blocked/);
  assert.ok((await f.rules()).includes(BLOCK));

  const again = f.run("routed");
  assert.notEqual(again.status, 0);
  assert.ok((await f.rules()).includes(BLOCK), "a failed switch must not lift the block");

  await f.recover("fail-reconcile");
  const recovered = f.run("routed");
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.deepEqual(await f.rules(), []);
  const calls = await f.calls();
  assert.ok(
    calls.lastIndexOf("egressd reconcile") < calls.lastIndexOf(`-D ${BLOCK}`),
    "the block may only be lifted once the new rules are in place",
  );
});

test("tunnel traffic is blocked when container MASQUERADE cannot be removed", executing, async (t) => {
  const f = await fixture(t, { mode: "routed", rules: [] });
  await f.failWhen("fail-teardown");
  await f.failWhen("fail-iptables", `-D ${MASQUERADE}\n`);
  const result = f.run("masquerade");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /VPN traffic is blocked/);
  assert.deepEqual((await f.rules()).sort(), [BLOCK, MASQUERADE].sort());
});

test("the error says so when the block cannot be added either", executing, async (t) => {
  const f = await fixture(t, { mode: "routed", rules: [] });
  await f.failWhen("fail-teardown");
  await f.failWhen("fail-reconcile");
  await f.failWhen("fail-iptables", `-I ${BLOCK}\n`);
  const result = f.run("masquerade");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not be blocked/);
});

test("successful switches and a revert to masquerade keep their rules", executing, async (t) => {
  const f = await fixture(t, { mode: "masquerade", rules: [MASQUERADE] });
  const routed = f.run("routed");
  assert.equal(routed.status, 0, routed.stderr);
  assert.deepEqual(await f.rules(), []);

  const masquerade = f.run("masquerade");
  assert.equal(masquerade.status, 0, masquerade.stderr);
  assert.deepEqual(await f.rules(), [MASQUERADE]);

  await f.failWhen("fail-reconcile");
  assert.notEqual(f.run("routed").status, 0);
  assert.deepEqual(await f.rules(), [MASQUERADE]);
  assert.deepEqual(await f.mode(), ["AWG3_EGRESS_MODE=masquerade", "masquerade"]);
});
