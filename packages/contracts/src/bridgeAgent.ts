import { z } from "zod";

import {
  bridgeFrpsTlsStatusSchema,
  bridgeHostMetricsSchema,
  bridgeRegistrationMarkerSchema,
  bridgeRouteTelemetrySchema,
  bridgeTrafficTodaySchema,
  publicIpv4Schema,
  wypieAutoDirectionSchema,
  wypieCdnWsPathSchema,
  wypieConnectModeSchema,
  wypieIpv6AddrSchema,
  wypieIpv6AnyipPrefixSchema,
  wypieL35ProtoSchema,
  wypieMirageModeSchema,
  wypieMorphProfileSchema,
  wypieParasiteProfileSchema,
  wypieSocketAddrSchema,
  wypieSpkiPinSchema,
  wypieTcp2ModeSchema,
  wypieTlsSniSchema,
  wypieTlsStreamQuantumBytesSchema,
  wytunnelAutoDirectionSchema,
  wytunnelCipherSchema,
  wytunnelConnectModeSchema,
  wytunnelFecConfigSchema,
  wytunnelHandshakeModeSchema,
  wytunnelWireTransportSchema,
  type BridgeMetrics,
} from "./bridges.js";

/**
 * The panel's side of the bridge-agent management API
 * (`services/bridge-agent`, `openapi/bridge-agent.v1.yaml`): the response
 * schemas, one HTTP client and the pure classification of a status read.
 * The Control API (enrollment) and the worker (poller) share all of it.
 */

/** The management API version this panel speaks. */
export const BRIDGE_AGENT_API_VERSION = 1;
/** The capability an agent must report for `GET /v1/status`. */
export const BRIDGE_AGENT_STATUS_CAPABILITY = "status.v1";
/** Capability reported by bridge-agents that observe local WyTunnel status sockets. */
export const BRIDGE_AGENT_WYTUNNEL_CAPABILITY = "wytunnel.v1";
/** Capability reported by bridge-agents that accept host transport/frps operations via spool. */
export const BRIDGE_AGENT_TRANSPORT_CAPABILITY = "transport.v1";
/** Capability reported by bridge-agents and node-agents supporting bidirectional WyTunnel (`reverse`/`auto`). */
export const BRIDGE_AGENT_WYTUNNEL_BIDIRECTIONAL_CAPABILITY = "wytunnel.bidirectional.v1";
/** Capability reported by bridge-agents and node-agents supporting ESP/L2TPv3 & asymmetric TX/RX WyTunnel (`>= 0.4.0`). */
export const BRIDGE_AGENT_WYTUNNEL_RAW_TRANSPORTS_CAPABILITY = "wytunnel.raw_transports.v1";
/** Capability reported by bridge-agents and node-agents supporting WyPie v1 UDP relay transport. */
export const BRIDGE_AGENT_WYPIE_CAPABILITY = "wypie.v1";
/** Capability reported by bridge-agents and node-agents supporting bidirectional WyPie (`reverse`/`auto`, `>= 1.3.0`). */
export const BRIDGE_AGENT_WYPIE_BIDIRECTIONAL_CAPABILITY = "wypie.bidirectional.v1";
/** Capability reported by bridge-agents and node-agents supporting WyPie v1.4+ Synapse/L3.5/:443 transports. */
export const BRIDGE_AGENT_WYPIE_V14_CAPABILITY = "wypie.synapse.v1";
/** Capability reported by bridge-agents and node-agents supporting WyPie v2.1+ non-443/AnyIP/PQ/morph transports. */
export const BRIDGE_AGENT_WYPIE_V21_CAPABILITY = "wypie.v21.v1";

const wytunnelReleaseTagSchema = z.string().regex(/^v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/);
const wytunnelRepoSchema = z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);

export const bridgeAgentTransportStageRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("stage_wytunnel"),
  version: wytunnelReleaseTagSchema,
  repo: wytunnelRepoSchema.optional(),
});

export const bridgeAgentTransportApplyRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("apply_wytunnel"),
  routeId: z.uuid(),
  remotePort: z.int().min(1).max(65_535),
  nodeIp: publicIpv4Schema,
  transportPort: z.int().min(1).max(65_535),
  udpPoolStart: z.int().min(1).max(65_535),
  poolSize: z.int().min(0).max(64),
  poolRotateIntervalSec: z.int().min(0).max(86_400),
  poolRotateDrainSec: z.int().min(1).max(60),
  keepaliveSec: z.int().min(0).max(300),
  handshakeMode: wytunnelHandshakeModeSchema,
  handshakeSni: z.string().min(1).max(253).optional(),
  handshakePath: z.string().min(1).max(128).optional(),
  handshakePacketData: z.string().min(2).max(808).optional(),
  fec: wytunnelFecConfigSchema.nullable().optional(),
  ebpfEnabled: z.boolean().optional(),
  connectMode: wytunnelConnectModeSchema.optional(),
  bridgeIp: publicIpv4Schema.optional(),
  reverseTransportPort: z.int().min(1).max(65_535).optional(),
  autoPreferredDirection: wytunnelAutoDirectionSchema.optional(),
  autoFailoverDelaySec: z.int().min(5).max(300).optional(),
  autoFailback: z.boolean().optional(),
  autoFailbackProbeSec: z.int().min(30).max(3600).optional(),
  txTransport: wytunnelWireTransportSchema.optional(),
  rxTransport: wytunnelWireTransportSchema.optional(),
  fallbackTxTransports: z.array(wytunnelWireTransportSchema).max(2).optional(),
  fallbackRxTransports: z.array(wytunnelWireTransportSchema).max(2).optional(),
  fallbackDelaySec: z.int().min(3).max(120).optional(),
  fallbackFailback: z.boolean().optional(),
  fallbackProbeSec: z.int().min(5).max(3600).optional(),
  cipher: wytunnelCipherSchema.optional(),
  psk: z.string().regex(/^[0-9a-fA-F]{64}$|^[A-Za-z0-9+/_-]{43,44}={0,2}$/).optional(),
  version: wytunnelReleaseTagSchema.optional(),
  repo: wytunnelRepoSchema.optional(),
});

export const bridgeAgentTransportStopRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("stop_wytunnel"),
  routeId: z.uuid(),
});

export const bridgeAgentTransportFrpsRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("set_frps"),
  enabled: z.boolean(),
});

export const bridgeAgentTransportStageWypieRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("stage_wypie"),
  version: wytunnelReleaseTagSchema,
  repo: wytunnelRepoSchema.optional(),
});

export const bridgeAgentTransportApplyWypieRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("apply_wypie"),
  routeId: z.uuid(),
  remotePort: z.int().min(1).max(65_535),
  nodeIp: publicIpv4Schema,
  bridgeIp: publicIpv4Schema.optional(),
  transportPort: z.int().min(1).max(65_535),
  psk: z.string().regex(/^[0-9a-fA-F]{64}$|^[A-Za-z0-9+/_-]{43,44}={0,2}$/),
  enableEsp: z.boolean().optional(),
  enableTcp2: z.boolean().optional(),
  tcp2PortStart: z.int().min(1).max(65_500).optional(),
  tcp2PortEnd: z.int().min(1).max(65_535).optional(),
  citadelSlots: z.int().min(1).max(8).optional(),
  workhorseSlots: z.int().min(1).max(24).optional(),
  dutyQuantumBytes: z.int().min(16_384).max(67_108_864).optional(),
  ratchetIntervalSecs: z.int().min(0).max(86_400).optional(),
  enableCanary: z.boolean().optional(),
  canaryIntervalMs: z.int().min(200).max(60_000).optional(),
  grantPps: z.int().min(100).max(655_350).optional(),
  connectMode: wypieConnectModeSchema.optional(),
  reverseTransportPort: z.int().min(1).max(65_535).optional(),
  autoPreferredDirection: wypieAutoDirectionSchema.optional(),
  autoFailoverDelaySec: z.int().min(5).max(300).optional(),
  autoFailback: z.boolean().optional(),
  autoFailbackProbeSec: z.int().min(30).max(3600).optional(),
  enableSynapse: z.boolean().optional(),
  l35Protos: z.array(wypieL35ProtoSchema).max(16).optional(),
  enableIcmpReply: z.boolean().optional(),
  enableStunMorph: z.boolean().optional(),
  tlsListen: wypieSocketAddrSchema.optional(),
  tlsRemote: wypieSocketAddrSchema.optional(),
  tlsDecoy: wypieSocketAddrSchema.optional(),
  tlsSni: wypieTlsSniSchema.optional(),
  quicBind: wypieSocketAddrSchema.optional(),
  quicRemote: wypieSocketAddrSchema.optional(),
  quicDecoy: wypieSocketAddrSchema.optional(),
  altTlsListen: wypieSocketAddrSchema.optional(),
  altTlsRemote: wypieSocketAddrSchema.optional(),
  srtpBind: wypieSocketAddrSchema.optional(),
  srtpRemote: wypieSocketAddrSchema.optional(),
  sshListen: wypieSocketAddrSchema.optional(),
  sshRemote: wypieSocketAddrSchema.optional(),
  sshDecoy: wypieSocketAddrSchema.optional(),
  tcp2Mode: wypieTcp2ModeSchema.optional(),
  cdnWsListen: wypieSocketAddrSchema.optional(),
  cdnWsRemote: wypieSocketAddrSchema.optional(),
  cdnWsHost: wypieTlsSniSchema.optional(),
  cdnWsPath: wypieCdnWsPathSchema.optional(),
  cdnWsTls: z.boolean().optional(),
  cdnWsSpkiPin: wypieSpkiPinSchema.optional(),
  turnBind: wypieSocketAddrSchema.optional(),
  turnRelay: wypieSocketAddrSchema.optional(),
  turnChannel: z.int().min(16_384).max(32_767).optional(),
  ipv6AnyipPrefix: wypieIpv6AnyipPrefixSchema.optional(),
  ipv6AnyipPeerPrefix: wypieIpv6AnyipPrefixSchema.optional(),
  ipv6AnyipPeerAddr: wypieIpv6AddrSchema.optional(),
  ipv6AnyipZeroHeader: z.boolean().optional(),
  chiralBipartiteAf: z.boolean().optional(),
  pqHybrid: z.boolean().optional(),
  tlsPqClientHello: z.boolean().optional(),
  tlsStreamQuantumBytes: wypieTlsStreamQuantumBytesSchema.optional(),
  adaptProbeSecs: z.int().min(5).max(3_600).optional(),
  mirageMode: wypieMirageModeSchema.optional(),
  morphProfile: wypieMorphProfileSchema.optional(),
  parasiteProfile: wypieParasiteProfileSchema.optional(),
  firewallPeerIpv6: z.ipv6().optional(),
  firewallTurnRelayIp: z.union([z.ipv4(), z.ipv6()]).optional(),
  version: wytunnelReleaseTagSchema.optional(),
  repo: wytunnelRepoSchema.optional(),
}).superRefine((value, ctx) => {
  if (
    value.tcp2PortStart !== undefined &&
    value.tcp2PortEnd !== undefined &&
    value.tcp2PortStart > value.tcp2PortEnd
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["tcp2PortEnd"],
      message: "tcp2PortEnd must be greater than or equal to tcp2PortStart",
    });
  }
  if (value.l35Protos && new Set(value.l35Protos).size !== value.l35Protos.length) {
    ctx.addIssue({
      code: "custom",
      path: ["l35Protos"],
      message: "l35Protos must not contain duplicate entries",
    });
  }
  if (value.cdnWsTls === true && value.cdnWsSpkiPin == null) {
    ctx.addIssue({
      code: "custom",
      path: ["cdnWsSpkiPin"],
      message: "cdnWsSpkiPin is required when cdnWsTls is true",
    });
  }
  if (value.cdnWsSpkiPin != null && value.cdnWsTls !== true) {
    ctx.addIssue({
      code: "custom",
      path: ["cdnWsTls"],
      message: "cdnWsTls must be true when cdnWsSpkiPin is set",
    });
  }
  if (value.ipv6AnyipZeroHeader === true) {
    if (value.ipv6AnyipPrefix == null) {
      ctx.addIssue({
        code: "custom",
        path: ["ipv6AnyipPrefix"],
        message: "ipv6AnyipPrefix is required when ipv6AnyipZeroHeader is true",
      });
    }
    if (value.ipv6AnyipPeerPrefix == null) {
      ctx.addIssue({
        code: "custom",
        path: ["ipv6AnyipPeerPrefix"],
        message: "ipv6AnyipPeerPrefix is required when ipv6AnyipZeroHeader is true",
      });
    }
  }
});

export const bridgeAgentTransportStopWypieRequestSchema = z.strictObject({
  operationId: z.uuid(),
  action: z.literal("stop_wypie"),
  routeId: z.uuid(),
});

export const bridgeAgentTransportRequestSchema = z.discriminatedUnion("action", [
  bridgeAgentTransportStageRequestSchema,
  bridgeAgentTransportApplyRequestSchema,
  bridgeAgentTransportStopRequestSchema,
  bridgeAgentTransportStageWypieRequestSchema,
  bridgeAgentTransportApplyWypieRequestSchema,
  bridgeAgentTransportStopWypieRequestSchema,
  bridgeAgentTransportFrpsRequestSchema,
]);
export type BridgeAgentTransportRequest = z.infer<typeof bridgeAgentTransportRequestSchema>;

export const bridgeAgentTransportStateSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
]);
export type BridgeAgentTransportState = z.infer<typeof bridgeAgentTransportStateSchema>;

