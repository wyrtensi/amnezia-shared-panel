import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/install-wypie-bridge.sh", import.meta.url));
const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

const run = (args) =>
  spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8" });

test("install-wypie-bridge dry-run prints planned config with zero mutation", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-esp",
    "--enable-tcp2",
    "--tcp2-port-start", "41100",
    "--tcp2-port-end", "41115",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /WyPie bridge install plan/);
  assert.match(res.stdout, /enable_esp\s+=\s+true/);
  assert.match(res.stdout, /enable_tcp2\s+=\s+true \(41100:41115\)/);
  assert.match(res.stdout, /listen_udp\s+=\s+0\.0\.0\.0:41004/);
});

test("install-wypie-bridge download-only dry-run and remove dry-run", () => {
  const dl = run(["--download-only", "--version", "v1.0.0", "--dry-run"]);
  assert.equal(dl.status, 0, dl.stderr);
  assert.match(dl.stdout, /stage wypie version=v1\.0\.0/);

  const rm = run(["--route-id", ROUTE_ID, "--remove", "--dry-run"]);
  assert.equal(rm.status, 0, rm.stderr);
  assert.match(rm.stdout, /amnezia-wypie-bridge@/);
});

test("install-wypie-bridge rejects invalid inputs", () => {
  assert.notEqual(run(["--route-id", "bad-id", "--node-ip", "198.51.100.10", "--remote-port", "41004", "--transport-port", "15104", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--node-ip", "not-an-ip", "--remote-port", "41004", "--transport-port", "15104", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--node-ip", "198.51.100.10", "--remote-port", "41004", "--transport-port", "15104", "--tcp2-port-start", "42000", "--tcp2-port-end", "41000", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--node-ip", "198.51.100.10", "--remote-port", "41004", "--transport-port", "15104", "--tcp2-port-start", "65501", "--tcp2-port-end", "65510", "--dry-run"]).status, 0);
  assert.notEqual(run(["--route-id", ROUTE_ID, "--node-ip", "198.51.100.10", "--remote-port", "41004", "--transport-port", "15104", "--citadel-slots", "5", "--workhorse-slots", "16", "--dry-run"]).status, 0);
});

test("install-wypie-bridge refuses missing private token file when binary is uncached", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-test-"));
  try {
    const res = run([
      "--download-only",
      "--version", "v1.0.0",
      "--github-token-file", join(dir, "missing.token"),
    ]);
    assert.notEqual(res.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge rejects group/world readable token file", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-mode-"));
  try {
    const tok = join(dir, "github.token");
    writeFileSync(tok, "ghp_dummy\n", { mode: 0o644 });
    const res = spawnSync("bash", [SCRIPT, "--download-only", "--version", "v99.99.99", "--github-token-file", tok], {
      encoding: "utf8",
      env: { ...process.env, WYPIE_OPT_DIR: join(dir, "opt"), WYPIE_BIN: join(dir, "bin/wypie") },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /0400 or 0600|missing|token/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
