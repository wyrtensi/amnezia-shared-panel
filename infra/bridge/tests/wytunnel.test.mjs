import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const bridgeScript = fileURLToPath(new URL("../scripts/install-wytunnel-bridge.sh", import.meta.url));
const toggleFrpsScript = fileURLToPath(new URL("../scripts/toggle-frps.sh", import.meta.url));
const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

test("install-wytunnel-bridge.sh dry-run derives slot, pool, rotation, and disable-frps", () => {
  const out = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--pool-size", "10",
      "--pool-rotate-interval", "2700",
      "--fec", "20:1",
      "--disable-frps",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(out, /target_faketcp\s*=\s*198\.51\.100\.20:14104/);
  assert.match(out, /tun\s*=\s*ptc-4 \(10\.250\.4\.1 <-> 10\.250\.4\.2\)/);
  assert.match(out, /pool_size\s*=\s*10/);
  assert.match(out, /--pool-size 10 --pool-rotate-interval 2700 --pool-rotate-drain 5/);
  assert.match(out, /--fec 20:1/);
  assert.match(out, /disable_frps\s*=\s*1/);
});

test("install-wytunnel-bridge.sh rejects invalid route UUID, out-of-range IP octets, and bad SHA-256", () => {
  assert.throws(() =>
    execFileSync("bash", [bridgeScript, "--route-id", "not-a-uuid", "--dry-run"], {
      stdio: "pipe",
    }),
  );
  assert.throws(() =>
    execFileSync(
      "bash",
      [bridgeScript, "--route-id", ROUTE_ID, "--node-ip", "999.0.0.1", "--remote-port", "41004", "--dry-run"],
      { stdio: "pipe" },
    ),
  );
  assert.throws(() =>
    execFileSync(
      "bash",
      [bridgeScript, "--route-id", ROUTE_ID, "--node-ip", "198.51.100.20", "--remote-port", "41004", "--sha256", "not-hex", "--dry-run"],
      { stdio: "pipe" },
    ),
  );
});

test("toggle-frps.sh dry-run prints disable and enable plans", () => {
  const off = execFileSync("bash", [toggleFrpsScript, "--disable", "--dry-run"], { encoding: "utf8" });
  assert.match(off, /systemctl disable --now amnezia-frps\.service/);
  assert.match(off, /BRIDGE_FRPS_ENABLED=false/);

  const on = execFileSync("bash", [toggleFrpsScript, "--enable", "--dry-run"], { encoding: "utf8" });
  assert.match(on, /systemctl enable --now amnezia-frps\.service/);
  assert.match(on, /BRIDGE_FRPS_ENABLED=true/);
});

test("install-wytunnel-bridge.sh supports tls_client_hello, http_ws_upgrade, and custom handshake modes", () => {
  const tlsOut = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--handshake-mode", "tls_client_hello",
      "--handshake-sni", "edge.example.org",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(tlsOut, /--handshake-mode tls13 --handshake-sni edge\.example\.org/);

  const wsOut = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--handshake-mode", "http_ws_upgrade",
      "--handshake-sni", "ws.example.org",
      "--handshake-path", "/ws/stream",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(wsOut, /--handshake-mode http-ws --handshake-sni ws\.example\.org --handshake-path \/ws\/stream/);

  assert.throws(() =>
    execFileSync(
      "bash",
      [bridgeScript, "--route-id", ROUTE_ID, "--node-ip", "198.51.100.20", "--remote-port", "41004", "--handshake-mode", "custom", "--dry-run"],
      { stdio: "pipe" },
    ),
  );
});

test("install-wytunnel-bridge.sh uses fw helper for meta.json without systemd %s expansion and passes $EXTRA_ARGS unbraced", () => {
  const src = readFileSync(bridgeScript, "utf8");
  assert.match(src, /ExecStart=.* \\\$EXTRA_ARGS$/m);
  assert.doesNotMatch(src, /ExecStart=.*\\\$\{EXTRA_ARGS\}/m);
  const unitBlock = src.slice(src.indexOf('NEW_UNIT="${TMP_BACKUP}/unit.new"'), src.indexOf('NEW_ENV="${TMP_BACKUP}/env.new"'));
  assert.match(unitBlock, /ExecStartPre=\$\{FW_HELPER\} meta %i \$\{RUN_DIR\} \\\$\{REMOTE_PORT\} \\\$\{TRANSPORT_PORT\}/);
  assert.doesNotMatch(unitBlock, /%s/);
  assert.doesNotMatch(unitBlock, /\/bin\/sh -c/);
});

