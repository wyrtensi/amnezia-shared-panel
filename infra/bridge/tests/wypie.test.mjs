import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/install-wypie-bridge.sh", import.meta.url));
const TRANSPORT_APPLY = fileURLToPath(new URL("../scripts/transport-apply.sh", import.meta.url));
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

test("install-wypie-bridge supports --download-url + --download-token-file + --sha256, caches result, and rejects mismatch/http", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-dlurl-"));
  try {
    // Reject http:// and missing --sha256.
    const httpRes = run([
      "--download-only",
      "--version", "v1.0.1",
      "--download-url", "http://example.test/api/wypie/artifacts/v1.0.1/amd64",
      "--sha256", "a".repeat(64),
    ]);
    assert.notEqual(httpRes.status, 0);
    assert.match(httpRes.stderr, /https:\/\//i);

    const noShaRes = run([
      "--download-only",
      "--version", "v1.0.1",
      "--download-url", "https://example.test/api/wypie/artifacts/v1.0.1/amd64",
    ]);
    assert.notEqual(noShaRes.status, 0);
    assert.match(noShaRes.stderr, /sha256/i);

    // Build a real tarball containing an executable `wypie`.
    const srcDir = join(dir, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, "wypie"), "#!/usr/bin/env bash\necho wypie-test\n", { mode: 0o755 });
    const tarball = join(dir, "wypie.tar.gz");
    const tarRes = spawnSync("tar", ["-czf", tarball, "-C", srcDir, "wypie"], { encoding: "utf8" });
    assert.equal(tarRes.status, 0, tarRes.stderr);
    const sha = createHash("sha256").update(readFileSync(tarball)).digest("hex");

    // Mock curl that records auth header & copies tarball to -o path.
    const mockBin = join(dir, "mock-bin");
    mkdirSync(mockBin, { recursive: true });
    const curlLog = join(dir, "curl.log");
    writeFileSync(
      join(mockBin, "curl"),
      `#!/usr/bin/env bash
set -euo pipefail
out=""
hdr=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -H)
      case "$2" in
        @*) hdr="$(cat "\${2#@}")" ;;
      esac
      shift 2
      ;;
    *) shift ;;
  esac
done
printf '%s\n' "$hdr" >> ${JSON.stringify(curlLog)}
cp ${JSON.stringify(tarball)} "$out"
`,
      { mode: 0o755 },
    );

    const tokFile = join(dir, "dl.token");
    const secretToken = "1.eyJ0YWciOiJ2MS4wLjEifQ.test_hmac_token_value";
    writeFileSync(tokFile, `${secretToken}\n`, { mode: 0o600 });
    chmodSync(tokFile, 0o600);

    const env = {
      ...process.env,
      PATH: `${mockBin}:${process.env.PATH}`,
      WYPIE_OPT_DIR: join(dir, "opt"),
      WYPIE_BIN: join(dir, "bin/wypie"),
      WYPIE_ETC_DIR: join(dir, "etc"),
      WYPIE_RUN_DIR: join(dir, "run"),
      WYPIE_FW_HELPER: join(dir, "libexec/fw.sh"),
      WYPIE_SYSTEMD_DIR: join(dir, "systemd"),
      WYPIE_TMPFILES_DIR: join(dir, "tmpfiles"),
    };

    // Wrong SHA-256 must fail.
    const badSha = spawnSync(
      "bash",
      [
        SCRIPT,
        "--download-only",
        "--version", "v1.0.1",
        "--download-url", "https://direct.example.test/api/wypie/artifacts/v1.0.1/amd64",
        "--download-token-file", tokFile,
        "--sha256", "0".repeat(64),
      ],
      { encoding: "utf8", env },
    );
    assert.notEqual(badSha.status, 0);
    assert.match(badSha.stderr, /SHA-256 mismatch/);

    // Matching SHA-256 succeeds and sends Authorization header via temp file.
    const okRes = spawnSync(
      "bash",
      [
        SCRIPT,
        "--download-only",
        "--version", "v1.0.1",
        "--download-url", "https://direct.example.test/api/wypie/artifacts/v1.0.1/amd64",
        "--download-token-file", tokFile,
        "--sha256", sha,
      ],
      { encoding: "utf8", env },
    );
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.ok(existsSync(join(dir, "opt/v1.0.1/wypie")));
    assert.equal(readFileSync(join(dir, "opt/v1.0.1/wypie.sha256"), "utf8").trim(), sha);
    assert.match(readFileSync(curlLog, "utf8"), new RegExp(`Authorization: Bearer ${secretToken}`));

    // Second invocation hits pre-staged cache without calling curl again.
    const beforeLines = readFileSync(curlLog, "utf8").trim().split("\n").length;
    const cachedRes = spawnSync(
      "bash",
      [
        SCRIPT,
        "--download-only",
        "--version", "v1.0.1",
        "--download-url", "https://direct.example.test/api/wypie/artifacts/v1.0.1/amd64",
        "--download-token-file", tokFile,
        "--sha256", sha,
      ],
      { encoding: "utf8", env },
    );
    assert.equal(cachedRes.status, 0, cachedRes.stderr);
    const afterLines = readFileSync(curlLog, "utf8").trim().split("\n").length;
    assert.equal(afterLines, beforeLines);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bridge transport-apply.sh forwards WyPie download grant via 0600 temp file, deletes it, and never logs token", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-apply-"));
  try {
    const scriptsDir = join(dir, "bridge/scripts");
    const reqDir = join(dir, "spool/requests");
    const resDir = join(dir, "spool/results");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(reqDir, { recursive: true });
    mkdirSync(resDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    const tokPathFile = join(dir, "tokpath.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-bridge.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --download-token-file)
      printf '%s\n' "$2" > ${JSON.stringify(tokPathFile)}
      mode="$(stat -c '%a' "$2")"
      [ "$mode" = "600" ] || [ "$mode" = "400" ] || { echo "bad mode $mode" >&2; exit 1; }
      cat "$2" >> ${JSON.stringify(captureFile)}
      shift 2
      ;;
    *) shift ;;
  esac
done
echo "staged-ok"
`,
      { mode: 0o755 },
    );

    const opId = "aaaaaaaa-1111-4222-8333-444444444444";
    const secretToken = "1.eyJ0YWciOiJ2MS4wLjEifQ.super_secret_bridge_tok";
    const shaAmd64 = "a".repeat(64);
    const shaArm64 = "b".repeat(64);
    writeFileSync(
      join(reqDir, `${opId}.json`),
      JSON.stringify({
        operationId: opId,
        action: "stage_wypie",
        version: "v1.0.1",
        downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
        downloadToken: secretToken,
        sha256Amd64: shaAmd64,
        sha256Arm64: shaArm64,
      }),
    );

    const res = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
        BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
        BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const resultJson = readFileSync(join(resDir, `${opId}.json`), "utf8");
    assert.match(resultJson, /"ok":true/);
    // Token must never leak to stdout, stderr, or result JSON.
    assert.doesNotMatch(res.stdout, new RegExp(secretToken));
    assert.doesNotMatch(res.stderr, new RegExp(secretToken));
    assert.doesNotMatch(resultJson, new RegExp(secretToken));

    // Installer received --download-url, --sha256, and valid 0600 token file.
    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--download-url https:\/\/direct\.example\.test\/api\/wypie\/artifacts\/v1\.0\.1\/(amd64|arm64)/);
    assert.match(captured, new RegExp(secretToken));

    // Temp token file was deleted immediately after installer returned.
    const tokPath = readFileSync(tokPathFile, "utf8").trim();
    assert.ok(tokPath.length > 0);
    assert.equal(existsSync(tokPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge supports bidirectional reverse/auto flags and fw.sh reverse UDP rule", () => {
  const rev = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--connect-mode", "reverse",
    "--reverse-port", "15204",
    "--dry-run",
  ]);
  assert.equal(rev.status, 0, rev.stderr);
  assert.match(rev.stdout, /connect_mode\s+=\s+reverse/);
  assert.match(rev.stdout, /reverse_bind\s+=\s+0\.0\.0\.0:15204/);
  assert.match(rev.stdout, /--connect-mode reverse --reverse-bind 0\.0\.0\.0:15204/);

  const auto = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--connect-mode", "auto",
    "--reverse-port", "15205",
    "--preferred-direction", "reverse",
    "--auto-failover-delay", "25",
    "--no-auto-failback",
    "--auto-failback-probe", "240",
    "--dry-run",
  ]);
  assert.equal(auto.status, 0, auto.stderr);
  assert.match(auto.stdout, /connect_mode\s+=\s+auto/);
  assert.match(auto.stdout, /--connect-mode auto --reverse-bind 0\.0\.0\.0:15205/);
  assert.match(auto.stdout, /--preferred-direction reverse/);
  assert.match(auto.stdout, /--auto-failover-delay-secs 25/);
  assert.match(auto.stdout, /--auto-failback-probe-secs 240/);
  assert.match(auto.stdout, /--no-auto-failback/);

  // Reject invalid bidirectional inputs.
  assert.notEqual(
    run([
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.10",
      "--remote-port", "41004",
      "--transport-port", "15104",
      "--connect-mode", "invalid",
      "--dry-run",
    ]).status,
    0,
  );
  assert.notEqual(
    run([
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.10",
      "--remote-port", "41004",
      "--transport-port", "15104",
      "--auto-failover-delay", "4",
      "--dry-run",
    ]).status,
    0,
  );

  // Verify fw.sh opens reverse UDP INPUT rule when connect_mode != forward.
  const src = readFileSync(SCRIPT, "utf8");
  assert.match(
    src,
    /filter INPUT -i \$\{wan_if\} -s \$\{node_ip\}\/32 -p udp --dport \$\{reverse_port\} -j ACCEPT/,
  );
});

test("bridge transport-apply.sh apply_wypie forwards bidirectional flags", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-bidir-apply-"));
  try {
    const scriptsDir = join(dir, "bridge/scripts");
    const reqDir = join(dir, "spool/requests");
    const resDir = join(dir, "spool/results");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(reqDir, { recursive: true });
    mkdirSync(resDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-bridge.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "bridge-applied-ok"
`,
      { mode: 0o755 },
    );

    const opId = "bbbbbbbb-1111-4222-8333-444444444444";
    writeFileSync(
      join(reqDir, `${opId}.json`),
      JSON.stringify({
        operationId: opId,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        bridgeIp: "203.0.113.7",
        transportPort: 15104,
        psk: "a".repeat(64),
        connectMode: "auto",
        reverseTransportPort: 15204,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 25,
        autoFailback: false,
        autoFailbackProbeSec: 240,
      }),
    );

    const res = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
        BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
        BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
        WYPIE_ETC_DIR: join(dir, "etc"),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--bridge-ip 203\.0\.113\.7/);
    assert.match(captured, /--connect-mode auto/);
    assert.match(captured, /--reverse-port 15204/);
    assert.match(captured, /--preferred-direction reverse/);
    assert.match(captured, /--auto-failover-delay 25/);
    assert.match(captured, /--no-auto-failback/);
    assert.match(captured, /--auto-failback-probe 240/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge gates --bridge-ip binding on local NIC presence and resolves multi-IP WAN_IF", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-bindip-"));
  try {
    const mockBinLocal = join(dir, "bin-local");
    const mockBinAddrFallback = join(dir, "bin-addr");
    const mockBinNat = join(dir, "bin-nat");
    mkdirSync(mockBinLocal, { recursive: true });
    mkdirSync(mockBinAddrFallback, { recursive: true });
    mkdirSync(mockBinNat, { recursive: true });

    writeFileSync(
      join(mockBinLocal, "ip"),
      `#!/usr/bin/env bash
if [ "$1" = "-4" ] && [ "$2" = "-o" ] && [ "$3" = "addr" ] && [ "$4" = "show" ] && [ "$5" = "to" ] && [ "$6" = "203.0.113.7/32" ]; then
  echo "3: eth1    inet 203.0.113.7/24 scope global eth1"
  exit 0
fi
if [ "$1" = "-4" ] && [ "$2" = "route" ] && [ "$3" = "get" ] && [ "$5" = "from" ] && [ "$6" = "203.0.113.7" ]; then
  echo "198.51.100.10 from 203.0.113.7 via 203.0.113.1 dev eth1 src 203.0.113.7"
  exit 0
fi
echo "198.51.100.10 via 192.0.2.1 dev eth0 src 192.0.2.10"
`,
      { mode: 0o755 },
    );

    writeFileSync(
      join(mockBinAddrFallback, "ip"),
      `#!/usr/bin/env bash
if [ "$1" = "-4" ] && [ "$2" = "-o" ] && [ "$3" = "addr" ] && [ "$4" = "show" ] && [ "$5" = "to" ] && [ "$6" = "203.0.113.7/32" ]; then
  echo "4: eth2@if9    inet 203.0.113.7/24 scope global eth2"
  exit 0
fi
if [ "$1" = "-4" ] && [ "$2" = "route" ] && [ "$3" = "get" ] && [ "$5" = "from" ]; then
  exit 1
fi
echo "198.51.100.10 via 192.0.2.1 dev eth0 src 192.0.2.10"
`,
      { mode: 0o755 },
    );

    writeFileSync(
      join(mockBinNat, "ip"),
      `#!/usr/bin/env bash
if [ "$1" = "-4" ] && [ "$2" = "-o" ] && [ "$3" = "addr" ] && [ "$4" = "show" ] && [ "$5" = "to" ]; then
  exit 0
fi
echo "198.51.100.10 via 192.0.2.1 dev eth0 src 10.0.0.5"
`,
      { mode: 0o755 },
    );

    const args = [
      SCRIPT,
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.10",
      "--bridge-ip", "203.0.113.7",
      "--remote-port", "41004",
      "--transport-port", "15104",
      "--connect-mode", "auto",
      "--reverse-port", "15204",
      "--dry-run",
    ];

    const localRes = spawnSync("bash", args, {
      encoding: "utf8",
      env: { ...process.env, PATH: `${mockBinLocal}:${process.env.PATH}` },
    });
    assert.equal(localRes.status, 0, localRes.stderr);
    assert.match(localRes.stdout, /bind_ip\s+=\s+203\.0\.113\.7/);
    assert.match(localRes.stdout, /wan_if\s+=\s+eth1/);
    assert.match(localRes.stdout, /--bind 203\.0\.113\.7:0/);
    assert.match(localRes.stdout, /--reverse-bind 203\.0\.113\.7:15204/);

    const fallbackRes = spawnSync("bash", args, {
      encoding: "utf8",
      env: { ...process.env, PATH: `${mockBinAddrFallback}:${process.env.PATH}` },
    });
    assert.equal(fallbackRes.status, 0, fallbackRes.stderr);
    assert.match(fallbackRes.stdout, /bind_ip\s+=\s+203\.0\.113\.7/);
    assert.match(fallbackRes.stdout, /wan_if\s+=\s+eth2/);

    const natRes = spawnSync("bash", args, {
      encoding: "utf8",
      env: { ...process.env, PATH: `${mockBinNat}:${process.env.PATH}` },
    });
    assert.equal(natRes.status, 0, natRes.stderr);
    assert.match(natRes.stdout, /bind_ip\s+=\s+0\.0\.0\.0/);
    assert.match(natRes.stdout, /wan_if\s+=\s+eth0/);
    assert.doesNotMatch(natRes.stdout, /--bind 203\.0\.113\.7:0/);
    assert.match(natRes.stdout, /--reverse-bind 0\.0\.0\.0:15204/);

    // Shared systemd ExecStart template stays backward-compatible without requiring ${BIND_IP}.
    const src = readFileSync(SCRIPT, "utf8");
    assert.doesNotMatch(src, /ExecStart=.*\$\{BIND_IP\}/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge supports v1.4+ Synapse, L3.5 (esp->enable-esp), ICMP, STUN, and :443 flags", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-synapse",
    "--l35-protos", "esp,gre,ipip,sctp",
    "--enable-icmp-reply",
    "--enable-stun-morph",
    "--tls-listen", "0.0.0.0:443",
    "--tls-remote", "198.51.100.10:443",
    "--tls-decoy", "127.0.0.1:8443",
    "--tls-sni", "cdn.example.com",
    "--quic-bind", "0.0.0.0:443",
    "--quic-remote", "198.51.100.10:443",
    "--quic-decoy", "127.0.0.1:8443",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /enable_esp\s+=\s+true/);
  assert.match(res.stdout, /enable_synapse\s+=\s+true/);
  assert.match(res.stdout, /l35_protos\s+=\s+gre,ipip,sctp/);
  assert.match(res.stdout, /--enable-synapse/);
  assert.match(res.stdout, /--l35-protos gre,ipip,sctp/);
  assert.match(res.stdout, /--enable-icmp-reply/);
  assert.match(res.stdout, /--enable-stun-morph/);
  assert.match(res.stdout, /--tls-listen 0\.0\.0\.0:443/);
  assert.match(res.stdout, /--tls-remote 198\.51\.100\.10:443/);
  assert.match(res.stdout, /--tls-decoy 127\.0\.0\.1:8443/);
  assert.match(res.stdout, /--tls-sni cdn\.example\.com/);
  assert.match(res.stdout, /--quic-bind 0\.0\.0\.0:443/);
  assert.match(res.stdout, /--quic-remote 198\.51\.100\.10:443/);
  assert.match(res.stdout, /--quic-decoy 127\.0\.0\.1:8443/);
  assert.doesNotMatch(res.stdout, /--l35-protos esp/);

  const badProto = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--l35-protos", "gre,invalid",
    "--dry-run",
  ]);
  assert.equal(badProto.status, 2);

  const badAddr = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--tls-remote", "bad-addr",
    "--dry-run",
  ]);
  assert.equal(badAddr.status, 2);

  const scriptText = readFileSync(SCRIPT, "utf8");
  assert.match(scriptText, /l35_proto_num\(\)/);
  assert.match(scriptText, /--icmp-type echo-reply -j ACCEPT/);
  assert.match(scriptText, /L35_PROTOS=\$\{L35_ENV\}/);

  const sitRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--l35-protos", "sit",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(sitRes.status, 0, sitRes.stderr);
  assert.match(sitRes.stdout, /--mtu 1340/);

  // Reject malformed IPv6 socket addresses like [:::]:443.
  const badV6 = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--tls-listen", "[:::]:443",
    "--dry-run",
  ]);
  assert.equal(badV6.status, 2);
});

