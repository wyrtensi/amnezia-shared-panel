import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bridgeSetupCommands, routeSetupCommands, shellQuote } from "./bridgeSetupCommands.js";

const BRIDGE_WYTUNNEL_SCRIPT = fileURLToPath(
  new URL("../../../infra/bridge/scripts/install-wytunnel-bridge.sh", import.meta.url),
);
const NODE_WYTUNNEL_SCRIPT = fileURLToPath(
  new URL("../../../infra/node/scripts/install-wytunnel-node.sh", import.meta.url),
);
const BRIDGE_WYPIE_SCRIPT = fileURLToPath(
  new URL("../../../infra/bridge/scripts/install-wypie-bridge.sh", import.meta.url),
);
const NODE_WYPIE_SCRIPT = fileURLToPath(
  new URL("../../../infra/node/scripts/install-wypie-node.sh", import.meta.url),
);

const splitArgsFromCommand = (cmd: string, scriptPath: string): string[] => {
  const idx = cmd.indexOf(scriptPath);
  expect(idx).toBeGreaterThan(-1);
  // Arguments produced by bridgeSetupCommands for standard fixtures are unquoted tokens;
  // check exact parsing for all tokens following the script path.
  const tail = cmd.slice(idx + scriptPath.length).trim();
  return tail ? tail.split(/\s+/) : [];
};

const BRIDGE_ID = "3f1c2a40-7b6d-4d2e-8a11-0c9e5b7d1a22";
const ROUTE_ID = "0b6f9a52-3c1d-4e7a-9b88-1f2a3c4d5e6f";

