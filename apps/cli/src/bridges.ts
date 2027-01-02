/**
 * Admin commands for optional AWG 3.1 node bridges and node routes.
 *
 * Everything goes through the Control API; the CLI never touches a bridge host
 * or a node over SSH. The commands take the API caller as a parameter so this
 * module does not import main.ts (which imports it). To add another bridge
 * command: write a `cmdBridge...` function here, add it to `BRIDGE_COMMANDS`,
 * and describe it in `BRIDGE_USAGE_LINES` and docs/CLI.md.
 *
 * Output carries typed non-secret fields only. Bridge responses never include
 * tokens; a `setupCommands` field is printed verbatim only when the API
 * returns it.
 */

import { statSync } from "node:fs";
import { lstat, writeFile } from "node:fs/promises";
import type {
  BridgeEligibility,
  BridgeFrpsTlsStatus,
  BridgePanelDnsStatus,
  BridgePanelDoorMode,
  BridgePanelDoorSetup,
  InfrastructureItem,
  WytunnelActiveDirection,
  WytunnelAutoDirection,
  WytunnelConnectMode,
  WytunnelRelease,
} from "@amnezia/contracts";

import { resolveSecret } from "./apiKey.js";
import { flagOf, positionals } from "./args.js";

export type BridgeApi = <T>(path: string, init?: RequestInit) => Promise<T>;
/** A GET whose body is not JSON (a `.vpn` file), with its response headers. */
export type BridgeRawApi = (path: string) => Promise<{ body: Buffer; headers: Headers }>;

/** Same name and encoding as `BRIDGE_REGISTRATION_MARKER_HEADER` in @amnezia/contracts. */
export const REGISTRATION_MARKER_HEADER = "x-bridge-registration-marker";

type RouteState = "draft" | "active" | "retiring";
type RouteTransport = "frp_tcp" | "wytunnel" | "wypie";

type WireTransport = "faketcp" | "esp" | "l2tpv3";
type WireCipher = "chacha20poly1305" | "none";

type WytunnelConfigView = {
  connectMode?: WytunnelConnectMode;
  autoPreferredDirection?: WytunnelAutoDirection;
  autoFailoverDelaySec?: number;
  autoFailback?: boolean;
  autoFailbackProbeSec?: number;
  reverseTransportPort?: number | null;
  poolSize?: number;
  poolRotateIntervalSec?: number;
  poolRotateDrainSec?: number;
  keepaliveSec?: number;
  fec?: { k: number; m: number } | null;
  handshakeMode?: "none" | "tls_client_hello" | "http_ws_upgrade" | "custom";
  handshakeSni?: string | null;
  handshakePath?: string | null;
  handshakePacketData?: string | null;
  ebpfEnabled?: boolean;
  nodeTargetIp?: string | null;
  txTransport?: WireTransport;
  rxTransport?: WireTransport;
  fallbackTxTransports?: WireTransport[];
  fallbackRxTransports?: WireTransport[];
  fallbackDelaySec?: number;
  fallbackFailback?: boolean;
  fallbackProbeSec?: number;
  cipher?: WireCipher;
};

type RouteTelemetryView = {
  version?: string | null;
  mode?: "direct" | "pool" | "udp_relay" | "fabric";
  connectMode?: WytunnelConnectMode;
  activeDirection?: WytunnelActiveDirection;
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
  handshakeComplete?: boolean;
  weatherMode?: "Calm" | "Turbulent" | "SiegeLock" | "FailOpenHarvest";
  citadelAlive?: number;
  workhorseAlive?: number;
  quarantinedSlots?: number;
  activeEpoch?: number;
  ratchetCount?: number;
  gf256Recoveries?: number;
  chiralShifts?: number;
  synapsePhase?: string | null;
  localRxCarrierMask?: number | null;
  peerRxCarrierMask?: number | null;
  pathDecision?: string | null;
  bidirectionalDirect?: boolean | null;
  halfOpenHandshakes?: number | null;
  tlsStreamRotations?: number | null;
  quarantineTransitionsTotal?: number | null;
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
  fecRecovered?: number;
  fecLostGroups?: number;
  keepaliveResets?: number;
  failoversTotal?: number;
  failbacksTotal?: number;
  rotationsTotal?: number;
  txTransport?: WireTransport;
  rxTransport?: WireTransport;
  activeTxTransport?: WireTransport | null;
  activeRxTransport?: WireTransport | null;
  fallbackTxTransports?: WireTransport[];
  fallbackRxTransports?: WireTransport[];
  cipher?: WireCipher;
  transportFailoversTotal?: number;
  transportFailbacksTotal?: number;
};

type BridgeRouteSummary = {
  id: string;
  nodeId: string;
  nodeName?: string;
  publicUdpPort: number;
  state: RouteState;
  transport?: RouteTransport;
  transportPort?: number | null;
  transportConfig?: WytunnelConfigView;
  wypieConfig?: WypieConfigView;
  telemetry?: RouteTelemetryView | null;
  registration?: { status: string; marker?: string | null; observedAt?: string | null };
  verification?: RouteVerificationView;
};

/** `candidate` (draft/retiring) or `awg_path` (active, the node's regular AWG 3.1 result). */
type RouteVerificationView = {
  kind?: string;
  status: string;
  method?: string | null;
  verifiedAt?: string | null;
  checkedAt?: string | null;
  downloadOk?: boolean;
  error?: string | null;
};

function projectVerification(v: RouteVerificationView | undefined): Record<string, unknown> {
  if (v?.kind === "awg_path") {
    return {
      kind: "awg_path",
      status: v.status,
      checkedAt: nullable(v.checkedAt),
      ...(v.downloadOk !== undefined ? { downloadOk: v.downloadOk } : {}),
    };
  }
  return {
    kind: "candidate",
    status: v?.status ?? "none",
    method: nullable(v?.method),
    verifiedAt: nullable(v?.verifiedAt),
    error: nullable(v?.error),
  };
}

export type SetupCommands = {
  install?: string;
  dryRun?: string;
  checkTls?: string;
  remove?: string;
  bridgeInstall?: string;
  bridgeDryRun?: string;
  bridgeRemove?: string;
  disableFrpc?: string;
  disableFrps?: string;
  /** The digest-pinned image already in the bridge commands; null when none is available. */
  agentImage?: string | null;
};

export type BridgeView = {
  id: string;
  name: string;
  publicIpv4: string;
  controlTcpPort: number;
  udpPortStart: number;
  udpPortEnd: number;
  capacity: number;
  heldPorts: number;
  defaultTransport?: RouteTransport;
  frpsEnabled?: boolean;
  onlinePeerCount?: number;
  managementStatus: string;
  lastObservedAt: string | null;
  management?: BridgeManagementView | null;
  metrics?: { frpsTls?: BridgeFrpsTlsStatus };
  panelDns?: BridgePanelDnsStatus;
  panelDoorMode?: BridgePanelDoorMode;
  panelDoorLocalPort?: number;
  panelDoorSetup?: BridgePanelDoorSetup;
  routes: BridgeRouteSummary[];
  setupCommands?: SetupCommands | null;
};

/** Enrollment state and the agent's last report; the API never sends the credential. */
export type BridgeManagementView = {
  apiUrl?: string | null;
  enrolled?: boolean;
  enrolledAt?: string | null;
  agentVersion?: string | null;
  agentApiVersion?: number | null;
  agentCapabilities?: string[] | null;
  frpsVersion?: string | null;
  frpsReachable?: boolean | null;
  lastErrorCode?: string | null;
  lastPollAttemptAt?: string | null;
};

export type NodeRouteView = {
  id: string;
  bridgeId: string;
  publicUdpPort: number;
  frpProxyName?: string | null;
  state: RouteState;
  transport?: RouteTransport;
  transportPort?: number | null;
  transportConfig?: WytunnelConfigView;
  wypieConfig?: WypieConfigView;
  telemetry?: RouteTelemetryView | null;
  bridgeName?: string;
  bridgePublicIpv4?: string;
  bridgeManagementStatus?: string;
  bridgeLastObservedAt?: string | null;
  setupCommands?: SetupCommands | null;
  observedOnline?: boolean | null;
  observedAt?: string | null;
  registration?: { status: string; marker?: string | null; observedAt?: string | null };
  verification?: RouteVerificationView;
  verificationResult?: string | null;
  verificationMethod?: string | null;
  verificationError?: string | null;
  verifiedAt?: string | null;
  activatedAt?: string | null;
  retiringSince?: string | null;
};

export type NodeRoutesView = {
  nodeId: string;
  vpnEndpointRevision: number;
  activeRoute: NodeRouteView | null;
  drafts: NodeRouteView[];
  retiring: NodeRouteView[];
};

export type AgentUpdateOperationView = {
  operationId: string;
  state: string;
  requestedDigest: string;
  requestedVersion?: string | null;
  fromVersion?: string | null;
  requestedAt: string;
  sentAt?: string | null;
  acknowledgedAt?: string | null;
  lastCheckedAt?: string | null;
  notAfter?: string | null;
  acknowledgementOverdueSince?: string | null;
  contactLostSince?: string | null;
  errorCode?: string | null;
  result?: { finishedAt: string; errorCode: string | null } | null;
};

export type AgentUpdateView = {
  bridgeId: string;
  enrolled: boolean;
  installedVersion: string | null;
  updateSupported: boolean;
  jobsEnabled: boolean;
  offered: Array<{ image: string; repository: string; version: string; digest: string }>;
  operation: AgentUpdateOperationView | null;
  history: AgentUpdateOperationView[];
};

/** Explicit projection: the bounded operation fields, nothing else. */
export function projectAgentUpdateOperation(
  o: AgentUpdateOperationView | null | undefined,
): Record<string, unknown> | null {
  if (!o) return null;
  return {
    operationId: o.operationId,
    state: o.state,
    requestedDigest: o.requestedDigest,
    requestedVersion: nullable(o.requestedVersion),
    fromVersion: nullable(o.fromVersion),
    requestedAt: o.requestedAt,
    sentAt: nullable(o.sentAt),
    acknowledgedAt: nullable(o.acknowledgedAt),
    lastCheckedAt: nullable(o.lastCheckedAt),
    notAfter: nullable(o.notAfter),
    acknowledgementOverdueSince: nullable(o.acknowledgementOverdueSince),
    contactLostSince: nullable(o.contactLostSince),
    errorCode: nullable(o.errorCode),
    result: o.result ? { finishedAt: o.result.finishedAt, errorCode: nullable(o.result.errorCode) } : null,
  };
}

export function projectAgentUpdate(v: AgentUpdateView): Record<string, unknown> {
  return {
    bridgeId: v.bridgeId,
    enrolled: v.enrolled,
    installedVersion: nullable(v.installedVersion),
    updateSupported: v.updateSupported,
    jobsEnabled: v.jobsEnabled,
    offered: v.offered.map((o) => ({
      image: o.image,
      repository: o.repository,
      version: o.version,
      digest: o.digest,
    })),
    operation: projectAgentUpdateOperation(v.operation),
    history: v.history.map((o) => projectAgentUpdateOperation(o)),
  };
}

/** One readable line per operation; lost contact and a timeout are named, not hidden. */
export function describeAgentUpdateOperation(o: AgentUpdateOperationView): string[] {
  const lines = [
    `  ${o.operationId}  ${o.state}  ${show(o.fromVersion)} -> ${show(o.requestedVersion)}  requested ${o.requestedAt}`,
  ];
  if (o.state === "pickup_timeout") {
    lines.push(
      "    The agent confirmed the request expired before the host started it, so it will not be applied. It is not retried automatically: check the bridge host's updater (systemctl status amnezia-bridge-agent-update.path), then request again.",
    );
  }
  if (o.acknowledgementOverdueSince) {
    lines.push(
      `    acknowledgement overdue since ${o.acknowledgementOverdueSince}: the agent is reachable but the host has not started the update. The request stays outstanding until the agent confirms it expired; check systemctl status amnezia-bridge-agent-update.path on the bridge host.`,
    );
  }
  if (o.contactLostSince) {
    const started = o.state === "acknowledged" || o.state === "running";
    lines.push(
      started
        ? `    management contact lost since ${o.contactLostSince} (expected while the agent is replaced; waiting for the host's result)`
        : `    management contact lost since ${o.contactLostSince}, before the host acknowledged the request. The panel cannot tell whether the host started it, so the request stays outstanding; check that the agent and the SSH forwarding are up. It ends when the agent answers.`,
    );
  }
  if (o.errorCode) lines.push(`    code: ${o.errorCode}`);
  if (o.result) lines.push(`    finished ${o.result.finishedAt}`);
  return lines;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Write targets are UUIDs only: names are not unique and typos must not guess. */
export function requireUuid(value: string | undefined, what: string, usage: string): string {
  if (!value) throw new Error(usage);
  if (!UUID_RE.test(value)) {
    throw new Error(`${what} must be a UUID, got "${value}"\n${usage}`);
  }
  return value;
}

/** Parse an integer flag, or undefined when absent. Rejects junk instead of sending NaN. */
export function intFlag(args: string[], name: string): number | undefined {
  const raw = flagOf(args, name);
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) throw new Error(`--${name} must be a whole number, got "${raw}"`);
  return Number(raw);
}

const SETUP_KEYS = [
  "install",
  "dryRun",
  "checkTls",
  "remove",
  "bridgeInstall",
  "bridgeDryRun",
  "bridgeRemove",
  "disableFrpc",
  "disableFrps",
] as const;

function projectSetup(value: unknown): SetupCommands | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const out: SetupCommands = {};
  for (const key of SETUP_KEYS) {
    const item = (value as Record<string, unknown>)[key];
    if (typeof item === "string") out[key] = item;
  }
  const image = (value as Record<string, unknown>).agentImage;
  if (typeof image === "string" || image === null) out.agentImage = image;
  return Object.keys(out).length > 0 ? out : undefined;
}

const nullable = <T>(value: T | null | undefined): T | null => value ?? null;

/** The agent's enrollment and last report. The management URL is an internal address and is left out. */
function projectManagement(m: BridgeManagementView | null | undefined): Record<string, unknown> {
  return {
    enrolled: m?.enrolled ?? false,
    enrolledAt: nullable(m?.enrolledAt),
    agentVersion: nullable(m?.agentVersion),
    agentApiVersion: nullable(m?.agentApiVersion),
    agentCapabilities: nullable(m?.agentCapabilities),
    frpsVersion: nullable(m?.frpsVersion),
    frpsReachable: nullable(m?.frpsReachable),
    lastErrorCode: nullable(m?.lastErrorCode),
    lastPollAttemptAt: nullable(m?.lastPollAttemptAt),
  };
}

