import {
  BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT,
  BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS,
  WYPIE_DEFAULT_REPO,
  WYTUNNEL_DEFAULT_REPO,
  deriveWypieTransportPort,
  deriveWytunnelTransportPort,
  extractWypieSocketHost,
  isSymmetricFaketcpConfig,
  normalizeWypieTransportConfig,
  normalizeWytunnelTransportConfig,
  wypieAltTlsCarrierEnabled,
  wypieAnyTlsCarrierEnabled,
  wypieCdnWsCarrierEnabled,
  wypieConfigHasV21Features,
  wypieConfigNeedsReversePort,
  wypieQuicCarrierEnabled,
  wypieSrtpCarrierEnabled,
  wypieSshCarrierEnabled,
  wypieTlsCarrierEnabled,
  wypieTurnCarrierEnabled,
  wytunnelConfigNeedsReversePort,
  wytunnelConfigRequiresRawTransports,
  type BridgePanelDoorMode,
  type BridgePanelDoorSetup,
  type BridgeRouteTransport,
  type BridgeSetupCommands,
  type RouteSetupCommands,
  type WypieTransportConfig,
  type WytunnelTransportConfig,
} from "@amnezia/contracts";

/**
 * Host setup commands the operator runs on a bridge or node host. They are
 * built only from non-secret registry fields; the bridge token and CA come from
 * protected files on the host (see infra/bridge/README.md), never from here.
 * The local target overrides of install-frpc.sh (`--local-udp-port <udp>`,
 * `--local-ip <ipv4>`) are left out on purpose: the script detects the Docker
 * mapping itself. Append them to the install command only when its detection
 * asks for them (for example a bind to a specific IPv4 address).
 */

const SAFE_WORD = /^[A-Za-z0-9._:/=@%+-]+$/;

/** POSIX single-quote an argument unless it is plainly safe. */
export const shellQuote = (value: string | number): string => {
  const text = String(value);
  return SAFE_WORD.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
};

// Where the scripts live on the hosts. Nodes get infra/node at this path from
// scripts/add-node.sh (re-run it to sync a new script to an existing node); the
// bridge has no deployer, so infra/bridge/ is copied to /opt/amnezia-bridge/ by
// hand (see infra/bridge/README.md).
const BRIDGE_SCRIPT = "/opt/amnezia-bridge/install-bridge.sh";
const BRIDGE_WYTUNNEL_SCRIPT = "/opt/amnezia-bridge/scripts/install-wytunnel-bridge.sh";
const BRIDGE_WYPIE_SCRIPT = "/opt/amnezia-bridge/scripts/install-wypie-bridge.sh";
const BRIDGE_TOGGLE_FRPS_SCRIPT = "/opt/amnezia-bridge/scripts/toggle-frps.sh";
const FRPC_SCRIPT = "/opt/amnezia-panel-node/scripts/install-frpc.sh";
const NODE_WYTUNNEL_SCRIPT = "/opt/amnezia-panel-node/scripts/install-wytunnel-node.sh";
const NODE_WYPIE_SCRIPT = "/opt/amnezia-panel-node/scripts/install-wypie-node.sh";
const PANEL_DOOR_TUNNEL_SCRIPT = "scripts/add-bridge-panel-door-tunnel.sh";

const command = (
  script: string,
  args: ReadonlyArray<[string, string | number]>,
  extra: string[] = [],
  shell: "sh" | "bash" = "sh",
) =>
  ["sudo", shell, script, ...args.flatMap(([flag, value]) => [flag, shellQuote(value)]), ...extra].join(" ");

export type BridgeSetupInput = {
  id: string;
  controlTcpPort: number;
  udpPortStart: number;
  udpPortEnd: number;
};

/**
 * `agentImage` is the digest-pinned `<approved repository>@sha256:<digest>`
 * the panel resolved (null when none is available); with it the installer also
 * installs the bridge-agent, without it the installer exits 60 after frps. The
 * reference is public registry metadata, not a secret.
 */
