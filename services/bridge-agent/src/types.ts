import { readFileSync } from "node:fs";

export const BRIDGE_API_VERSION = 1;
export const STATUS_CAPABILITY = "status.v1";
/** Reported only when updates are configured (`BRIDGE_AGENT_IMAGE_REPOSITORY` and a usable spool). */
export const UPDATE_CAPABILITY = "update.v1";
/** Reported when local WyTunnel socket observation is wired. */
export const WYTUNNEL_CAPABILITY = "wytunnel.v1";
/** Reported when the bridge transport control spool is mounted & usable. */
export const TRANSPORT_CAPABILITY = "transport.v1";
/** Reported when bridge-agent + host scripts support bidirectional WyTunnel (`reverse`/`auto`). */
export const WYTUNNEL_BIDIRECTIONAL_CAPABILITY = "wytunnel.bidirectional.v1";
/** Reported when bridge-agent + host scripts support ESP/L2TPv3 and asymmetric TX/RX WyTunnel (`>= 0.4.0`). */
export const WYTUNNEL_RAW_TRANSPORTS_CAPABILITY = "wytunnel.raw_transports.v1";
/** Reported when bridge-agent + host scripts support WyPie v1 UDP relay transport. */
export const WYPIE_CAPABILITY = "wypie.v1";
/** Reported when bridge-agent + host scripts support bidirectional WyPie (`reverse`/`auto`, `>= 1.3.0`). */
export const WYPIE_BIDIRECTIONAL_CAPABILITY = "wypie.bidirectional.v1";
/** Reported when bridge-agent + host scripts support WyPie v1.4+ Synapse/L3.5/:443 transports. */
export const WYPIE_V14_CAPABILITY = "wypie.synapse.v1";
/** Reported when bridge-agent + host scripts support WyPie v2.1+ non-443/AnyIP/PQ/morph transports. */
export const WYPIE_V21_CAPABILITY = "wypie.v21.v1";