describe("bridge setup commands", () => {
  it("builds the frps install and dry-run commands from registry fields only", () => {
    const commands = bridgeSetupCommands({
      id: BRIDGE_ID,
      controlTcpPort: 7000,
      udpPortStart: 41000,
      udpPortEnd: 41031,
    });
    expect(commands).toEqual({
      install: `sudo sh /opt/amnezia-bridge/install-bridge.sh --bridge-id ${BRIDGE_ID} --control-port 7000 --udp-start 41000 --udp-end 41031`,
      dryRun: `sudo sh /opt/amnezia-bridge/install-bridge.sh --bridge-id ${BRIDGE_ID} --control-port 7000 --udp-start 41000 --udp-end 41031 --dry-run`,
      agentImage: null,
    });
    expect(commands).not.toHaveProperty("remove");
  });

  it("appends the digest-pinned agent image to both commands, before --dry-run", () => {
    const image = `ghcr.io/owner/repo/bridge-agent@sha256:${"a".repeat(64)}`;
    const commands = bridgeSetupCommands(
      { id: BRIDGE_ID, controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
      image,
    );
    const base = `sudo sh /opt/amnezia-bridge/install-bridge.sh --bridge-id ${BRIDGE_ID} --control-port 7000 --udp-start 41000 --udp-end 41031 --agent-image ${image} --agent-repository ghcr.io/owner/repo/bridge-agent`;
    expect(commands).toEqual({ install: base, dryRun: `${base} --dry-run`, agentImage: image });
  });

  it("builds the frpc commands without local overrides and a remove that needs only the route id", () => {
    const commands = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41005,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
    });
    const base = `sudo sh /opt/amnezia-panel-node/scripts/install-frpc.sh --route-id ${ROUTE_ID} --bridge-id ${BRIDGE_ID} --bridge-ip 198.51.100.7 --control-port 7000 --public-port 41005`;
    expect(commands).toEqual({
      install: base,
      dryRun: `${base} --dry-run`,
      checkTls: `sudo sh /opt/amnezia-panel-node/scripts/install-frpc.sh --bridge-id ${BRIDGE_ID} --bridge-ip 198.51.100.7 --control-port 7000 --check-tls`,
      remove: `sudo sh /opt/amnezia-panel-node/scripts/install-frpc.sh --route-id ${ROUTE_ID} --remove`,
    });
    for (const text of Object.values(commands)) {
      expect(text).not.toMatch(/--local-(ip|udp-port)|token|password|secret|\.crt|\.key/i);
    }
  });

  it("quotes any argument that is not plainly safe", () => {
    expect(shellQuote("41000")).toBe("41000");
    expect(shellQuote("198.51.100.7")).toBe("198.51.100.7");
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("x; rm -rf /")).toBe("'x; rm -rf /'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote("$(id)")).toBe("'$(id)'");
    expect(shellQuote("")).toBe("''");
  });

  it("quotes hostile values instead of letting them reach the shell", () => {
    const commands = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41005,
      bridgePublicIpv4: "1.2.3.4; curl evil",
      bridgeControlTcpPort: 7000,
    });
    expect(commands.install).toContain("--bridge-ip '1.2.3.4; curl evil'");
  });

  it("builds WyTunnel node, bridge, and disable-FRP commands with pool and rotation flags", () => {
    const commands = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41005,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.10",
      transport: "wytunnel",
      transportPort: 14105,
      transportConfig: {
        poolSize: 10,
        poolRotateIntervalSec: 2700,
        poolRotateDrainSec: 5,
        keepaliveSec: 25,
        fec: { k: 20, m: 1 },
        handshakeMode: "tls_client_hello",
        ebpfEnabled: false,
      },
      bridgeFrpsEnabled: false,
    });
    expect(commands.install).toContain("/opt/amnezia-panel-node/scripts/install-wytunnel-node.sh");
    expect(commands.install).toContain("--remote-port 41005");
    expect(commands.install).toContain("--transport-port 14105");
    expect(commands.install).toContain("--udp-pool-start 41000");
    expect(commands.install).not.toContain("--slot ");
    expect(commands.install).toContain("--fec 20:1");
    expect(commands.install).toContain("--handshake-mode tls_client_hello");
    expect(commands.install).toContain("--pool-mode");
    expect(commands.install).toContain("--no-ebpf");
    expect(commands.bridgeInstall).toContain("/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh");
    expect(commands.bridgeInstall).toContain("--remote-port 41005");
    expect(commands.bridgeInstall).toContain("--udp-pool-start 41000");
    expect(commands.bridgeInstall).not.toContain("--slot ");
    expect(commands.bridgeInstall).not.toContain("--bridge-id ");
    expect(commands.bridgeInstall).not.toContain("--public-port ");
    expect(commands.bridgeInstall).toContain("--node-ip 203.0.113.10");
    expect(commands.bridgeInstall).toContain("--pool-size 10");
    expect(commands.bridgeInstall).toContain("--pool-rotate-interval 2700");
    expect(commands.bridgeInstall).toContain("--disable-frps");
    expect(commands.disableFrpc).toBe(
      `sudo systemctl disable --now amnezia-frpc@${ROUTE_ID}.service`,
    );
    expect(commands.disableFrps).toBe(
      "sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --disable",
    );

    const nodeArgs = splitArgsFromCommand(
      commands.dryRun,
      "/opt/amnezia-panel-node/scripts/install-wytunnel-node.sh",
    );
    const nodeDryOut = execFileSync(
      "bash",
      [NODE_WYTUNNEL_SCRIPT, ...nodeArgs, "--node-primary-ip", "203.0.113.10", "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(nodeDryOut).toContain("listen_faketcp  = 203.0.113.10:14105/tcp");
    expect(nodeDryOut).toContain("tun             = pts-5 (10.251.5.1 <-> 10.251.5.2)");

    const bridgeArgs = splitArgsFromCommand(
      commands.bridgeDryRun ?? "",
      "/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh",
    );
    const bridgeDryOut = execFileSync(
      "bash",
      [BRIDGE_WYTUNNEL_SCRIPT, ...bridgeArgs, "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(bridgeDryOut).toContain("target_faketcp  = 203.0.113.10:14105");
    expect(bridgeDryOut).toContain("tun             = ptc-5 (10.250.5.1 <-> 10.250.5.2)");
    expect(nodeDryOut).toContain("--handshake-mode tls13");
    expect(bridgeDryOut).toContain("--handshake-mode tls13");
  });

  it("propagates custom handshake SNI, HTTP WebSocket Upgrade, and Base64 custom payload cleanly", () => {
    const tlsSni = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41006,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.11",
      transport: "wytunnel",
      transportPort: 14106,
      transportConfig: {
        handshakeMode: "tls_client_hello",
        handshakeSni: "edge.example.net",
      },
    });
    expect(tlsSni.install).toContain("--handshake-mode tls_client_hello");
    expect(tlsSni.install).toContain("--handshake-sni edge.example.net");
    expect(tlsSni.bridgeInstall).toContain("--handshake-sni edge.example.net");

    const ws = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41006,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.11",
      transport: "wytunnel",
      transportPort: 14106,
      transportConfig: {
        handshakeMode: "http_ws_upgrade",
        handshakeSni: "cdn.example.net",
        handshakePath: "/ws/tunnel",
      },
    });
    const wsNodeArgs = splitArgsFromCommand(
      ws.dryRun,
      "/opt/amnezia-panel-node/scripts/install-wytunnel-node.sh",
    );
    const wsNodeOut = execFileSync(
      "bash",
      [NODE_WYTUNNEL_SCRIPT, ...wsNodeArgs, "--node-primary-ip", "203.0.113.11", "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(wsNodeOut).toContain("--handshake-mode http-ws --handshake-sni cdn.example.net --handshake-path /ws/tunnel");

    const custom = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41006,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.11",
      transport: "wytunnel",
      transportPort: 14106,
      transportConfig: {
        handshakeMode: "custom",
        handshakePacketData: "FgMBAAUAAAAAAQ==",
      },
    });
    const customBridgeArgs = splitArgsFromCommand(
      custom.bridgeDryRun ?? "",
      "/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh",
    );
    const customBridgeOut = execFileSync(
      "bash",
      [BRIDGE_WYTUNNEL_SCRIPT, ...customBridgeArgs, "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(customBridgeOut).toContain("--handshake-mode custom --handshake-packet-data FgMBAAUAAAAAAQ== --filter-handshake");
  });

  it("propagates custom WyTunnel release repo and version tag cleanly through installers", () => {
    const cmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41007,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.12",
      transport: "wytunnel",
      transportPort: 14107,
      wytunnelRepo: "custom/wytunnel",
      wytunnelVersion: "v0.2.1",
    });
    expect(cmd.install).toContain("--repo custom/wytunnel");
    expect(cmd.install).toContain("--version v0.2.1");
    expect(cmd.bridgeInstall).toContain("--repo custom/wytunnel");
    expect(cmd.bridgeInstall).toContain("--version v0.2.1");

    const bridgeArgs = splitArgsFromCommand(
      cmd.bridgeDryRun ?? "",
      "/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh",
    );
    const bridgeOut = execFileSync(
      "bash",
      [BRIDGE_WYTUNNEL_SCRIPT, ...bridgeArgs, "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(bridgeOut).toContain("version         = v0.2.1");
  });

  it("emits bidirectional WyTunnel flags for reverse/auto without forcing --bridge-ip, and generates panel door setup", async () => {
    const { bridgePanelDoorSetupCommands } = await import("./bridgeSetupCommands.js");
    const autoCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41007,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.12",
      transport: "wytunnel",
      transportPort: 14107,
      transportConfig: {
        connectMode: "auto",
        poolSize: 10,
        reverseTransportPort: 14117,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: false,
        autoFailbackProbeSec: 180,
      },
    });
    expect(autoCmd.install).toContain("--connect-mode auto");
    expect(autoCmd.install).toContain("--reverse-port 14117");
    expect(autoCmd.install).toContain("--pool-size 10");
    expect(autoCmd.install).toContain("--auto-preferred reverse");
    expect(autoCmd.install).toContain("--auto-failover-delay 20");
    expect(autoCmd.install).toContain("--no-auto-failback");
    expect(autoCmd.bridgeInstall).toContain("--connect-mode auto");
    expect(autoCmd.bridgeInstall).toContain("--reverse-port 14117");
    expect(autoCmd.bridgeInstall).not.toContain("--bridge-ip ");

    // Real installer dry-run parses every generated bidirectional flag cleanly
    const autoNodeArgs = splitArgsFromCommand(
      autoCmd.dryRun,
      "/opt/amnezia-panel-node/scripts/install-wytunnel-node.sh",
    );
    const autoNodeOut = execFileSync(
      "bash",
      [NODE_WYTUNNEL_SCRIPT, ...autoNodeArgs, "--node-primary-ip", "203.0.113.12", "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(autoNodeOut).toContain("connect_mode    = auto");
    expect(autoNodeOut).toContain("reverse_target  = 198.51.100.7:14117/tcp");
    expect(autoNodeOut).toContain("--no-auto-failback");

    const autoBridgeArgs = splitArgsFromCommand(
      autoCmd.bridgeDryRun ?? "",
      "/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh",
    );
    const autoBridgeOut = execFileSync(
      "bash",
      [BRIDGE_WYTUNNEL_SCRIPT, ...autoBridgeArgs, "--wan-if", "eth0", "--bridge-ip", "198.51.100.7"],
      { encoding: "utf8" },
    );
    expect(autoBridgeOut).toContain("connect_mode    = auto");
    expect(autoBridgeOut).toContain("reverse_port    = 14117");
    expect(autoBridgeOut).toContain("bridge_local_ip = 198.51.100.7");
    expect(autoBridgeOut).toContain("--auto-preferred reverse");
    expect(autoBridgeOut).toContain("--no-auto-failback");

    const door = bridgePanelDoorSetupCommands({
      bridgeId: BRIDGE_ID,
      bridgePublicIpv4: "198.51.100.7",
      panelDnsHostname: "door.example.org",
      panelPublicIpv4: "203.0.113.20",
      panelDoorMode: "auto",
      panelDoorLocalPort: 14443,
    });
    expect(door.tunnelCommand).toContain("add-bridge-panel-door-tunnel.sh");
    expect(door.tunnelCommand).toContain(`--bridge-id ${BRIDGE_ID}`);
    expect(door.tunnelCommand).toContain("--door-port 14443");
    expect(door.haproxyBackendSnippet).toContain("server panel_tunnel 127.0.0.1:14443");
    expect(door.haproxyBackendSnippet).toContain("server panel_direct 203.0.113.20:443 check inter 30s backup");
  });

  it("emits mirrored ESP/L2TPv3 wire transport flags and psk-file paths", () => {
    const cmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41004,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.12",
      transport: "wytunnel",
      transportPort: 14104,
      transportConfig: {
        poolSize: 0,
        txTransport: "esp",
        rxTransport: "l2tpv3",
        fallbackTxTransports: ["l2tpv3"],
        fallbackRxTransports: ["esp"],
        fallbackDelaySec: 12,
        fallbackFailback: false,
        fallbackProbeSec: 90,
        cipher: "none",
      },
    });
    expect(cmd.bridgeInstall).toContain("--tx-transport esp");
    expect(cmd.bridgeInstall).toContain("--rx-transport l2tpv3");
    expect(cmd.bridgeInstall).toContain("--fallback-tx l2tpv3");
    expect(cmd.bridgeInstall).toContain("--fallback-rx esp");
    expect(cmd.bridgeInstall).toContain("--cipher none");
    expect(cmd.bridgeInstall).toContain(`--psk-file /etc/amnezia-bridge/wytunnel/${ROUTE_ID}.psk`);
    expect(cmd.bridgeInstall).toContain("--no-fallback-failback");

    expect(cmd.install).toContain("--tx-transport l2tpv3");
    expect(cmd.install).toContain("--rx-transport esp");
    expect(cmd.install).toContain("--fallback-tx esp");
    expect(cmd.install).toContain("--fallback-rx l2tpv3");
    expect(cmd.install).toContain("--cipher none");
    expect(cmd.install).toContain(`--psk-file /etc/amnezia-node/wytunnel/${ROUTE_ID}.psk`);
    expect(cmd.install).toContain("--no-fallback-failback");
  });

  it("emits bidirectional WyPie flags for reverse and auto modes and validates via installer dry-run", () => {
    const revCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41008,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.12",
      transport: "wypie",
      transportPort: 15108,
      wypieConfig: {
        connectMode: "reverse",
        reverseTransportPort: 15208,
      },
    });
    expect(revCmd.install).toContain("--connect-mode reverse");
    expect(revCmd.install).toContain("--reverse-port 15208");
    expect(revCmd.bridgeInstall).toContain("--connect-mode reverse");
    expect(revCmd.bridgeInstall).toContain("--reverse-port 15208");

    const autoCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41009,
      udpPortStart: 41000,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      nodePublicIp: "203.0.113.12",
      transport: "wypie",
      transportPort: 15109,
      wypieConfig: {
        nodeTargetIp: "45.10.20.99",
        connectMode: "auto",
        reverseTransportPort: 15209,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: false,
        autoFailbackProbeSec: 180,
      },
    });
    expect(autoCmd.install).toContain("--bind-ip 45.10.20.99");
    expect(autoCmd.install).toContain("--connect-mode auto");
    expect(autoCmd.install).toContain("--reverse-port 15209");
    expect(autoCmd.install).toContain("--preferred-direction reverse");
    expect(autoCmd.install).toContain("--auto-failover-delay 20");
    expect(autoCmd.install).toContain("--auto-failback-probe 180");
    expect(autoCmd.install).toContain("--no-auto-failback");
    expect(autoCmd.bridgeInstall).toContain("--bridge-ip 198.51.100.7");
    expect(autoCmd.bridgeInstall).toContain("--connect-mode auto");
    expect(autoCmd.bridgeInstall).toContain("--reverse-port 15209");
    expect(autoCmd.bridgeInstall).toContain("--no-auto-failback");

    const nodeArgs = splitArgsFromCommand(
      autoCmd.dryRun,
      "/opt/amnezia-panel-node/scripts/install-wypie-node.sh",
    );
    const nodeOut = execFileSync("bash", [NODE_WYPIE_SCRIPT, ...nodeArgs, "--wan-if", "eth0"], {
      encoding: "utf8",
    });
    expect(nodeOut).toContain("listen_udp      = 45.10.20.99:15109");
    expect(nodeOut).toContain("connect_mode    = auto");
    expect(nodeOut).toContain("--peer 1:bridge=198.51.100.7:15209");
    expect(nodeOut).toContain("--preferred-direction reverse");
    expect(nodeOut).toContain("--auto-failover-delay-secs 20");
    expect(nodeOut).toContain("--auto-failback-probe-secs 180");
    expect(nodeOut).toContain("--no-auto-failback");

    const bridgeArgs = splitArgsFromCommand(
      autoCmd.bridgeDryRun ?? "",
      "/opt/amnezia-bridge/scripts/install-wypie-bridge.sh",
    );
    const bridgeOut = execFileSync(
      "bash",
      [BRIDGE_WYPIE_SCRIPT, ...bridgeArgs, "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(bridgeOut).toContain("connect_mode    = auto");
    expect(bridgeOut).toContain("--reverse-bind 0.0.0.0:15209");
    expect(bridgeOut).toContain("--preferred-direction reverse");
    expect(bridgeOut).toContain("--auto-failover-delay-secs 20");
    expect(bridgeOut).toContain("--auto-failback-probe-secs 180");
    expect(bridgeOut).toContain("--no-auto-failback");
  });

  it("emits WyPie v1.4+ flags with role-split :443 endpoints and forwards --tls-sni to both Bridge and Exit", () => {
    const fwdCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41009,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      transport: "wypie",
      transportPort: 15109,
      nodePublicIp: "45.10.20.99",
      wypieConfig: {
        connectMode: "forward",
        enableSynapse: true,
        l35Protos: ["esp", "gre", "ipip", "sit", "sctp"],
        enableIcmpReply: true,
        enableStunMorph: true,
        tlsListen: "0.0.0.0:443",
        tlsRemote: "45.10.20.99:443",
        tlsDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
        quicBind: "0.0.0.0:443",
        quicRemote: "45.10.20.99:443",
        quicDecoy: "127.0.0.1:8443",
      },
    });
    // Forward mode: Exit listens (+ decoy), Bridge dials (+ remote), BOTH get --tls-sni.
    expect(fwdCmd.install).toContain("--tls-listen 0.0.0.0:443");
    expect(fwdCmd.install).toContain("--tls-decoy 127.0.0.1:8443");
    expect(fwdCmd.install).toContain("--quic-bind 0.0.0.0:443");
    expect(fwdCmd.install).toContain("--quic-decoy 127.0.0.1:8443");
    expect(fwdCmd.install).toContain("--tls-sni cdn.example.com");
    expect(fwdCmd.install).not.toContain("--tls-remote");
    expect(fwdCmd.install).not.toContain("--quic-remote");

    expect(fwdCmd.bridgeInstall ?? "").toContain("--tls-remote 45.10.20.99:443");
    expect(fwdCmd.bridgeInstall ?? "").toContain("--quic-remote 45.10.20.99:443");
    expect(fwdCmd.bridgeInstall ?? "").toContain("--tls-sni cdn.example.com");
    expect(fwdCmd.bridgeInstall ?? "").not.toContain("--tls-listen");
    expect(fwdCmd.bridgeInstall ?? "").not.toContain("--tls-decoy");
    expect(fwdCmd.bridgeInstall ?? "").not.toContain("--quic-bind");
    expect(fwdCmd.bridgeInstall ?? "").not.toContain("--quic-decoy");

    const revCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41009,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      transport: "wypie",
      transportPort: 15109,
      nodePublicIp: "45.10.20.99",
      wypieConfig: {
        connectMode: "reverse",
        enableSynapse: true,
        tlsListen: "0.0.0.0:443",
        tlsRemote: "198.51.100.7:443",
        tlsDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
      },
    });
    // Reverse mode: Bridge listens (+ decoy), Exit dials (+ remote), BOTH get --tls-sni.
    expect(revCmd.bridgeInstall ?? "").toContain("--tls-listen 0.0.0.0:443");
    expect(revCmd.bridgeInstall ?? "").toContain("--tls-decoy 127.0.0.1:8443");
    expect(revCmd.bridgeInstall ?? "").toContain("--tls-sni cdn.example.com");
    expect(revCmd.bridgeInstall ?? "").not.toContain("--tls-remote");
    expect(revCmd.install).toContain("--tls-remote 198.51.100.7:443");
    expect(revCmd.install).toContain("--tls-sni cdn.example.com");
    expect(revCmd.install).not.toContain("--tls-listen");
    expect(revCmd.install).not.toContain("--tls-decoy");

    // Auto + preferred reverse: Bridge listens (+ decoy), Exit dials (+ remote).
    const autoRevCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41009,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      transport: "wypie",
      transportPort: 15109,
      nodePublicIp: "45.10.20.99",
      wypieConfig: {
        connectMode: "auto",
        autoPreferredDirection: "reverse",
        enableSynapse: true,
        tlsListen: "0.0.0.0:443",
        tlsRemote: "198.51.100.7:443",
        tlsDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
        quicBind: "0.0.0.0:443",
        quicRemote: "198.51.100.7:443",
        quicDecoy: "127.0.0.1:8443",
      },
    });
    expect(autoRevCmd.bridgeInstall ?? "").toContain("--tls-listen 0.0.0.0:443");
    expect(autoRevCmd.bridgeInstall ?? "").toContain("--tls-decoy 127.0.0.1:8443");
    expect(autoRevCmd.bridgeInstall ?? "").toContain("--quic-bind 0.0.0.0:443");
    expect(autoRevCmd.bridgeInstall ?? "").toContain("--quic-decoy 127.0.0.1:8443");
    expect(autoRevCmd.bridgeInstall ?? "").not.toContain("--tls-remote");
    expect(autoRevCmd.bridgeInstall ?? "").not.toContain("--quic-remote");
    expect(autoRevCmd.install).toContain("--tls-remote 198.51.100.7:443");
    expect(autoRevCmd.install).toContain("--quic-remote 198.51.100.7:443");
    expect(autoRevCmd.install).not.toContain("--tls-listen");
    expect(autoRevCmd.install).not.toContain("--quic-bind");

    // Decoy flags must be omitted when TLS/QUIC carrier is disabled.
    const decoyOnlyCmd = routeSetupCommands({
      id: ROUTE_ID,
      bridgeId: BRIDGE_ID,
      publicUdpPort: 41009,
      bridgePublicIpv4: "198.51.100.7",
      bridgeControlTcpPort: 7000,
      transport: "wypie",
      transportPort: 15109,
      nodePublicIp: "45.10.20.99",
      wypieConfig: {
        tlsDecoy: "127.0.0.1:8443",
        quicDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
      },
    });
    for (const text of [decoyOnlyCmd.install, decoyOnlyCmd.bridgeInstall ?? ""]) {
      expect(text).not.toContain("--tls-decoy");
      expect(text).not.toContain("--quic-decoy");
      expect(text).not.toContain("--tls-sni");
    }

    const unquote = (args: string[]) => args.map((a) => a.replace(/^'(.*)'$/, "$1"));
    const nodeArgs = unquote(
      splitArgsFromCommand(
        fwdCmd.dryRun,
        "/opt/amnezia-panel-node/scripts/install-wypie-node.sh",
      ),
    );
    const nodeOut = execFileSync("bash", [NODE_WYPIE_SCRIPT, ...nodeArgs, "--wan-if", "eth0"], {
      encoding: "utf8",
    });
    expect(nodeOut).toContain("enable_esp      = true");
    expect(nodeOut).toContain("--enable-synapse");
    expect(nodeOut).toContain("--l35-protos gre,ipip,sit,sctp");
    expect(nodeOut).not.toContain("--l35-protos esp");
    expect(nodeOut).toContain("--tls-sni cdn.example.com");

    const bridgeArgs = unquote(
      splitArgsFromCommand(
        fwdCmd.bridgeDryRun ?? "",
        "/opt/amnezia-bridge/scripts/install-wypie-bridge.sh",
      ),
    );
    const bridgeOut = execFileSync(
      "bash",
      [BRIDGE_WYPIE_SCRIPT, ...bridgeArgs, "--wan-if", "eth0"],
      { encoding: "utf8" },
    );
    expect(bridgeOut).toContain("enable_esp      = true");
    expect(bridgeOut).toContain("--enable-synapse");
    expect(bridgeOut).toContain("--l35-protos gre,ipip,sit,sctp");
    expect(bridgeOut).not.toContain("--l35-protos esp");
    expect(bridgeOut).toContain("--tls-sni cdn.example.com");
    expect(bridgeOut).toContain("--mtu 1340");
  });
});