export const bridgeSetupCommands = (
  bridge: BridgeSetupInput,
  agentImage: string | null = null,
): BridgeSetupCommands => {
  const args: Array<[string, string | number]> = [
    ["--bridge-id", bridge.id],
    ["--control-port", bridge.controlTcpPort],
    ["--udp-start", bridge.udpPortStart],
    ["--udp-end", bridge.udpPortEnd],
    // The repository is passed too, so the installer enforces and the pin
    // records the repository the panel approved, not one inferred from the image.
    ...(agentImage
      ? ([
          ["--agent-image", agentImage],
          ["--agent-repository", agentImage.slice(0, agentImage.indexOf("@"))],
        ] as Array<[string, string]>)
      : []),
  ];
  return {
    install: command(BRIDGE_SCRIPT, args),
    dryRun: command(BRIDGE_SCRIPT, args, ["--dry-run"]),
    agentImage,
  };
};

export type RouteSetupInput = {
  id: string;
  bridgeId: string;
  publicUdpPort: number;
  bridgePublicIpv4: string;
  bridgeControlTcpPort: number;
  udpPortStart?: number;
  nodePublicIp?: string | null;
  transport?: BridgeRouteTransport;
  transportPort?: number | null;
  transportConfig?: Partial<WytunnelTransportConfig> | null;
  wypieConfig?: Partial<WypieTransportConfig> | null;
  bridgeFrpsEnabled?: boolean;
  wytunnelRepo?: string | null;
  wytunnelVersion?: string | null;
  wypieRepo?: string | null;
  wypieVersion?: string | null;
};