/** Fixed enum: the panel keys behavior off these, never off the message text. */
export const ERROR_CODES = [
  "FRPS_UNREACHABLE",
  "FRPS_AUTH_FAILED",
  "FRPS_TIMEOUT",
  "FRPS_HTTP_ERROR",
  "FRPS_MALFORMED_RESPONSE",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const MAX_ERRORS = 8;

export type StatusError = { code: ErrorCode; message: string };

export type ProxyStatus = {
  /** The frp proxy name, `awg-route-<route uuid>` for managed routes. */
  proxyId: string;
  /** Public UDP port frps reports; null when frps no longer holds the config (offline). */
  remotePort: number | null;
  online: boolean;
  /** Opaque stable id of the observed registration; null when frps gave no clientID. */
  registrationMarker: string | null;
};

export type AppliedPorts = {
  controlTcpPort: number;
  udpPortStart: number;
  udpPortEnd: number;
};

export type IdentityResponse = {
  bridgeId: string;
  agentVersion: string;
  apiVersion: number;
  capabilities: string[];
};

export type HostMetrics = {
  cpuUsedPercent: number | null;
  memoryFreeBytes: number;
  memoryTotalBytes: number;
  diskAvailableBytes: number | null;
  diskUsedPercent: number | null;
};

export const FRPS_TLS_FAILURES = [
  "config", "expired", "not_yet_valid", "wrong_ip", "untrusted", "unreachable", "handshake",
] as const;
export type FrpsTlsFailure = (typeof FRPS_TLS_FAILURES)[number];
export type FrpsTlsStatus =
  | { state: "unconfigured" }
  | { state: "failed"; reason: FrpsTlsFailure }
  | { state: "verified"; expiresAt: string; expiresSoon: boolean; fingerprintSha256: string; matchesDeployed: boolean | null };

export type WytunnelWireTransport = "faketcp" | "esp" | "l2tpv3";
export type WytunnelCipher = "chacha20poly1305" | "none";

export type WytunnelTelemetry = {
  version?: string;
  mode?: "direct" | "pool";
  connectMode?: "forward" | "reverse" | "auto";
  activeDirection?: "forward" | "reverse" | "mixed" | "none";
  ebpfMode?: "nic" | "userspace_fallback";
  uptimeSec?: number;
  activeSessions?: number;
  healthyStreams?: number;
  forwardHealthyStreams?: number;
  reverseHealthyStreams?: number;
  targetStreams?: number;
  drainingStreams?: number;
  poolRttMs?: number | null;
  rxPackets?: number;
  txPackets?: number;
  fecRecovered?: number;
  fecLostGroups?: number;
  keepaliveResets?: number;
  failoversTotal?: number;
  failbacksTotal?: number;
  rotationsTotal?: number;
  txTransport?: WytunnelWireTransport;
  rxTransport?: WytunnelWireTransport;
  activeTxTransport?: WytunnelWireTransport | null;
  activeRxTransport?: WytunnelWireTransport | null;
  fallbackTxTransports?: WytunnelWireTransport[];
  fallbackRxTransports?: WytunnelWireTransport[];
  cipher?: WytunnelCipher;
  transportFailoversTotal?: number;
  transportFailbacksTotal?: number;
};

export type WytunnelInstanceStatus = {
  routeId: string;
  remotePort: number | null;
  online: boolean;
  registrationMarker: string | null;
  telemetry?: WytunnelTelemetry;
};

export type WypieWeatherMode = "Calm" | "Turbulent" | "SiegeLock" | "FailOpenHarvest";

export type WypieCarriers = {
  datagram?: { up: number; down: number };
  rawEsp?: { up: number; down: number };
  statefulTcpV2?: { up: number; down: number };
};

export type WypieTelemetry = {
  version?: string;
  mode?: "udp_relay" | "fabric";
  connectMode?: "forward" | "reverse" | "auto";
  activeDirection?: "forward" | "reverse" | "none";
  handshakeComplete?: boolean;
  weatherMode?: WypieWeatherMode;
  uptimeSec?: number;
  activeSessions?: number;
  citadelAlive?: number;
  workhorseAlive?: number;
  quarantinedSlots?: number;
  activeEpoch?: number;
  ratchetCount?: number;
  gf256Recoveries?: number;
  chiralShifts?: number;
  seedCoordCount?: number;
  silentDrops?: number;
  failoversTotal?: number;
  failbacksTotal?: number;
  txPackets?: number;
  rxPackets?: number;
  carriers?: WypieCarriers;
  synapsePhase?: string | null;
  localRxCarrierMask?: number | null;
  peerRxCarrierMask?: number | null;
  pathDecision?: string | null;
  bidirectionalDirect?: boolean | null;
  halfOpenHandshakes?: number | null;
  tlsStreamRotations?: number | null;
  quarantineTransitionsTotal?: number | null;
  activeUplinkCarrier?: string | null;
  activeDownlinkCarrier?: string | null;
  aliveCarriersMask?: number | null;
  carrierSwitchesTotal?: number | null;
  lastSwitchReason?: string | null;
  antiFlapCooldownMs?: number | null;
  zeroHeaderFallbackActive?: boolean | null;
  activeMorphProfile?: string | null;
  effectiveInnerMtu?: number | null;
  uplinkPlane?: string | null;
  downlinkPlane?: string | null;
  spoofedSrcDrops?: number | null;
  decoySplicesTotal?: number | null;
  quicRxFrames?: number | null;
  tlsRxFrames?: number | null;
  wsRxFrames?: number | null;
  turnRxFrames?: number | null;
};

export type WypieInstanceStatus = {
  routeId: string;
  remotePort: number | null;
  online: boolean;
  registrationMarker: string | null;
  telemetry?: WypieTelemetry;
};

export type StatusResponse = {
  bridgeId: string;
  agentVersion: string;
  apiVersion: number;
  observedAt: string;
  frps: { enabled?: boolean; reachable: boolean; version: string | null };
  frpsTls?: FrpsTlsStatus;
  trafficToday?: { inBytes: number; outBytes: number };
  hostMetrics?: HostMetrics;
  applied: AppliedPorts;
  proxies: ProxyStatus[];
  wytunnel?: WytunnelInstanceStatus[];
  wypie?: WypieInstanceStatus[];
  errors: StatusError[];
};

/** The agent's own version: this package's version (the file ships next to dist/ and src/). */
export const readAgentVersion = (): string => {
  const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const version = (JSON.parse(raw) as { version?: unknown }).version;
  if (typeof version !== "string" || !version) throw new Error("package.json has no version");
  return version;
};