test("install-wypie-bridge fw helper emits decoy-aware, IPv6 ip6tables, sctp/udplite suppression, and symmetric prune rules", () => {
  const src = readFileSync(SCRIPT, "utf8");
  const fwMatch = /cat >"\$NEW_FW" <<'FWEOF'\n([\s\S]*?)\nFWEOF/.exec(src);
  assert.ok(fwMatch, "embedded fw.sh heredoc not found");

  const dir = mkdtempSync(join(tmpdir(), "wp-br-fw-"));
  try {
    const fwPath = join(dir, "fw.sh");
    writeFileSync(fwPath, fwMatch[1] + "\n", { mode: 0o755 });
    const mockBin = join(dir, "mock-bin");
    mkdirSync(mockBin, { recursive: true });
    const fwLog = join(dir, "fw.log");
    const mockTool = (name) =>
      `#!/bin/bash
printf '%s %s\\n' ${JSON.stringify(name)} "$*" >> ${JSON.stringify(fwLog)}
if [[ "$*" == *" -D "* ]]; then
  exit 1
fi
exit 0
`;
    writeFileSync(join(mockBin, "iptables"), mockTool("iptables"), { mode: 0o755 });
    writeFileSync(join(mockBin, "ip6tables"), mockTool("ip6tables"), { mode: 0o755 });

    const env = { ...process.env, PATH: `${mockBin}:${process.env.PATH}` };

    // 1. Decoy-active IPv4 TLS + decoy-inactive IPv4 QUIC + udplite + sctp.
    let res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "udplite,sctp", "443", "8443", "false",
        "1", "0", "v4", "v4", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    let log = readFileSync(fwLog, "utf8");
    // Decoy active on TLS 443 -> NO -s 198.51.100.10/32!
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.doesNotMatch(log, /-s 198\.51\.100\.10\/32 -p tcp --dport 443/);
    // Decoy inactive on QUIC 8443 -> source-scoped -s 198.51.100.10/32!
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\.51\.100\.10\/32 -p udp --dport 8443 -j ACCEPT/);
    // udplite port-unreachable DROP and sctp ABORT DROP both installed.
    assert.match(log, /iptables -w 5 -t filter -I OUTPUT 1 -o eth0 -d 198\.51\.100\.10\/32 -p icmp --icmp-type port-unreachable -j DROP/);
    assert.match(log, /iptables -w 5 -t filter -I OUTPUT 1 -o eth0 -d 198\.51\.100\.10\/32 -p sctp -m sctp --chunk-types any ABORT -j DROP/);

    // 2. Prune symmetry: turning off decoy on TLS 443 and dropping sctp/udplite deletes the exact old rules.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (17 args)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "udplite,sctp", "443", "8443", "false",
        "1", "0", "v4", "v4", "-",
        // new (17 args)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "443", "8443", "false",
        "0", "0", "v4", "v4", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D OUTPUT -o eth0 -d 198\.51\.100\.10\/32 -p icmp --icmp-type port-unreachable -j DROP/);
    assert.match(log, /iptables -w 5 -t filter -D OUTPUT -o eth0 -d 198\.51\.100\.10\/32 -p sctp -m sctp --chunk-types any ABORT -j DROP/);
    // Unchanged QUIC rule must NOT be pruned.
    assert.doesNotMatch(log, /--dport 8443/);

    // 3. IPv6 listener uses ip6tables (source-scoped when decoy=0 & peer_ipv6 known, unscoped when decoy=1).
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "443", "8443", "false",
        "1", "0", "v6", "v6", "2001:db8::2",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8::2\/128 -p udp --dport 8443 -j ACCEPT/);

    // 4. Fail fast when ip6tables is unavailable for IPv6 bind.
    const noV6Bin = join(dir, "no-v6-bin");
    mkdirSync(noV6Bin, { recursive: true });
    writeFileSync(join(noV6Bin, "iptables"), mockTool("iptables"), { mode: 0o755 });
    const bashBin = existsSync("/bin/bash") ? "/bin/bash" : "bash";
    const noV6Res = spawnSync(
      bashBin,
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "443", "0", "false",
        "1", "0", "v6", "v4", "-",
      ],
      { encoding: "utf8", env: { ...process.env, PATH: noV6Bin } },
    );
    assert.notEqual(noV6Res.status, 0);
    assert.match(noV6Res.stderr, /ip6tables/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge supports WyPie v2.1.0 flags, PMTU-1500 guard, and strict validation", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-synapse",
    "--enable-tcp2",
    "--tcp2-mode", "phantom",
    "--l35-protos", "esp,gre,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6",
    "--alt-tls-listen", "0.0.0.0:8443",
    "--alt-tls-remote", "198.51.100.10:8443",
    "--tls-decoy", "127.0.0.1:9443",
    "--tls-sni", "alt.example.com",
    "--tls-pq-client-hello",
    "--tls-stream-quantum-bytes", "262144",
    "--srtp-bind", "0.0.0.0:16384",
    "--srtp-remote", "198.51.100.10:16384",
    "--ssh-listen", "0.0.0.0:2222",
    "--ssh-remote", "198.51.100.10:2222",
    "--ssh-decoy", "127.0.0.1:22",
    "--cdn-ws-listen", "127.0.0.1:8080",
    "--cdn-ws-remote", "198.51.100.10:443",
    "--cdn-ws-host", "ws.example.com",
    "--cdn-ws-path", "/v2/ws",
    "--cdn-ws-tls",
    "--cdn-ws-spki-pin", "b".repeat(64),
    "--turn-bind", "0.0.0.0:3478",
    "--turn-relay", "203.0.113.50:3478",
    "--turn-channel", "20000",
    "--ipv6-anyip-prefix", "2001:db8:1::/48",
    "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--ipv6-anyip-zero-header",
    "--chiral-bipartite-af",
    "--pq-hybrid",
    "--adapt-probe-secs", "45",
    "--mirage-mode", "citadel",
    "--morph-profile", "quic",
    "--parasite-profile", "openssh-git",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /--tcp2-mode phantom/);
  assert.match(res.stdout, /--l35-protos gre,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6/);
  assert.match(res.stdout, /--alt-tls-listen 0\.0\.0\.0:8443/);
  assert.match(res.stdout, /--alt-tls-remote 198\.51\.100\.10:8443/);
  assert.match(res.stdout, /--tls-decoy 127\.0\.0\.1:9443/);
  assert.match(res.stdout, /--tls-sni alt\.example\.com/);
  assert.match(res.stdout, /--tls-pq-client-hello/);
  assert.match(res.stdout, /--tls-stream-quantum-bytes 262144/);
  assert.match(res.stdout, /--srtp-bind 0\.0\.0\.0:16384/);
  assert.match(res.stdout, /--srtp-remote 198\.51\.100\.10:16384/);
  assert.match(res.stdout, /--ssh-listen 0\.0\.0\.0:2222/);
  assert.match(res.stdout, /--ssh-remote 198\.51\.100\.10:2222/);
  assert.match(res.stdout, /--ssh-decoy 127\.0\.0\.1:22/);
  assert.match(res.stdout, /--cdn-ws-listen 127\.0\.0\.1:8080/);
  assert.match(res.stdout, /--cdn-ws-remote 198\.51\.100\.10:443/);
  assert.match(res.stdout, /--cdn-ws-host ws\.example\.com/);
  assert.match(res.stdout, /--cdn-ws-path \/v2\/ws/);
  assert.match(res.stdout, /--cdn-ws-tls/);
  assert.match(res.stdout, new RegExp(`--cdn-ws-spki-pin ${"b".repeat(64)}`));
  assert.match(res.stdout, /--turn-bind 0\.0\.0\.0:3478/);
  assert.match(res.stdout, /--turn-relay 203\.0\.113\.50:3478/);
  assert.match(res.stdout, /--turn-channel 20000/);
  assert.match(res.stdout, /--ipv6-anyip-prefix 2001:db8:1::\/48/);
  assert.match(res.stdout, /--ipv6-anyip-peer-prefix 2001:db8:2::\/64/);
  assert.match(res.stdout, /--ipv6-anyip-peer-addr 2001:db8:2::1/);
  assert.match(res.stdout, /--ipv6-anyip-zero-header/);
  assert.match(res.stdout, /--chiral-bipartite-af/);
  assert.match(res.stdout, /--pq-hybrid/);
  assert.match(res.stdout, /--adapt-probe-secs 45/);
  assert.match(res.stdout, /--mirage-mode citadel/);
  assert.match(res.stdout, /--morph-profile quic/);
  assert.match(res.stdout, /--parasite-profile openssh-git/);
  // hip (40B) + IPv6 AnyIP triggers PMTU-1500 guard -> --mtu 1340.
  assert.match(res.stdout, /--mtu 1340/);

  // PMTU guard: hip alone triggers --mtu 1340 (1472 - 40 - 57 = 1375 < 1380).
  const hipRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--l35-protos", "hip",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(hipRes.status, 0, hipRes.stderr);
  assert.match(hipRes.stdout, /--mtu 1340/);

  // PMTU guard: tcp2 + dccp (1448 - 12 - 57 = 1379 < 1380) triggers --mtu 1340.
  const tcp2DccpRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "dccp",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(tcp2DccpRes.status, 0, tcp2DccpRes.stderr);
  assert.match(tcp2DccpRes.stdout, /--mtu 1340/);

  // Regression #1: TCP2 + IPv6 carrier + dccp (without IPv6 AnyIP prefix) MUST still emit --mtu 1340.
  const tcp2V6DccpRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "dccp",
    "--tls-listen", "[::]:443",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(tcp2V6DccpRes.status, 0, tcp2V6DccpRes.stderr);
  assert.match(tcp2V6DccpRes.stdout, /--mtu 1340/);

  // Regression #2a: IPV6_ANYIP_PREFIX + IPV6_ANYIP_PEER_ADDR without peer prefix uses peer_addr/128.
  const anyipAddrOnlyRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--ipv6-anyip-prefix", "2001:db8:1::/64",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(anyipAddrOnlyRes.status, 0, anyipAddrOnlyRes.stderr);
  assert.match(anyipAddrOnlyRes.stdout, /peer_src=2001:db8:2::1\/128/);

  // Regression #2b: IPV6_ANYIP_PREFIX + IPV6_ANYIP_PEER_PREFIX + IPV6_ANYIP_PEER_ADDR prefers peer_prefix (not /128).
  const anyipBothRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--ipv6-anyip-prefix", "2001:db8:1::/48",
    "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(anyipBothRes.status, 0, anyipBothRes.stderr);
  assert.match(anyipBothRes.stdout, /peer_src=2001:db8:2::\/64/);
  assert.doesNotMatch(anyipBothRes.stdout, /peer_src=2001:db8:2::1\/128/);

  // Default values are omitted from EXTRA_ARGS (--tcp2-mode stateful, --adapt-probe-secs 30, etc.).
  const defaultsRes = run([
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--tcp2-mode", "stateful",
    "--adapt-probe-secs", "30",
    "--mirage-mode", "off",
    "--morph-profile", "auto",
    "--parasite-profile", "off",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(defaultsRes.status, 0, defaultsRes.stderr);
  assert.doesNotMatch(defaultsRes.stdout, /--tcp2-mode/);
  assert.doesNotMatch(defaultsRes.stdout, /--adapt-probe-secs/);
  assert.doesNotMatch(defaultsRes.stdout, /--mirage-mode/);
  assert.doesNotMatch(defaultsRes.stdout, /--morph-profile/);
  assert.doesNotMatch(defaultsRes.stdout, /--parasite-profile/);
  assert.doesNotMatch(defaultsRes.stdout, /--turn-channel/);

  // Reject --cdn-ws-insecure, mismatched cdn-ws-tls/spki-pin, bad ipv6 prefix, missing zero-header prefixes.
  const baseArgs = [
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--dry-run",
  ];
  assert.equal(run([...baseArgs, "--cdn-ws-insecure"]).status, 2);
  assert.equal(run([...baseArgs, "--cdn-ws-tls"]).status, 2);
  assert.equal(run([...baseArgs, "--cdn-ws-spki-pin", "b".repeat(64)]).status, 2);
  assert.equal(run([...baseArgs, "--ipv6-anyip-prefix", "2001:db8::/56"]).status, 2);
  assert.equal(run([...baseArgs, "--ipv6-anyip-prefix", "2001:db8::/64", "--ipv6-anyip-zero-header"]).status, 2);
  assert.equal(run([...baseArgs, "--turn-channel", "100"]).status, 2);
  assert.equal(run([...baseArgs, "--tls-stream-quantum-bytes", "1024"]).status, 2);
  assert.equal(run([...baseArgs, "--adapt-probe-secs", "4"]).status, 2);
  assert.equal(run([...baseArgs, "--tcp2-mode", "bogus"]).status, 2);
  assert.equal(run([...baseArgs, "--mirage-mode", "bogus"]).status, 2);
  assert.equal(run([...baseArgs, "--morph-profile", "bogus"]).status, 2);
  assert.equal(run([...baseArgs, "--parasite-profile", "bogus"]).status, 2);
});