// The CLI ships without runtime dependencies. Select only known public fields.
function currentFrpsTls(bridge: BridgeView): BridgeFrpsTlsStatus | undefined {
  if (bridge.managementStatus !== "ok") return undefined;
  const status = bridge.metrics?.frpsTls;
  if (status?.state === "unconfigured") return { state: "unconfigured" };
  if (status?.state === "failed") {
    const reasons = ["config", "expired", "not_yet_valid", "wrong_ip", "untrusted", "unreachable", "handshake"];
    return reasons.includes(status.reason) ? { state: "failed", reason: status.reason } : undefined;
  }
  if (status?.state !== "verified" ||
    typeof status.expiresAt !== "string" || !Number.isFinite(Date.parse(status.expiresAt)) ||
    typeof status.fingerprintSha256 !== "string" || !/^[a-f0-9]{64}$/.test(status.fingerprintSha256) ||
    typeof status.expiresSoon !== "boolean" ||
    (status.matchesDeployed !== null && typeof status.matchesDeployed !== "boolean")) return undefined;
  return {
    state: "verified",
    expiresAt: new Date(status.expiresAt).toISOString(),
    fingerprintSha256: status.fingerprintSha256,
    expiresSoon: status.expiresSoon,
    matchesDeployed: status.matchesDeployed,
  };
}

/** Explicit projection: only typed non-secret fields reach --json output. */
export function projectBridge(b: BridgeView): Record<string, unknown> {
  const setup = projectSetup(b.setupCommands);
  const frpsTls = currentFrpsTls(b);
  return {
    id: b.id,
    name: b.name,
    publicIpv4: b.publicIpv4,
    controlTcpPort: b.controlTcpPort,
    udpPortStart: b.udpPortStart,
    udpPortEnd: b.udpPortEnd,
    capacity: b.capacity,
    heldPorts: b.heldPorts,
    ...(b.defaultTransport ? { defaultTransport: b.defaultTransport } : {}),
    ...(b.frpsEnabled !== undefined ? { frpsEnabled: b.frpsEnabled } : {}),
    ...(b.onlinePeerCount !== undefined ? { onlinePeerCount: b.onlinePeerCount } : {}),
    managementStatus: b.managementStatus,
    lastObservedAt: nullable(b.lastObservedAt),
    management: projectManagement(b.management),
    ...(frpsTls ? { frpsTls } : {}),
    ...(b.panelDns ? { panelDns: b.panelDns } : {}),
    ...(b.panelDoorMode ? { panelDoorMode: b.panelDoorMode } : {}),
    ...(b.panelDoorLocalPort !== undefined ? { panelDoorLocalPort: b.panelDoorLocalPort } : {}),
    ...(b.panelDoorSetup ? { panelDoorSetup: b.panelDoorSetup } : {}),
    routes: b.routes.map((r) => ({
      id: r.id,
      nodeId: r.nodeId,
      nodeName: nullable(r.nodeName),
      publicUdpPort: r.publicUdpPort,
      state: r.state,
      ...(r.transport ? { transport: r.transport } : {}),
      ...(r.transportPort !== undefined ? { transportPort: r.transportPort } : {}),
      ...(r.transportConfig ? { transportConfig: r.transportConfig } : {}),
      ...(r.wypieConfig ? { wypieConfig: r.wypieConfig } : {}),
      ...(r.telemetry !== undefined ? { telemetry: r.telemetry } : {}),
      registration: {
        status: r.registration?.status ?? "unknown",
        marker: nullable(r.registration?.marker),
        observedAt: nullable(r.registration?.observedAt),
      },
      verification: projectVerification(r.verification),
    })),
    ...(setup ? { setupCommands: setup } : {}),
  };
}

export function projectRoute(r: NodeRouteView): Record<string, unknown> {
  const setup = projectSetup(r.setupCommands);
  return {
    id: r.id,
    bridgeId: r.bridgeId,
    publicUdpPort: r.publicUdpPort,
    frpProxyName: nullable(r.frpProxyName),
    state: r.state,
    ...(r.transport ? { transport: r.transport } : {}),
    ...(r.transportPort !== undefined ? { transportPort: r.transportPort } : {}),
    ...(r.transportConfig ? { transportConfig: r.transportConfig } : {}),
    ...(r.wypieConfig ? { wypieConfig: r.wypieConfig } : {}),
    ...(r.telemetry !== undefined ? { telemetry: r.telemetry } : {}),
    bridgeName: nullable(r.bridgeName),
    bridgePublicIpv4: nullable(r.bridgePublicIpv4),
    bridgeManagementStatus: nullable(r.bridgeManagementStatus),
    bridgeLastObservedAt: nullable(r.bridgeLastObservedAt),
    observedOnline: nullable(r.observedOnline),
    observedAt: nullable(r.observedAt),
    registration: {
      status: r.registration?.status ?? "unknown",
      marker: nullable(r.registration?.marker),
      observedAt: nullable(r.registration?.observedAt),
    },
    verification: projectVerification(r.verification),
    verificationMethod: nullable(r.verificationMethod),
    verificationResult: nullable(r.verificationResult),
    verificationError: nullable(r.verificationError),
    verifiedAt: nullable(r.verifiedAt),
    activatedAt: nullable(r.activatedAt),
    retiringSince: nullable(r.retiringSince),
    ...(setup ? { setupCommands: setup } : {}),
  };
}

export function projectNodeRoutes(v: NodeRoutesView): Record<string, unknown> {
  return {
    nodeId: v.nodeId,
    vpnEndpointRevision: v.vpnEndpointRevision,
    activeRoute: v.activeRoute ? projectRoute(v.activeRoute) : null,
    drafts: v.drafts.map(projectRoute),
    retiring: v.retiring.map(projectRoute),
  };
}

/**
 * Reject what the parser would otherwise drop silently: a known value flag
 * written `--port 41005` (no `=`), unknown flags, and surplus positionals.
 */
export function assertStrictArgs(
  args: string[],
  opts: { positionals: number; valueFlags?: string[]; boolFlags?: string[]; usage: string },
): void {
  const valueFlags = opts.valueFlags ?? [];
  const boolFlags = ["confirm", "json", ...(opts.boolFlags ?? [])];
  for (const arg of args) {
    if (!arg.startsWith("--")) continue;
    const name = arg.slice(2).split("=")[0]!;
    if (valueFlags.includes(name)) {
      if (!arg.includes("=")) {
        throw new Error(`--${name} needs a value written as --${name}=<value>\n${opts.usage}`);
      }
    } else if (boolFlags.includes(name)) {
      if (arg.includes("=")) throw new Error(`--${name} takes no value\n${opts.usage}`);
    } else {
      throw new Error(`Unknown flag ${arg}\n${opts.usage}`);
    }
  }
  const extra = positionals(args);
  if (extra.length > opts.positionals) {
    throw new Error(`Unexpected argument "${extra[opts.positionals]}"\n${opts.usage}`);
  }
}

const BRIDGE_ERROR_HINTS: Record<string, string> = {
  BRIDGE_HAS_ROUTES:
    "The bridge still holds routes (draft, active or retiring). Release them with bridge-route-release first.",
  BRIDGE_ROUTE_ACTIVE:
    "That route is the node's active endpoint. Switch the node to another route or Direct first (bridge-route-direct).",
  BRIDGE_OBSERVATION_STALE:
    "The bridge has no fresh observation proving the state of this route. Wait for the bridge agent to report, then retry.",
  BRIDGE_REVISION_CONFLICT:
    "The node's endpoint changed since it was read. Re-run bridge-routes to see the current revision and try again.",
  BRIDGE_ROUTE_UNVERIFIED:
    "The route has no successful verification within the last 30 minutes for the observed registration. Verify it first.",
  BRIDGE_NODE_NOT_AWG31:
    "Only nodes serving AWG 3.1 can use a bridge route.",
  BRIDGE_NOT_FOUND: "No bridge with that id.",
  BRIDGE_ROUTE_NOT_FOUND:
    "No route with that id. Use bridge-routes <node-id> to list a node's routes; activation needs a route id from the bridge registry.",
  BRIDGE_IPV4_CONFLICT: "A bridge with that public IPv4 is already registered.",
  BRIDGE_ROUTE_PAIR_CONFLICT:
    "That node already holds a route on this bridge with a different port. Omit --port to reuse it.",
  BRIDGE_PORT_OUT_OF_RANGE: "The port is outside the bridge's UDP range.",
  BRIDGE_PORT_TAKEN: "That UDP port is already held on this bridge.",
  BRIDGE_WYPIE_PORT_TAKEN: "That WyPie UDP transport port is already used by another route on this node.",
  BRIDGE_POOL_EXHAUSTED: "The bridge has no free UDP port left in its range.",
  NODE_HAS_BRIDGE_ROUTES: "The node still holds bridge routes; release them first.",
  BRIDGE_JOBS_DISABLED:
    "Bridge jobs are disabled on this panel (VPN_BRIDGE_JOBS_ENABLED), so no probe check and no agent update can be queued. For a route, use --operator-verified --registration=<marker> instead.",
  BRIDGE_UNSUPPORTED_CAPABILITY:
    "No probe with the bridge-measurement capability is configured. Test the route with bridge-route-test-config, then use --operator-verified --registration=<marker>. (For bridge-enroll: the agent must speak management API v1 with the status.v1 capability. For bridge-agent-update: the installed agent does not report update.v1; update it on the host once.)",
  BRIDGE_PROBE_UNAVAILABLE:
    "No external probe is enabled. Test the route with bridge-route-test-config, then use --operator-verified --registration=<marker>.",
  BRIDGE_PROBE_CAPABILITY_MISSING:
    "The external probe has not reported bridge-measurement. Update or check the probe, or use bridge-route-test-config and --operator-verified --registration=<marker>.",
  BRIDGE_MANAGEMENT_URL_NOT_ALLOWED:
    "The panel may only reach hosts listed in VPN_BRIDGE_MANAGEMENT_HOSTS (default host.docker.internal; host:port entries pin the port). Use the forwarded address from the bridge host setup.",
  BRIDGE_IDENTITY_MISMATCH:
    "The agent at that address reports a different bridge id. Check the SSH forwarding port and the bridge id passed to the installer.",
  BRIDGE_AGENT_UNAUTHORIZED:
    "The agent rejected the API key. Re-read the token file on the bridge host and pipe it in with --api-key-file=-.",
  BRIDGE_AGENT_UNREACHABLE:
    "The agent did not answer. Check that its compose service is running and the SSH forwarding to the bridge host is up.",
  BRIDGE_UPDATE_IN_PROGRESS:
    "Another update of this bridge's agent is outstanding. Follow it with bridge-agent-log <bridge-id>; a request for the same image returns it.",
  BRIDGE_UPDATE_NOT_OFFERED:
    "The panel offers no such image. Run bridge-agent-update <bridge-id> to see the approved image (BRIDGE_AGENT_IMAGE_REPOSITORY on the panel, resolved by the worker).",
  BRIDGE_UPDATE_NOT_ENROLLED:
    "The bridge has no enrolled management endpoint. Run bridge-enroll first.",
  BRIDGE_CHECK_PENDING:
    "A probe check for an older registration of this route is still queued or running. Wait until bridge-routes shows its result, then ask again.",
  BRIDGE_TEST_KEY_WRONG_NODE: "The test key must be one of your own keys on the route's VPN node.",
  BRIDGE_TEST_KEY_UNSUITABLE:
    "The test key must be one of your own active AWG 3.1 keys (not AWG 2 and not the 2.0 fallback).",
  BRIDGE_TRANSPORT_UNSUPPORTED:
    "The bridge-agent is missing transport.v1 or the host transport applier unit. Update infra/bridge and bridge-agent first.",
  BRIDGE_TRANSPORT_FAILED: "The remote bridge transport operation failed on the bridge host.",
  NODE_TRANSPORT_UNSUPPORTED:
    "The node-agent does not have the host transport applier installed. Sync infra/node and run install-transport-applier.sh on the node host.",
  NODE_TRANSPORT_FAILED: "The remote node transport operation failed on the VPN node host.",
  WYTUNNEL_VERSION_UNSUPPORTED:
    "The resolved WyTunnel release does not meet the required minimum version (v0.3.0+ for reverse/auto, v0.4.0+ for ESP/L2TPv3/asymmetric transports).",
  WYPIE_VERSION_UNSUPPORTED:
    "The resolved WyPie release does not meet the required minimum version (v1.3.0+ for reverse/auto, v1.4.0+ for Synapse/L3.5/:443, v2.1.0+ for non-443/AnyIP/PQ/morph transports).",
  BRIDGE_REVERSE_PORT_CONFLICT:
    "That reverse transport port is reserved or already used by another route on this bridge.",
  BRIDGE_PANEL_DOOR_PORT_CONFLICT:
    "That panel door loopback port conflicts with a reserved bridge port.",
};

/** One readable line appended to the API error for a known bridge error code. */
export function bridgeErrorHint(code: string | undefined): string | undefined {
  return code ? BRIDGE_ERROR_HINTS[code] : undefined;
}

const show = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === "" ? "—" : String(value);