export const bridgeAgentTransportStatusSchema = z.object({
  operationId: z.uuid(),
  action: z
    .enum([
      "stage_wytunnel",
      "apply_wytunnel",
      "stop_wytunnel",
      "stage_wypie",
      "apply_wypie",
      "stop_wypie",
      "set_frps",
    ])
    .optional(),
  state: bridgeAgentTransportStateSchema,
  ok: z.boolean().optional(),
  message: z.string().max(500).optional(),
  requestedAt: z.string().max(64).optional(),
  finishedAt: z.string().max(64).nullable().optional(),
});
export type BridgeAgentTransportStatus = z.infer<typeof bridgeAgentTransportStatusSchema>;

/** Outbox job type of one bridge's status poll. */
export const BRIDGE_AGENT_POLL_JOB_TYPE = "bridge_agent.poll";
/** One outbox row per bridge, re-armed by the worker's timer. */
export const bridgeAgentPollDeduplicationKey = (bridgeId: string): string =>
  `${BRIDGE_AGENT_POLL_JOB_TYPE}:${bridgeId}`;
export const bridgeAgentPollPayloadSchema = z.object({ bridgeId: z.uuid() });
export type BridgeAgentPollPayload = z.infer<typeof bridgeAgentPollPayloadSchema>;

/** How often the worker arms every enrolled bridge's poll. */
export const BRIDGE_AGENT_POLL_INTERVAL_MS = 60_000;
/**
 * Per-request deadline. Above the agent's own frps read timeout (3 s), so a
 * slow frps still comes back as a status with `frps.reachable: false`.
 */
export const BRIDGE_AGENT_REQUEST_TIMEOUT_MS = 5_000;
/** Largest response body the panel reads from an agent. */
export const BRIDGE_AGENT_MAX_RESPONSE_BYTES = 1_048_576;

/**
 * Bounded codes the panel stores in `vpn_bridges.last_error_code` for its
 * own findings. The agent's frps codes (`FRPS_UNREACHABLE`, ...) are stored
 * as reported, after `bridgeAgentErrorCodeSchema` bounded their format.
 */
export const BRIDGE_AGENT_POLL_ERRORS = [
  "AGENT_UNREACHABLE",
  "AGENT_TIMEOUT",
  "AGENT_UNAUTHORIZED",
  "AGENT_HTTP_ERROR",
  "AGENT_MALFORMED_RESPONSE",
  "AGENT_API_UNSUPPORTED",
  "AGENT_IDENTITY_MISMATCH",
  // The stored management URL is no longer an allowed management destination.
  "AGENT_URL_NOT_ALLOWED",
  // The stored credential cannot be decrypted with the panel's keyring.
  "AGENT_CREDENTIAL_UNREADABLE",
  // frps reports a route's proxy name on a different public port.
  "ROUTE_PORT_MISMATCH",
  // The agent sent proxy entries the panel could not read; they were
  // dropped (and a route named by one is left unobserved).
  "PROXY_ENTRY_INVALID",
] as const;
export type BridgeAgentPollError = (typeof BRIDGE_AGENT_POLL_ERRORS)[number];

/** An error code as the agent reports it: an upper-case identifier, never text. */
export const bridgeAgentErrorCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/);

export const bridgeAgentIdentitySchema = z.object({
  bridgeId: z.string().min(1).max(200),
  agentVersion: z.string().min(1).max(64),
  apiVersion: z.int(),
  capabilities: z.array(z.string().min(1).max(64)).max(64),
});
export type BridgeAgentIdentity = z.infer<typeof bridgeAgentIdentitySchema>;

export const bridgeAgentProxySchema = z.object({
  proxyId: z.string().min(1).max(200),
  // Null once frps no longer holds the proxy config (offline). frps reports
  // 0..65535; 0 never equals a route's port, so such a proxy is never online.
  remotePort: z.int().min(0).max(65_535).nullable(),
  online: z.boolean(),
  registrationMarker: bridgeRegistrationMarkerSchema.nullable(),
});
export type BridgeAgentProxy = z.infer<typeof bridgeAgentProxySchema>;

export const bridgeAgentWytunnelInstanceSchema = z.object({
  routeId: z.uuid(),
  remotePort: z.int().min(0).max(65_535).nullable().optional(),
  online: z.boolean(),
  registrationMarker: bridgeRegistrationMarkerSchema.nullable(),
  telemetry: bridgeRouteTelemetrySchema.optional(),
});
export type BridgeAgentWytunnelInstance = z.infer<typeof bridgeAgentWytunnelInstanceSchema>;

export const bridgeAgentWypieInstanceSchema = bridgeAgentWytunnelInstanceSchema;
export type BridgeAgentWypieInstance = BridgeAgentWytunnelInstance;