export const routeSetupCommands = (route: RouteSetupInput): RouteSetupCommands => {
  if (route.transport === "wypie") {
    const cfg = normalizeWypieTransportConfig(route.wypieConfig);
    const udpPoolStart = route.udpPortStart ?? 41000;
    const transportPort =
      route.transportPort ?? deriveWypieTransportPort(route.publicUdpPort, udpPoolStart);
    const nodeTargetIp = cfg.nodeTargetIp?.trim() || route.nodePublicIp?.trim() || "<NODE_PUBLIC_IP>";
    const wypieRepo = route.wypieRepo?.trim();
    const wypieVersion = route.wypieVersion?.trim();
    const isBidirectional = wypieConfigNeedsReversePort(cfg);
    const effectiveReversePort = cfg.reverseTransportPort ?? transportPort;
    const commonArgs: Array<[string, string | number]> = [
      ["--transport-port", transportPort],
      ["--citadel-slots", cfg.citadelSlots],
      ["--workhorse-slots", cfg.workhorseSlots],
      ["--duty-quantum-bytes", cfg.dutyQuantumBytes],
      ["--ratchet-interval-secs", cfg.ratchetIntervalSecs],
      ["--grant-pps", cfg.grantPps],
    ];
    if (isBidirectional) {
      commonArgs.push(
        ["--connect-mode", cfg.connectMode],
        ["--reverse-port", effectiveReversePort],
      );
      if (cfg.connectMode === "auto") {
        commonArgs.push(
          ["--preferred-direction", cfg.autoPreferredDirection],
          ["--auto-failover-delay", cfg.autoFailoverDelaySec],
          ["--auto-failback-probe", cfg.autoFailbackProbeSec],
        );
      }
    }
    if (cfg.enableTcp2) {
      commonArgs.push(
        ["--tcp2-port-start", cfg.tcp2PortStart],
        ["--tcp2-port-end", cfg.tcp2PortEnd],
      );
      if (cfg.tcp2Mode !== "stateful") {
        commonArgs.push(["--tcp2-mode", cfg.tcp2Mode]);
      }
    }
    if (cfg.enableCanary) {
      commonArgs.push(["--canary-interval-ms", cfg.canaryIntervalMs]);
    }
    if (cfg.l35Protos.length > 0) {
      commonArgs.push(["--l35-protos", cfg.l35Protos.join(",")]);
    }
    const hasV21 = wypieConfigHasV21Features(cfg);
    const tlsEnabled = wypieTlsCarrierEnabled(cfg);
    const altTlsEnabled = wypieAltTlsCarrierEnabled(cfg);
    const anyTlsEnabled = wypieAnyTlsCarrierEnabled(cfg);
    const quicEnabled = wypieQuicCarrierEnabled(cfg);
    const srtpEnabled = wypieSrtpCarrierEnabled(cfg);
    const sshEnabled = wypieSshCarrierEnabled(cfg);
    const cdnWsEnabled = wypieCdnWsCarrierEnabled(cfg);
    const turnEnabled = wypieTurnCarrierEnabled(cfg);
    const isReverse443 =
      cfg.connectMode === "reverse" ||
      (cfg.connectMode === "auto" && cfg.autoPreferredDirection === "reverse");
    const listenerOnBridge =
      cfg.carrierListenerSide === "bridge"
        ? true
        : cfg.carrierListenerSide === "node"
          ? false
          : isReverse443;
    const listenerPeerIpv6 = listenerOnBridge
      ? cfg.nodeIpv6AnyipAddr
      : cfg.bridgeIpv6AnyipAddr;
    const hasIpv6Listener = [
      tlsEnabled ? cfg.tlsListen : null,
      altTlsEnabled ? cfg.altTlsListen : null,
      sshEnabled ? cfg.sshListen : null,
      quicEnabled ? cfg.quicBind : null,
      srtpEnabled ? cfg.srtpBind : null,
      turnEnabled ? cfg.turnBind : null,
    ].some((addr) => typeof addr === "string" && addr.trim().startsWith("["));
    const firewallPeerIpv6 =
      hasV21 && hasIpv6Listener && listenerPeerIpv6 ? listenerPeerIpv6 : null;
    const firewallTurnRelayIp =
      hasV21 && turnEnabled && cfg.turnRelay
        ? extractWypieSocketHost(cfg.turnRelay)
        : null;
    if (anyTlsEnabled && cfg.tlsSni) commonArgs.push(["--tls-sni", cfg.tlsSni]);
    if (anyTlsEnabled && cfg.tlsStreamQuantumBytes > 0) {
      commonArgs.push(["--tls-stream-quantum-bytes", cfg.tlsStreamQuantumBytes]);
    }
    if (cdnWsEnabled && cfg.cdnWsHost) commonArgs.push(["--cdn-ws-host", cfg.cdnWsHost]);
    if (cdnWsEnabled && cfg.cdnWsPath) commonArgs.push(["--cdn-ws-path", cfg.cdnWsPath]);
    if (turnEnabled) commonArgs.push(["--turn-channel", cfg.turnChannel]);
    if (cfg.adaptProbeSecs !== BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS) {
      commonArgs.push(["--adapt-probe-secs", cfg.adaptProbeSecs]);
    }
    if (cfg.mirageMode !== "off") commonArgs.push(["--mirage-mode", cfg.mirageMode]);
    if (cfg.morphProfile !== "auto") commonArgs.push(["--morph-profile", cfg.morphProfile]);
    if (cfg.parasiteProfile !== "off") {
      commonArgs.push(["--parasite-profile", cfg.parasiteProfile]);
    }
    const listenerCarrierArgs: Array<[string, string | number]> = [
      ...(tlsEnabled && cfg.tlsListen ? ([["--tls-listen", cfg.tlsListen]] as Array<[string, string]>) : []),
      ...(anyTlsEnabled && cfg.tlsDecoy ? ([["--tls-decoy", cfg.tlsDecoy]] as Array<[string, string]>) : []),
      ...(altTlsEnabled && cfg.altTlsListen ? ([["--alt-tls-listen", cfg.altTlsListen]] as Array<[string, string]>) : []),
      ...(sshEnabled && cfg.sshListen ? ([["--ssh-listen", cfg.sshListen]] as Array<[string, string]>) : []),
      ...(sshEnabled && cfg.sshDecoy ? ([["--ssh-decoy", cfg.sshDecoy]] as Array<[string, string]>) : []),
      ...(quicEnabled && cfg.quicBind ? ([["--quic-bind", cfg.quicBind]] as Array<[string, string]>) : []),
      ...(quicEnabled && cfg.quicDecoy ? ([["--quic-decoy", cfg.quicDecoy]] as Array<[string, string]>) : []),
      ...(srtpEnabled && cfg.srtpBind ? ([["--srtp-bind", cfg.srtpBind]] as Array<[string, string]>) : []),
      ...(cdnWsEnabled && cfg.cdnWsListen ? ([["--cdn-ws-listen", cfg.cdnWsListen]] as Array<[string, string]>) : []),
      ...(turnEnabled && cfg.turnBind ? ([["--turn-bind", cfg.turnBind]] as Array<[string, string]>) : []),
      ...(firewallPeerIpv6
        ? ([["--firewall-peer-ipv6", firewallPeerIpv6]] as Array<[string, string]>)
        : []),
      ...(firewallTurnRelayIp
        ? ([["--firewall-turn-relay-ip", firewallTurnRelayIp]] as Array<[string, string]>)
        : []),
    ];
    const dialerCarrierArgs: Array<[string, string | number]> = [
      ...(tlsEnabled && cfg.tlsRemote ? ([["--tls-remote", cfg.tlsRemote]] as Array<[string, string]>) : []),
      ...(altTlsEnabled && cfg.altTlsRemote ? ([["--alt-tls-remote", cfg.altTlsRemote]] as Array<[string, string]>) : []),
      ...(sshEnabled && cfg.sshRemote ? ([["--ssh-remote", cfg.sshRemote]] as Array<[string, string]>) : []),
      ...(quicEnabled && cfg.quicRemote ? ([["--quic-remote", cfg.quicRemote]] as Array<[string, string]>) : []),
      ...(srtpEnabled && cfg.srtpRemote ? ([["--srtp-remote", cfg.srtpRemote]] as Array<[string, string]>) : []),
      ...(cdnWsEnabled && cfg.cdnWsRemote ? ([["--cdn-ws-remote", cfg.cdnWsRemote]] as Array<[string, string]>) : []),
      ...(cdnWsEnabled && cfg.cdnWsTls && cfg.cdnWsSpkiPin
        ? ([["--cdn-ws-spki-pin", cfg.cdnWsSpkiPin]] as Array<[string, string]>)
        : []),
      ...(turnEnabled && cfg.turnRelay ? ([["--turn-relay", cfg.turnRelay]] as Array<[string, string]>) : []),
    ];
    const dialerCarrierFlags: string[] = [
      ...(cdnWsEnabled && cfg.cdnWsTls ? ["--cdn-ws-tls"] : []),
    ];
    const nodeCarrierArgs = listenerOnBridge ? dialerCarrierArgs : listenerCarrierArgs;
    const bridgeCarrierArgs = listenerOnBridge ? listenerCarrierArgs : dialerCarrierArgs;
    const nodeCarrierFlags = listenerOnBridge ? dialerCarrierFlags : [];
    const bridgeCarrierFlags = listenerOnBridge ? [] : dialerCarrierFlags;
    const nodeAnyipArgs: Array<[string, string | number]> = [
      ...(cfg.nodeIpv6AnyipPrefix
        ? ([["--ipv6-anyip-prefix", cfg.nodeIpv6AnyipPrefix]] as Array<[string, string]>)
        : []),
      ...(cfg.bridgeIpv6AnyipPrefix
        ? ([["--ipv6-anyip-peer-prefix", cfg.bridgeIpv6AnyipPrefix]] as Array<[string, string]>)
        : []),
      ...(cfg.bridgeIpv6AnyipAddr
        ? ([["--ipv6-anyip-peer-addr", cfg.bridgeIpv6AnyipAddr]] as Array<[string, string]>)
        : []),
    ];
    const bridgeAnyipArgs: Array<[string, string | number]> = [
      ...(cfg.bridgeIpv6AnyipPrefix
        ? ([["--ipv6-anyip-prefix", cfg.bridgeIpv6AnyipPrefix]] as Array<[string, string]>)
        : []),
      ...(cfg.nodeIpv6AnyipPrefix
        ? ([["--ipv6-anyip-peer-prefix", cfg.nodeIpv6AnyipPrefix]] as Array<[string, string]>)
        : []),
      ...(cfg.nodeIpv6AnyipAddr
        ? ([["--ipv6-anyip-peer-addr", cfg.nodeIpv6AnyipAddr]] as Array<[string, string]>)
        : []),
    ];
    if (wypieRepo && wypieRepo !== WYPIE_DEFAULT_REPO) {
      commonArgs.push(["--repo", wypieRepo]);
    }
    if (wypieVersion) {
      commonArgs.push(["--version", wypieVersion]);
    }
    const commonFlags: string[] = [
      ...(cfg.enableEsp ? ["--enable-esp"] : []),
      ...(cfg.enableTcp2 ? ["--enable-tcp2"] : []),
      ...(cfg.enableSynapse ? ["--enable-synapse"] : []),
      ...(cfg.enableIcmpReply ? ["--enable-icmp-reply"] : []),
      ...(cfg.enableStunMorph ? ["--enable-stun-morph"] : []),
      ...(cfg.ipv6AnyipZeroHeader ? ["--ipv6-anyip-zero-header"] : []),
      ...(cfg.chiralBipartiteAf ? ["--chiral-bipartite-af"] : []),
      ...(cfg.pqHybrid ? ["--pq-hybrid"] : []),
      ...(anyTlsEnabled && cfg.tlsPqClientHello ? ["--tls-pq-client-hello"] : []),
      ...(!cfg.enableCanary ? ["--no-canary"] : []),
      ...(isBidirectional && cfg.connectMode === "auto"
        ? [cfg.autoFailback ? "--auto-failback" : "--no-auto-failback"]
        : []),
    ];
    const nodeArgs: Array<[string, string | number]> = [
      ["--route-id", route.id],
      ["--bridge-ip", route.bridgePublicIpv4],
      ["--remote-port", route.publicUdpPort],
      ["--psk-file", `/etc/amnezia-node/wypie/${route.id}.psk`],
      ...(cfg.nodeTargetIp?.trim()
        ? ([["--bind-ip", cfg.nodeTargetIp.trim()]] as Array<[string, string]>)
        : []),
      ...commonArgs,
      ...nodeCarrierArgs,
      ...nodeAnyipArgs,
    ];
    const bridgeArgs: Array<[string, string | number]> = [
      ["--route-id", route.id],
      ["--remote-port", route.publicUdpPort],
      ["--node-ip", nodeTargetIp],
      ["--bridge-ip", route.bridgePublicIpv4],
      ["--psk-file", `/etc/amnezia-bridge/wypie/${route.id}.psk`],
      ...commonArgs,
      ...bridgeCarrierArgs,
      ...bridgeAnyipArgs,
    ];
    const nodeFlags: string[] = [...commonFlags, ...nodeCarrierFlags];
    const bridgeFlags: string[] = [
      ...commonFlags,
      ...bridgeCarrierFlags,
      ...(route.bridgeFrpsEnabled === false ? ["--disable-frps"] : []),
    ];
    return {
      install: command(NODE_WYPIE_SCRIPT, nodeArgs, nodeFlags, "bash"),
      dryRun: command(NODE_WYPIE_SCRIPT, nodeArgs, [...nodeFlags, "--dry-run"], "bash"),
      remove: command(NODE_WYPIE_SCRIPT, [["--route-id", route.id]], ["--remove"], "bash"),
      bridgeInstall: command(BRIDGE_WYPIE_SCRIPT, bridgeArgs, bridgeFlags, "bash"),
      bridgeDryRun: command(BRIDGE_WYPIE_SCRIPT, bridgeArgs, [...bridgeFlags, "--dry-run"], "bash"),
      bridgeRemove: command(BRIDGE_WYPIE_SCRIPT, [["--route-id", route.id]], ["--remove"], "bash"),
      disableFrpc: `sudo systemctl disable --now ${shellQuote(`amnezia-frpc@${route.id}.service`)}`,
      disableFrps: command(BRIDGE_TOGGLE_FRPS_SCRIPT, [], ["--disable"], "bash"),
    };
  }
  if (route.transport === "wytunnel") {
    const cfg = normalizeWytunnelTransportConfig(route.transportConfig);
    const udpPoolStart = route.udpPortStart ?? 41000;
    const transportPort =
      route.transportPort ?? deriveWytunnelTransportPort(route.publicUdpPort, udpPoolStart);
    const fecValue = cfg.fec ? `${cfg.fec.k}:${cfg.fec.m}` : null;
    const nodeTargetIp = cfg.nodeTargetIp?.trim() || route.nodePublicIp?.trim() || "<NODE_PUBLIC_IP>";
    const wytunnelRepo = route.wytunnelRepo?.trim();
    const wytunnelVersion = route.wytunnelVersion?.trim();

    const nodeArgs: Array<[string, string | number]> = [
      ["--route-id", route.id],
      ["--bridge-ip", route.bridgePublicIpv4],
      ["--remote-port", route.publicUdpPort],
      ["--transport-port", transportPort],
      ["--udp-pool-start", udpPoolStart],
      ["--keepalive", cfg.keepaliveSec],
      ["--handshake-mode", cfg.handshakeMode],
    ];
    const isSymmetricFaketcp = isSymmetricFaketcpConfig(cfg);
    const isBidirectional = isSymmetricFaketcp && cfg.connectMode !== "forward";
    const requiresRaw = wytunnelConfigRequiresRawTransports(cfg);
    const needsReversePort = wytunnelConfigNeedsReversePort(cfg);
    const effectiveReversePort = cfg.reverseTransportPort ?? transportPort;
    if (isBidirectional) {
      nodeArgs.push(
        ["--connect-mode", cfg.connectMode],
        ["--reverse-port", effectiveReversePort],
        ["--pool-size", cfg.poolSize],
        ["--pool-rotate-interval", cfg.poolRotateIntervalSec],
        ["--pool-rotate-drain", cfg.poolRotateDrainSec],
      );
      if (cfg.connectMode === "auto") {
        nodeArgs.push(
          ["--auto-preferred", cfg.autoPreferredDirection],
          ["--auto-failover-delay", cfg.autoFailoverDelaySec],
          ["--auto-failback-probe", cfg.autoFailbackProbeSec],
        );
      }
    } else if (needsReversePort) {
      nodeArgs.push(["--reverse-port", effectiveReversePort]);
    }
    if (requiresRaw) {
      nodeArgs.push(
        ["--tx-transport", cfg.rxTransport],
        ["--rx-transport", cfg.txTransport],
        ["--cipher", cfg.cipher],
        ["--psk-file", `/etc/amnezia-node/wytunnel/${route.id}.psk`],
      );
      if (cfg.fallbackRxTransports.length > 0) {
        nodeArgs.push(["--fallback-tx", cfg.fallbackRxTransports.join(",")]);
      }
      if (cfg.fallbackTxTransports.length > 0) {
        nodeArgs.push(["--fallback-rx", cfg.fallbackTxTransports.join(",")]);
      }
      if (cfg.fallbackTxTransports.length > 0 || cfg.fallbackRxTransports.length > 0) {
        nodeArgs.push(
          ["--fallback-delay", cfg.fallbackDelaySec],
          ["--fallback-probe-interval", cfg.fallbackProbeSec],
        );
      }
    }
    if (cfg.nodeTargetIp?.trim()) {
      nodeArgs.push(["--node-primary-ip", cfg.nodeTargetIp.trim()]);
    }
    if (wytunnelRepo && wytunnelRepo !== WYTUNNEL_DEFAULT_REPO) {
      nodeArgs.push(["--repo", wytunnelRepo]);
    }
    if (wytunnelVersion) {
      nodeArgs.push(["--version", wytunnelVersion]);
    }
    if (
      (cfg.handshakeMode === "tls_client_hello" || cfg.handshakeMode === "http_ws_upgrade") &&
      cfg.handshakeSni
    ) {
      nodeArgs.push(["--handshake-sni", cfg.handshakeSni]);
    }
    if (cfg.handshakeMode === "http_ws_upgrade" && cfg.handshakePath) {
      nodeArgs.push(["--handshake-path", cfg.handshakePath]);
    }
    if (cfg.handshakeMode === "custom" && cfg.handshakePacketData) {
      nodeArgs.push(["--handshake-packet-data", cfg.handshakePacketData]);
    }
    if (fecValue) nodeArgs.push(["--fec", fecValue]);
    const nodeFlags: string[] = [
      cfg.poolSize > 0 ? "--pool-mode" : "--direct-mode",
      ...(isBidirectional && cfg.connectMode === "auto" && !cfg.autoFailback
        ? ["--no-auto-failback"]
        : []),
      ...(requiresRaw && !cfg.fallbackFailback ? ["--no-fallback-failback"] : []),
      ...(!cfg.ebpfEnabled ? ["--no-ebpf"] : []),
    ];

    const bridgeArgs: Array<[string, string | number]> = [
      ["--route-id", route.id],
      ["--remote-port", route.publicUdpPort],
      ["--node-ip", nodeTargetIp],
      ["--transport-port", transportPort],
      ["--udp-pool-start", udpPoolStart],
      ["--pool-size", cfg.poolSize],
      ["--pool-rotate-interval", cfg.poolRotateIntervalSec],
      ["--pool-rotate-drain", cfg.poolRotateDrainSec],
      ["--keepalive", cfg.keepaliveSec],
      ["--handshake-mode", cfg.handshakeMode],
    ];
    if (isBidirectional) {
      bridgeArgs.push(
        ["--connect-mode", cfg.connectMode],
        ["--reverse-port", effectiveReversePort],
      );
      if (cfg.connectMode === "auto") {
        bridgeArgs.push(
          ["--auto-preferred", cfg.autoPreferredDirection],
          ["--auto-failover-delay", cfg.autoFailoverDelaySec],
          ["--auto-failback-probe", cfg.autoFailbackProbeSec],
        );
      }
    } else if (needsReversePort) {
      bridgeArgs.push(["--reverse-port", effectiveReversePort]);
    }
    if (requiresRaw) {
      bridgeArgs.push(
        ["--tx-transport", cfg.txTransport],
        ["--rx-transport", cfg.rxTransport],
        ["--cipher", cfg.cipher],
        ["--psk-file", `/etc/amnezia-bridge/wytunnel/${route.id}.psk`],
      );
      if (cfg.fallbackTxTransports.length > 0) {
        bridgeArgs.push(["--fallback-tx", cfg.fallbackTxTransports.join(",")]);
      }
      if (cfg.fallbackRxTransports.length > 0) {
        bridgeArgs.push(["--fallback-rx", cfg.fallbackRxTransports.join(",")]);
      }
      if (cfg.fallbackTxTransports.length > 0 || cfg.fallbackRxTransports.length > 0) {
        bridgeArgs.push(
          ["--fallback-delay", cfg.fallbackDelaySec],
          ["--fallback-probe-interval", cfg.fallbackProbeSec],
        );
      }
    }
    if (wytunnelRepo && wytunnelRepo !== WYTUNNEL_DEFAULT_REPO) {
      bridgeArgs.push(["--repo", wytunnelRepo]);
    }
    if (wytunnelVersion) {
      bridgeArgs.push(["--version", wytunnelVersion]);
    }
    if (
      (cfg.handshakeMode === "tls_client_hello" || cfg.handshakeMode === "http_ws_upgrade") &&
      cfg.handshakeSni
    ) {
      bridgeArgs.push(["--handshake-sni", cfg.handshakeSni]);
    }
    if (cfg.handshakeMode === "http_ws_upgrade" && cfg.handshakePath) {
      bridgeArgs.push(["--handshake-path", cfg.handshakePath]);
    }
    if (cfg.handshakeMode === "custom" && cfg.handshakePacketData) {
      bridgeArgs.push(["--handshake-packet-data", cfg.handshakePacketData]);
    }
    if (fecValue) bridgeArgs.push(["--fec", fecValue]);
    const bridgeFlags: string[] = [
      ...(isBidirectional && cfg.connectMode === "auto" && !cfg.autoFailback
        ? ["--no-auto-failback"]
        : []),
      ...(requiresRaw && !cfg.fallbackFailback ? ["--no-fallback-failback"] : []),
      ...(!cfg.ebpfEnabled ? ["--no-ebpf"] : []),
      ...(route.bridgeFrpsEnabled === false ? ["--disable-frps"] : []),
    ];

    return {
      install: command(NODE_WYTUNNEL_SCRIPT, nodeArgs, nodeFlags, "bash"),
      dryRun: command(NODE_WYTUNNEL_SCRIPT, nodeArgs, [...nodeFlags, "--dry-run"], "bash"),
      remove: command(NODE_WYTUNNEL_SCRIPT, [["--route-id", route.id]], ["--remove"], "bash"),
      bridgeInstall: command(BRIDGE_WYTUNNEL_SCRIPT, bridgeArgs, bridgeFlags, "bash"),
      bridgeDryRun: command(
        BRIDGE_WYTUNNEL_SCRIPT,
        bridgeArgs,
        [...bridgeFlags, "--dry-run"],
        "bash",
      ),
      bridgeRemove: command(BRIDGE_WYTUNNEL_SCRIPT, [["--route-id", route.id]], ["--remove"], "bash"),
      disableFrpc: `sudo systemctl disable --now ${shellQuote(`amnezia-frpc@${route.id}.service`)}`,
      disableFrps: command(BRIDGE_TOGGLE_FRPS_SCRIPT, [], ["--disable"], "bash"),
    };
  }

  const bridgeArgs: Array<[string, string | number]> = [
    ["--bridge-id", route.bridgeId],
    ["--bridge-ip", route.bridgePublicIpv4],
    ["--control-port", route.bridgeControlTcpPort],
  ];
  const args: Array<[string, string | number]> = [
    ["--route-id", route.id],
    ...bridgeArgs,
    ["--public-port", route.publicUdpPort],
  ];
  return {
    install: command(FRPC_SCRIPT, args),
    dryRun: command(FRPC_SCRIPT, args, ["--dry-run"]),
    checkTls: command(FRPC_SCRIPT, bridgeArgs, ["--check-tls"]),
    remove: command(FRPC_SCRIPT, [["--route-id", route.id]], ["--remove"]),
  };
};

