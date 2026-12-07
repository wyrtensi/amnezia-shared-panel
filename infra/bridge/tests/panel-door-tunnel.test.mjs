import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const SCRIPT = join(REPO_ROOT, "scripts/add-bridge-panel-door-tunnel.sh");
const HAPROXY_EXAMPLE = join(REPO_ROOT, "infra/bridge/haproxy-panel-door.cfg.example");
const BRIDGE_ID = "11111111-1111-4111-8111-111111111111";

describe("add-bridge-panel-door-tunnel.sh & haproxy-panel-door.cfg.example", () => {
  it("plans a loopback-only autossh -R unit in dry-run and reuses pinned known_hosts", () => {
    const tmp = mkdtempSync(join(tmpdir(), "panel-door-test-"));
    try {
      const systemdDir = join(tmp, "systemd");
      const panelEtc = join(tmp, "etc");
      mkdirSync(join(panelEtc, "bridge-known-hosts"), { recursive: true });
      mkdirSync(systemdDir, { recursive: true });
      writeFileSync(
        join(panelEtc, "bridge-known-hosts", BRIDGE_ID),
        "198.51.100.7 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITEST\n",
      );

      const out = execFileSync(
        "sh",
        [
          SCRIPT,
          "--bridge-id",
          BRIDGE_ID,
          "--bridge-host",
          "198.51.100.7",
          "--door-port",
          "14443",
          "--panel-tls-target",
          "127.0.0.1:443",
          "--dry-run",
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            AMNEZIA_SYSTEMD_DIR: systemdDir,
            AMNEZIA_PANEL_ETC: panelEtc,
            AMNEZIA_ALLOW_NONROOT: "1",
          },
        },
      );
      assert.match(out, /panel-door-bridge-11111111-1111-4111-8111-111111111111\.service/);
      assert.match(out, /-R 127\.0\.0\.1:14443:127\.0\.0\.1:443/);
      assert.match(out, /StrictHostKeyChecking=yes/);
      assert.doesNotMatch(out, /panel-tunnel-bridge-/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects reserved --door-port values and invalid --panel-tls-target", () => {
    for (const badPort of ["22", "80", "443", "7000", "7500", "7600", "999", "70000"]) {
      assert.throws(
        () =>
          execFileSync(
            "sh",
            [
              SCRIPT,
              "--bridge-id",
              BRIDGE_ID,
              "--bridge-host",
              "198.51.100.7",
              "--door-port",
              badPort,
              "--dry-run",
            ],
            { encoding: "utf8", stdio: "pipe" },
          ),
        /E_USAGE/,
      );
    }

    assert.throws(
      () =>
        execFileSync(
          "sh",
          [
            SCRIPT,
            "--bridge-id",
            BRIDGE_ID,
            "--bridge-host",
            "198.51.100.7",
            "--door-port",
            "14443",
            "--panel-tls-target",
            "evil host;rm -rf /",
            "--dry-run",
          ],
          { encoding: "utf8", stdio: "pipe" },
        ),
      /E_USAGE/,
    );
  });

  it("plans --remove --dry-run touching only panel-door-bridge-<id>.service", () => {
    const tmp = mkdtempSync(join(tmpdir(), "panel-door-rm-"));
    try {
      const out = execFileSync(
        "sh",
        [SCRIPT, "--bridge-id", BRIDGE_ID, "--remove", "--dry-run"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            AMNEZIA_SYSTEMD_DIR: tmp,
            AMNEZIA_ALLOW_NONROOT: "1",
          },
        },
      );
      assert.match(out, /panel-door-bridge-11111111-1111-4111-8111-111111111111\.service/);
      assert.doesNotMatch(out, /panel-tunnel-bridge-/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("documents active/backup tunnel + direct failover in haproxy-panel-door.cfg.example", () => {
    const cfg = readFileSync(HAPROXY_EXAMPLE, "utf8");
    assert.match(cfg, /127\.0\.0\.1:14443/);
    assert.match(cfg, /\bbackup\b/);
    assert.match(cfg, /panel_tunnel/);
    assert.match(cfg, /panel_direct/);
  });
});