function describeRoute(route: NodeRouteView): string {
  const target = `${show(route.bridgePublicIpv4)}:${route.publicUdpPort}`;
  // The API computes registration and verification (unknown when stale or
  // uncovered); the stored-field fallback only serves an older API.
  const verification = route.verification;
  const verified =
    verification?.kind === "awg_path"
      ? `awg path ${verification.status}${verification.checkedAt ? ` (checked ${verification.checkedAt})` : ""}` +
        (verification.downloadOk !== undefined ? `, HTTPS download ${verification.downloadOk ? "ok" : "fail"}` : "")
      : verification
        ? `verification ${verification.status}${verification.verifiedAt ? ` ${verification.verifiedAt}` : ""}${verification.method ? ` (${verification.method})` : ""}${verification.error ? ` (${verification.error})` : ""}`
        : route.verificationResult === "success"
          ? `verified ${show(route.verifiedAt)} (${show(route.verificationMethod)})`
          : route.verificationResult
            ? `verification ${route.verificationResult}${route.verificationError ? ` (${route.verificationError})` : ""}`
            : "not verified";
  const observed = route.registration
    ? route.registration.status === "offline"
      ? "absent"
      : route.registration.status
    : route.observedOnline === true
      ? "online"
      : route.observedOnline === false
        ? "absent"
        : "unobserved";
  const transportTag =
    route.transport === "wypie"
      ? (() => {
          const tel = route.telemetry;
          const wpCfg = route.wypieConfig;
          const portPart = route.transportPort ? `:${route.transportPort}` : "";
          const connectMode = tel?.connectMode ?? wpCfg?.connectMode ?? "forward";
          const modePart =
            connectMode === "reverse" ? " rev" : connectMode === "auto" ? " auto" : "";
          const dirPart =
            tel?.activeDirection === "reverse"
              ? " <-"
              : tel?.activeDirection === "forward" && connectMode !== "forward"
                ? " ->"
                : "";
          const slots =
            tel?.citadelAlive !== undefined || tel?.workhorseAlive !== undefined
              ? ` C${tel.citadelAlive ?? 0}/W${tel.workhorseAlive ?? 0}`
              : "";
          const weather = tel?.weatherMode ? ` ${tel.weatherMode}` : "";
          const epoch = tel?.activeEpoch !== undefined ? ` E${tel.activeEpoch}` : "";
          const syn = tel?.synapsePhase ? ` syn=${tel.synapsePhase}` : "";
          const mask =
            tel?.localRxCarrierMask != null || tel?.peerRxCarrierMask != null
              ? ` mask=${tel.localRxCarrierMask ?? "-"}/${tel.peerRxCarrierMask ?? "-"}`
              : "";
          const dec = tel?.pathDecision ? ` dec=${tel.pathDecision}` : "";
          const bidir = tel?.bidirectionalDirect ? " bidir" : "";
          const ho = tel?.halfOpenHandshakes ? ` ho=${tel.halfOpenHandshakes}` : "";
          const tlsRot = tel?.tlsStreamRotations ? ` tlsrot=${tel.tlsStreamRotations}` : "";
          const qt = tel?.quarantineTransitionsTotal ? ` qt=${tel.quarantineTransitionsTotal}` : "";
          const fo = tel?.failoversTotal ? ` fo=${tel.failoversTotal}` : "";
          const fb = tel?.failbacksTotal ? ` fb=${tel.failbacksTotal}` : "";
          return `wypie${portPart}${modePart}${dirPart}${slots}${weather}${epoch}${syn}${mask}${dec}${bidir}${ho}${tlsRot}${qt}${fo}${fb}`;
        })()
      : route.transport === "wytunnel"
      ? (() => {
          const tel = route.telemetry;
          const cfg = route.transportConfig;
          const portPart = route.transportPort ? `:${route.transportPort}` : "";
          const txWire = tel?.activeTxTransport ?? tel?.txTransport ?? cfg?.txTransport ?? "faketcp";
          const rxWire = tel?.activeRxTransport ?? tel?.rxTransport ?? cfg?.rxTransport ?? "faketcp";
          const wirePart =
            txWire !== "faketcp" || rxWire !== "faketcp"
              ? txWire === rxWire
                ? ` ${txWire}`
                : ` ${txWire}->/${rxWire}<-`
              : "";
          const connectMode = tel?.connectMode ?? cfg?.connectMode ?? "forward";
          const modePart =
            connectMode === "reverse" ? " rev" : connectMode === "auto" ? " auto" : "";
          const dirPart =
            tel &&
            (tel.forwardHealthyStreams !== undefined ||
              tel.reverseHealthyStreams !== undefined)
              ? ` (${tel.forwardHealthyStreams ?? 0}f/${tel.reverseHealthyStreams ?? 0}r)`
              : "";
          const poolPart =
            tel?.mode === "pool" && tel.targetStreams !== undefined
              ? ` pool ${tel.healthyStreams ?? 0}/${tel.targetStreams}${dirPart}` +
                (tel.poolRttMs != null ? ` ${Math.round(tel.poolRttMs)}ms` : "") +
                (tel.rotationsTotal ? ` rot=${tel.rotationsTotal}` : "") +
                (tel.failoversTotal ? ` fo=${tel.failoversTotal}` : "") +
                (tel.failbacksTotal ? ` fb=${tel.failbacksTotal}` : "") +
                (tel.transportFailoversTotal ? ` tfo=${tel.transportFailoversTotal}` : "") +
                (tel.transportFailbacksTotal ? ` tfb=${tel.transportFailbacksTotal}` : "")
              : cfg?.poolSize
                ? ` pool=${cfg.poolSize}`
                : " direct";
          return `wytunnel${portPart}${wirePart}${modePart}${poolPart}`;
        })()
      : `proxy=${show(route.frpProxyName)}`;
  return `${route.id}  ${route.state}  ${show(route.bridgeName)} ${target}  ${transportTag}  ${observed}  ${verified}`;
}

/** Pure renderer for `bridge-routes`, kept separate so it is testable. */
export function renderNodeRoutes(view: NodeRoutesView): string[] {
  const lines = [
    `node ${view.nodeId}  endpoint revision ${view.vpnEndpointRevision}`,
    view.activeRoute
      ? `active: ${describeRoute(view.activeRoute)}`
      : "active: Direct (no bridge route)",
  ];
  lines.push(`drafts (${view.drafts.length}):`);
  for (const route of view.drafts) lines.push(`  ${describeRoute(route)}`);
  lines.push(`retiring (${view.retiring.length}):`);
  for (const route of view.retiring) lines.push(`  ${describeRoute(route)}`);
  return lines;
}

function describeFrps(m: BridgeManagementView | null | undefined, frpsEnabled?: boolean): string {
  if (frpsEnabled === false) return "disabled";
  if (!m || m.frpsReachable === null || m.frpsReachable === undefined) return "—";
  return m.frpsReachable ? show(m.frpsVersion) : "unreachable";
}

function describeFrpsTls(bridge: BridgeView): string {
  if (bridge.frpsEnabled === false) return "—";
  const status = currentFrpsTls(bridge);
  if (!status) return "—";
  if (status.state === "unconfigured") return "unconfigured";
  if (status.state === "failed") return status.reason;
  if (status.matchesDeployed === false) return "fingerprint mismatch";
  return status.expiresSoon ? `expires ${status.expiresAt.slice(0, 10)}` : "verified";
}

