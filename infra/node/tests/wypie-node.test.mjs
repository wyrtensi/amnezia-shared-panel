import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/install-wypie-node.sh", import.meta.url));
const TRANSPORT_APPLY = fileURLToPath(new URL("../scripts/transport-apply.sh", import.meta.url));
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

test("install-wypie-node propagates --bind-ip into dry-run, ENV_FILE, and shared systemd unit template", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--bind-ip", "198.51.100.55",
    "--transport-port", "15104",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /listen_udp\s+=\s+198\.51\.100\.55:15104/);

  // Verify shared template references ${BIND_IP} from EnvironmentFile rather than baking a single IP.
  const src = readFileSync(SCRIPT, "utf8");
  assert.match(src, /--bind \\\$\{BIND_IP\}:\\\$\{TRANSPORT_PORT\}/);
  assert.match(src, /^BIND_IP=\$\{BIND_IP\}$/m);
  assert.match(src, /active on \$\{BIND_IP\}:\$\{TRANSPORT_PORT\}\/udp/);
});

test("install-wypie-node supports --download-url + --download-token-file + --sha256 and rejects http/missing sha", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-dlurl-"));
  try {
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

    const srcDir = join(dir, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, "wypie"), "#!/usr/bin/env bash\necho wypie-node\n", { mode: 0o755 });
    const tarball = join(dir, "wypie.tar.gz");
    const tarRes = spawnSync("tar", ["-czf", tarball, "-C", srcDir, "wypie"], { encoding: "utf8" });
    assert.equal(tarRes.status, 0, tarRes.stderr);
    const sha = createHash("sha256").update(readFileSync(tarball)).digest("hex");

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
    const secretToken = "1.eyJ0YWciOiJ2MS4wLjEifQ.node_hmac_token_value";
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
    assert.match(readFileSync(curlLog, "utf8"), new RegExp(`Authorization: Bearer ${secretToken}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("node transport-apply.sh forwards WyPie download grant via 0600 temp file, deletes it, and never logs token", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-apply-"));
  try {
    const scriptsDir = join(dir, "node/scripts");
    const spoolDir = join(dir, "spool");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(spoolDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    const tokPathFile = join(dir, "tokpath.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-node.sh"),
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
echo "node-staged-ok"
`,
      { mode: 0o755 },
    );

    const secretToken = "1.eyJ0YWciOiJ2MS4wLjEifQ.super_secret_node_tok";
    writeFileSync(
      join(spoolDir, "request.json"),
      JSON.stringify({
        id: "op-node-dl-1",
        action: "download_wypie",
        routeId: ROUTE_ID,
        version: "v1.0.1",
        downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
        downloadToken: secretToken,
        sha256Amd64: "a".repeat(64),
        sha256Arm64: "b".repeat(64),
      }),
    );

    const res = spawnSync("bash", [TRANSPORT_APPLY], {
      encoding: "utf8",
      env: {
        ...process.env,
        AMNEZIA_NODE_DIR: join(dir, "node"),
        NODE_TRANSPORT_SPOOL_DIR: spoolDir,
        NODE_TRANSPORT_STAGING_DIR: dir,
        NODE_TRANSPORT_LOCK_DIR: lockDir,
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const resultJson = readFileSync(join(spoolDir, "result.json"), "utf8");
    const applyLog = readFileSync(join(spoolDir, "apply.log"), "utf8");
    assert.match(resultJson, /"ok":true/);
    // Token must never appear in apply.log, result.json, stdout, or stderr.
    assert.doesNotMatch(applyLog, new RegExp(secretToken));
    assert.doesNotMatch(resultJson, new RegExp(secretToken));
    assert.doesNotMatch(res.stdout, new RegExp(secretToken));
    assert.doesNotMatch(res.stderr, new RegExp(secretToken));

    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--download-url https:\/\/direct\.example\.test\/api\/wypie\/artifacts\/v1\.0\.1\/(amd64|arm64)/);
    assert.match(captured, new RegExp(secretToken));

    const tokPath = readFileSync(tokPathFile, "utf8").trim();
    assert.ok(tokPath.length > 0);
    assert.equal(existsSync(tokPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("node transport-apply.sh stage_wypie passes --bind-ip only when nodePrimaryIp is locally assigned", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-bindip-"));
  try {
    const scriptsDir = join(dir, "node/scripts");
    const spoolDir = join(dir, "spool");
    const lockDir = join(dir, "lock");
    const mockBin = join(dir, "mock-bin");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(spoolDir, { recursive: true });
    mkdirSync(mockBin, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-node.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "node-staged-ok"
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(mockBin, "ip"),
      `#!/usr/bin/env bash
echo "    inet 198.51.100.55/24 scope global eth0"
`,
      { mode: 0o755 },
    );

    const runStage = (nodePrimaryIp, id) => {
      rmSync(lockDir, { recursive: true, force: true });
      rmSync(join(spoolDir, "result.json"), { force: true });
      writeFileSync(
        join(spoolDir, "request.json"),
        JSON.stringify({
          id,
          action: "stage_wypie",
          routeId: ROUTE_ID,
          bridgeIp: "203.0.113.10",
          nodePrimaryIp,
          remotePort: 41004,
          transportPort: 15104,
          psk: "a".repeat(64),
        }),
      );
      const res = spawnSync("bash", [TRANSPORT_APPLY], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${mockBin}:${process.env.PATH}`,
          AMNEZIA_NODE_DIR: join(dir, "node"),
          NODE_TRANSPORT_SPOOL_DIR: spoolDir,
          NODE_TRANSPORT_STAGING_DIR: dir,
          NODE_TRANSPORT_LOCK_DIR: lockDir,
          WYPIE_ETC_DIR: join(dir, "etc"),
        },
      });
      assert.equal(res.status, 0, res.stderr);
      return readFileSync(captureFile, "utf8");
    };

    const localArgs = runStage("198.51.100.55", "op-bind-local");
    assert.match(localArgs, /--bind-ip 198\.51\.100\.55(\s|$)/);

    const natArgs = runStage("198.51.100.99", "op-bind-nat");
    assert.doesNotMatch(natArgs, /--bind-ip/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-node supports bidirectional reverse/auto flags, preserves --bind-ip, and gates inbound rule in reverse mode", () => {
  const rev = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--bind-ip", "198.51.100.55",
    "--transport-port", "15104",
    "--connect-mode", "reverse",
    "--reverse-port", "15204",
    "--dry-run",
  ]);
  assert.equal(rev.status, 0, rev.stderr);
  assert.match(rev.stdout, /listen_udp\s+=\s+198\.51\.100\.55:15104/);
  assert.match(rev.stdout, /connect_mode\s+=\s+reverse/);
  assert.match(rev.stdout, /reverse_peer\s+=\s+203\.0\.113\.10:15204/);
  assert.match(rev.stdout, /--connect-mode reverse --peer 1:bridge=203\.0\.113\.10:15204/);

  const auto = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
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
  assert.match(auto.stdout, /--connect-mode auto --peer 1:bridge=203\.0\.113\.10:15205/);
  assert.match(auto.stdout, /--preferred-direction reverse/);
  assert.match(auto.stdout, /--auto-failover-delay-secs 25/);
  assert.match(auto.stdout, /--auto-failback-probe-secs 240/);
  assert.match(auto.stdout, /--no-auto-failback/);

  assert.notEqual(
    run([
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.10",
      "--transport-port", "15104",
      "--connect-mode", "bogus",
      "--dry-run",
    ]).status,
    0,
  );

  const src = readFileSync(SCRIPT, "utf8");
  assert.match(src, /if \[ "\$connect_mode" != "reverse" \]; then/);
  assert.match(
    src,
    /filter INPUT -i \$\{wan_if\} -s \$\{bridge_ip\}\/32 -p udp --dport \$\{transport_port\} -j ACCEPT/,
  );
});

test("node transport-apply.sh stage_wypie forwards bidirectional flags alongside --bind-ip", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-bidir-"));
  try {
    const scriptsDir = join(dir, "node/scripts");
    const spoolDir = join(dir, "spool");
    const lockDir = join(dir, "lock");
    const mockBin = join(dir, "mock-bin");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(spoolDir, { recursive: true });
    mkdirSync(mockBin, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-node.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "node-staged-ok"
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(mockBin, "ip"),
      `#!/usr/bin/env bash
echo "    inet 198.51.100.55/24 scope global eth0"
`,
      { mode: 0o755 },
    );

    writeFileSync(
      join(spoolDir, "request.json"),
      JSON.stringify({
        id: "op-node-bidir",
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "203.0.113.10",
        nodePrimaryIp: "198.51.100.55",
        remotePort: 41004,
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
        PATH: `${mockBin}:${process.env.PATH}`,
        AMNEZIA_NODE_DIR: join(dir, "node"),
        NODE_TRANSPORT_SPOOL_DIR: spoolDir,
        NODE_TRANSPORT_STAGING_DIR: dir,
        NODE_TRANSPORT_LOCK_DIR: lockDir,
        WYPIE_ETC_DIR: join(dir, "etc"),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--bind-ip 198\.51\.100\.55(\s|$)/);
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

test("install-wypie-node resolves multi-IP WAN_IF via route-get-from and addr-show fallback when --bind-ip is set", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-wanif-"));
  try {
    const mockBin1 = join(dir, "bin1");
    const mockBin2 = join(dir, "bin2");
    mkdirSync(mockBin1, { recursive: true });
    mkdirSync(mockBin2, { recursive: true });

    writeFileSync(
      join(mockBin1, "ip"),
      `#!/usr/bin/env bash
if [ "$1" = "-4" ] && [ "$2" = "route" ] && [ "$3" = "get" ] && [ "$5" = "from" ] && [ "$6" = "198.51.100.55" ]; then
  echo "203.0.113.10 from 198.51.100.55 via 198.51.100.1 dev eth1 src 198.51.100.55"
  exit 0
fi
echo "203.0.113.10 via 192.0.2.1 dev eth0 src 192.0.2.10"
`,
      { mode: 0o755 },
    );

    writeFileSync(
      join(mockBin2, "ip"),
      `#!/usr/bin/env bash
if [ "$1" = "-4" ] && [ "$2" = "route" ] && [ "$3" = "get" ] && [ "$5" = "from" ]; then
  exit 1
fi
if [ "$1" = "-4" ] && [ "$2" = "-o" ] && [ "$3" = "addr" ] && [ "$4" = "show" ] && [ "$5" = "to" ] && [ "$6" = "198.51.100.55/32" ]; then
  echo "3: eth2    inet 198.51.100.55/24 scope global eth2"
  exit 0
fi
echo "203.0.113.10 via 192.0.2.1 dev eth0 src 192.0.2.10"
`,
      { mode: 0o755 },
    );

    const args = [
      SCRIPT,
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.10",
      "--bind-ip", "198.51.100.55",
      "--transport-port", "15104",
      "--dry-run",
    ];

    const res1 = spawnSync("bash", args, {
      encoding: "utf8",
      env: { ...process.env, PATH: `${mockBin1}:${process.env.PATH}` },
    });
    assert.equal(res1.status, 0, res1.stderr);
    assert.match(res1.stdout, /wan_if\s+=\s+eth1/);

    const res2 = spawnSync("bash", args, {
      encoding: "utf8",
      env: { ...process.env, PATH: `${mockBin2}:${process.env.PATH}` },
    });
    assert.equal(res2.status, 0, res2.stderr);
    assert.match(res2.stdout, /wan_if\s+=\s+eth2/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-node supports v1.4+ Synapse, L3.5 (esp->enable-esp), ICMP, STUN, and :443 flags", () => {
  const res = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-synapse",
    "--l35-protos", "esp,gre,ipip,sctp",
    "--enable-icmp-reply",
    "--enable-stun-morph",
    "--tls-listen", "0.0.0.0:443",
    "--tls-decoy", "127.0.0.1:8443",
    "--tls-sni", "cdn.example.com",
    "--quic-bind", "0.0.0.0:443",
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
  assert.match(res.stdout, /--tls-decoy 127\.0\.0\.1:8443/);
  assert.match(res.stdout, /--tls-sni cdn\.example\.com/);
  assert.match(res.stdout, /--quic-bind 0\.0\.0\.0:443/);
  assert.match(res.stdout, /--quic-decoy 127\.0\.0\.1:8443/);
  assert.doesNotMatch(res.stdout, /--l35-protos esp/);

  const badProto = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--l35-protos", "gre,invalid",
    "--dry-run",
  ]);
  assert.equal(badProto.status, 2);

  const badSni = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--tls-sni", "bad host!",
    "--dry-run",
  ]);
  assert.equal(badSni.status, 2);

  const scriptText = readFileSync(SCRIPT, "utf8");
  assert.match(scriptText, /l35_proto_num\(\)/);
  assert.match(scriptText, /--icmp-type echo-reply -j ACCEPT/);
  assert.match(scriptText, /L35_PROTOS=\$\{L35_ENV\}/);

  const tcp2SitRes = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "sit",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(tcp2SitRes.status, 0, tcp2SitRes.stderr);
  assert.match(tcp2SitRes.stdout, /--mtu 1340/);

  const badV6 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--tls-listen", "[:::]:443",
    "--dry-run",
  ]);
  assert.equal(badV6.status, 2);
});

test("install-wypie-node fw helper emits decoy-aware, IPv6 ip6tables, sctp/udplite suppression, and symmetric prune rules", () => {
  const src = readFileSync(SCRIPT, "utf8");
  const fwMatch = /cat >"\$NEW_FW" <<'FWEOF'\n([\s\S]*?)\nFWEOF/.exec(src);
  assert.ok(fwMatch, "embedded fw.sh heredoc not found");

  const dir = mkdtempSync(join(tmpdir(), "wp-node-fw-"));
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

    // 1. Decoy-active TLS + decoy-inactive QUIC + udplite + sctp.
    let res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "udplite,sctp", "443", "8443", "false",
        "1", "0", "v4", "v4", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    let log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.doesNotMatch(log, /-s 203\.0\.113\.10\/32 -p tcp --dport 443/);
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\.0\.113\.10\/32 -p udp --dport 8443 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -I OUTPUT 1 -o eth0 -d 203\.0\.113\.10\/32 -p icmp --icmp-type port-unreachable -j DROP/);
    assert.match(log, /iptables -w 5 -t filter -I OUTPUT 1 -o eth0 -d 203\.0\.113\.10\/32 -p sctp -m sctp --chunk-types any ABORT -j DROP/);

    // 2. Prune symmetry: changing decoy from 1 -> 0 and removing sctp/udplite deletes exact old rules.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (17 args)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "udplite,sctp", "443", "8443", "false",
        "1", "0", "v4", "v4", "-",
        // new (17 args)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "443", "8443", "false",
        "0", "0", "v4", "v4", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D OUTPUT -o eth0 -d 203\.0\.113\.10\/32 -p icmp --icmp-type port-unreachable -j DROP/);
    assert.match(log, /iptables -w 5 -t filter -D OUTPUT -o eth0 -d 203\.0\.113\.10\/32 -p sctp -m sctp --chunk-types any ABORT -j DROP/);
    assert.doesNotMatch(log, /--dport 8443/);

    // 3. IPv6 listener uses ip6tables (unscoped when decoy=1, peer_ipv6-scoped when decoy=0).
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "443", "8443", "false",
        "1", "0", "v6", "v6", "2001:db8::1",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8::1\/128 -p udp --dport 8443 -j ACCEPT/);

    // 4. Fail fast when ip6tables is unavailable for IPv6 bind.
    const noV6Bin = join(dir, "no-v6-bin");
    mkdirSync(noV6Bin, { recursive: true });
    writeFileSync(join(noV6Bin, "iptables"), mockTool("iptables"), { mode: 0o755 });
    const bashBin = existsSync("/bin/bash") ? "/bin/bash" : "bash";
    const noV6Res = spawnSync(
      bashBin,
      [
        fwPath, "up", ROUTE_ID,
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "443", "0", "false",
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

test("install-wypie-node supports v2.1.0 flags, conditional emissions, PMTU-1500 guard, loopback CDN-WS skip, and strict validation", () => {
  const hexPin = "a1".repeat(32);

  // Full v2.1 dry-run with Alt-TLS (without primary TLS) emitting --tls-sni/--tls-decoy/--tls-pq-client-hello/--tls-stream-quantum-bytes.
  const res = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-synapse",
    "--enable-tcp2",
    "--tcp2-mode", "half-chiral",
    "--l35-protos", "esp,gre,l2tpv3,mpls,sit,ipip,udplite,sctp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6",
    "--alt-tls-listen", "0.0.0.0:8443",
    "--tls-decoy", "127.0.0.1:9443",
    "--tls-sni", "alt.example.test",
    "--tls-pq-client-hello",
    "--tls-stream-quantum-bytes", "1048576",
    "--srtp-bind", "0.0.0.0:3478",
    "--ssh-listen", "0.0.0.0:2222",
    "--ssh-decoy", "127.0.0.1:22",
    "--cdn-ws-listen", "127.0.0.1:8080",
    "--cdn-ws-host", "ws.example.test",
    "--cdn-ws-path", "/v2/ws",
    "--cdn-ws-tls",
    "--cdn-ws-spki-pin", hexPin,
    "--turn-bind", "0.0.0.0:5349",
    "--turn-relay", "198.51.100.40:3478",
    "--turn-channel", "20000",
    "--ipv6-anyip-prefix", "2001:db8:1::/48",
    "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--ipv6-anyip-zero-header",
    "--chiral-bipartite-af",
    "--pq-hybrid",
    "--adapt-probe-secs", "45",
    "--mirage-mode", "full",
    "--morph-profile", "dns-edns0",
    "--parasite-profile", "webrtc-720p",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /enable_esp\s+=\s+true/);
  assert.match(res.stdout, /--l35-protos gre,l2tpv3,mpls,sit,ipip,udplite,sctp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6/);
  assert.match(res.stdout, /--tcp2-mode half-chiral/);
  assert.match(res.stdout, /--alt-tls-listen 0\.0\.0\.0:8443/);
  assert.match(res.stdout, /--tls-decoy 127\.0\.0\.1:9443/);
  assert.match(res.stdout, /--tls-sni alt\.example\.test/);
  assert.match(res.stdout, /--tls-pq-client-hello/);
  assert.match(res.stdout, /--tls-stream-quantum-bytes 1048576/);
  assert.match(res.stdout, /--srtp-bind 0\.0\.0\.0:3478/);
  assert.match(res.stdout, /--ssh-listen 0\.0\.0\.0:2222/);
  assert.match(res.stdout, /--ssh-decoy 127\.0\.0\.1:22/);
  assert.match(res.stdout, /--cdn-ws-listen 127\.0\.0\.1:8080/);
  assert.match(res.stdout, /--cdn-ws-host ws\.example\.test/);
  assert.match(res.stdout, /--cdn-ws-path \/v2\/ws/);
  assert.match(res.stdout, /--cdn-ws-tls/);
  assert.match(res.stdout, new RegExp(`--cdn-ws-spki-pin ${hexPin}`));
  assert.match(res.stdout, /cdn_ws_carrier\s+=.*fw_port=0/);
  assert.match(res.stdout, /--turn-bind 0\.0\.0\.0:5349/);
  assert.match(res.stdout, /--turn-relay 198\.51\.100\.40:3478/);
  assert.match(res.stdout, /--turn-channel 20000/);
  assert.match(res.stdout, /--ipv6-anyip-prefix 2001:db8:1::\/48/);
  assert.match(res.stdout, /--ipv6-anyip-peer-prefix 2001:db8:2::\/64/);
  assert.match(res.stdout, /--ipv6-anyip-peer-addr 2001:db8:2::1/);
  assert.match(res.stdout, /--ipv6-anyip-zero-header/);
  assert.match(res.stdout, /--chiral-bipartite-af/);
  assert.match(res.stdout, /--pq-hybrid/);
  assert.match(res.stdout, /--adapt-probe-secs 45/);
  assert.match(res.stdout, /--mirage-mode full/);
  assert.match(res.stdout, /--morph-profile dns-edns0/);
  assert.match(res.stdout, /--parasite-profile webrtc-720p/);
  // When both peer prefix and peer addr are set (EXP-05 hopping), fw_src must stay on the peer prefix, not narrow to /128.
  assert.match(res.stdout, /fw_src=2001:db8:2::\/64/);
  assert.doesNotMatch(res.stdout, /fw_src=2001:db8:2::1\/128/);

  // On-link IPv6 AnyIP: prefix + peer addr WITHOUT peer prefix emits /128 fw_src.
  const anyipAddrOnly = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--ipv6-anyip-prefix", "2001:db8:1::/64",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(anyipAddrOnly.status, 0, anyipAddrOnly.stderr);
  assert.match(anyipAddrOnly.stdout, /fw_src=2001:db8:2::1\/128/);

  // Non-loopback CDN-WS listen exposes fw_port; loopback [::1] and [0:0:0:0:0:0:0:1] skip WAN rule.
  const cdnWan = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--cdn-ws-listen", "0.0.0.0:8080",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(cdnWan.status, 0, cdnWan.stderr);
  assert.match(cdnWan.stdout, /cdn_ws_carrier\s+=.*fw_port=8080/);

  const cdnLoopV6 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--cdn-ws-listen", "[::1]:8080",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(cdnLoopV6.status, 0, cdnLoopV6.stderr);
  assert.match(cdnLoopV6.stdout, /cdn_ws_carrier\s+=.*fw_port=0/);

  const cdnLoopV6Full = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--cdn-ws-listen", "[0:0:0:0:0:0:0:1]:8080",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(cdnLoopV6Full.status, 0, cdnLoopV6Full.stderr);
  assert.match(cdnLoopV6Full.stdout, /cdn_ws_carrier\s+=.*fw_port=0/);

  // Orphaned --ssh-decoy and --cdn-ws-* flags are suppressed when their carriers are not enabled.
  const gatedRes = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--ssh-decoy", "127.0.0.1:22",
    "--cdn-ws-host", "ws.example.test",
    "--cdn-ws-path", "/v2/ws",
    "--cdn-ws-tls",
    "--cdn-ws-spki-pin", hexPin,
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(gatedRes.status, 0, gatedRes.stderr);
  assert.doesNotMatch(gatedRes.stdout, /--ssh-decoy/);
  assert.doesNotMatch(gatedRes.stdout, /--cdn-ws-host/);
  assert.doesNotMatch(gatedRes.stdout, /--cdn-ws-path/);
  assert.doesNotMatch(gatedRes.stdout, /--cdn-ws-tls/);
  assert.doesNotMatch(gatedRes.stdout, /--cdn-ws-spki-pin/);

  // Default suppression: tcp2-mode stateful, adapt-probe-secs 30, mirage off, morph auto, parasite off, turn-channel without TURN.
  const defaultsRes = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--tcp2-mode", "stateful",
    "--turn-channel", "20000",
    "--adapt-probe-secs", "30",
    "--mirage-mode", "off",
    "--morph-profile", "auto",
    "--parasite-profile", "off",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(defaultsRes.status, 0, defaultsRes.stderr);
  assert.doesNotMatch(defaultsRes.stdout, /--tcp2-mode/);
  assert.doesNotMatch(defaultsRes.stdout, /--turn-channel/);
  assert.doesNotMatch(defaultsRes.stdout, /--adapt-probe-secs/);
  assert.doesNotMatch(defaultsRes.stdout, /--mirage-mode/);
  assert.doesNotMatch(defaultsRes.stdout, /--morph-profile/);
  assert.doesNotMatch(defaultsRes.stdout, /--parasite-profile/);

  // PMTU-1500 guard: hip (40B) + tcp2 -> 1448 - 40 - 30 = 1378 < 1380 -> --mtu 1340.
  const hipTcp2 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "hip",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(hipTcp2.status, 0, hipTcp2.stderr);
  assert.match(hipTcp2.stdout, /--mtu 1340/);

  // PMTU-1500 guard regression: TCP2 + IPv6 carrier socket + sit (no AnyIP prefix) MUST keep 1448 budget and emit --mtu 1340.
  const tcp2V6CarrierSit = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "sit",
    "--tls-listen", "[::]:443",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(tcp2V6CarrierSit.status, 0, tcp2V6CarrierSit.stderr);
  assert.match(tcp2V6CarrierSit.stdout, /--mtu 1340/);

  // PMTU-1500 guard: light v2.1 L3.5 protos + TURN do not trigger --mtu 1340.
  const lightV21 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--enable-tcp2",
    "--l35-protos", "etherip,ipcomp,rohc,wesp,dccp,ah,shim6",
    "--turn-bind", "0.0.0.0:3478",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(lightV21.status, 0, lightV21.stderr);
  assert.doesNotMatch(lightV21.stdout, /--mtu 1340/);

  // Base64 SPKI pins: 43-char unpadded and 43-char + '=' accepted.
  for (const validPin of ["A".repeat(43), `${"A".repeat(43)}=`]) {
    const pinOk = run([
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.10",
      "--transport-port", "15104",
      "--cdn-ws-remote", "203.0.113.10:443",
      "--cdn-ws-tls",
      "--cdn-ws-spki-pin", validPin,
      "--wan-if", "eth0",
      "--dry-run",
    ]);
    assert.equal(pinOk.status, 0, `expected exit 0 for valid SPKI pin ${validPin}: ${pinOk.stderr}`);
    assert.match(pinOk.stdout, new RegExp(`--cdn-ws-spki-pin ${validPin}`));
  }

  // Listener firewall scoping wire flags: never emitted into extra_args, take precedence over fallback derivations.
  const fwTurnV4 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--turn-bind", "0.0.0.0:5349",
    "--firewall-turn-relay-ip", "198.51.100.40",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(fwTurnV4.status, 0, fwTurnV4.stderr);
  assert.match(fwTurnV4.stdout, /fw_relay=198\.51\.100\.40/);
  assert.match(fwTurnV4.stdout, /turn_relay_ip=198\.51\.100\.40/);
  assert.doesNotMatch(fwTurnV4.stdout, /--firewall-turn-relay-ip/);

  const fwPrecedence = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--turn-bind", "0.0.0.0:5349",
    "--turn-relay", "203.0.113.50:3478",
    "--firewall-turn-relay-ip", "198.51.100.40",
    "--tls-remote", "[2001:db8:1::1]:443",
    "--ipv6-anyip-peer-addr", "2001:db8:2::1",
    "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    "--firewall-peer-ipv6", "2001:db8:9::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(fwPrecedence.status, 0, fwPrecedence.stderr);
  assert.match(fwPrecedence.stdout, /turn_relay_ip=198\.51\.100\.40/);
  assert.match(fwPrecedence.stdout, /peer_ipv6=2001:db8:9::1(\s|$)/);
  assert.doesNotMatch(fwPrecedence.stdout, /--firewall-peer-ipv6/);
  assert.doesNotMatch(fwPrecedence.stdout, /--firewall-turn-relay-ip/);

  const fwTurnV6 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--turn-bind", "[::]:5349",
    "--firewall-turn-relay-ip", "2001:db8:5::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(fwTurnV6.status, 0, fwTurnV6.stderr);
  assert.match(fwTurnV6.stdout, /fw_relay=2001:db8:5::1/);
  assert.doesNotMatch(fwTurnV6.stdout, /--firewall-turn-relay-ip/);

  const fwSrtpPeerV6 = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--srtp-bind", "[::]:5000",
    "--firewall-peer-ipv6", "2001:db8:2::1",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(fwSrtpPeerV6.status, 0, fwSrtpPeerV6.stderr);
  assert.match(fwSrtpPeerV6.stdout, /peer_ipv6=2001:db8:2::1(\s|$)/);
  assert.doesNotMatch(fwSrtpPeerV6.stdout, /--firewall-peer-ipv6/);

  // Listener + --ipv6-anyip-peer-prefix falls back PEER_IPV6 to the /64 CIDR prefix.
  const fwAnyipPrefix = run([
    "--route-id", ROUTE_ID,
    "--bridge-ip", "203.0.113.10",
    "--transport-port", "15104",
    "--srtp-bind", "[::]:5000",
    "--ipv6-anyip-peer-prefix", "2001:db8:2::/64",
    "--wan-if", "eth0",
    "--dry-run",
  ]);
  assert.equal(fwAnyipPrefix.status, 0, fwAnyipPrefix.stderr);
  assert.match(fwAnyipPrefix.stdout, /peer_ipv6=2001:db8:2::\/64(\s|$)/);

  // Strict validation failures & never exposing --cdn-ws-insecure.
  const badArgSets = [
    ["--cdn-ws-insecure"],
    ["--cdn-ws-tls"],
    ["--cdn-ws-spki-pin", hexPin],
    ["--cdn-ws-tls", "--cdn-ws-spki-pin", "bad"],
    ["--cdn-ws-tls", "--cdn-ws-spki-pin", `${"A".repeat(44)}==`],
    ["--cdn-ws-tls", "--cdn-ws-spki-pin", "A".repeat(44)],
    ["--cdn-ws-tls", "--cdn-ws-spki-pin", `${"A".repeat(43)}==`],
    ["--cdn-ws-path", "no-leading-slash"],
    ["--cdn-ws-host", "bad host!"],
    ["--tcp2-mode", "bogus"],
    ["--turn-channel", "16383"],
    ["--turn-channel", "32768"],
    ["--ipv6-anyip-prefix", "2001:db8::/56"],
    ["--ipv6-anyip-peer-prefix", "198.51.100.0/24"],
    ["--ipv6-anyip-peer-addr", "2001:db8::/64"],
    ["--ipv6-anyip-zero-header", "--ipv6-anyip-prefix", "2001:db8:1::/48"],
    ["--tls-stream-quantum-bytes", "65535"],
    ["--adapt-probe-secs", "4"],
    ["--mirage-mode", "invalid"],
    ["--morph-profile", "invalid"],
    ["--parasite-profile", "invalid"],
    ["--firewall-peer-ipv6", "198.51.100.40"],
    ["--firewall-peer-ipv6", "2001:db8:2::/64"],
    ["--firewall-peer-ipv6", "[2001:db8:2::1]"],
    ["--firewall-turn-relay-ip", "198.51.100.40:3478"],
    ["--firewall-turn-relay-ip", "198.51.100.40/32"],
    ["--firewall-turn-relay-ip", "not-an-ip"],
  ];
  for (const extra of badArgSets) {
    const r = run([
      "--route-id", ROUTE_ID,
      "--bridge-ip", "203.0.113.10",
      "--transport-port", "15104",
      ...extra,
      "--dry-run",
    ]);
    assert.equal(r.status, 2, `expected exit 2 for ${extra.join(" ")}`);
  }
});

test("node transport-apply.sh forwards WyPie v2.1.0 fields and enforces strict validation", () => {
  const dir = mkdtempSync(join(tmpdir(), "wp-node-v21-apply-"));
  try {
    const scriptsDir = join(dir, "node/scripts");
    const spoolDir = join(dir, "spool");
    const lockDir = join(dir, "lock");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(spoolDir, { recursive: true });

    const captureFile = join(dir, "capture.txt");
    writeFileSync(
      join(scriptsDir, "install-wypie-node.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > ${JSON.stringify(captureFile)}
echo "node-staged-ok"
`,
      { mode: 0o755 },
    );

    const runPayload = (payload) => {
      rmSync(lockDir, { recursive: true, force: true });
      rmSync(join(spoolDir, "result.json"), { force: true });
      writeFileSync(join(spoolDir, "request.json"), JSON.stringify(payload));
      return spawnSync("bash", [TRANSPORT_APPLY], {
        encoding: "utf8",
        env: {
          ...process.env,
          AMNEZIA_NODE_DIR: join(dir, "node"),
          NODE_TRANSPORT_SPOOL_DIR: spoolDir,
          NODE_TRANSPORT_STAGING_DIR: dir,
          NODE_TRANSPORT_LOCK_DIR: lockDir,
          WYPIE_ETC_DIR: join(dir, "etc"),
        },
      });
    };

    const hexPin = "b2".repeat(32);
    const okRes = runPayload({
      id: "op-node-v21-1",
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "203.0.113.10",
      transportPort: 15104,
      psk: "a".repeat(64),
      enableSynapse: true,
      enableTcp2: true,
      tcp2Mode: "phantom",
      l35Protos: ["esp", "ipcomp", "rohc", "wesp", "dccp", "ah", "etherip", "hip", "shim6"],
      altTlsListen: "0.0.0.0:8443",
      tlsDecoy: "127.0.0.1:9443",
      tlsSni: "alt.example.test",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 262144,
      srtpBind: "0.0.0.0:3478",
      sshListen: "0.0.0.0:2222",
      sshDecoy: "127.0.0.1:22",
      cdnWsListen: "0.0.0.0:8080",
      cdnWsHost: "ws.example.test",
      cdnWsPath: "/stream",
      cdnWsTls: true,
      cdnWsSpkiPin: hexPin,
      turnBind: "0.0.0.0:5349",
      turnRelay: "198.51.100.40:3478",
      turnChannel: 16385,
      ipv6AnyipPrefix: "2001:db8:1::/48",
      ipv6AnyipPeerPrefix: "2001:db8:2::/64",
      ipv6AnyipPeerAddr: "2001:db8:2::1",
      ipv6AnyipZeroHeader: true,
      chiralBipartiteAf: true,
      pqHybrid: true,
      adaptProbeSecs: 60,
      mirageMode: "citadel",
      morphProfile: "quic",
      parasiteProfile: "dot-853",
      firewallPeerIpv6: "2001:db8:2::1",
      firewallTurnRelayIp: "198.51.100.40",
    });
    assert.equal(okRes.status, 0, okRes.stderr);
    const captured = readFileSync(captureFile, "utf8");
    assert.match(captured, /--tcp2-mode phantom/);
    assert.match(captured, /--l35-protos esp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6/);
    assert.match(captured, /--alt-tls-listen 0\.0\.0\.0:8443/);
    assert.match(captured, /--tls-decoy 127\.0\.0\.1:9443/);
    assert.match(captured, /--tls-sni alt\.example\.test/);
    assert.match(captured, /--tls-pq-client-hello/);
    assert.match(captured, /--tls-stream-quantum-bytes 262144/);
    assert.match(captured, /--srtp-bind 0\.0\.0\.0:3478/);
    assert.match(captured, /--ssh-listen 0\.0\.0\.0:2222/);
    assert.match(captured, /--ssh-decoy 127\.0\.0\.1:22/);
    assert.match(captured, /--cdn-ws-listen 0\.0\.0\.0:8080/);
    assert.match(captured, /--cdn-ws-host ws\.example\.test/);
    assert.match(captured, /--cdn-ws-path \/stream/);
    assert.match(captured, /--cdn-ws-tls/);
    assert.match(captured, new RegExp(`--cdn-ws-spki-pin ${hexPin}`));
    assert.match(captured, /--turn-bind 0\.0\.0\.0:5349/);
    assert.match(captured, /--turn-relay 198\.51\.100\.40:3478/);
    assert.match(captured, /--turn-channel 16385/);
    assert.match(captured, /--ipv6-anyip-prefix 2001:db8:1::\/48/);
    assert.match(captured, /--ipv6-anyip-peer-prefix 2001:db8:2::\/64/);
    assert.match(captured, /--ipv6-anyip-peer-addr 2001:db8:2::1/);
    assert.match(captured, /--ipv6-anyip-zero-header/);
    assert.match(captured, /--chiral-bipartite-af/);
    assert.match(captured, /--pq-hybrid/);
    assert.match(captured, /--adapt-probe-secs 60/);
    assert.match(captured, /--mirage-mode citadel/);
    assert.match(captured, /--morph-profile quic/);
    assert.match(captured, /--parasite-profile dot-853/);
    assert.match(captured, /--firewall-peer-ipv6 2001:db8:2::1/);
    assert.match(captured, /--firewall-turn-relay-ip 198\.51\.100\.40/);

    // IPv6 firewallTurnRelayIp + 43-char unpadded & padded base64 SPKI pins are accepted and forwarded.
    for (const [idx, validPin] of ["A".repeat(43), `${"A".repeat(43)}=`].entries()) {
      const b64Res = runPayload({
        id: `op-node-v21-b64-${idx}`,
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "203.0.113.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        cdnWsTls: true,
        cdnWsSpkiPin: validPin,
        firewallTurnRelayIp: "2001:db8:5::1",
      });
      assert.equal(b64Res.status, 0, b64Res.stderr);
      const b64Captured = readFileSync(captureFile, "utf8");
      assert.match(b64Captured, new RegExp(`--cdn-ws-spki-pin ${validPin}`));
      assert.match(b64Captured, /--firewall-turn-relay-ip 2001:db8:5::1/);
    }

    // Reject 33-byte base64 SPKI pin (44 chars + '==').
    const badPin = runPayload({
      id: "op-node-v21-bad-pin",
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "203.0.113.10",
      transportPort: 15104,
      psk: "a".repeat(64),
      cdnWsTls: true,
      cdnWsSpkiPin: `${"A".repeat(44)}==`,
    });
    assert.notEqual(badPin.status, 0);
    assert.match(readFileSync(join(spoolDir, "result.json"), "utf8"), /invalid cdnWsSpkiPin/);

    // Reject invalid firewallPeerIpv6 (IPv4 or CIDR) and firewallTurnRelayIp (socket addr or CIDR).
    for (const badPeerV6 of ["198.51.100.40", "2001:db8:2::/64", "not-an-ip"]) {
      const r = runPayload({
        id: "op-node-v21-bad-fw-v6",
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "203.0.113.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        firewallPeerIpv6: badPeerV6,
      });
      assert.notEqual(r.status, 0, `expected failure for firewallPeerIpv6=${badPeerV6}`);
      assert.match(readFileSync(join(spoolDir, "result.json"), "utf8"), /invalid firewallPeerIpv6/);
    }
    for (const badRelayIp of ["198.51.100.40:3478", "198.51.100.40/32", "not-an-ip"]) {
      const r = runPayload({
        id: "op-node-v21-bad-fw-relay",
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "203.0.113.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        firewallTurnRelayIp: badRelayIp,
      });
      assert.notEqual(r.status, 0, `expected failure for firewallTurnRelayIp=${badRelayIp}`);
      assert.match(readFileSync(join(spoolDir, "result.json"), "utf8"), /invalid firewallTurnRelayIp/);
    }

    // Reject cdnWsTls without pin.
    const badTls = runPayload({
      id: "op-node-v21-bad-tls",
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "203.0.113.10",
      transportPort: 15104,
      psk: "a".repeat(64),
      cdnWsTls: true,
    });
    assert.notEqual(badTls.status, 0);
    assert.match(readFileSync(join(spoolDir, "result.json"), "utf8"), /cdnWsSpkiPin/);

    // Reject ipv6AnyipZeroHeader without both prefixes.
    const badZh = runPayload({
      id: "op-node-v21-bad-zh",
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "203.0.113.10",
      transportPort: 15104,
      psk: "a".repeat(64),
      ipv6AnyipPrefix: "2001:db8:1::/48",
      ipv6AnyipZeroHeader: true,
    });
    assert.notEqual(badZh.status, 0);
    assert.match(readFileSync(join(spoolDir, "result.json"), "utf8"), /ipv6AnyipZeroHeader/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-wypie-node fw helper emits v2.1.0 carrier, L3.5, IPv6 AnyIP, and backward-compatible 60-arg prune rules", () => {
  const src = readFileSync(SCRIPT, "utf8");
  const fwMatch = /cat >"\$NEW_FW" <<'FWEOF'\n([\s\S]*?)\nFWEOF/.exec(src);
  assert.ok(fwMatch, "embedded fw.sh heredoc not found");

  const dir = mkdtempSync(join(tmpdir(), "wp-node-fw-v21-"));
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

    // 1. 30-arg up with all new L3.5 protos, alt_tls (decoy=1), ssh (decoy=0), srtp (v6 peer-scoped),
    //    cdn_ws (WAN v4), turn (relay IP v4), and IPv6 AnyIP (with esp + mixed v6/v4-only L3.5 protos).
    let res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        // 1..17
        "203.0.113.10", "15104", "eth0", "true", "false", "41100", "41131",
        "forward", "ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6", "0", "0", "false",
        "1", "0", "v4", "v4", "2001:db8::10",
        // 18..30
        "8443", "v4", "2222", "v4", "0", "3478", "v6", "8080", "v4", "5349", "v4", "198.51.100.40", "2001:db8:2::/64",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    let log = readFileSync(fwLog, "utf8");
    // All 8 new v2.1 IPv4 L3.5 proto numbers.
    for (const num of [108, 142, 141, 33, 51, 97, 139, 140]) {
      assert.match(log, new RegExp(`iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\\.0\\.113\\.10/32 -p ${num} -j ACCEPT`));
    }
    // alt_tls decoy=1 -> unscoped TCP 8443; ssh decoy=0 -> peer-scoped TCP 2222.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 8443 -j ACCEPT/);
    assert.doesNotMatch(log, /-s 203\.0\.113\.10\/32 -p tcp --dport 8443/);
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\.0\.113\.10\/32 -p tcp --dport 2222 -j ACCEPT/);
    // srtp v6 -> peer-scoped to peer_ipv6/128.
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8::10\/128 -p udp --dport 3478 -j ACCEPT/);
    // cdn_ws WAN v4 -> unscoped TCP 8080.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -p tcp --dport 8080 -j ACCEPT/);
    // turn v4 -> scoped to turn_relay_ip/32.
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 198\.51\.100\.40\/32 -p udp --dport 5349 -j ACCEPT/);
    // IPv6 AnyIP: UDP, ESP (50), and only IPv6-verified L3.5 protos (ipcomp=108, rohc=142, hip=139, shim6=140), NOT wesp=141/dccp=33/ah=51/etherip=97.
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p 50 -j ACCEPT/);
    for (const num of [108, 142, 139, 140]) {
      assert.match(log, new RegExp(`ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::/64 -p ${num} -j ACCEPT`));
    }
    for (const num of [141, 33, 51, 97]) {
      assert.doesNotMatch(log, new RegExp(`ip6tables .* -s 2001:db8:2::/64 -p ${num} -j ACCEPT`));
    }

    // 2. 60-arg prune: removing alt_tls, ssh, cdn_ws, turn, and ipv6_anyip deletes exact stale rules while keeping shared UDP rule.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (30 args)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "0", "0", "false",
        "1", "0", "v4", "v4", "-",
        "8443", "v4", "2222", "v4", "1", "3478", "v4", "8080", "v4", "5349", "v4", "198.51.100.40", "2001:db8:2::1/128",
        // new (30 args, defaults for v2.1)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "-",
        "0", "v4", "0", "v4", "0", "0", "v4", "0", "v4", "0", "v4", "-", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 8443 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 2222 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -s 203\.0\.113\.10\/32 -p udp --dport 3478 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -p tcp --dport 8080 -j ACCEPT/);
    assert.match(log, /iptables -w 5 -t filter -D INPUT -i eth0 -s 198\.51\.100\.40\/32 -p udp --dport 5349 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -D INPUT -i eth0 -s 2001:db8:2::1\/128 -p udp -j ACCEPT/);
    assert.doesNotMatch(log, /--dport 15104/);

    // 3. Backward-compatible 17-arg up still works.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "443", "0", "false",
        "0", "0", "v4", "v4", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /iptables -w 5 -t filter -I INPUT 1 -i eth0 -s 203\.0\.113\.10\/32 -p tcp --dport 443 -j ACCEPT/);

    // 4. Listener --srtp-bind [::]:5000 + --firewall-peer-ipv6 scopes to /128, and IPv6 TURN relay scopes to /128.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        // 1..17
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "2001:db8:2::1",
        // 18..30
        "0", "v4", "0", "v4", "0", "5000", "v6", "0", "v4", "5349", "v6", "2001:db8:5::1", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::1\/128 -p udp --dport 5000 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:5::1\/128 -p udp --dport 5349 -j ACCEPT/);

    // 5. Listener + CIDR peer_ipv6 (from --ipv6-anyip-peer-prefix) scopes to /64 without appending /128.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "up", ROUTE_ID,
        // 1..17
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "443", "443", "false",
        "0", "0", "v6", "v6", "2001:db8:2::/64",
        // 18..30
        "8443", "v6", "2222", "v6", "0", "5000", "v6", "0", "v4", "5349", "v6", "-", "2001:db8:2::/64",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 8443 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p tcp --dport 2222 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 5000 -j ACCEPT/);
    assert.match(log, /ip6tables -w 5 -t filter -I INPUT 1 -i eth0 -s 2001:db8:2::\/64 -p udp --dport 5349 -j ACCEPT/);
    assert.doesNotMatch(log, /\/64\/128/);

    // 6. 60-arg prune transitioning peer_ipv6 from /64 prefix to plain IPv6 deletes exact /64 rule without /64/128.
    writeFileSync(fwLog, "");
    res = spawnSync(
      "bash",
      [
        fwPath, "prune", ROUTE_ID,
        // old (30 args)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "2001:db8:2::/64",
        "0", "v4", "0", "v4", "0", "5000", "v6", "0", "v4", "0", "v4", "-", "-",
        // new (30 args)
        "203.0.113.10", "15104", "eth0", "false", "false", "41100", "41131",
        "forward", "-", "0", "0", "false",
        "0", "0", "v4", "v4", "2001:db8:2::1",
        "0", "v4", "0", "v4", "0", "5000", "v6", "0", "v4", "0", "v4", "-", "-",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(res.status, 0, res.stderr);
    log = readFileSync(fwLog, "utf8");
    assert.match(log, /ip6tables -w 5 -t filter -D INPUT -i eth0 -s 2001:db8:2::\/64 -p udp --dport 5000 -j ACCEPT/);
    assert.doesNotMatch(log, /\/64\/128/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