test("bridge transport-apply.sh apply_wypie forwards WyPie v2.1.0 flags and rejects invalid v2.1 fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-br-v21-apply-"));
  try {
    const scriptsDir = join(dir, "bridge/scripts");
    const reqDir = join(dir, "spool/requests");
    const resDir = join(dir, "spool/results");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(reqDir, { recursive: true });
    mkdirSync(resDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-bridge.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "bridge-v21-applied-ok"
`,
      { mode: 0o755 },
    );

    const opId = "cccccccc-1111-4222-8333-444444444444";
    writeFileSync(
      join(reqDir, `${opId}.json`),
      JSON.stringify({
        operationId: opId,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        enableSynapse: true,
        enableTcp2: true,
        tcp2Mode: "half-chiral",
        l35Protos: ["esp", "ipcomp", "rohc", "wesp", "dccp", "ah", "etherip", "hip", "shim6"],
        altTlsListen: "0.0.0.0:8443",
        tlsDecoy: "127.0.0.1:9443",
        tlsSni: "alt.example.com",
        tlsPqClientHello: true,
        tlsStreamQuantumBytes: 131072,
        srtpBind: "0.0.0.0:16384",
        sshListen: "0.0.0.0:2222",
        sshDecoy: "127.0.0.1:22",
        cdnWsListen: "127.0.0.1:8080",
        cdnWsRemote: "198.51.100.10:443",
        cdnWsHost: "ws.example.com",
        cdnWsPath: "/v2/ws",
        cdnWsTls: true,
        cdnWsSpkiPin: "c".repeat(64),
        turnBind: "0.0.0.0:3478",
        turnRelay: "203.0.113.50:3478",
        turnChannel: 20000,
        ipv6AnyipPrefix: "2001:db8:1::/48",
        ipv6AnyipPeerPrefix: "2001:db8:2::/64",
        ipv6AnyipPeerAddr: "2001:db8:2::1",
        ipv6AnyipZeroHeader: true,
        chiralBipartiteAf: true,
        pqHybrid: true,
        adaptProbeSecs: 45,
        mirageMode: "full",
        morphProfile: "dns-edns0",
        parasiteProfile: "dot-853",
      }),
    );

    const res = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
        BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
        BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
        WYPIE_ETC_DIR: join(dir, "etc"),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const resultJson = readFileSync(join(resDir, `${opId}.json`), "utf8");
    assert.match(resultJson, /"ok":true/);
    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--tcp2-mode half-chiral/);
    assert.match(captured, /--alt-tls-listen 0\.0\.0\.0:8443/);
    assert.match(captured, /--tls-decoy 127\.0\.0\.1:9443/);
    assert.match(captured, /--tls-sni alt\.example\.com/);
    assert.match(captured, /--tls-pq-client-hello/);
    assert.match(captured, /--tls-stream-quantum-bytes 131072/);
    assert.match(captured, /--srtp-bind 0\.0\.0\.0:16384/);
    assert.match(captured, /--ssh-listen 0\.0\.0\.0:2222/);
    assert.match(captured, /--ssh-decoy 127\.0\.0\.1:22/);
    assert.match(captured, /--cdn-ws-listen 127\.0\.0\.1:8080/);
    assert.match(captured, /--cdn-ws-tls/);
    assert.match(captured, new RegExp(`--cdn-ws-spki-pin ${"c".repeat(64)}`));
    assert.match(captured, /--turn-bind 0\.0\.0\.0:3478/);
    assert.match(captured, /--turn-relay 203\.0\.113\.50:3478/);
    assert.match(captured, /--turn-channel 20000/);
    assert.match(captured, /--ipv6-anyip-prefix 2001:db8:1::\/48/);
    assert.match(captured, /--ipv6-anyip-peer-prefix 2001:db8:2::\/64/);
    assert.match(captured, /--ipv6-anyip-peer-addr 2001:db8:2::1/);
    assert.match(captured, /--ipv6-anyip-zero-header/);
    assert.match(captured, /--chiral-bipartite-af/);
    assert.match(captured, /--pq-hybrid/);
    assert.match(captured, /--adapt-probe-secs 45/);
    assert.match(captured, /--mirage-mode full/);
    assert.match(captured, /--morph-profile dns-edns0/);
    assert.match(captured, /--parasite-profile dot-853/);

    // Invalid cdnWsTls without pin fails cleanly in transport-apply.sh.
    const badOpId = "dddddddd-1111-4222-8333-444444444444";
    writeFileSync(
      join(reqDir, `${badOpId}.json`),
      JSON.stringify({
        operationId: badOpId,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        cdnWsTls: true,
      }),
    );
    const badRes = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
        BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
        BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
        WYPIE_ETC_DIR: join(dir, "etc"),
      },
    });
    assert.equal(badRes.status, 0, badRes.stderr);
    const badResultJson = readFileSync(join(resDir, `${badOpId}.json`), "utf8");
    assert.match(badResultJson, /"ok":false/);
    assert.match(badResultJson, /cdnWsTls requires cdnWsSpkiPin/);

    // Duplicate l35Protos fails cleanly in transport-apply.sh.
    const dupOpId = "eeeeeeee-1111-4222-8333-444444444444";
    writeFileSync(
      join(reqDir, `${dupOpId}.json`),
      JSON.stringify({
        operationId: dupOpId,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        l35Protos: ["gre", "gre"],
      }),
    );
    const dupRes = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
        BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
        BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
        WYPIE_ETC_DIR: join(dir, "etc"),
      },
    });
    assert.equal(dupRes.status, 0, dupRes.stderr);
    const dupResultJson = readFileSync(join(resDir, `${dupOpId}.json`), "utf8");
    assert.match(dupResultJson, /"ok":false/);
    assert.match(dupResultJson, /invalid l35Protos/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-bridge fw helper emits v2.1 rules (alt-tls, ssh, srtp, cdn-ws loopback skip, turn, ipv6 anyip, 15 L3.5) and backward-compatible prune", () => {
  const src = readFileSync(SCRIPT, "utf8");
  const fwMatch = /cat >"\$NEW_FW" <<'FWEOF'\n([\s\S]*?)\nFWEOF/.exec(src);
  assert.ok(fwMatch, "embedded fw.sh heredoc not found");

  const dir = mkdtempSync(join(tmpdir(), "wp-br-fw-v21-"));
  try {
    const fwPath = join(dir, "fw.sh");
    writeFileSync(fwPath, fwMatch[1] + "\n", { mode: 0o755 });
    const mockBin = join(dir, "mock-bin");
    mkdirSync(mockBin, { recursive: true });
    const fwLog = join(dir, "fw.log");
    const mockTool = (name) =>
      `#!/bin/bash
printf '%s %s\\n' ${JSON.stringify(name)} "$*" >> ${JSON.stringify(fwLog)}
if [[ "$*" == *" -D "* ]]; then
  exit 1
fi
exit 0
`;
    writeFileSync(join(mockBin, "iptables"), mockTool("iptables"), { mode: 0o755 });
    writeFileSync(join(mockBin, "ip6tables"), mockTool("ip6tables"), { mode: 0o755 });

    const env = { ...process.env, PATH: `${mockBin}:${process.env.PATH}` };

    // 1. All v2.1 rules with 30 args: alt-tls (decoy=1), ssh (decoy=0), srtp, cdn-ws (WAN 8080), turn (relay IP), IPv6 AnyIP + ESP + L3.5 (mix of IPv6-verified and IPv4-only protos).
    let res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        // 1..17
        "198.51.100.10", "eth0", "true", "false", "41100", "41131",
        "forward", "0", "ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6", "0", "0", "false",
        "1", "0", "v4", "v4", "2001:db8::2",
        // 18..30
        "8443", "v4", "2222", "v4", "0", "16384", "v4",
        "8080", "v4", "3478", "v4", "203.0.113.50", "2001:db8:2::/64",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    let log = readFileSync(fwLog, "utf8");
    // All 8 new v2.1 L3.5 protos on IPv4: 108, 142, 141, 33, 51, 97, 139, 140.
    for (const num of [108, 142, 141, 33, 51, 97, 139, 140]) {
      assert.match(log, new RegExp(`iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\\.51\\.100\\.10/32 -p ${num} -j ACCEPT`));
    }
    // alt_tls with tls_decoy_active=1 -> unscoped TCP 8443.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 8443 -j ACCEPT/);
    assert.doesNotMatch(log, /-s 198\.51\.100\.10\/32 -p tcp --dport 8443/);
    // ssh with ssh_decoy_active=0 -> source-scoped TCP 2222.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\.51\.100\.10\/32 -p tcp --dport 2222 -j ACCEPT/);
    // srtp -> peer-scoped UDP 16384.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\.51\.100\.10\/32 -p udp --dport 16384 -j ACCEPT/);
    // cdn-ws WAN -> unscoped TCP 8080.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 8080 -j ACCEPT/);
    // turn -> UDP 3478 scoped to turn_relay_ip (203.0.113.50/32).
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\.0\.113\.50\/32 -p udp --dport 3478 -j ACCEPT/);
    // IPv6 AnyIP -> ip6tables UDP, ESP (50), and IPv6-verified L3.5 (ipcomp:108, rohc:142, hip:139, shim6:140), NOT wesp/dccp/ah/etherip.
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p 50 -j ACCEPT/);
    for (const num of [108, 142, 139, 140]) {
      assert.match(log, new RegExp(`ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::/64 -p ${num} -j ACCEPT`));
    }
    for (const num of [141, 33, 51, 97]) {
      assert.doesNotMatch(log, new RegExp(`ip6tables .* -p ${num} `));
    }

    // 2. Loopback cdn-ws-listen skips WAN rule (CDN_WS_PORT=0) and SSH decoy active removes -s scope.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "2222", "v4", "1", "0", "v4",
        "0", "v4", "3478", "v4", "-", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 2222 -j ACCEPT/);
    assert.doesNotMatch(log, /--dport 8080/);
    // turn_relay_ip="-" falls back to node_ip/32.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\.51\.100\.10\/32 -p udp --dport 3478 -j ACCEPT/);

    // 3. Verify install-wypie-bridge sets CDN_WS_PORT=0 for loopback 127.0.0.1 and ::1 (no ip6tables needed for [::1]:8080).
    assert.match(src, /127\.\*\)/);
    assert.match(src, /::1\|0:0:0:0:0:0:0:1\)/);

    // 4. Prune with 60 args (2 * 30): disabling v2.1 carriers deletes exact old v2.1 rules.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (30 args)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "1", "0", "v4", "v4", "-",
        "8443", "v4", "2222", "v4", "0", "16384", "v4",
        "8080", "v4", "3478", "v4", "203.0.113.50", "2001:db8:2::1/128",
        // new (30 args: all v2.1 disabled)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "0", "v4", "-", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 8443 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -s 198\.51\.100\.10\/32 -p tcp --dport 2222 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -s 198\.51\.100\.10\/32 -p udp --dport 16384 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 8080 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -s 203\.0\.113\.50\/32 -p udp --dport 3478 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -D INPUT -i eth0 -s 2001:db8:2::1\/128 -p udp -j ACCEPT/);

    // 5. Regression #2: end-to-end check that computed peer_src from install-wypie-bridge drives exact ip6tables -s rule.
    const addrOnlyPlan = run([
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.10",
      "--remote-port", "41004",
      "--transport-port", "15104",
      "--ipv6-anyip-prefix", "2001:db8:1::/64",
      "--ipv6-anyip-peer-addr", "2001:db8:2::1",
      "--wan-if", "eth0",
      "--dry-run",
    ]);
    assert.equal(addrOnlyPlan.status, 0, addrOnlyPlan.stderr);
    const addrSrc = /peer_src=(\S+)/.exec(addrOnlyPlan.stdout)?.[1];
    assert.equal(addrSrc, "2001:db8:2::1/128");
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "0", "v4", "-", addrSrc,
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::1\/128 -p udp -j ACCEPT/);

    const bothPlan = run([
      "--route-id", ROUTE_ID,
      "--node-ip", "198.51.100.10",
      "--remote-port", "41004",
      "--transport-port", "15104",
      "--ipv6-anyip-prefix", "2001:db8:1::/48",
      "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
      "--ipv6-anyip-peer-addr", "2001:db8:2::1",
      "--wan-if", "eth0",
      "--dry-run",
    ]);
    assert.equal(bothPlan.status, 0, bothPlan.stderr);
    const prefixSrc = /peer_src=(\S+)/.exec(bothPlan.stdout)?.[1];
    assert.equal(prefixSrc, "2001:db8:2::/64");
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "0", "v4", "-", prefixSrc,
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp -j ACCEPT/);
    assert.doesNotMatch(log, /2001:db8:2::1\/128/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("review fixes #6 and #4: strict 32-byte SPKI pin, listener firewall scoping flags, and IPv6 CIDR safety", () => {
  const baseArgs = [
    "--route-id", ROUTE_ID,
    "--node-ip", "198.51.100.10",
    "--remote-port", "41004",
    "--transport-port", "15104",
    "--wan-if", "eth0",
    "--dry-run",
  ];

  // Finding #6: SPKI pin exact 32-byte SHA-256 digest in install-wypie-bridge.sh.
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(43)]).status, 0);
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(43) + "="]).status, 0);
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "b".repeat(64)]).status, 0);
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(44) + "=="]).status, 2);
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(44)]).status, 2);
  assert.equal(run([...baseArgs, "--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(43) + "=="]).status, 2);

  // Finding #4: Invalid --firewall-peer-ipv6 and --firewall-turn-relay-ip are rejected.
  assert.equal(run([...baseArgs, "--firewall-peer-ipv6", "198.51.100.10"]).status, 2);
  assert.equal(run([...baseArgs, "--firewall-peer-ipv6", "2001:db8:9::/64"]).status, 2);
  assert.equal(run([...baseArgs, "--firewall-peer-ipv6", "[2001:db8:9::1]:5000"]).status, 2);
  assert.equal(run([...baseArgs, "--firewall-turn-relay-ip", "203.0.113.50:3478"]).status, 2);
  assert.equal(run([...baseArgs, "--firewall-turn-relay-ip", "2001:db8:50::/64"]).status, 2);
  assert.equal(run([...baseArgs, "--firewall-turn-relay-ip", "not-an-ip"]).status, 2);

  const src = readFileSync(SCRIPT, "utf8");
  const fwMatch = /cat >"\$NEW_FW" <<'FWEOF'\n([\s\S]*?)\nFWEOF/.exec(src);
  assert.ok(fwMatch, "embedded fw.sh heredoc not found");

  const dir = mkdtempSync(join(tmpdir(), "wp-br-fw-fix46-"));
  try {
    const fwPath = join(dir, "fw.sh");
    writeFileSync(fwPath, fwMatch[1] + "\n", { mode: 0o755 });
    const mockBin = join(dir, "mock-bin");
    mkdirSync(mockBin, { recursive: true });
    const fwLog = join(dir, "fw.log");
    const mockTool = (name) =>
      `#!/bin/bash
printf '%s %s\\n' ${JSON.stringify(name)} "$*" >> ${JSON.stringify(fwLog)}
if [[ "$*" == *" -D "* ]]; then
  exit 1
fi
exit 0
`;
    writeFileSync(join(mockBin, "iptables"), mockTool("iptables"), { mode: 0o755 });
    writeFileSync(join(mockBin, "ip6tables"), mockTool("ip6tables"), { mode: 0o755 });
    const fwEnv = { ...process.env, PATH: `${mockBin}:${process.env.PATH}` };

    // 1. Listener --turn-bind (IPv4) + --firewall-turn-relay-ip (IPv4): scoped to relay IPv4/32, never in EXTRA_ARGS.
    const turnV4Plan = run([
      ...baseArgs,
      "--turn-bind", "0.0.0.0:3478",
      "--firewall-turn-relay-ip", "203.0.113.50",
    ]);
    assert.equal(turnV4Plan.status, 0, turnV4Plan.stderr);
    assert.match(turnV4Plan.stdout, /turn_relay_ip=203\.0\.113\.50/);
    assert.doesNotMatch(turnV4Plan.stdout, /--firewall-turn-relay-ip/);
    const turnV4Relay = /turn_relay_ip=(\S+)/.exec(turnV4Plan.stdout)?.[1];
    assert.equal(turnV4Relay, "203.0.113.50");

    writeFileSync(fwLog, "");
    let res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "3478", "v4", turnV4Relay, "-",
      ],
      { encoding: "utf8", env: fwEnv },
    );
    assert.equal(res.status, 0, res.stderr);
    let log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\.0\.113\.50\/32 -p udp --dport 3478 -j ACCEPT/);

    // 2. Listener --turn-bind (IPv6) + --firewall-turn-relay-ip (IPv6): scoped to relay IPv6/128, never in EXTRA_ARGS.
    const turnV6Plan = run([
      ...baseArgs,
      "--turn-bind", "[::]:3478",
      "--firewall-turn-relay-ip", "2001:db8:50::1",
    ]);
    assert.equal(turnV6Plan.status, 0, turnV6Plan.stderr);
    assert.match(turnV6Plan.stdout, /turn_relay_ip=2001:db8:50::1/);
    assert.doesNotMatch(turnV6Plan.stdout, /--firewall-turn-relay-ip/);
    const turnV6Relay = /turn_relay_ip=(\S+)/.exec(turnV6Plan.stdout)?.[1];
    assert.equal(turnV6Relay, "2001:db8:50::1");

    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "3478", "v6", turnV6Relay, "-",
      ],
      { encoding: "utf8", env: fwEnv },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:50::1\/128 -p udp --dport 3478 -j ACCEPT/);

    // 3. Listener --srtp-bind [::]:5000 + --firewall-peer-ipv6: scoped to /128, never in EXTRA_ARGS.
    const srtpPlan = run([
      ...baseArgs,
      "--srtp-bind", "[::]:5000",
      "--firewall-peer-ipv6", "2001:db8:9::1",
    ]);
    assert.equal(srtpPlan.status, 0, srtpPlan.stderr);
    assert.match(srtpPlan.stdout, /peer_ipv6=2001:db8:9::1/);
    assert.doesNotMatch(srtpPlan.stdout, /--firewall-peer-ipv6/);
    const srtpPeerV6 = /peer_ipv6=(\S+)/.exec(srtpPlan.stdout)?.[1];
    assert.equal(srtpPeerV6, "2001:db8:9::1");

    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", srtpPeerV6,
        "0", "v4", "0", "v4", "0", "5000", "v6",
        "0", "v4", "0", "v4", "-", "-",
      ],
      { encoding: "utf8", env: fwEnv },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:9::1\/128 -p udp --dport 5000 -j ACCEPT/);

    // 4. Listener + --ipv6-anyip-peer-prefix (no remote/addr/firewallPeerIpv6): scoped to /64 WITHOUT /128!
    const prefixPlan = run([
      ...baseArgs,
      "--srtp-bind", "[::]:5000",
      "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    ]);
    assert.equal(prefixPlan.status, 0, prefixPlan.stderr);
    const prefixPeerV6 = /peer_ipv6=(\S+)/.exec(prefixPlan.stdout)?.[1];
    assert.equal(prefixPeerV6, "2001:db8:2::/64");

    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "443", "8443", "false",
        "0", "0", "v6", "v6", prefixPeerV6,
        "9443", "v6", "2222", "v6", "0", "5000", "v6",
        "0", "v4", "3478", "v6", "-", "2001:db8:2::/64",
      ],
      { encoding: "utf8", env: fwEnv },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 8443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 9443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 2222 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 5000 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 3478 -j ACCEPT/);
    assert.doesNotMatch(log, /\/64\/128/);

    // Prune with 60 args still cleanly deletes the /64-scoped rule.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (30 args)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", prefixPeerV6,
        "0", "v4", "0", "v4", "0", "5000", "v6",
        "0", "v4", "0", "v4", "-", "-",
        // new (30 args)
        "198.51.100.10", "eth0", "false", "false", "41100", "41131",
        "forward", "0", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4",
        "0", "v4", "0", "v4", "-", "-",
      ],
      { encoding: "utf8", env: fwEnv },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -D INPUT -i eth0 -s 2001:db8:2::\/64 -p udp --dport 5000 -j ACCEPT/);
    assert.doesNotMatch(log, /\/64\/128/);

    // 5. transport-apply.sh forwards firewallPeerIpv6 & firewallTurnRelayIp, accepts 43-char SPKI pins, and rejects invalid values.
    const scriptsDir = join(dir, "bridge/scripts");
    const reqDir = join(dir, "spool/requests");
    const resDir = join(dir, "spool/results");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(reqDir, { recursive: true });
    mkdirSync(resDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-bridge.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "bridge-applied-ok"
`,
      { mode: 0o755 },
    );

    const applyEnv = {
      ...process.env,
      AMNEZIA_BRIDGE_DIR: join(dir, "bridge"),
      BRIDGE_TRANSPORT_SPOOL_DIR: join(dir, "spool"),
      BRIDGE_TRANSPORT_LOCK_DIR: lockDir,
      WYPIE_ETC_DIR: join(dir, "etc"),
    };

    const runApply = (opId, payload) => {
      writeFileSync(join(reqDir, `${opId}.json`), JSON.stringify({ operationId: opId, action: "apply_wypie", routeId: ROUTE_ID, remotePort: 41004, nodeIp: "198.51.100.10", transportPort: 15104, psk: "a".repeat(64), ...payload }));
      const r = spawnSync("bash", [TRANSPORT_APPLY], { encoding: "utf8", env: applyEnv });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(readFileSync(join(resDir, `${opId}.json`), "utf8"));
    };

    // Valid forwarding with IPv4 turn relay + IPv6 peer + 43-char unpadded SPKI pin.
    const ok1 = runApply("11111111-aaaa-4bbb-8ccc-000000000001", {
      srtpBind: "[::]:5000",
      turnBind: "0.0.0.0:3478",
      cdnWsTls: true,
      cdnWsSpkiPin: "A".repeat(43),
      firewallPeerIpv6: "2001:db8:9::1",
      firewallTurnRelayIp: "203.0.113.50",
    });
    assert.equal(ok1.ok, true, ok1.message);
    let captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--firewall-peer-ipv6 2001:db8:9::1/);
    assert.match(captured, /--firewall-turn-relay-ip 203\.0\.113\.50/);

    // Valid forwarding with IPv6 turn relay + 43-char '=' padded SPKI pin.
    const ok2 = runApply("11111111-aaaa-4bbb-8ccc-000000000002", {
      turnBind: "[::]:3478",
      cdnWsTls: true,
      cdnWsSpkiPin: "A".repeat(43) + "=",
      firewallTurnRelayIp: "2001:db8:50::1",
    });
    assert.equal(ok2.ok, true, ok2.message);
    captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--firewall-turn-relay-ip 2001:db8:50::1/);

    // Reject 33-byte base64 SPKI pin (44 chars + '==').
    const badPin = runApply("11111111-aaaa-4bbb-8ccc-000000000003", {
      cdnWsTls: true,
      cdnWsSpkiPin: "A".repeat(44) + "==",
    });
    assert.equal(badPin.ok, false);
    assert.match(badPin.message, /invalid cdnWsSpkiPin/);

    // Reject invalid firewallPeerIpv6 (IPv4 and CIDR).
    const badPeerV4 = runApply("11111111-aaaa-4bbb-8ccc-000000000004", {
      firewallPeerIpv6: "198.51.100.10",
    });
    assert.equal(badPeerV4.ok, false);
    assert.match(badPeerV4.message, /invalid firewallPeerIpv6/);

    const badPeerCidr = runApply("11111111-aaaa-4bbb-8ccc-000000000005", {
      firewallPeerIpv6: "2001:db8:9::/64",
    });
    assert.equal(badPeerCidr.ok, false);
    assert.match(badPeerCidr.message, /invalid firewallPeerIpv6/);

    // Reject invalid firewallTurnRelayIp (socket addr with port and CIDR).
    const badRelayPort = runApply("11111111-aaaa-4bbb-8ccc-000000000006", {
      firewallTurnRelayIp: "203.0.113.50:3478",
    });
    assert.equal(badRelayPort.ok, false);
    assert.match(badRelayPort.message, /invalid firewallTurnRelayIp/);

    const badRelayCidr = runApply("11111111-aaaa-4bbb-8ccc-000000000007", {
      firewallTurnRelayIp: "2001:db8:50::/64",
    });
    assert.equal(badRelayCidr.ok, false);
    assert.match(badRelayCidr.message, /invalid firewallTurnRelayIp/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