function renderBridgeTable(bridges: BridgeView[]): string[] {
  if (bridges.length === 0) return ["(no bridges)"];
  const header = ["id", "name", "ipv4", "transport", "mgmt", "agent", "frps", "tls", "ports", "routes", "observed"];
  const rows = bridges.map((bridge) => [
    bridge.id,
    bridge.name,
    bridge.publicIpv4,
    bridge.defaultTransport ?? "frp_tcp",
    bridge.managementStatus,
    show(bridge.management?.agentVersion),
    describeFrps(bridge.management, bridge.frpsEnabled),
    describeFrpsTls(bridge),
    `${bridge.heldPorts}/${bridge.capacity}`,
    String(bridge.routes.length),
    show(bridge.lastObservedAt),
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const fmt = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();
  return [fmt(header), ...rows.map(fmt)];
}

function printBridge(bridge: BridgeView): void {
  console.log(`bridge: ${bridge.name} (${bridge.id})`);
  console.log(
    `  ${bridge.publicIpv4}  control tcp ${bridge.controlTcpPort}  udp ${bridge.udpPortStart}-${bridge.udpPortEnd}  status ${bridge.managementStatus}`,
  );
  const setup = projectSetup(bridge.setupCommands);
  if (setup) {
    console.log("setup commands (run them on the bridge host yourself; copy infra/bridge/ to /opt/amnezia-bridge/ first):");
    for (const key of SETUP_KEYS) if (setup[key]) console.log(`  ${key}: ${setup[key]}`);
    console.log(
      setup.agentImage
        ? `  The commands carry the approved bridge-agent image (${setup.agentImage}).`
        : "  No approved bridge-agent image is available (set BRIDGE_AGENT_IMAGE_REPOSITORY on the panel and publish a bridge-agent release). Without --agent-image <name@sha256:digest> only frps is installed (exit 60).",
    );
  }
}

const json = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const confirmed = (args: string[]) => args.includes("--confirm");

function preview(lines: string[]): void {
  for (const line of lines) console.log(line);
  console.log("Nothing was changed. Re-run with --confirm to apply it.");
}

export async function cmdBridges(api: BridgeApi, args: string[]): Promise<void> {
  assertStrictArgs(args, { positionals: 0, usage: "Usage: bridges [--json]" });
  const bridges = await api<BridgeView[]>("/api/admin/vpn-bridges");
  if (args.includes("--json")) return json(bridges.map(projectBridge));
  for (const line of renderBridgeTable(bridges)) console.log(line);
}

function parseOnOffFlag(raw: string, flagName: string, usage: string): boolean {
  const norm = raw.trim().toLowerCase();
  if (norm === "on" || norm === "true") return true;
  if (norm === "off" || norm === "false") return false;
  throw new Error(`--${flagName} expects on/true or off/false, got "${raw}"\n${usage}`);
}

function parseTransportFlag(raw: string, flagName: string, usage: string): RouteTransport {
  const norm = raw.trim().toLowerCase();
  if (norm === "frp_tcp" || norm === "wytunnel" || norm === "wypie") return norm;
  throw new Error(`--${flagName} expects frp_tcp, wytunnel, or wypie, got "${raw}"\n${usage}`);
}

const WYTUNNEL_VALUE_FLAGS = [
  "transport",
  "transport-port",
  "enable-esp",
  "enable-tcp2",
  "enable-synapse",
  "l35-protos",
  "enable-icmp-reply",
  "enable-stun-morph",
  "tls-listen",
  "tls-remote",
  "tls-decoy",
  "tls-sni",
  "quic-bind",
  "quic-remote",
  "quic-decoy",
  "alt-tls-listen",
  "alt-tls-remote",
  "srtp-bind",
  "srtp-remote",
  "ssh-listen",
  "ssh-remote",
  "ssh-decoy",
  "tcp2-mode",
  "carrier-listener-side",
  "cdn-ws-listen",
  "cdn-ws-remote",
  "cdn-ws-host",
  "cdn-ws-path",
  "cdn-ws-tls",
  "cdn-ws-spki-pin",
  "turn-bind",
  "turn-relay",
  "turn-channel",
  "bridge-ipv6-anyip-prefix",
  "node-ipv6-anyip-prefix",
  "bridge-ipv6-anyip-addr",
  "node-ipv6-anyip-addr",
  "ipv6-anyip-zero-header",
  "chiral-bipartite-af",
  "pq-hybrid",
  "tls-pq-client-hello",
  "tls-stream-quantum-bytes",
  "adapt-probe-secs",
  "mirage-mode",
  "morph-profile",
  "parasite-profile",
  "tcp2-port-start",
  "tcp2-port-end",
  "citadel-slots",
  "workhorse-slots",
  "duty-quantum-bytes",
  "ratchet-interval",
  "canary",
  "canary-interval",
  "grant-pps",
  "connect-mode",
  "preferred-direction",
  "auto-failover-delay",
  "auto-failback",
  "auto-failback-probe",
  "reverse-port",
  "pool-size",
  "pool-rotate-interval",
  "pool-rotate-drain",
  "keepalive",
  "fec",
  "handshake",
  "handshake-sni",
  "handshake-path",
  "handshake-data",
  "ebpf",
  "node-target-ip",
  "wire-transport",
  "tx-transport",
  "rx-transport",
  "fallback-transport",
  "fallback-tx",
  "fallback-rx",
  "fallback-delay",
  "fallback-failback",
  "fallback-probe",
  "cipher",
];

type WypieConfigView = {
  enableEsp?: boolean;
  enableTcp2?: boolean;
  enableSynapse?: boolean;
  l35Protos?: string[];
  enableIcmpReply?: boolean;
  enableStunMorph?: boolean;
  tlsListen?: string | null;
  tlsRemote?: string | null;
  tlsDecoy?: string | null;
  tlsSni?: string | null;
  quicBind?: string | null;
  quicRemote?: string | null;
  quicDecoy?: string | null;
  altTlsListen?: string | null;
  altTlsRemote?: string | null;
  srtpBind?: string | null;
  srtpRemote?: string | null;
  sshListen?: string | null;
  sshRemote?: string | null;
  sshDecoy?: string | null;
  tcp2Mode?: "stateful" | "phantom" | "half-chiral";
  carrierListenerSide?: "auto" | "node" | "bridge";
  cdnWsListen?: string | null;
  cdnWsRemote?: string | null;
  cdnWsHost?: string | null;
  cdnWsPath?: string | null;
  cdnWsTls?: boolean;
  cdnWsSpkiPin?: string | null;
  turnBind?: string | null;
  turnRelay?: string | null;
  turnChannel?: number;
  bridgeIpv6AnyipPrefix?: string | null;
  nodeIpv6AnyipPrefix?: string | null;
  bridgeIpv6AnyipAddr?: string | null;
  nodeIpv6AnyipAddr?: string | null;
  ipv6AnyipZeroHeader?: boolean;
  chiralBipartiteAf?: boolean;
  pqHybrid?: boolean;
  tlsPqClientHello?: boolean;
  tlsStreamQuantumBytes?: number;
  adaptProbeSecs?: number;
  mirageMode?: "off" | "citadel" | "full";
  morphProfile?: "auto" | "uniform" | "srtp" | "quic" | "dns-edns0";
  parasiteProfile?: "off" | "openssh-git" | "webrtc-720p" | "dot-853";
  tcp2PortStart?: number;
  tcp2PortEnd?: number;
  citadelSlots?: number;
  workhorseSlots?: number;
  dutyQuantumBytes?: number;
  ratchetIntervalSecs?: number;
  enableCanary?: boolean;
  canaryIntervalMs?: number;
  grantPps?: number;
  nodeTargetIp?: string | null;
  connectMode?: WytunnelConnectMode;
  autoPreferredDirection?: WytunnelAutoDirection;
  autoFailoverDelaySec?: number;
  autoFailback?: boolean;
  autoFailbackProbeSec?: number;
  reverseTransportPort?: number | null;
};

function parseWytunnelOptions(args: string[], usage: string): {
  transport?: RouteTransport;
  transportPort?: number;
  transportConfig?: WytunnelConfigView;
  wypieConfig?: WypieConfigView;
} {
  const out: {
    transport?: RouteTransport;
    transportPort?: number;
    transportConfig?: WytunnelConfigView;
    wypieConfig?: WypieConfigView;
  } = {};
  const rawTransport = flagOf(args, "transport");
  if (rawTransport !== undefined) {
    out.transport = parseTransportFlag(rawTransport, "transport", usage);
  }
  const transportPort = intFlag(args, "transport-port");
  if (transportPort !== undefined) out.transportPort = transportPort;
  const wypieCfg: WypieConfigView = {};
  const rawEnableEsp = flagOf(args, "enable-esp");
  if (rawEnableEsp !== undefined) wypieCfg.enableEsp = parseOnOffFlag(rawEnableEsp, "enable-esp", usage);
  const rawEnableTcp2 = flagOf(args, "enable-tcp2");
  if (rawEnableTcp2 !== undefined) wypieCfg.enableTcp2 = parseOnOffFlag(rawEnableTcp2, "enable-tcp2", usage);
  const rawEnableSynapse = flagOf(args, "enable-synapse");
  if (rawEnableSynapse !== undefined) {
    wypieCfg.enableSynapse = parseOnOffFlag(rawEnableSynapse, "enable-synapse", usage);
  }
  const rawL35Protos = flagOf(args, "l35-protos");
  if (rawL35Protos !== undefined) {
    const lowered = rawL35Protos.trim().toLowerCase();
    if (lowered === "none" || lowered === "off" || lowered === "clear" || lowered === "") {
      wypieCfg.l35Protos = [];
    } else {
      const allowed = new Set([
        "esp",
        "gre",
        "l2tpv3",
        "mpls",
        "sit",
        "ipip",
        "udplite",
        "sctp",
        "ipcomp",
        "rohc",
        "wesp",
        "dccp",
        "ah",
        "etherip",
        "hip",
        "shim6",
      ]);
      const seen = new Set<string>();
      const list: string[] = [];
      for (const part of rawL35Protos.split(",")) {
        const p = part.trim().toLowerCase();
        if (!p) continue;
        if (!allowed.has(p)) {
          throw new Error(
            `--l35-protos entry "${part}" invalid (allowed: esp,gre,l2tpv3,mpls,sit,ipip,udplite,sctp,ipcomp,rohc,wesp,dccp,ah,etherip,hip,shim6)\n${usage}`,
          );
        }
        if (!seen.has(p)) {
          seen.add(p);
          list.push(p);
        }
      }
      wypieCfg.l35Protos = list;
    }
  }
  const rawEnableIcmpReply = flagOf(args, "enable-icmp-reply");
  if (rawEnableIcmpReply !== undefined) {
    wypieCfg.enableIcmpReply = parseOnOffFlag(rawEnableIcmpReply, "enable-icmp-reply", usage);
  }
  const rawEnableStunMorph = flagOf(args, "enable-stun-morph");
  if (rawEnableStunMorph !== undefined) {
    wypieCfg.enableStunMorph = parseOnOffFlag(rawEnableStunMorph, "enable-stun-morph", usage);
  }
  const clearableOpt = (raw: string | undefined): string | null | undefined => {
    if (raw === undefined) return undefined;
    const t = raw.trim();
    return t === "" || t.toLowerCase() === "none" || t.toLowerCase() === "clear" ? null : t;
  };
  const tlsListenVal = clearableOpt(flagOf(args, "tls-listen"));
  if (tlsListenVal !== undefined) wypieCfg.tlsListen = tlsListenVal;
  const tlsRemoteVal = clearableOpt(flagOf(args, "tls-remote"));
  if (tlsRemoteVal !== undefined) wypieCfg.tlsRemote = tlsRemoteVal;
  const tlsDecoyVal = clearableOpt(flagOf(args, "tls-decoy"));
  if (tlsDecoyVal !== undefined) wypieCfg.tlsDecoy = tlsDecoyVal;
  const tlsSniVal = clearableOpt(flagOf(args, "tls-sni"));
  if (tlsSniVal !== undefined) wypieCfg.tlsSni = tlsSniVal;
  const quicBindVal = clearableOpt(flagOf(args, "quic-bind"));
  if (quicBindVal !== undefined) wypieCfg.quicBind = quicBindVal;
  const quicRemoteVal = clearableOpt(flagOf(args, "quic-remote"));
  if (quicRemoteVal !== undefined) wypieCfg.quicRemote = quicRemoteVal;
  const quicDecoyVal = clearableOpt(flagOf(args, "quic-decoy"));
  if (quicDecoyVal !== undefined) wypieCfg.quicDecoy = quicDecoyVal;
  const altTlsListenVal = clearableOpt(flagOf(args, "alt-tls-listen"));
  if (altTlsListenVal !== undefined) wypieCfg.altTlsListen = altTlsListenVal;
  const altTlsRemoteVal = clearableOpt(flagOf(args, "alt-tls-remote"));
  if (altTlsRemoteVal !== undefined) wypieCfg.altTlsRemote = altTlsRemoteVal;
  const srtpBindVal = clearableOpt(flagOf(args, "srtp-bind"));
  if (srtpBindVal !== undefined) wypieCfg.srtpBind = srtpBindVal;
  const srtpRemoteVal = clearableOpt(flagOf(args, "srtp-remote"));
  if (srtpRemoteVal !== undefined) wypieCfg.srtpRemote = srtpRemoteVal;
  const sshListenVal = clearableOpt(flagOf(args, "ssh-listen"));
  if (sshListenVal !== undefined) wypieCfg.sshListen = sshListenVal;
  const sshRemoteVal = clearableOpt(flagOf(args, "ssh-remote"));
  if (sshRemoteVal !== undefined) wypieCfg.sshRemote = sshRemoteVal;
  const sshDecoyVal = clearableOpt(flagOf(args, "ssh-decoy"));
  if (sshDecoyVal !== undefined) wypieCfg.sshDecoy = sshDecoyVal;
  const rawTcp2Mode = flagOf(args, "tcp2-mode");
  if (rawTcp2Mode !== undefined) {
    const norm = rawTcp2Mode.trim().toLowerCase();
    if (norm !== "stateful" && norm !== "phantom" && norm !== "half-chiral") {
      throw new Error(
        `--tcp2-mode expects stateful, phantom, or half-chiral, got "${rawTcp2Mode}"\n${usage}`,
      );
    }
    wypieCfg.tcp2Mode = norm;
  }
  const rawCarrierListenerSide = flagOf(args, "carrier-listener-side");
  if (rawCarrierListenerSide !== undefined) {
    const norm = rawCarrierListenerSide.trim().toLowerCase();
    if (norm !== "auto" && norm !== "node" && norm !== "bridge") {
      throw new Error(
        `--carrier-listener-side expects auto, node, or bridge, got "${rawCarrierListenerSide}"\n${usage}`,
      );
    }
    wypieCfg.carrierListenerSide = norm;
  }
  const cdnWsListenVal = clearableOpt(flagOf(args, "cdn-ws-listen"));
  if (cdnWsListenVal !== undefined) wypieCfg.cdnWsListen = cdnWsListenVal;
  const cdnWsRemoteVal = clearableOpt(flagOf(args, "cdn-ws-remote"));
  if (cdnWsRemoteVal !== undefined) wypieCfg.cdnWsRemote = cdnWsRemoteVal;
  const cdnWsHostVal = clearableOpt(flagOf(args, "cdn-ws-host"));
  if (cdnWsHostVal !== undefined) wypieCfg.cdnWsHost = cdnWsHostVal;
  const cdnWsPathVal = clearableOpt(flagOf(args, "cdn-ws-path"));
  if (cdnWsPathVal !== undefined) wypieCfg.cdnWsPath = cdnWsPathVal;
  const rawCdnWsTls = flagOf(args, "cdn-ws-tls");
  if (rawCdnWsTls !== undefined) {
    wypieCfg.cdnWsTls = parseOnOffFlag(rawCdnWsTls, "cdn-ws-tls", usage);
  }
  const cdnWsSpkiPinVal = clearableOpt(flagOf(args, "cdn-ws-spki-pin"));
  if (cdnWsSpkiPinVal !== undefined) wypieCfg.cdnWsSpkiPin = cdnWsSpkiPinVal;
  const turnBindVal = clearableOpt(flagOf(args, "turn-bind"));
  if (turnBindVal !== undefined) wypieCfg.turnBind = turnBindVal;
  const turnRelayVal = clearableOpt(flagOf(args, "turn-relay"));
  if (turnRelayVal !== undefined) wypieCfg.turnRelay = turnRelayVal;
  const turnChannel = intFlag(args, "turn-channel");
  if (turnChannel !== undefined) wypieCfg.turnChannel = turnChannel;
  const bridgeIpv6AnyipPrefixVal = clearableOpt(flagOf(args, "bridge-ipv6-anyip-prefix"));
  if (bridgeIpv6AnyipPrefixVal !== undefined) {
    wypieCfg.bridgeIpv6AnyipPrefix = bridgeIpv6AnyipPrefixVal;
  }
  const nodeIpv6AnyipPrefixVal = clearableOpt(flagOf(args, "node-ipv6-anyip-prefix"));
  if (nodeIpv6AnyipPrefixVal !== undefined) {
    wypieCfg.nodeIpv6AnyipPrefix = nodeIpv6AnyipPrefixVal;
  }
  const bridgeIpv6AnyipAddrVal = clearableOpt(flagOf(args, "bridge-ipv6-anyip-addr"));
  if (bridgeIpv6AnyipAddrVal !== undefined) {
    wypieCfg.bridgeIpv6AnyipAddr = bridgeIpv6AnyipAddrVal;
  }
  const nodeIpv6AnyipAddrVal = clearableOpt(flagOf(args, "node-ipv6-anyip-addr"));
  if (nodeIpv6AnyipAddrVal !== undefined) {
    wypieCfg.nodeIpv6AnyipAddr = nodeIpv6AnyipAddrVal;
  }
  const rawIpv6AnyipZeroHeader = flagOf(args, "ipv6-anyip-zero-header");
  if (rawIpv6AnyipZeroHeader !== undefined) {
    wypieCfg.ipv6AnyipZeroHeader = parseOnOffFlag(
      rawIpv6AnyipZeroHeader,
      "ipv6-anyip-zero-header",
      usage,
    );
  }
  const rawChiralBipartiteAf = flagOf(args, "chiral-bipartite-af");
  if (rawChiralBipartiteAf !== undefined) {
    wypieCfg.chiralBipartiteAf = parseOnOffFlag(
      rawChiralBipartiteAf,
      "chiral-bipartite-af",
      usage,
    );
  }
  const rawPqHybrid = flagOf(args, "pq-hybrid");
  if (rawPqHybrid !== undefined) {
    wypieCfg.pqHybrid = parseOnOffFlag(rawPqHybrid, "pq-hybrid", usage);
  }
  const rawTlsPqClientHello = flagOf(args, "tls-pq-client-hello");
  if (rawTlsPqClientHello !== undefined) {
    wypieCfg.tlsPqClientHello = parseOnOffFlag(
      rawTlsPqClientHello,
      "tls-pq-client-hello",
      usage,
    );
  }
  const tlsStreamQuantumBytes = intFlag(args, "tls-stream-quantum-bytes");
  if (tlsStreamQuantumBytes !== undefined) {
    wypieCfg.tlsStreamQuantumBytes = tlsStreamQuantumBytes;
  }
  const adaptProbeSecs = intFlag(args, "adapt-probe-secs");
  if (adaptProbeSecs !== undefined) wypieCfg.adaptProbeSecs = adaptProbeSecs;
  const rawMirageMode = flagOf(args, "mirage-mode");
  if (rawMirageMode !== undefined) {
    const norm = rawMirageMode.trim().toLowerCase();
    if (norm !== "off" && norm !== "citadel" && norm !== "full") {
      throw new Error(
        `--mirage-mode expects off, citadel, or full, got "${rawMirageMode}"\n${usage}`,
      );
    }
    wypieCfg.mirageMode = norm;
  }
  const rawMorphProfile = flagOf(args, "morph-profile");
  if (rawMorphProfile !== undefined) {
    const norm = rawMorphProfile.trim().toLowerCase();
    if (
      norm !== "auto" &&
      norm !== "uniform" &&
      norm !== "srtp" &&
      norm !== "quic" &&
      norm !== "dns-edns0"
    ) {
      throw new Error(
        `--morph-profile expects auto, uniform, srtp, quic, or dns-edns0, got "${rawMorphProfile}"\n${usage}`,
      );
    }
    wypieCfg.morphProfile = norm;
  }
  const rawParasiteProfile = flagOf(args, "parasite-profile");
  if (rawParasiteProfile !== undefined) {
    const norm = rawParasiteProfile.trim().toLowerCase();
    if (
      norm !== "off" &&
      norm !== "openssh-git" &&
      norm !== "webrtc-720p" &&
      norm !== "dot-853"
    ) {
      throw new Error(
        `--parasite-profile expects off, openssh-git, webrtc-720p, or dot-853, got "${rawParasiteProfile}"\n${usage}`,
      );
    }
    wypieCfg.parasiteProfile = norm;
  }
  const tcp2PortStart = intFlag(args, "tcp2-port-start");
  if (tcp2PortStart !== undefined) wypieCfg.tcp2PortStart = tcp2PortStart;
  const tcp2PortEnd = intFlag(args, "tcp2-port-end");
  if (tcp2PortEnd !== undefined) wypieCfg.tcp2PortEnd = tcp2PortEnd;
  const citadelSlots = intFlag(args, "citadel-slots");
  if (citadelSlots !== undefined) wypieCfg.citadelSlots = citadelSlots;
  const workhorseSlots = intFlag(args, "workhorse-slots");
  if (workhorseSlots !== undefined) wypieCfg.workhorseSlots = workhorseSlots;
  const dutyQuantumBytes = intFlag(args, "duty-quantum-bytes");
  if (dutyQuantumBytes !== undefined) wypieCfg.dutyQuantumBytes = dutyQuantumBytes;
  const ratchetInterval = intFlag(args, "ratchet-interval");
  if (ratchetInterval !== undefined) wypieCfg.ratchetIntervalSecs = ratchetInterval;
  const rawCanary = flagOf(args, "canary");
  if (rawCanary !== undefined) wypieCfg.enableCanary = parseOnOffFlag(rawCanary, "canary", usage);
  const canaryInterval = intFlag(args, "canary-interval");
  if (canaryInterval !== undefined) wypieCfg.canaryIntervalMs = canaryInterval;
  const grantPps = intFlag(args, "grant-pps");
  if (grantPps !== undefined) wypieCfg.grantPps = grantPps;
  const cfg: WytunnelConfigView = {};
  const rawConnectMode = flagOf(args, "connect-mode");
  if (rawConnectMode !== undefined) {
    const norm = rawConnectMode.trim().toLowerCase();
    if (norm !== "forward" && norm !== "reverse" && norm !== "auto") {
      throw new Error(
        `--connect-mode expects forward, reverse, or auto, got "${rawConnectMode}"\n${usage}`,
      );
    }
    cfg.connectMode = norm;
  }
  const rawPreferred = flagOf(args, "preferred-direction");
  if (rawPreferred !== undefined) {
    const norm = rawPreferred.trim().toLowerCase();
    if (norm !== "forward" && norm !== "reverse") {
      throw new Error(
        `--preferred-direction expects forward or reverse, got "${rawPreferred}"\n${usage}`,
      );
    }
    cfg.autoPreferredDirection = norm;
  }
  const failoverDelay = intFlag(args, "auto-failover-delay");
  if (failoverDelay !== undefined) cfg.autoFailoverDelaySec = failoverDelay;
  const rawFailback = flagOf(args, "auto-failback");
  if (rawFailback !== undefined) {
    cfg.autoFailback = parseOnOffFlag(rawFailback, "auto-failback", usage);
  }
  const failbackProbe = intFlag(args, "auto-failback-probe");
  if (failbackProbe !== undefined) cfg.autoFailbackProbeSec = failbackProbe;
  const rawReversePort = flagOf(args, "reverse-port");
  if (rawReversePort !== undefined) {
    const norm = rawReversePort.trim().toLowerCase();
    if (norm === "auto" || norm === "clear" || norm === "none" || norm === "") {
      cfg.reverseTransportPort = null;
    } else if (/^\d+$/.test(norm)) {
      const parsedPort = Number(norm);
      if (parsedPort < 1 || parsedPort > 65535) {
        throw new Error(
          `--reverse-port expects a port (1-65535) or auto, got "${rawReversePort}"\n${usage}`,
        );
      }
      cfg.reverseTransportPort = parsedPort;
    } else {
      throw new Error(
        `--reverse-port expects a port (1-65535) or auto, got "${rawReversePort}"\n${usage}`,
      );
    }
  }
  const poolSize = intFlag(args, "pool-size");
  if (poolSize !== undefined) cfg.poolSize = poolSize;
  const rotateInterval = intFlag(args, "pool-rotate-interval");
  if (rotateInterval !== undefined) cfg.poolRotateIntervalSec = rotateInterval;
  const rotateDrain = intFlag(args, "pool-rotate-drain");
  if (rotateDrain !== undefined) cfg.poolRotateDrainSec = rotateDrain;
  const keepalive = intFlag(args, "keepalive");
  if (keepalive !== undefined) cfg.keepaliveSec = keepalive;
  const rawFec = flagOf(args, "fec");
  if (rawFec !== undefined) {
    const norm = rawFec.trim().toLowerCase();
    if (norm === "off" || norm === "none" || norm === "null") {
      cfg.fec = null;
    } else {
      const m = /^(\d+):(\d+)$/.exec(norm);
      if (!m) throw new Error(`--fec expects K:M (e.g. 20:1) or off, got "${rawFec}"\n${usage}`);
      cfg.fec = { k: Number(m[1]), m: Number(m[2]) };
    }
  }
  const rawHandshake = flagOf(args, "handshake");
  if (rawHandshake !== undefined) {
    const norm = rawHandshake.trim().toLowerCase();
    if (
      norm !== "none" &&
      norm !== "tls_client_hello" &&
      norm !== "http_ws_upgrade" &&
      norm !== "custom"
    ) {
      throw new Error(
        `--handshake expects none, tls_client_hello, http_ws_upgrade, or custom, got "${rawHandshake}"\n${usage}`,
      );
    }
    cfg.handshakeMode = norm;
  }
  const rawSni = flagOf(args, "handshake-sni");
  if (rawSni !== undefined) {
    const trimmed = rawSni.trim();
    const norm = trimmed.toLowerCase();
    cfg.handshakeSni = norm === "" || norm === "clear" || norm === "none" ? null : trimmed;
  }
  const rawPath = flagOf(args, "handshake-path");
  if (rawPath !== undefined) {
    const trimmed = rawPath.trim();
    const norm = trimmed.toLowerCase();
    cfg.handshakePath = norm === "" || norm === "clear" || norm === "none" ? null : trimmed;
  }
  const rawData = flagOf(args, "handshake-data");
  if (rawData !== undefined) {
    const trimmed = rawData.trim();
    const norm = trimmed.toLowerCase();
    cfg.handshakePacketData =
      norm === "" || norm === "clear" || norm === "none" ? null : trimmed;
  }
  const rawEbpf = flagOf(args, "ebpf");
  if (rawEbpf !== undefined) {
    cfg.ebpfEnabled = parseOnOffFlag(rawEbpf, "ebpf", usage);
  }
  const rawNodeTargetIp = flagOf(args, "node-target-ip");
  if (rawNodeTargetIp !== undefined) {
    const trimmed = rawNodeTargetIp.trim();
    const norm = trimmed.toLowerCase();
    cfg.nodeTargetIp = norm === "" || norm === "clear" || norm === "none" ? null : trimmed;
  }
  const parseWire = (raw: string, flag: string): WireTransport => {
    const norm = raw.trim().toLowerCase();
    if (norm === "faketcp" || norm === "esp" || norm === "l2tpv3") return norm;
    throw new Error(`--${flag} expects faketcp, esp, or l2tpv3, got "${raw}"\n${usage}`);
  };
  const parseWireList = (raw: string, flag: string): WireTransport[] => {
    const norm = raw.trim().toLowerCase();
    if (norm === "" || norm === "off" || norm === "none" || norm === "clear") return [];
    return norm
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item) => parseWire(item, flag));
  };
  const rawWire = flagOf(args, "wire-transport");
  if (rawWire !== undefined) {
    const mode = parseWire(rawWire, "wire-transport");
    cfg.txTransport = mode;
    cfg.rxTransport = mode;
  }
  const rawTx = flagOf(args, "tx-transport");
  if (rawTx !== undefined) cfg.txTransport = parseWire(rawTx, "tx-transport");
  const rawRx = flagOf(args, "rx-transport");
  if (rawRx !== undefined) cfg.rxTransport = parseWire(rawRx, "rx-transport");
  const rawFbBoth = flagOf(args, "fallback-transport");
  if (rawFbBoth !== undefined) {
    const list = parseWireList(rawFbBoth, "fallback-transport");
    cfg.fallbackTxTransports = list;
    cfg.fallbackRxTransports = list;
  }
  const rawFbTx = flagOf(args, "fallback-tx");
  if (rawFbTx !== undefined) cfg.fallbackTxTransports = parseWireList(rawFbTx, "fallback-tx");
  const rawFbRx = flagOf(args, "fallback-rx");
  if (rawFbRx !== undefined) cfg.fallbackRxTransports = parseWireList(rawFbRx, "fallback-rx");
  const fbDelay = intFlag(args, "fallback-delay");
  if (fbDelay !== undefined) cfg.fallbackDelaySec = fbDelay;
  const rawFbFailback = flagOf(args, "fallback-failback");
  if (rawFbFailback !== undefined) {
    cfg.fallbackFailback = parseOnOffFlag(rawFbFailback, "fallback-failback", usage);
  }
  const fbProbe = intFlag(args, "fallback-probe");
  if (fbProbe !== undefined) cfg.fallbackProbeSec = fbProbe;
  const rawCipher = flagOf(args, "cipher");
  if (rawCipher !== undefined) {
    const norm = rawCipher.trim().toLowerCase();
    if (norm !== "chacha20poly1305" && norm !== "none") {
      throw new Error(`--cipher expects chacha20poly1305 or none, got "${rawCipher}"\n${usage}`);
    }
    cfg.cipher = norm;
  }
  const sharedWypieKeys = [
    "nodeTargetIp",
    "connectMode",
    "autoPreferredDirection",
    "autoFailoverDelaySec",
    "autoFailback",
    "autoFailbackProbeSec",
    "reverseTransportPort",
  ] as const;
  if (out.transport !== "wytunnel") {
    for (const key of sharedWypieKeys) {
      if (cfg[key] !== undefined) {
        (wypieCfg as Record<string, unknown>)[key] = cfg[key];
        if (out.transport === "wypie") {
          delete cfg[key];
        }
      }
    }
  }
  if (Object.keys(cfg).length > 0) out.transportConfig = cfg;
  if (Object.keys(wypieCfg).length > 0) out.wypieConfig = wypieCfg;
  return out;
}