export const bridgeAgentStatusSchema = z.object({
  bridgeId: z.string().min(1).max(200),
  agentVersion: z.string().min(1).max(64),
  apiVersion: z.literal(BRIDGE_AGENT_API_VERSION),
  observedAt: z.string().max(64),
  frps: z.object({
    // False when the operator disabled frps on a WyTunnel-only bridge (0 RAM/CPU).
    enabled: z.boolean().optional(),
    // True only when both frps reads succeeded. When false, `proxies` is
    // empty and proves nothing about the routes.
    reachable: z.boolean(),
    version: z.string().max(64).nullable(),
  }),
  applied: z.object({
    controlTcpPort: z.int(),
    udpPortStart: z.int(),
    udpPortEnd: z.int(),
  }),
  hostMetrics: bridgeHostMetricsSchema.optional().catch(undefined),
  trafficToday: bridgeTrafficTodaySchema.optional().catch(undefined),
  frpsTls: bridgeFrpsTlsStatusSchema.optional().catch(undefined),
  // Read per entry (`readProxies`): one unreadable entry, typically a
  // foreign or misconfigured proxy, must not make the whole status unusable.
  proxies: z.array(z.unknown()).max(4_096),
  // Optional WyTunnel client instances discovered on the bridge host.
  wytunnel: z.array(z.unknown()).max(4_096).optional(),
  // Optional WyPie bridge instances discovered on the bridge host.
  wypie: z.array(z.unknown()).max(4_096).optional(),
  errors: z
    .array(z.object({ code: bridgeAgentErrorCodeSchema, message: z.string().max(500) }))
    .max(32),
});
export type BridgeAgentStatus = z.infer<typeof bridgeAgentStatusSchema>;

/**
 * One status poll, classified. `ok` means the agent answered for the
 * expected bridge with a supported status; `frpsReachable: false` is still
 * `ok` for management, but its (empty) proxy list must not be read as the
 * routes being absent. The other kinds never carry route observations.
 */
export type BridgeAgentPollOutcome =
  | {
      kind: "ok";
      agentVersion: string;
      agentApiVersion: number;
      frpsEnabled?: boolean;
      frpsReachable: boolean;
      frpsVersion: string | null;
      hostMetrics?: BridgeMetrics["host"];
      trafficToday?: BridgeMetrics["trafficToday"];
      agentLatencyMs?: number;
      frpsTls?: BridgeMetrics["frpsTls"];
      proxies: readonly BridgeAgentProxy[];
      wytunnelInstances?: readonly BridgeAgentWytunnelInstance[];
      wypieInstances?: readonly BridgeAgentWypieInstance[];
      /**
       * Proxy names of entries that were reported but could not be read.
       * A route with one of these names is left unobserved (Unknown), never
       * marked offline.
       */
      unreadableProxyIds: readonly string[];
      /** Route UUIDs of malformed `wytunnel` entries kept Unknown instead of offline. */
      unreadableWytunnelRouteIds?: readonly string[];
      /** Route UUIDs of malformed `wypie` entries kept Unknown instead of offline. */
      unreadableWypieRouteIds?: readonly string[];
      /** `PROXY_ENTRY_INVALID` / `WYTUNNEL_ENTRY_INVALID` / `WYPIE_ENTRY_INVALID` when entries were dropped, else the agent's first error. */
      errorCode: string | null;
    }
  | { kind: "down"; errorCode: BridgeAgentPollError }
  | { kind: "identity_mismatch"; errorCode: "AGENT_IDENTITY_MISMATCH" }
  | {
      kind: "unsupported";
      errorCode: "AGENT_API_UNSUPPORTED" | "AGENT_MALFORMED_RESPONSE";
      agentVersion: string | null;
      agentApiVersion: number | null;
    };

/** What came back from one request to the agent, before interpretation. */
export type BridgeAgentHttpResult =
  | { kind: "response"; status: number; body: unknown }
  | {
      kind: "failed";
      code: "AGENT_UNREACHABLE" | "AGENT_TIMEOUT" | "AGENT_MALFORMED_RESPONSE";
    };

export type BridgeAgentRequestOptions = {
  /** The management API origin, e.g. `http://host.docker.internal:7605`. */
  baseUrl: string;
  /** The agent's bearer token. Sent as a header, never logged or echoed. */
  apiKey: string;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
  /** Defaults to GET. A POST sends `body` as JSON. */
  method?: "GET" | "POST";
  body?: unknown;
};

const readCappedText = async (response: Response, maxBytes: number): Promise<string | null> => {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
};

/**
 * A non-2xx body is reduced to `{ error: { code } }` with a short upper-case
 * code, or null. No free text from the agent is ever kept or logged.
 */