test("install-wytunnel-bridge.sh --download-only --dry-run validates version/repo without route arguments", () => {
  const out = execFileSync(
    "bash",
    [bridgeScript, "--download-only", "--version", "v0.1.0", "--repo", "wyrtensi/wytunnel", "--dry-run"],
    { encoding: "utf8" },
  );
  assert.match(out, /\[dry-run\] stage wytunnel_client version=v0\.1\.0 repo=wyrtensi\/wytunnel/);
});

test("install-wytunnel-bridge.sh supports forward (compat), reverse, and auto connect modes and keeps bundle scripts synced", () => {
  const fwdOut = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.doesNotMatch(fwdOut, /--connect-mode/);

  const revOut = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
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
  assert.match(revOut, /reverse_port\s*=\s*14114/);
  assert.match(revOut, /--connect-mode reverse --listen-port 14114 --allow-peer 198\.51\.100\.20/);
  assert.doesNotMatch(revOut, /--remote 198\.51\.100\.20/);

  const autoOut = execFileSync(
    "bash",
    [
      bridgeScript,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.20",
      "--remote-port", "41004",
      "--connect-mode", "auto",
      "--auto-preferred", "reverse",
      "--auto-failover-delay", "20",
      "--no-auto-failback",
      "--auto-failback-probe", "180",
      "--wan-if", "eth0",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.match(autoOut, /--connect-mode auto --listen-port 14104 --allow-peer 198\.51\.100\.20/);
  assert.match(autoOut, /--auto-preferred reverse --auto-failover-delay 20 --auto-failback-probe 180 --no-auto-failback/);

  assert.throws(() =>
    execFileSync(
      "bash",
      [bridgeScript, "--route-id", ROUTE_ID, "--node-ip", "198.51.100.20", "--remote-port", "41004", "--connect-mode", "reverse", "--pool-size", "0", "--dry-run"],
      { stdio: "pipe" },
    ),
  );

  // Verify comment-based iptables purge and DNAT/SNAT helper logic + bundle script identity.
  const src = readFileSync(bridgeScript, "utf8");
  assert.match(src, /route_rules/);
  assert.match(src, /prune_rules/);
  assert.match(src, /DNAT --to-destination/);
  const bundleBridge = fileURLToPath(new URL("../../../services/bridge-agent/bundle/scripts/install-wytunnel-bridge.sh", import.meta.url));
  const bundleApply = fileURLToPath(new URL("../../../services/bridge-agent/bundle/scripts/transport-apply.sh", import.meta.url));
  const infraApply = fileURLToPath(new URL("../scripts/transport-apply.sh", import.meta.url));
  assert.equal(readFileSync(bundleBridge, "utf8"), src);
  assert.equal(readFileSync(bundleApply, "utf8"), readFileSync(infraApply, "utf8"));
});

test("install-wytunnel-bridge.sh --download-only with --binary-dir and --version caches versioned binary without swapping live symlink", () => {
  const dir = mkdtempSync(join(tmpdir(), "wt-bridge-stage-"));
  try {
    const binDir = join(dir, "local-bin");
    const optDir = join(dir, "opt");
    const usrBinDir = join(dir, "usr-bin");
    const etcDir = join(dir, "etc");
    const runDir = join(dir, "run");
    const systemdDir = join(dir, "systemd");
    const tmpfilesDir = join(dir, "tmpfiles");
    const oldTarget = join(optDir, "v0.2.0", "wytunnel_client");
    execFileSync("mkdir", ["-p", binDir, join(optDir, "v0.2.0"), usrBinDir]);
    writeFileSync(oldTarget, "#!/bin/sh\necho v0.2.0\n", { mode: 0o755 });
    const liveLink = join(usrBinDir, "wytunnel_client");
    symlinkSync(oldTarget, liveLink);
    writeFileSync(join(binDir, "wytunnel_client"), "#!/bin/sh\necho v0.3.0\n", { mode: 0o755 });

    const out = execFileSync(
      "bash",
      [bridgeScript, "--download-only", "--binary-dir", binDir, "--version", "v0.3.0"],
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
    assert.match(readFileSync(join(optDir, "v0.3.0", "wytunnel_client"), "utf8"), /v0\.3\.0/);
    assert.match(readFileSync(join(optDir, "v0.3.0", "wytunnel_client.sha256"), "utf8"), /^[0-9a-f]{64}\n$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