function printRouteSetupCommands(route: NodeRouteView): void {
  const setup = projectSetup(route.setupCommands);
  if (!setup) return;
  if (route.transport === "wypie") {
    console.log("setup commands (WyPie):");
    if (setup.dryRun) console.log(`  node dry-run:   ${setup.dryRun}`);
    if (setup.install) console.log(`  node install:   ${setup.install}`);
    if (setup.bridgeDryRun) console.log(`  bridge dry-run: ${setup.bridgeDryRun}`);
    if (setup.bridgeInstall) console.log(`  bridge install: ${setup.bridgeInstall}`);
    if (setup.disableFrpc) console.log(`  disable frpc:   ${setup.disableFrpc}`);
    if (setup.disableFrps) console.log(`  disable frps:   ${setup.disableFrps}`);
    return;
  }
  if (route.transport === "wytunnel") {
    console.log("setup commands (WyTunnel):");
    if (setup.dryRun) console.log(`  node dry-run:   ${setup.dryRun}`);
    if (setup.install) console.log(`  node install:   ${setup.install}`);
    if (setup.bridgeDryRun) console.log(`  bridge dry-run: ${setup.bridgeDryRun}`);
    if (setup.bridgeInstall) console.log(`  bridge install: ${setup.bridgeInstall}`);
    if (setup.disableFrpc) console.log(`  disable frpc:   ${setup.disableFrpc}`);
    if (setup.disableFrps) console.log(`  disable frps:   ${setup.disableFrps}`);
    return;
  }
  console.log("setup commands (run them on the node host yourself):");
  for (const key of SETUP_KEYS) if (setup[key]) console.log(`  ${key}: ${setup[key]}`);
  console.log("  The helper detects the local AWG port. If it asks, append --local-udp-port <udp> and/or --local-ip <ipv4> to install.");
  console.log("  An existing node gets install-frpc.sh by re-running scripts/add-node.sh (it re-syncs infra/node).");
}