const readErrorBody = (text: string): { error: { code: string } } | null => {
  if (text.length > 4096) return null;
  try {
    const code = (JSON.parse(text) as { error?: { code?: unknown } } | null)?.error?.code;
    return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? { error: { code } } : null;
  } catch {
    return null;
  }
};

/**
 * One management request. Never throws for an agent problem: network
 * failures, timeouts, redirects and oversized or non-JSON bodies become a
 * bounded code, and nothing the agent sent ends up in an error message.
 */
export const requestBridgeAgent = async (
  path: "/v1/identity" | "/v1/status" | "/v1/update" | `/v1/update?operationId=${string}`,
  {
    baseUrl,
    apiKey,
    timeoutMs = BRIDGE_AGENT_REQUEST_TIMEOUT_MS,
    maxBytes = BRIDGE_AGENT_MAX_RESPONSE_BYTES,
    fetchImpl = fetch,
    method = "GET",
    body,
  }: BridgeAgentRequestOptions,
): Promise<BridgeAgentHttpResult> => {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}${path}`, {
      method,
      // A management endpoint never redirects; following one could carry the
      // bearer token to a destination the allowlist never approved.
      redirect: "error",
      signal,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
    });
  } catch {
    return { kind: "failed", code: signal.aborted ? "AGENT_TIMEOUT" : "AGENT_UNREACHABLE" };
  }
  let text: string | null;
  try {
    text = await readCappedText(response, maxBytes);
  } catch {
    return { kind: "failed", code: signal.aborted ? "AGENT_TIMEOUT" : "AGENT_UNREACHABLE" };
  }
  if (text === null) return { kind: "failed", code: "AGENT_MALFORMED_RESPONSE" };
  if (!response.ok) return { kind: "response", status: response.status, body: readErrorBody(text) };
  try {
    return { kind: "response", status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { kind: "failed", code: "AGENT_MALFORMED_RESPONSE" };
  }
};

/**
 * Parse the proxy list entry by entry: readable entries are kept, unreadable
 * ones dropped. The name of a dropped entry is kept when it is a readable
 * string, so the route it may belong to stays Unknown instead of offline.
 */
const readProxies = (
  entries: readonly unknown[],
): { proxies: BridgeAgentProxy[]; unreadableProxyIds: string[]; dropped: number } => {
  const proxies: BridgeAgentProxy[] = [];
  const unreadableProxyIds: string[] = [];
  let dropped = 0;
  for (const entry of entries) {
    const parsed = bridgeAgentProxySchema.safeParse(entry);
    if (parsed.success) {
      proxies.push(parsed.data);
      continue;
    }
    dropped += 1;
    const name =
      typeof entry === "object" && entry !== null
        ? (entry as { proxyId?: unknown }).proxyId
        : undefined;
    if (typeof name === "string" && name.length > 0 && name.length <= 200) {
      unreadableProxyIds.push(name);
    }
  }
  return { proxies, unreadableProxyIds, dropped };
};

const readWytunnelInstances = (
  entries: readonly unknown[] | undefined,
): {
  instances: BridgeAgentWytunnelInstance[];
  unreadableRouteIds: string[];
  dropped: number;
} => {
  if (!entries) return { instances: [], unreadableRouteIds: [], dropped: 0 };
  const instances: BridgeAgentWytunnelInstance[] = [];
  const unreadableRouteIds: string[] = [];
  let dropped = 0;
  for (const entry of entries) {
    const parsed = bridgeAgentWytunnelInstanceSchema.safeParse(entry);
    if (parsed.success) {
      instances.push(parsed.data);
      continue;
    }
    dropped += 1;
    const rid =
      typeof entry === "object" && entry !== null
        ? (entry as { routeId?: unknown }).routeId
        : undefined;
    if (typeof rid === "string" && rid.length > 0 && rid.length <= 200) {
      unreadableRouteIds.push(rid);
    }
  }
  return { instances, unreadableRouteIds, dropped };
};

const reportedApiVersion = (body: unknown): number | null => {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as { apiVersion?: unknown }).apiVersion;
  return typeof value === "number" && Number.isInteger(value) ? value : null;
};

const reportedAgentVersion = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as { agentVersion?: unknown }).agentVersion;
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null;
};

/**
 * Classify a `GET /v1/status` result for the bridge the panel expects.
 * Pure: every branch is unit-tested.
 *
 * - no answer, 401 or another non-2xx: `down`;
 * - 404 (an agent without the v1 status route), another `apiVersion` or a
 *   body that is not a v1 status: `unsupported`;
 * - a v1 status for another bridge id: `identity_mismatch`; its proxies are
 *   never accepted;
 * - otherwise `ok`.
 */
export const classifyBridgeAgentStatus = (
  expectedBridgeId: string,
  result: BridgeAgentHttpResult,
): BridgeAgentPollOutcome => {
  if (result.kind === "failed") {
    return result.code === "AGENT_MALFORMED_RESPONSE"
      ? {
          kind: "unsupported",
          errorCode: "AGENT_MALFORMED_RESPONSE",
          agentVersion: null,
          agentApiVersion: null,
        }
      : { kind: "down", errorCode: result.code };
  }
  if (result.status === 401 || result.status === 403) {
    return { kind: "down", errorCode: "AGENT_UNAUTHORIZED" };
  }
  if (result.status === 404) {
    return {
      kind: "unsupported",
      errorCode: "AGENT_API_UNSUPPORTED",
      agentVersion: null,
      agentApiVersion: null,
    };
  }
  if (result.status < 200 || result.status >= 300) {
    return { kind: "down", errorCode: "AGENT_HTTP_ERROR" };
  }
  const apiVersion = reportedApiVersion(result.body);
  if (apiVersion !== null && apiVersion !== BRIDGE_AGENT_API_VERSION) {
    return {
      kind: "unsupported",
      errorCode: "AGENT_API_UNSUPPORTED",
      agentVersion: reportedAgentVersion(result.body),
      agentApiVersion: apiVersion,
    };
  }
  const parsed = bridgeAgentStatusSchema.safeParse(result.body);
  if (!parsed.success) {
    return {
      kind: "unsupported",
      errorCode: "AGENT_MALFORMED_RESPONSE",
      agentVersion: reportedAgentVersion(result.body),
      agentApiVersion: apiVersion,
    };
  }
  const status = parsed.data;
  if (status.bridgeId !== expectedBridgeId) {
    return { kind: "identity_mismatch", errorCode: "AGENT_IDENTITY_MISMATCH" };
  }
  const read = status.frps.reachable
    ? readProxies(status.proxies)
    : { proxies: [], unreadableProxyIds: [], dropped: 0 };
  const wytunnelRead = readWytunnelInstances(status.wytunnel);
  const wypieRead = readWytunnelInstances(status.wypie);
  return {
    kind: "ok",
    agentVersion: status.agentVersion,
    agentApiVersion: status.apiVersion,
    ...(status.frps.enabled !== undefined ? { frpsEnabled: status.frps.enabled } : {}),
    frpsReachable: status.frps.reachable,
    frpsVersion: status.frps.version,
    ...(status.hostMetrics ? { hostMetrics: status.hostMetrics } : {}),
    ...(status.trafficToday ? { trafficToday: status.trafficToday } : {}),
    ...(status.frpsTls ? { frpsTls: status.frpsTls } : {}),
    // An unreachable frps reports an empty list that means "unknown"; it is
    // dropped here so no caller can mistake it for "every route is gone".
    proxies: read.proxies,
    ...(status.wytunnel !== undefined ? { wytunnelInstances: wytunnelRead.instances } : {}),
    ...(status.wypie !== undefined ? { wypieInstances: wypieRead.instances } : {}),
    unreadableProxyIds: read.unreadableProxyIds,
    ...(wytunnelRead.unreadableRouteIds.length > 0
      ? { unreadableWytunnelRouteIds: wytunnelRead.unreadableRouteIds }
      : {}),
    ...(wypieRead.unreadableRouteIds.length > 0
      ? { unreadableWypieRouteIds: wypieRead.unreadableRouteIds }
      : {}),
    errorCode:
      read.dropped > 0
        ? "PROXY_ENTRY_INVALID"
        : wytunnelRead.dropped > 0
          ? "WYTUNNEL_ENTRY_INVALID"
          : wypieRead.dropped > 0
            ? "WYPIE_ENTRY_INVALID"
            : (status.errors[0]?.code ?? null),
  };
};

/** `GET /v1/status`, classified for the expected bridge. */
export const readBridgeAgentStatus = async (
  expectedBridgeId: string,
  options: BridgeAgentRequestOptions,
): Promise<BridgeAgentPollOutcome> =>
  classifyBridgeAgentStatus(expectedBridgeId, await requestBridgeAgent("/v1/status", options));

/** Why an enrollment candidate was refused, or the identity it proved. */
export type BridgeAgentIdentityCheck =
  | { kind: "ok"; identity: BridgeAgentIdentity }
  | { kind: "unreachable" }
  | { kind: "unauthorized" }
  | { kind: "identity_mismatch" }
  | { kind: "unsupported" };

/**
 * Classify a `GET /v1/identity` result: the agent must answer for the
 * expected bridge id, speak a supported API version and report the status
 * capability.
 */
export const classifyBridgeAgentIdentity = (
  expectedBridgeId: string,
  result: BridgeAgentHttpResult,
): BridgeAgentIdentityCheck => {
  if (result.kind === "failed") {
    return result.code === "AGENT_MALFORMED_RESPONSE"
      ? { kind: "unsupported" }
      : { kind: "unreachable" };
  }
  if (result.status === 401 || result.status === 403) return { kind: "unauthorized" };
  if (result.status === 404) return { kind: "unsupported" };
  if (result.status < 200 || result.status >= 300) return { kind: "unreachable" };
  const parsed = bridgeAgentIdentitySchema.safeParse(result.body);
  if (!parsed.success) return { kind: "unsupported" };
  const identity = parsed.data;
  if (identity.bridgeId !== expectedBridgeId) return { kind: "identity_mismatch" };
  if (
    identity.apiVersion !== BRIDGE_AGENT_API_VERSION ||
    !identity.capabilities.includes(BRIDGE_AGENT_STATUS_CAPABILITY)
  ) {
    return { kind: "unsupported" };
  }
  return { kind: "ok", identity };
};

/** `GET /v1/identity`, classified for the expected bridge. */
export const readBridgeAgentIdentity = async (
  expectedBridgeId: string,
  options: BridgeAgentRequestOptions,
): Promise<BridgeAgentIdentityCheck> =>
  classifyBridgeAgentIdentity(
    expectedBridgeId,
    await requestBridgeAgent("/v1/identity", options),
  );

// --- Allowed management destinations ---------------------------------------

/**
 * Hosts a bridge management URL may name when `VPN_BRIDGE_MANAGEMENT_HOSTS`
 * is unset: the panel side of the supervised SSH tunnels, which the panel
 * containers reach as `host.docker.internal` (docs/NODE-CONNECT.md, the same
 * path node-agent tunnels use).
 */
export const BRIDGE_MANAGEMENT_HOSTS_DEFAULT: readonly string[] = ["host.docker.internal"];

const normalizeHost = (host: string): string =>
  host.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1");

/** One allowed destination: a host, optionally pinned to one port. */
type ManagementDestination = { host: string; port: number | null };

/**
 * `host`, `host:port`, `[ipv6]` or `[ipv6]:port`; a bare IPv6 literal (two or
 * more colons, no brackets) is a host without a port. Null when malformed.
 */
const parseDestination = (raw: string): ManagementDestination | null => {
  const entry = raw.trim().toLowerCase();
  let host: string;
  let portText: string | null = null;
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry);
  if (bracketed) {
    host = bracketed[1]!;
    portText = bracketed[2] ?? null;
  } else if (entry.split(":").length === 2) {
    [host, portText] = entry.split(":") as [string, string];
  } else {
    host = entry;
  }
  if (!host || !/^[a-z0-9.:_-]+$/.test(host)) return null;
  if (portText === null) return { host, port: null };
  if (!/^\d{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  return port >= 1 && port <= 65_535 ? { host, port } : null;
};

const formatDestination = ({ host, port }: ManagementDestination): string => {
  const shown = host.includes(":") ? `[${host}]` : host;
  return port === null ? host : `${shown}:${port}`;
};

/**
 * `VPN_BRIDGE_MANAGEMENT_HOSTS`: a comma-separated list of allowed
 * destinations, each a host name or IP literal with an optional port
 * (`host.docker.internal`, `host.docker.internal:7605`, `[::1]:7605`); no
 * scheme. An entry with a port allows only that port. Unset or empty means
 * the default. Returned normalized (lower case, IPv6 brackets only with a
 * port).
 */
export const parseBridgeManagementHosts = (raw: string | undefined): readonly string[] => {
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) return BRIDGE_MANAGEMENT_HOSTS_DEFAULT;
  return entries.map((entry) => {
    const destination = parseDestination(entry);
    if (!destination) {
      throw new Error(
        "VPN_BRIDGE_MANAGEMENT_HOSTS must list host names or IP literals, each with an optional :port",
      );
    }
    return formatDestination(destination);
  });
};

/**
 * Whether a management URL names one of the allowed destinations: its host
 * matches, and for an entry with a port, its port (the scheme's default when
 * the URL names none) matches too.
 */
export const isAllowedBridgeManagementUrl = (
  value: string,
  allowedHosts: readonly string[],
): boolean => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = normalizeHost(url.hostname);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return allowedHosts.some((entry) => {
    const destination = parseDestination(entry);
    return (
      destination !== null &&
      destination.host === host &&
      (destination.port === null || destination.port === port)
    );
  });
};

/** The stored form of a management URL: its origin. */
export const normalizeBridgeManagementUrl = (value: string): string => new URL(value).origin;