export type BridgePanelDoorSetupInput = {
  bridgeId: string;
  bridgePublicIpv4: string;
  panelDnsHostname?: string | null;
  panelPublicIpv4?: string | null;
  panelDoorMode: BridgePanelDoorMode;
  panelDoorLocalPort?: number;
};

/**
 * Operator commands and HAProxy backend snippet for routing `panelDnsHostname`
 * from the bridge to the panel over a dedicated loopback-only reverse SSH
 * tunnel (`panel-door-bridge-<id>.service`), optionally with direct failover.
 */
export const bridgePanelDoorSetupCommands = (
  input: BridgePanelDoorSetupInput,
): BridgePanelDoorSetup => {
  const mode = input.panelDoorMode;
  const localPort = input.panelDoorLocalPort ?? BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT;
  const panelIp = input.panelPublicIpv4?.trim() || "<PANEL_PUBLIC_IP>";

  let haproxyBackendSnippet: string;
  if (mode === "direct") {
    haproxyBackendSnippet = [
      "backend panel_host",
      "  mode tcp",
      `  server panel_direct ${panelIp}:443 check inter 30s`,
    ].join("\n");
  } else if (mode === "tunnel") {
    haproxyBackendSnippet = [
      "backend panel_host",
      "  mode tcp",
      `  server panel_tunnel 127.0.0.1:${localPort} check inter 5s fall 2 rise 2`,
    ].join("\n");
  } else {
    haproxyBackendSnippet = [
      "backend panel_host",
      "  mode tcp",
      `  server panel_tunnel 127.0.0.1:${localPort} check inter 5s fall 2 rise 2`,
      `  server panel_direct ${panelIp}:443 check inter 30s backup`,
    ].join("\n");
  }

  if (mode === "direct") {
    return { mode, localPort, haproxyBackendSnippet };
  }

  const tunnelArgs: Array<[string, string | number]> = [
    ["--bridge-id", input.bridgeId],
    ["--bridge-host", input.bridgePublicIpv4],
    ["--door-port", localPort],
    ["--panel-tls-target", "127.0.0.1:443"],
  ];
  return {
    mode,
    localPort,
    tunnelCommand: command(PANEL_DOOR_TUNNEL_SCRIPT, tunnelArgs, [], "sh"),
    tunnelDryRunCommand: command(PANEL_DOOR_TUNNEL_SCRIPT, tunnelArgs, ["--dry-run"], "sh"),
    tunnelRemoveCommand: command(
      PANEL_DOOR_TUNNEL_SCRIPT,
      [["--bridge-id", input.bridgeId]],
      ["--remove"],
      "sh",
    ),
    haproxyBackendSnippet,
  };
};