export async function cmdBridgeAdd(api: BridgeApi, args: string[]): Promise<void> {
  const usage =
    "Usage: bridge-add --name=<name> --ipv4=<public ipv4> [--control-port=7000] [--udp-start=41000] [--udp-end=41031] [--default-transport=frp_tcp|wytunnel|wypie] [--frps=on|off] --confirm";
  assertStrictArgs(args, {
    positionals: 0,
    valueFlags: ["name", "ipv4", "control-port", "udp-start", "udp-end", "default-transport", "frps"],
    usage,
  });
  const name = flagOf(args, "name");
  const publicIpv4 = flagOf(args, "ipv4");
  if (!name || !publicIpv4) throw new Error(usage);
  const body: Record<string, unknown> = { name, publicIpv4 };
  const controlPort = intFlag(args, "control-port");
  const udpStart = intFlag(args, "udp-start");
  const udpEnd = intFlag(args, "udp-end");
  if (controlPort !== undefined) body.controlTcpPort = controlPort;
  if (udpStart !== undefined) body.udpPortStart = udpStart;
  if (udpEnd !== undefined) body.udpPortEnd = udpEnd;
  const rawDefaultTransport = flagOf(args, "default-transport");
  const defaultTransport =
    rawDefaultTransport !== undefined
      ? parseTransportFlag(rawDefaultTransport, "default-transport", usage)
      : undefined;
  if (defaultTransport !== undefined) {
    body.defaultTransport = defaultTransport;
  }
  const rawFrps = flagOf(args, "frps");
  const frpsEnabled =
    rawFrps !== undefined ? parseOnOffFlag(rawFrps, "frps", usage) : undefined;
  if (frpsEnabled !== undefined) {
    body.frpsEnabled = frpsEnabled;
  }
  if (!confirmed(args)) {
    return preview([
      `Would register bridge "${name}" at ${publicIpv4}` +
        (controlPort !== undefined ? ` control tcp ${controlPort}` : "") +
        (udpStart !== undefined || udpEnd !== undefined
          ? ` udp ${udpStart ?? "default"}-${udpEnd ?? "default"}`
          : "") +
        (defaultTransport ? ` default-transport=${defaultTransport}` : "") +
        (frpsEnabled !== undefined ? ` frps=${frpsEnabled ? "on" : "off"}` : "") +
        " (metadata only; nothing is installed on the host).",
    ]);
  }
  const bridge = await api<BridgeView>("/api/admin/vpn-bridges", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (args.includes("--json")) return json(projectBridge(bridge));
  printBridge(bridge);
}

export async function cmdBridgeUpdate(api: BridgeApi, args: string[]): Promise<void> {
  const usage =
    "Usage: bridge-update <bridge-id> [--name=<name>] [--panel-dns=<hostname|none>] [--panel-door-mode=direct|tunnel|auto] [--panel-door-port=<1024..65535>] [--reachability=on|off] [--default-transport=frp_tcp|wytunnel|wypie] [--frps=on|off] [--json]";
  assertStrictArgs(args, {
    positionals: 1,
    valueFlags: [
      "name",
      "panel-dns",
      "panel-door-mode",
      "panel-door-port",
      "reachability",
      "default-transport",
      "frps",
    ],
    usage,
  });
  const id = requireUuid(positionals(args)[0], "bridge-id", usage);
  const body: Record<string, unknown> = {};
  const rawName = flagOf(args, "name");
  if (rawName !== undefined) {
    const trimmed = rawName.trim();
    if (!trimmed) throw new Error(`--name must not be empty\n${usage}`);
    body.name = trimmed;
  }
  const rawPanelDns = flagOf(args, "panel-dns");
  if (rawPanelDns !== undefined) {
    const trimmed = rawPanelDns.trim();
    body.panelDnsHostname =
      trimmed === "" || trimmed === "none" || trimmed === "null" ? null : trimmed;
  }
  const rawPanelDoorMode = flagOf(args, "panel-door-mode");
  if (rawPanelDoorMode !== undefined) {
    const norm = rawPanelDoorMode.trim().toLowerCase();
    if (norm !== "direct" && norm !== "tunnel" && norm !== "auto") {
      throw new Error(
        `--panel-door-mode expects direct, tunnel, or auto, got "${rawPanelDoorMode}"\n${usage}`,
      );
    }
    body.panelDoorMode = norm;
  }
  const panelDoorPort = intFlag(args, "panel-door-port");
  if (panelDoorPort !== undefined) {
    if (panelDoorPort < 1024 || panelDoorPort > 65535) {
      throw new Error(`--panel-door-port must be in 1024..65535, got "${panelDoorPort}"\n${usage}`);
    }
    body.panelDoorLocalPort = panelDoorPort;
  }
  const rawReachability = flagOf(args, "reachability");
  if (rawReachability !== undefined) {
    body.reachabilityEnabled = parseOnOffFlag(rawReachability, "reachability", usage);
  }
  const rawDefaultTransport = flagOf(args, "default-transport");
  if (rawDefaultTransport !== undefined) {
    body.defaultTransport = parseTransportFlag(rawDefaultTransport, "default-transport", usage);
  }
  const rawFrps = flagOf(args, "frps");
  if (rawFrps !== undefined) {
    body.frpsEnabled = parseOnOffFlag(rawFrps, "frps", usage);
  }
  if (Object.keys(body).length === 0) throw new Error(usage);
  const bridge = await api<BridgeView>(`/api/admin/vpn-bridges/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (args.includes("--json")) return json(projectBridge(bridge));
  console.log(`bridge ${bridge.name} (${bridge.id}) updated: ${Object.keys(body).join(", ")}`);
  if (bridge.panelDns) {
    console.log(`  panel DNS: ${bridge.panelDns.hostname ?? "—"} (${bridge.panelDns.state})`);
  }
  if (bridge.panelDoorSetup && bridge.panelDoorSetup.mode !== "direct") {
    console.log(
      `  panel door: ${bridge.panelDoorSetup.mode} (127.0.0.1:${bridge.panelDoorSetup.localPort})`,
    );
    if (bridge.panelDoorSetup.tunnelCommand) {
      console.log(`  panel host tunnel: ${bridge.panelDoorSetup.tunnelCommand}`);
    }
    console.log("  bridge HAProxy backend snippet:");
    for (const line of bridge.panelDoorSetup.haproxyBackendSnippet.split("\n")) {
      console.log(`    ${line}`);
    }
  }
  if (body.frpsEnabled === false) {
    console.log("  To free RAM/CPU on the bridge host, run: sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --disable");
  } else if (body.frpsEnabled === true) {
    console.log("  To start frps on the bridge host, run: sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --enable");
  }
}

export async function cmdBridgeEligibility(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-eligibility <node-id> [--json]";
  assertStrictArgs(args, { positionals: 1, usage });
  const nodeId = requireUuid(positionals(args)[0], "node-id", usage);
  const view = await api<BridgeEligibility>(
    `/api/admin/nodes/${nodeId}/vpn-bridge-eligibility`,
  );
  if (args.includes("--json")) return json(view);
  console.log(`node ${view.nodeId}: bridge eligibility`);
  console.log(`  total:            ${view.total}`);
  console.log(`  awg31 eligible:   ${view.awg31Eligible}`);
  console.log(`  awg20 direct:     ${view.awg20Direct}`);
  console.log(`  awg2 native:      ${view.awg2NativeDirect}`);
  console.log(`  unsupported:      ${view.unsupported}`);
  if (view.unsupportedKeyIds.length > 0) {
    console.log(`  unsupported keys: ${view.unsupportedKeyIds.join(", ")}`);
  }
}

export async function cmdInfrastructure(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: infrastructure [--json]";
  assertStrictArgs(args, { positionals: 0, usage });
  const items = await api<InfrastructureItem[]>("/api/admin/infrastructure");
  if (args.includes("--json")) {
    return json(
      items.map((item) =>
        item.kind === "bridge"
          ? { kind: "bridge", ...projectBridge(item as unknown as BridgeView) }
          : item,
      ),
    );
  }
  if (items.length === 0) {
    console.log("(no infrastructure)");
    return;
  }
  const header = ["kind", "id", "name", "state", "detail"];
  const rows = items.map((item) =>
    item.kind === "vpn"
      ? [
          "vpn",
          item.id,
          item.name,
          item.lastError ? "error" : item.enabled ? "enabled" : "disabled",
          `${item.protocol ?? "—"} peers ${item.peerCount ?? 0}/${item.maxPeers ?? "—"}` +
            (item.activeRoute ? ` via :${item.activeRoute.publicUdpPort}` : " direct"),
        ]
      : [
          "bridge",
          item.id,
          item.name,
          item.managementStatus,
          `${item.publicIpv4} ports ${item.heldPorts}/${item.capacity}`,
        ],
  );
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => r[i]!.length)),
  );
  const fmt = (cells: string[]) =>
    cells.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();
  for (const line of [fmt(header), ...rows.map(fmt)]) console.log(line);
}

/** Seams for tests: how the key is read and how its permissions are inspected. */
export type EnrollDeps = {
  readFile?: (path: string) => string;
  /** Permission bits of a key file; undefined skips the check (stdin, non-POSIX hosts). */
  fileMode?: (path: string) => number | undefined;
};

const defaultFileMode = (path: string): number | undefined =>
  process.platform === "win32" ? undefined : statSync(path).mode & 0o777;

export async function cmdBridgeEnroll(
  api: BridgeApi,
  args: string[],
  _raw?: BridgeRawApi,
  deps: EnrollDeps = {},
): Promise<void> {
  const usage =
    "Usage: bridge-enroll <bridge-id> --api-url=<http://host.docker.internal:PORT> --api-key-file=<path|-> --confirm";
  assertStrictArgs(args, { positionals: 1, valueFlags: ["api-url", "api-key-file"], usage });
  const id = requireUuid(positionals(args)[0], "bridge-id", usage);
  const managementApiUrl = flagOf(args, "api-url");
  const keyFile = flagOf(args, "api-key-file");
  if (!managementApiUrl || !keyFile) throw new Error(usage);
  if (!confirmed(args)) {
    // Nothing is read here: a preview must not consume stdin or touch the key.
    return preview([
      `Would enroll bridge ${id} with management API ${managementApiUrl}, reading the key from ${keyFile === "-" ? "stdin" : keyFile}.`,
      "The panel checks the agent's bridge id and status capability before it stores the key encrypted.",
    ]);
  }
  if (keyFile !== "-") {
    const mode = (deps.fileMode ?? defaultFileMode)(keyFile);
    if (mode !== undefined && (mode & 0o077) !== 0) {
      throw new Error(
        `API key file ${keyFile} is accessible by group or others (mode ${mode.toString(8)}); run chmod 600 on it or pipe it with --api-key-file=-`,
      );
    }
  }
  const apiKey = resolveSecret(args, "api-key", deps.readFile);
  if (!apiKey) throw new Error(usage);
  const bridge = await api<BridgeView>(`/api/admin/vpn-bridges/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ managementApiUrl, apiKey }),
  });
  // Identity and capabilities only: no URL, no key, no setup commands.
  const m = bridge.management;
  const summary = {
    id: bridge.id,
    name: bridge.name,
    managementStatus: bridge.managementStatus,
    agentVersion: nullable(m?.agentVersion),
    agentApiVersion: nullable(m?.agentApiVersion),
    agentCapabilities: nullable(m?.agentCapabilities),
    frpsVersion: nullable(m?.frpsVersion),
    frpsReachable: nullable(m?.frpsReachable),
  };
  if (args.includes("--json")) return json(summary);
  console.log(`bridge ${summary.name} (${summary.id}) enrolled: management ${summary.managementStatus}`);
  console.log(
    `  agent ${show(summary.agentVersion)} api v${show(summary.agentApiVersion)}  capabilities: ${summary.agentCapabilities?.join(", ") || "—"}`,
  );
  console.log(`  frps ${describeFrps(m, bridge.frpsEnabled)}`);
}

/**
 * `bridge-agent-update <bridge-id> [--confirm]`. Without --confirm it only
 * shows the installed version, the approved image the panel offers and the
 * outstanding or last operation. With --confirm it requests exactly the
 * offered digest (never a tag, never an argument): a repeat of the
 * outstanding request returns that operation.
 */
export async function cmdBridgeAgentUpdate(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-agent-update <bridge-id> [--confirm] [--json]";
  assertStrictArgs(args, { positionals: 1, usage });
  const id = requireUuid(positionals(args)[0], "bridge-id", usage);
  const view = await api<AgentUpdateView>(`/api/admin/vpn-bridges/${id}/agent-update`);
  const offered = view.offered[0];
  if (!confirmed(args)) {
    if (args.includes("--json")) return json(projectAgentUpdate(view));
    const lines = [
      `bridge ${id}: agent ${show(view.installedVersion)} installed`,
      offered
        ? `  offered: ${offered.version}  ${offered.image}`
        : "  offered: none (BRIDGE_AGENT_IMAGE_REPOSITORY is not set or no release is resolved yet)",
      view.updateSupported
        ? "  The agent reports update.v1."
        : "  The installed agent does not report update.v1; it cannot be updated from the panel.",
    ];
    if (!view.jobsEnabled) lines.push("  Bridge jobs are disabled (VPN_BRIDGE_JOBS_ENABLED): a request is refused.");
    if (view.operation) {
      lines.push("  operation:", ...describeAgentUpdateOperation(view.operation));
    }
    return preview(lines);
  }
  // Only the currently offered approved digest is ever requested. An
  // outstanding operation of the same image is returned by the API; of another
  // image it is its typed 409.
  if (!offered) {
    throw new Error(
      "The panel offers no approved bridge-agent image, so there is nothing to request; run bridge-agent-update <bridge-id> without --confirm to see why",
    );
  }
  if (!args.includes("--json")) console.log(`Requesting ${offered.image}`);
  const result = await api<{ created: boolean; operation: AgentUpdateOperationView }>(
    `/api/admin/vpn-bridges/${id}/agent-update`,
    { method: "POST", body: JSON.stringify({ imageDigest: offered.digest }) },
  );
  if (args.includes("--json")) {
    return json({ created: result.created, operation: projectAgentUpdateOperation(result.operation) });
  }
  console.log(
    result.created
      ? `bridge ${id}: update to ${show(result.operation.requestedVersion)} requested`
      : `bridge ${id}: the same update is already outstanding`,
  );
  for (const line of describeAgentUpdateOperation(result.operation)) console.log(line);
  console.log(`Follow it with: bridge-agent-log ${id}`);
}

/** `bridge-agent-log <bridge-id> [--json]`: the current or last update and the history. */
export async function cmdBridgeAgentLog(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-agent-log <bridge-id> [--json]";
  assertStrictArgs(args, { positionals: 1, usage });
  const id = requireUuid(positionals(args)[0], "bridge-id", usage);
  const view = await api<AgentUpdateView>(`/api/admin/vpn-bridges/${id}/agent-update`);
  if (args.includes("--json")) return json(projectAgentUpdate(view));
  console.log(`bridge ${id}: agent ${show(view.installedVersion)} installed`);
  if (!view.operation) {
    console.log("  no agent update was requested");
    return;
  }
  console.log("  latest:");
  for (const line of describeAgentUpdateOperation(view.operation)) console.log(line);
  if (view.history.length > 0) {
    console.log("  earlier:");
    for (const operation of view.history) {
      for (const line of describeAgentUpdateOperation(operation)) console.log(line);
    }
  }
}

type RollbackPreflightView = {
  activeAssignments: { count: number; nodeIds: string[] };
  outstandingAgentUpdates: { count: number; bridgeIds: string[] };
  pendingJobs: { count: number; byType: Record<string, number> };
  jobsEnabled: boolean;
  readyForPreBridgeRollback: boolean;
  blockingReasons?: string[];
};

/** `bridge-rollback-preflight [--json]`: read-only; the exit code stays 0 either way. */
export async function cmdBridgeRollbackPreflight(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-rollback-preflight [--json]";
  assertStrictArgs(args, { positionals: 0, usage });
  const view = await api<RollbackPreflightView>("/api/admin/vpn-bridges/rollback-preflight");
  if (args.includes("--json")) return json(view);
  const { activeAssignments, outstandingAgentUpdates, pendingJobs } = view;
  console.log(
    `active bridge assignments: ${activeAssignments.count}` +
      (activeAssignments.count > 0 ? ` (nodes ${activeAssignments.nodeIds.join(", ")}; switch each to Direct)` : ""),
  );
  console.log(
    `outstanding bridge-agent updates: ${outstandingAgentUpdates.count}` +
      (outstandingAgentUpdates.count > 0
        ? ` (bridges ${outstandingAgentUpdates.bridgeIds.join(", ")}; wait for a terminal state, see bridge-agent-log)`
        : ""),
  );
  const types = Object.entries(pendingJobs.byType)
    .map(([type, count]) => `${type} ${count}`)
    .join(", ");
  console.log(`pending bridge jobs: ${pendingJobs.count}${types ? ` (${types})` : ""}`);
  console.log(
    `VPN_BRIDGE_JOBS_ENABLED: ${view.jobsEnabled ? "true (set it to false first, then recheck)" : "false"}`,
  );
  console.log(
    view.readyForPreBridgeRollback
      ? "ready for pre-bridge rollback: yes"
      : "ready for pre-bridge rollback: NO",
  );
  if (!view.readyForPreBridgeRollback && view.blockingReasons?.length) {
    console.log(`blocked by: ${view.blockingReasons.join(", ")}`);
  }
}

