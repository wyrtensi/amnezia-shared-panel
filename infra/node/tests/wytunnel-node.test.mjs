import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const nodeScript = fileURLToPath(new URL("../scripts/install-wytunnel-node.sh", import.meta.url));
const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

test("install-wytunnel-node.sh dry-run derives slot, bridge allowlist, pool-mode, and disables inactive frpc", () => {
  const out = execFileSync(
    "bash",
    [
      nodeScript,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.50",
      "--node-primary-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--pool-mode",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(out, /allow_bridge_ip\s*=\s*203\.0\.113\.50/);
  assert.match(out, /listen_faketcp\s*=\s*198\.51\.100\.20:14104\/tcp/);
  assert.match(out, /tun\s*=\s*pts-4 \(10\.251\.4\.1 <-> 10\.251\.4\.2\)/);
  assert.match(out, /--pool-mode/);
  assert.match(out, /disable_frpc\s*=\s*1/);
});

test("install-wytunnel-node.sh derives distinct TUN slots from --transport-port across multiple bridges", () => {
  const out = execFileSync(
    "bash",
    [
      nodeScript,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.51",
      "--node-primary-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--transport-port", "14154",
      "--pool-mode",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(out, /listen_faketcp\s*=\s*198\.51\.100\.20:14154\/tcp/);
  assert.match(out, /tun\s*=\s*pts-54 \(10\.251\.54\.1 <-> 10\.251\.54\.2\)/);
});

test("install-wytunnel-node.sh --remove --dry-run plans clean unit removal", () => {
  const out = execFileSync(
    "bash",
    [nodeScript, "--route-id", ROUTE_ID, "--remove", "--dry-run"],
    { encoding: "utf8" },
  );
  assert.match(out, /systemctl disable --now amnezia-wytunnel-server@11111111-2222-4333-8444-555555555555\.service/);
});

test("install-wytunnel-node.sh maps tls_client_hello, http_ws_upgrade, and custom handshake modes", () => {
  const wsOut = execFileSync(
    "bash",
    [
      nodeScript,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.50",
      "--node-primary-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--handshake-mode", "http_ws_upgrade",
      "--handshake-sni", "ws.example.org",
      "--handshake-path", "/ws/awg",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(wsOut, /--handshake-mode http-ws --handshake-sni ws\.example\.org --handshake-path \/ws\/awg/);

  assert.throws(() =>
    execFileSync(
      "bash",
      [
        nodeScript,
        "--route-id", ROUTE_ID,
        "--bridge-ip", "203.0.113.50",
        "--node-primary-ip", "198.51.100.20",
        "--remote-port", "41004",
        "--handshake-mode", "tls_client_hello",
        "--handshake-sni", "bad host;rm",
        "--dry-run",
      ],
      { stdio: "pipe" },
    ),
  );
});

test("install-wytunnel-node.sh passes $EXTRA_ARGS unbraced in systemd ExecStart for word-splitting", () => {
  const src = readFileSync(nodeScript, "utf8");
  assert.match(src, /ExecStart=.* \\\$EXTRA_ARGS$/m);
  assert.doesNotMatch(src, /ExecStart=.*\\\$\{EXTRA_ARGS\}/m);
});

test("install-wytunnel-node.sh supports --download-only, reverse/auto connect modes, MemoryMax=64M, and multi-IP policy routing", () => {
  const dlOut = execFileSync(
    "bash",
    [nodeScript, "--download-only", "--version", "v0.3.0", "--repo", "wyrtensi/wytunnel", "--dry-run"],
    { encoding: "utf8" },
  );
  assert.match(dlOut, /\[dry-run\] stage wytunnel_server version=v0\.3\.0 repo=wyrtensi\/wytunnel/);

  const revOut = execFileSync(
    "bash",
    [
      nodeScript,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.50",
      "--node-primary-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--connect-mode", "reverse",
      "--reverse-port", "14114",
      "--pool-size", "10",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(revOut, /connect_mode\s*=\s*reverse/);
  assert.match(revOut, /--connect-mode reverse --reverse-remote 203\.0\.113\.50:14114/);
  assert.match(revOut, /--pool-mode --pool-size 10/);
  assert.doesNotMatch(revOut, /--local 14104/);

  const autoOut = execFileSync(
    "bash",
    [
      nodeScript,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.50",
      "--node-primary-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--connect-mode", "auto",
      "--pool-size", "8",
      "--auto-preferred", "reverse",
      "--auto-failover-delay", "20",
      "--no-auto-failback",
      "--auto-failback-probe", "180",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(autoOut, /--local 14104/);
  assert.match(autoOut, /--connect-mode auto --reverse-remote 203\.0\.113\.50:14104 --allow-peer 203\.0\.113\.50/);
  assert.match(autoOut, /--auto-preferred reverse --auto-failover-delay 20 --auto-failback-probe 180 --no-auto-failback/);

  const src = readFileSync(nodeScript, "utf8");
  assert.match(src, /MemoryMax=64M/);
  assert.match(src, /route_rules/);
  assert.match(src, /prune_rules/);
  assert.match(src, /SNAT --to-source/);
  assert.match(src, /18000 \+ SLOT|18000 \+ \$SLOT/);
  assert.match(src, /OLD_SLOT/);
  assert.match(src, /rp_filter/);
});

test("install-wytunnel-node.sh --download-only caches versioned binary without swapping live symlink and Dockerfile ships transport applier", () => {
  const dir = mkdtempSync(join(tmpdir(), "wt-node-stage-"));
  try {
    const binDir = join(dir, "local-bin");
    const optDir = join(dir, "opt");
    const usrBinDir = join(dir, "usr-bin");
    const etcDir = join(dir, "etc");
    const runDir = join(dir, "run");
    const systemdDir = join(dir, "systemd");
    const tmpfilesDir = join(dir, "tmpfiles");
    const oldTarget = join(optDir, "v0.2.0", "wytunnel_server");
    execFileSync("mkdir", ["-p", binDir, join(optDir, "v0.2.0"), usrBinDir]);
    writeFileSync(oldTarget, "#!/bin/sh\necho v0.2.0\n", { mode: 0o755 });
    const liveLink = join(usrBinDir, "wytunnel_server");
    symlinkSync(oldTarget, liveLink);
    writeFileSync(join(binDir, "wytunnel_server"), "#!/bin/sh\necho v0.3.0\n", { mode: 0o755 });

    const out = execFileSync(
      "bash",
      [nodeScript, "--download-only", "--binary-dir", binDir, "--version", "v0.3.0"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          WYTUNNEL_BIN: liveLink,
          WYTUNNEL_OPT_DIR: optDir,
          WYTUNNEL_ETC_DIR: etcDir,
          WYTUNNEL_RUN_DIR: runDir,
          WYTUNNEL_FW_HELPER: join(dir, "fw.sh"),
          WYTUNNEL_SYSTEMD_DIR: systemdDir,
          WYTUNNEL_TMPFILES_DIR: tmpfilesDir,
        },
      },
    );
    assert.match(out, /v0\.3\.0 staged/);
    assert.equal(readlinkSync(liveLink), oldTarget, "--download-only must not swap live symlink before Phase 2");
    assert.match(readFileSync(join(optDir, "v0.3.0", "wytunnel_server"), "utf8"), /v0\.3\.0/);
    assert.match(readFileSync(join(optDir, "v0.3.0", "wytunnel_server.sha256"), "utf8"), /^[0-9a-f]{64}\n$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const nodeDockerfile = readFileSync(
    fileURLToPath(new URL("../../../services/node-agent/Dockerfile", import.meta.url)),
    "utf8",
  );
  assert.match(nodeDockerfile, /scripts\/install-wytunnel-node\.sh/);
  assert.match(nodeDockerfile, /scripts\/transport-apply\.sh/);
  assert.match(nodeDockerfile, /scripts\/install-transport-applier\.sh/);
  assert.match(nodeDockerfile, /systemd\/amnezia-node-transport\.service/);
  assert.match(nodeDockerfile, /systemd\/amnezia-node-transport\.path/);
});
