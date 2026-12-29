import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/install-wypie-node.sh", import.meta.url));
const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

const run = (args) =>
  spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8" });

test("install-wypie-node dry-run prints exit plan", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--local-udp-port", "51890",
    "--enable-esp",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /WyPie node exit install plan/);
  assert.match(res.stdout, /listen_udp\s+=\s+0\.0\.0\.0:15104/);
  assert.match(res.stdout, /udp_target\s+=\s+127\.0\.0\.1:51890/);
  assert.match(res.stdout, /enable_esp\s+=\s+true/);
});

test("install-wypie-node download-only dry-run and remove dry-run", () => {
  const dl = run(["--download-only", "--version", "v1.0.0", "--dry-run"]);
  assert.equal(dl.status, 0, dl.stderr);
  assert.match(dl.stdout, /stage wypie node version=v1\.0\.0/);

  const rm = run(["--route-id", ROUTE_ID, "--remove", "--dry-run"]);
  assert.equal(rm.status, 0, rm.stderr);
  assert.match(rm.stdout, /amnezia-wypie-exit@/);
});

test("install-wypie-node rejects invalid inputs", () => {
  assert.notEqual(run(["--route-id", "not-uuid", "--bridge-ip", "203.0.113.10", "--transport-port", "15104", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--bridge-ip", "bad", "--transport-port", "15104", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--bridge-ip", "203.0.113.10", "--transport-port", "99999", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--bridge-ip", "203.0.113.10", "--transport-port", "15104", "--tcp2-port-start", "65501", "--tcp2-port-end", "65510", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--bridge-ip", "203.0.113.10", "--transport-port", "15104", "--citadel-slots", "5", "--workhorse-slots", "16", "--dry-run"]).status, 0);
});