export async function cmdWytunnelRelease(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: wytunnel-release [--refresh] [--json]";
  assertStrictArgs(args, { positionals: 0, boolFlags: ["refresh"], usage });
  const refresh = args.includes("--refresh");
  const release = await api<WytunnelRelease>(
    refresh ? "/api/admin/wytunnel/release/refresh" : "/api/admin/wytunnel/release",
    refresh ? { method: "POST" } : undefined,
  );
  if (args.includes("--json")) return json(release);
  console.log(`wytunnel release: ${release.tag} (${release.source})`);
  console.log(`  repository: ${release.repository}`);
  console.log(`  url:        ${release.htmlUrl}`);
  if (release.publishedAt) console.log(`  published:  ${release.publishedAt}`);
  for (const arch of ["amd64", "arm64"] as const) {
    const asset = release.assets[arch];
    if (asset) {
      console.log(`  ${arch}:     ${asset.name}${asset.sha256 ? `  sha256=${asset.sha256}` : ""}`);
    }
  }
  console.log(
    "Setup commands returned by bridge-routes / bridge-route-transport include --version for atomic upgrade with rollback.",
  );
}

export async function cmdBridgeDelete(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-delete <bridge-id> --confirm";
  assertStrictArgs(args, { positionals: 1, usage });
  const id = requireUuid(positionals(args)[0], "bridge-id", usage);
  if (!confirmed(args)) {
    return preview([`Would delete bridge ${id} (refused by the API while it holds routes).`]);
  }
  await api(`/api/admin/vpn-bridges/${id}`, { method: "DELETE" });
  console.log(`bridge ${id} deleted`);
}

export async function cmdBridgeRoutes(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-routes <node-id> [--json]";
  assertStrictArgs(args, { positionals: 1, usage });
  const nodeId = requireUuid(positionals(args)[0], "node-id", usage);
  const view = await api<NodeRoutesView>(`/api/admin/nodes/${nodeId}/vpn-bridge-routes`);
  if (args.includes("--json")) return json(projectNodeRoutes(view));
  for (const line of renderNodeRoutes(view)) console.log(line);
}

export async function cmdBridgeRoutePrepare(api: BridgeApi, args: string[]): Promise<void> {
  const usage =
    "Usage: bridge-route-prepare <node-id> <bridge-id> [--port=<udp port>] [--transport=frp_tcp|wytunnel|wypie] [--transport-port=<port>] [--connect-mode=forward|reverse|auto] [--reverse-port=<port|auto>] [--preferred-direction=forward|reverse] [--auto-failover-delay=<5..300>] [--auto-failback=on|off] [--auto-failback-probe=<30..3600>] [--pool-size=<0..64>] [--pool-rotate-interval=<sec>] [--pool-rotate-drain=<sec>] [--keepalive=<sec>] [--fec=<K:M|off>] [--handshake=<none|tls_client_hello|http_ws_upgrade|custom>] [--handshake-sni=<host|clear>] [--handshake-path=<path|clear>] [--handshake-data=<base64|clear>] [--ebpf=on|off] --confirm";
  assertStrictArgs(args, { positionals: 2, valueFlags: ["port", ...WYTUNNEL_VALUE_FLAGS], usage });
  const [rawNode, rawBridge] = positionals(args);
  const nodeId = requireUuid(rawNode, "node-id", usage);
  const bridgeId = requireUuid(rawBridge, "bridge-id", usage);
  const port = intFlag(args, "port");
  const wt = parseWytunnelOptions(args, usage);
  if (!confirmed(args)) {
    return preview([
      `Would reserve a bridge UDP port (${port !== undefined ? `requested ${port}` : "first free"}) on bridge ${bridgeId} for node ${nodeId}` +
        (wt.transport ? ` using transport ${wt.transport}` : "") +
        ".",
    ]);
  }
  const body: Record<string, unknown> = { bridgeId, ...wt };
  if (port !== undefined) body.publicUdpPort = port;
  const result = await api<{ created: boolean; route: NodeRouteView }>(
    `/api/admin/nodes/${nodeId}/vpn-bridge-routes`,
    { method: "POST", body: JSON.stringify(body) },
  );
  if (args.includes("--json")) {
    return json({ created: result.created, route: projectRoute(result.route) });
  }
  const { route } = result;
  console.log(result.created ? "route reserved:" : "route already held (unchanged):");
  console.log(`  id ${route.id}`);
  console.log(`  bridge ${show(route.bridgePublicIpv4)} (${show(route.bridgeName)})`);
  console.log(`  public udp port ${route.publicUdpPort}`);
  console.log(
    `  transport ${route.transport ?? "frp_tcp"}${route.transportPort ? ` (port ${route.transportPort})` : ""}`,
  );
  if (route.transport !== "wytunnel" && route.transport !== "wypie") {
    console.log(`  proxy name ${show(route.frpProxyName)}`);
  }
  console.log(`  state ${route.state}`);
  printRouteSetupCommands(route);
}

type ApplyRouteTransportResultView = {
  ok: boolean;
  routeId: string;
  transport: RouteTransport;
  mode: "apply" | "stop";
  nodeTargetIp: string;
  rolledBack?: boolean;
  connected?: boolean | null;
  steps: Array<{
    target: "bridge" | "node";
    action: string;
    ok: boolean;
    message: string;
    durationMs: number;
  }>;
};

type ApplyBridgeFrpsResultView = {
  ok: boolean;
  bridgeId: string;
  frpsEnabled: boolean;
  message: string;
};

function printApplySteps(result: ApplyRouteTransportResultView): void {
  console.log(
    `transport ${result.mode} (${result.transport}) for route ${result.routeId} -> ${result.ok ? "OK" : "FAILED"}` +
      (result.nodeTargetIp ? ` (node target ${result.nodeTargetIp})` : "") +
      (result.rolledBack ? " [ROLLED BACK]" : ""),
  );
  if (result.connected === false) {
    console.log("  warning: applied, but not connected yet; check the route status");
  }
  for (const step of result.steps) {
    console.log(
      `  [${step.ok ? "ok" : "FAIL"}] ${step.target}:${step.action} (${step.durationMs}ms): ${step.message}`,
    );
  }
}

export async function cmdBridgeRouteTransport(api: BridgeApi, args: string[]): Promise<void> {
  const usage =
    "Usage: bridge-route-transport <route-id> [--transport=frp_tcp|wytunnel|wypie] [--transport-port=<port>] [--connect-mode=forward|reverse|auto] [--reverse-port=<port|auto>] [--preferred-direction=forward|reverse] [--auto-failover-delay=<5..300>] [--auto-failback=on|off] [--auto-failback-probe=<30..3600>] [--pool-size=<0..64>] [--pool-rotate-interval=<sec>] [--pool-rotate-drain=<sec>] [--keepalive=<sec>] [--fec=<K:M|off>] [--handshake=<none|tls_client_hello|http_ws_upgrade|custom>] [--handshake-sni=<host|clear>] [--handshake-path=<path|clear>] [--handshake-data=<base64|clear>] [--ebpf=on|off] [--node-target-ip=<ipv4|clear>] [--apply] --confirm";
  assertStrictArgs(args, {
    positionals: 1,
    valueFlags: WYTUNNEL_VALUE_FLAGS,
    boolFlags: ["apply"],
    usage,
  });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  const apply = args.includes("--apply");
  const wt = parseWytunnelOptions(args, usage);
  if (Object.keys(wt).length === 0 && !apply) throw new Error(usage);
  if (!confirmed(args)) {
    const lines: string[] = [];
    if (Object.keys(wt).length > 0) {
      lines.push(`Would update transport settings for route ${routeId}: ${JSON.stringify(wt)}.`);
    }
    if (apply) {
      lines.push(`Would apply live transport takeover on node and bridge for route ${routeId}.`);
    }
    return preview(lines);
  }
  const route =
    Object.keys(wt).length > 0
      ? await api<NodeRouteView>(`/api/admin/vpn-bridge-routes/${routeId}/transport`, {
          method: "PATCH",
          body: JSON.stringify(wt),
        })
      : undefined;

  let applyResult: ApplyRouteTransportResultView | undefined;
  if (apply) {
    const applyBody: Record<string, unknown> = { mode: "apply" };
    const nodeTargetIp = wt.wypieConfig?.nodeTargetIp ?? wt.transportConfig?.nodeTargetIp;
    if (nodeTargetIp) {
      applyBody.nodeTargetIp = nodeTargetIp;
    }
    applyResult = await api<ApplyRouteTransportResultView>(
      `/api/admin/vpn-bridge-routes/${routeId}/transport/apply`,
      {
        method: "POST",
        body: JSON.stringify(applyBody),
      },
    );
  }

  if (args.includes("--json")) {
    if (applyResult && route) {
      json({ route: projectRoute(route), apply: applyResult });
    } else if (applyResult) {
      json(applyResult);
    } else if (route) {
      json(projectRoute(route));
    }
    if (applyResult && !applyResult.ok) {
      throw new Error(`transport apply failed for route ${routeId}`);
    }
    return;
  }

  if (route) {
    console.log(`route ${route.id} transport updated: ${describeRoute(route)}`);
    if (!applyResult) printRouteSetupCommands(route);
  }
  if (applyResult) {
    printApplySteps(applyResult);
    if (!applyResult.ok) {
      throw new Error(`transport apply failed for route ${routeId}`);
    }
  }
}

export async function cmdBridgeRouteApply(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-route-apply <route-id> [--stop] [--node-target-ip=<ipv4>] [--json]";
  assertStrictArgs(args, {
    positionals: 1,
    valueFlags: ["node-target-ip"],
    boolFlags: ["stop"],
    usage,
  });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  const stop = args.includes("--stop");
  const nodeTargetIpRaw = flagOf(args, "node-target-ip")?.trim();
  const body: Record<string, unknown> = { mode: stop ? "stop" : "apply" };
  if (nodeTargetIpRaw) body.nodeTargetIp = nodeTargetIpRaw;
  const result = await api<ApplyRouteTransportResultView>(
    `/api/admin/vpn-bridge-routes/${routeId}/transport/apply`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
  if (args.includes("--json")) {
    json(result);
  } else {
    printApplySteps(result);
  }
  if (!result.ok) {
    throw new Error(`transport ${result.mode} failed for route ${routeId}`);
  }
}

export async function cmdBridgeFrps(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-frps <bridge-id> --on|--off [--json]";
  assertStrictArgs(args, {
    positionals: 1,
    boolFlags: ["on", "off"],
    usage,
  });
  const bridgeId = requireUuid(positionals(args)[0], "bridge-id", usage);
  const on = args.includes("--on");
  const off = args.includes("--off");
  if (on === off) throw new Error(usage);
  const result = await api<ApplyBridgeFrpsResultView>(
    `/api/admin/vpn-bridges/${bridgeId}/frps/apply`,
    {
      method: "POST",
      body: JSON.stringify({ enabled: on }),
    },
  );
  if (args.includes("--json")) {
    json(result);
  } else {
    console.log(
      `bridge ${result.bridgeId}: frps ${result.frpsEnabled ? "enabled" : "disabled"} (${result.ok ? "OK" : "FAILED"}): ${result.message}`,
    );
  }
  if (!result.ok) {
    throw new Error(`frps apply failed for bridge ${bridgeId}: ${result.message}`);
  }
}

/**
 * Find the node a route belongs to using only the bridge list, which carries
 * `nodeId` for each route. No node scan and no extra endpoint.
 */
async function findRouteNode(
  api: BridgeApi,
  routeId: string,
): Promise<{ nodeId: string; nodeName?: string; publicUdpPort: number; state: RouteState }> {
  const bridges = await api<BridgeView[]>("/api/admin/vpn-bridges");
  for (const bridge of bridges) {
    const route = bridge.routes.find((candidate) => candidate.id === routeId);
    if (route) return route;
  }
  throw new Error(
    `BRIDGE_ROUTE_NOT_FOUND: no route ${routeId} in the bridge registry\n${BRIDGE_ERROR_HINTS.BRIDGE_ROUTE_NOT_FOUND}`,
  );
}

async function patchEndpoint(
  api: BridgeApi,
  nodeId: string,
  routeId: string | null,
  options?: { force?: boolean },
): Promise<{ vpnEndpoint?: { changed: boolean; vpnEndpointRevision: number } }> {
  const current = await api<NodeRoutesView>(`/api/admin/nodes/${nodeId}/vpn-bridge-routes`);
  return api(`/api/admin/nodes/${nodeId}`, {
    method: "PATCH",
    body: JSON.stringify({
      vpnBridgeRouteId: routeId,
      expectedVpnEndpointRevision: current.vpnEndpointRevision,
      ...(options?.force ? { forceBridgeActivation: true } : {}),
    }),
  });
}

function printEndpointResult(
  result: { vpnEndpoint?: { changed: boolean; vpnEndpointRevision: number } },
  target: string,
): void {
  const endpoint = result.vpnEndpoint;
  if (!endpoint) {
    console.log(`node endpoint set to ${target}`);
  } else if (endpoint.changed) {
    console.log(`node endpoint is now ${target} (revision ${endpoint.vpnEndpointRevision})`);
  } else {
    console.log(`node endpoint already ${target}; no change (revision ${endpoint.vpnEndpointRevision})`);
  }
}

export async function cmdBridgeRouteActivate(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-route-activate <route-id> --confirm [--force]";
  assertStrictArgs(args, { positionals: 1, boolFlags: ["force"], usage });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  const force = args.includes("--force");
  const route = await findRouteNode(api, routeId);
  if (!confirmed(args)) {
    return preview([
      `Would switch node ${route.nodeId}${route.nodeName ? ` (${route.nodeName})` : ""} to route ${routeId} (public udp port ${route.publicUdpPort}).`,
      force
        ? "With --force, the API skips the live bridge online-observation check."
        : "The API requires a fresh online observation of the route unless --force is passed.",
    ]);
  }
  const result = await patchEndpoint(api, route.nodeId, routeId, { force });
  printEndpointResult(result, `route ${routeId}`);
}

export async function cmdBridgeRouteDirect(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-route-direct <node-id> --confirm";
  assertStrictArgs(args, { positionals: 1, usage });
  const nodeId = requireUuid(positionals(args)[0], "node-id", usage);
  if (!confirmed(args)) {
    return preview([`Would switch node ${nodeId} back to Direct (no bridge route).`]);
  }
  const result = await patchEndpoint(api, nodeId, null);
  printEndpointResult(result, "Direct");
}

export async function cmdBridgeRouteRelease(api: BridgeApi, args: string[]): Promise<void> {
  const usage = "Usage: bridge-route-release <route-id> --confirm";
  assertStrictArgs(args, { positionals: 1, usage });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  if (!confirmed(args)) {
    return preview([
      `Would release route ${routeId} and free its bridge UDP port (refused while it is the node's active endpoint).`,
    ]);
  }
  const result = await api<{ publicUdpPort: number; nodeId: string; bridgeId: string }>(
    `/api/admin/vpn-bridge-routes/${routeId}?confirmed=true`,
    { method: "DELETE" },
  );
  console.log(`route ${routeId} released (udp port ${result.publicUdpPort} is free again)`);
}

/** Read the marker header the way the API writes it; null when absent or unreadable. */
export function registrationMarkerOf(headers: Headers): string | null {
  const raw = headers.get(REGISTRATION_MARKER_HEADER);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

const shellQuote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;

export async function cmdBridgeRouteTestConfig(
  _api: BridgeApi,
  args: string[],
  raw?: BridgeRawApi,
): Promise<void> {
  const usage = "Usage: bridge-route-test-config <route-id> --key=<key-id> --out=<path>";
  assertStrictArgs(args, { positionals: 1, valueFlags: ["key", "out"], usage });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  const keyId = requireUuid(flagOf(args, "key"), "--key", usage);
  const out = flagOf(args, "out");
  if (!out) throw new Error(usage);
  if (!raw) throw new Error("bridge-route-test-config needs the raw download path");
  // Fail before the request when the file is already there; the exclusive
  // create below is the real guard against a file appearing meanwhile.
  const existing = await lstat(out).catch(() => null);
  if (existing) throw new Error(`Refusing to overwrite ${out}; choose a new --out path`);
  const { body, headers } = await raw(
    `/api/admin/vpn-bridge-routes/${routeId}/test-config?keyId=${encodeURIComponent(keyId)}`,
  );
  try {
    // The file grants VPN access: owner-only, created fresh, never printed.
    await writeFile(out, body, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`Refusing to overwrite ${out}; choose a new --out path`, { cause: error });
    }
    throw error;
  }
  console.log(`${out} (${body.length} bytes, mode 0600): test config with the draft endpoint of route ${routeId}`);
  const marker = registrationMarkerOf(headers);
  if (marker) {
    console.log(`registration marker: ${marker}`);
    console.log(
      `After a real AWG handshake and HTTP check from a client network: bridge-route-verify ${routeId} --operator-verified --registration=${shellQuote(marker)} --confirm`,
    );
  } else {
    console.error(
      "warning: no live transport registration has been observed for this route yet, so there is no marker to verify against; activation needs a fresh observation.",
    );
  }
}

type VerifyResult =
  | {
      method: "probe";
      routeId: string;
      jobId: string | null;
      queued: boolean;
      status?: "queued" | "pending" | "running";
      runId?: string | null;
      registrationMarker: string;
    }
  | { method: "operator"; routeId: string; route: NodeRouteView };

export async function cmdBridgeRouteVerify(api: BridgeApi, args: string[]): Promise<void> {
  const usage =
    "Usage: bridge-route-verify <route-id> [--operator-verified --registration=<marker>] --confirm";
  assertStrictArgs(args, {
    positionals: 1,
    valueFlags: ["registration"],
    boolFlags: ["operator-verified"],
    usage,
  });
  const routeId = requireUuid(positionals(args)[0], "route-id", usage);
  const operator = args.includes("--operator-verified");
  const registration = flagOf(args, "registration");
  if (operator && !registration) {
    throw new Error(`--operator-verified needs --registration=<marker> (printed by bridge-route-test-config)\n${usage}`);
  }
  if (!operator && registration !== undefined) {
    throw new Error(`--registration is only used with --operator-verified\n${usage}`);
  }
  if (!confirmed(args)) {
    return preview([
      operator
        ? `Would record that you saw a real AWG handshake and HTTP through route ${routeId} for registration ${registration ?? ""}.`
        : `Would queue an external probe check of route ${routeId} for its currently observed registration.`,
    ]);
  }
  const body = operator
    ? { method: "operator", registrationMarker: registration, confirmHandshakeAndHttp: true }
    : { method: "probe" };
  const result = await api<VerifyResult>(`/api/admin/vpn-bridge-routes/${routeId}/verify`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (result.method === "probe") {
    if (args.includes("--json")) {
      return json({
        method: result.method,
        routeId: result.routeId,
        jobId: result.jobId ?? null,
        queued: result.queued,
        status: result.status ?? (result.queued ? "queued" : "pending"),
        runId: result.runId ?? null,
        registrationMarker: result.registrationMarker,
      });
    }
    const state =
      result.status === "running"
        ? `probe check already running (run ${result.runId ?? "?"})`
        : result.queued
          ? `probe check queued (job ${result.jobId ?? "?"})`
          : `probe check already pending (job ${result.jobId ?? "?"})`;
    console.log(`${state} for registration ${result.registrationMarker}`);
    console.log("The result appears in bridge-routes <node-id> once the probe run finishes.");
    return;
  }
  if (args.includes("--json")) {
    return json({ method: result.method, routeId: result.routeId, route: projectRoute(result.route) });
  }
  console.log(`route ${result.routeId} verified by operator: ${describeRoute(result.route)}`);
}

/** Dispatch table; main.ts routes every `bridge*` command through it. */
export const BRIDGE_COMMANDS: ReadonlyMap<
  string,
  (api: BridgeApi, args: string[], raw?: BridgeRawApi) => Promise<void>
> = new Map([
  ["infrastructure", cmdInfrastructure],
  ["bridges", cmdBridges],
  ["bridge-add", cmdBridgeAdd],
  ["bridge-update", cmdBridgeUpdate],
  ["bridge-enroll", cmdBridgeEnroll],
  ["bridge-eligibility", cmdBridgeEligibility],
  ["bridge-agent-update", cmdBridgeAgentUpdate],
  ["bridge-agent-log", cmdBridgeAgentLog],
  ["wytunnel-release", cmdWytunnelRelease],
  ["bridge-rollback-preflight", cmdBridgeRollbackPreflight],
  ["bridge-delete", cmdBridgeDelete],
  ["bridge-routes", cmdBridgeRoutes],
  ["bridge-route-prepare", cmdBridgeRoutePrepare],
  ["bridge-route-transport", cmdBridgeRouteTransport],
  ["bridge-route-apply", cmdBridgeRouteApply],
  ["bridge-frps", cmdBridgeFrps],
  ["bridge-route-activate", cmdBridgeRouteActivate],
  ["bridge-route-direct", cmdBridgeRouteDirect],
  ["bridge-route-release", cmdBridgeRouteRelease],
  ["bridge-route-test-config", cmdBridgeRouteTestConfig],
  ["bridge-route-verify", cmdBridgeRouteVerify],
]);

export const BRIDGE_USAGE_LINES = `  infrastructure [--json]                 List VPN nodes and AWG 3.1 bridges together
  bridges [--json]                        List AWG 3.1 bridges: management state, ports
                                          held/total, route count
  bridge-add --name= --ipv4= [--control-port=7000] [--udp-start=41000]
             [--udp-end=41031] [--default-transport=frp_tcp|wytunnel|wypie]
             [--frps=on|off] --confirm    Register a bridge (metadata only; nothing is
                                          installed on the host)
  bridge-update <bridge-id> [--name=<name>] [--panel-dns=<host|none>]
                [--panel-door-mode=direct|tunnel|auto] [--panel-door-port=<1024..65535>]
                [--reachability=on|off] [--default-transport=frp_tcp|wytunnel|wypie]
                [--frps=on|off]           Rename a bridge, configure panelDnsHostname,
                                          panel door mode, default transport, frps, or alerts
  bridge-enroll <bridge-id> --api-url=<url> --api-key-file=<path|-> --confirm
                                          Connect the bridge-agent: verifies its bridge id and
                                          status capability, stores the key encrypted. The key
                                          comes from a 0600 file or stdin (-), never an argument
  bridge-eligibility <node-id> [--json]   Count how many stored keys on a node are AWG 3.1
                                          bridge-eligible vs Direct-only or unsupported
  bridge-agent-update <bridge-id> [--confirm] [--json]
                                          Show the installed bridge-agent version and the
                                          approved image on offer; --confirm requests that
                                          update (one outstanding operation per bridge)
  bridge-agent-log <bridge-id> [--json]   The current or last agent update and its history
  wytunnel-release [--refresh] [--json]   Show (or force-refresh) active WyTunnel GitHub release & SHA-256 checksums
  bridge-rollback-preflight [--json]      Before rolling back to a pre-bridge release: active
                                          assignments, outstanding agent updates, pending jobs
  bridge-delete <bridge-id> --confirm     Delete an empty bridge (BRIDGE_HAS_ROUTES otherwise)
  bridge-routes <node-id> [--json]        A node's endpoint: Direct or active route, revision,
                                          drafts, retiring ports, verification state
  bridge-route-prepare <node-id> <bridge-id> [--port=<udp>]
                       [--transport=frp_tcp|wytunnel|wypie] [--pool-size=10]
                       [--pool-rotate-interval=2700] [--fec=K:M|off]
                       [--handshake=<none|tls_client_hello|http_ws_upgrade|custom>]
                       [--handshake-sni=<host|clear>] [--handshake-path=<path|clear>]
                       [--handshake-data=<base64|clear>] --confirm
                                          Reserve a bridge UDP port for a node
  bridge-route-transport <route-id> [--transport=frp_tcp|wytunnel|wypie]
                         [--transport-port=<port>] [--connect-mode=forward|reverse|auto]
                         [--reverse-port=<port|auto>] [--preferred-direction=forward|reverse]
                         [--auto-failover-delay=<5..300>] [--auto-failback=on|off]
                         [--auto-failback-probe=<30..3600>] [--pool-size=<0..64>]
                         [--pool-rotate-interval=<sec>] [--pool-rotate-drain=<sec>]
                         [--keepalive=<sec>] [--fec=<K:M|off>]
                         [--handshake=<none|tls_client_hello|http_ws_upgrade|custom>]
                         [--handshake-sni=<host|clear>] [--handshake-path=<path|clear>]
                         [--handshake-data=<base64|clear>] [--ebpf=on|off]
                         [--enable-esp=on|off] [--enable-tcp2=on|off]
                         [--tcp2-mode=stateful|phantom|half-chiral]
                         [--tcp2-port-start=<port>] [--tcp2-port-end=<port>]
                         [--enable-synapse=on|off] [--l35-protos=<list|none>]
                         [--enable-icmp-reply=on|off] [--enable-stun-morph=on|off]
                         [--carrier-listener-side=auto|node|bridge]
                         [--tls-listen=<sock|clear>] [--tls-remote=<sock|clear>]
                         [--tls-decoy=<sock|clear>] [--tls-sni=<host|clear>]
                         [--tls-pq-client-hello=on|off] [--tls-stream-quantum-bytes=<bytes>]
                         [--alt-tls-listen=<sock|clear>] [--alt-tls-remote=<sock|clear>]
                         [--quic-bind=<sock|clear>] [--quic-remote=<sock|clear>]
                         [--quic-decoy=<sock|clear>]
                         [--srtp-bind=<sock|clear>] [--srtp-remote=<sock|clear>]
                         [--ssh-listen=<sock|clear>] [--ssh-remote=<sock|clear>]
                         [--ssh-decoy=<sock|clear>]
                         [--cdn-ws-listen=<sock|clear>] [--cdn-ws-remote=<sock|clear>]
                         [--cdn-ws-host=<host|clear>] [--cdn-ws-path=<path|clear>]
                         [--cdn-ws-tls=on|off] [--cdn-ws-spki-pin=<sha256|clear>]
                         [--turn-bind=<sock|clear>] [--turn-relay=<sock|clear>]
                         [--turn-channel=<16384..32767>]
                         [--bridge-ipv6-anyip-prefix=<cidr|clear>]
                         [--node-ipv6-anyip-prefix=<cidr|clear>]
                         [--bridge-ipv6-anyip-addr=<ipv6|clear>]
                         [--node-ipv6-anyip-addr=<ipv6|clear>]
                         [--ipv6-anyip-zero-header=on|off] [--chiral-bipartite-af=on|off]
                         [--pq-hybrid=on|off] [--adapt-probe-secs=<5..3600>]
                         [--mirage-mode=off|citadel|full]
                         [--morph-profile=auto|uniform|srtp|quic|dns-edns0]
                         [--parasite-profile=off|openssh-git|webrtc-720p|dot-853]
                         [--citadel-slots=<n>] [--workhorse-slots=<n>]
                         [--duty-quantum-bytes=<bytes>] [--ratchet-interval=<sec>]
                         [--canary=on|off] [--canary-interval=<ms>] [--grant-pps=<pps>]
                         [--node-target-ip=<ipv4|clear>] [--apply] --confirm
                                          Switch route transport, tune WyTunnel/WyPie options,
                                          and optionally apply live takeover on node + bridge
  bridge-route-apply <route-id> [--stop] [--node-target-ip=<ipv4>] [--json]
                                          Apply saved route transport live on node + bridge
                                          with automatic frpc rollback, or --stop both sides
  bridge-frps <bridge-id> --on|--off [--json]
                                          Enable or disable amnezia-frps.service on bridge host
  bridge-route-activate <route-id> --confirm [--force]
                                          Switch the route's node onto it (use --force to skip
                                          the live bridge online check)
  bridge-route-direct <node-id> --confirm Switch a node back to Direct
  bridge-route-release <route-id> --confirm
                                          Free a non-active route's port
  bridge-route-test-config <route-id> --key=<key-id> --out=<path>
                                          Download your own AWG 3.1 key on the route's node
                                          with the draft endpoint to a new 0600 file; prints
                                          the registration marker (never overwrites)
  bridge-route-verify <route-id> --confirm
                                          Queue an external probe check of a draft or
                                          retiring route
  bridge-route-verify <route-id> --operator-verified --registration=<marker> --confirm
                                          Record that you saw a real AWG handshake and HTTP
                                          through the route for that registration
`;
