import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  BRIDGE_AGENT_REQUEST_TIMEOUT_MS,
  BRIDGE_AGENT_WYPIE_CAPABILITY,
  BRIDGE_DEFAULT_UDP_PORT_START,
  BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS,
  BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE,
  WYPIE_BIDIRECTIONAL_CAPABILITY,
  WYPIE_BIDIRECTIONAL_MIN_VERSION,
  WYPIE_V14_CAPABILITY,
  WYPIE_V14_MIN_VERSION,
  WYPIE_V21_CAPABILITY,
  WYPIE_V21_MIN_VERSION,
  WYPIE_FALLBACK_TAG,
  WYTUNNEL_BIDIRECTIONAL_CAPABILITY,
  WYTUNNEL_BIDIRECTIONAL_MIN_VERSION,
  WYTUNNEL_FALLBACK_TAG,
  WYTUNNEL_RAW_TRANSPORTS_CAPABILITY,
  WYTUNNEL_RAW_TRANSPORTS_MIN_VERSION,
  bridgeAgentTransportStatusSchema,
  bridgeRouteTelemetrySchema,
  deriveWypieTransportPort,
  deriveWytunnelTransportPort,
  extractWypieSocketHost,
  isAllowedBridgeManagementUrl,
  isPureRawWytunnelConfig,
  isSymmetricFaketcpConfig,
  isWypieVersionOutdated,
  isWytunnelFecSupported,
  isWytunnelVersionOutdated,
  normalizeWypieTransportConfig,
  normalizeWytunnelTransportConfig,
  wypieAltTlsCarrierEnabled,
  wypieAnyTlsCarrierEnabled,
  wypieCdnWsCarrierEnabled,
  wypieConfigHasV14Features,
  wypieConfigHasV21Features,
  wypieConfigNeedsReversePort,
  wypieQuicCarrierEnabled,
  wypieSrtpCarrierEnabled,
  wypieSshCarrierEnabled,
  wypieTlsCarrierEnabled,
  wypieTurnCarrierEnabled,
  wytunnelConfigNeedsReversePort,
  wytunnelConfigRequiresPsk,
  wytunnelConfigRequiresRawTransports,
  WYTUNNEL_FEC_MAX_K,
  WYTUNNEL_FEC_MAX_M,
  readBridgeAgentIdentity,
  readBridgeAgentStatus,
  type ApplyBridgeFrpsResult,
  type ApplyBridgeRouteTransportRequest,
  type ApplyBridgeRouteTransportResult,
  type BridgeAgentPollOutcome,
  type ApplyBridgeRouteTransportStep,
  type WypieRelease,
  type WytunnelRelease,
} from "@amnezia/contracts";
import {
  applyBridgePollResult,
  auditEvents,
  decryptSecret,
  encryptSecret,
  nodes,
  vpnBridgeRoutes,
  vpnBridges,
  type Database,
  type EncryptionKeyring,
} from "@amnezia/db";

import { ApiError, type Actor } from "./service.js";
import type { WypieArtifactService } from "./wypieArtifacts.js";

const DEFAULT_POLL_INTERVAL_MS = 400;
const DEFAULT_OPERATION_TIMEOUT_MS = 180_000;
const DEFAULT_POST_APPLY_POLL_DELAY_MS = 1_200;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type NodeTransportDispatchResult = {
  ok: boolean;
  message: string;
  durationMs: number;
};

export type BridgeTransportControllerOptions = {
  db: Database;
  keyring: EncryptionKeyring;
  managementHosts: readonly string[];
  wytunnelRelease?: () => Promise<WytunnelRelease>;
  wypieRelease?: () => Promise<WypieRelease>;
  wypieArtifacts?: WypieArtifactService;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  operationTimeoutMs?: number;
  postApplyPollDelayMs?: number;
};

type LoadedRouteContext = {
  route: {
    id: string;
    nodeId: string;
    bridgeId: string;
    publicUdpPort: number;
    transport: "frp_tcp" | "wytunnel" | "wypie";
    transportPort: number | null;
    reverseTransportPort: number | null;
    transportConfigJson: unknown;
    transportPskCiphertext: string | null;
    transportPskNonce: string | null;
    transportPskAuthTag: string | null;
    transportPskKeyVersion: number | null;
    observedTelemetry: unknown;
  };
  bridge: {
    id: string;
    name: string;
    publicIpv4: string;
    udpPortStart: number;
    frpsEnabled: boolean;
    managementApiUrl: string | null;
    managementCredentialCiphertext: string | null;
    managementCredentialNonce: string | null;
    managementCredentialAuthTag: string | null;
    managementCredentialKeyVersion: number | null;
    managementEnrolledAt: Date | null;
  };
  node: {
    id: string;
    name: string;
    publicHost: string | null;
    apiBaseUrl: string;
    credentialsCiphertext: string;
    credentialsNonce: string;
    credentialsAuthTag: string;
    credentialsKeyVersion: number;
  };
};

/** Whether the bridge reports the route's WyTunnel client online; null when unknown. */
const wytunnelConnected = (
  status: BridgeAgentPollOutcome | null,
  routeId: string,
): boolean | null => {
  if (
    status?.kind !== "ok" ||
    !status.wytunnelInstances ||
    status.unreadableWytunnelRouteIds?.includes(routeId)
  ) {
    return null;
  }
  return status.wytunnelInstances.some(
    (instance) => instance.routeId === routeId && instance.online,
  );
};

/** Whether the bridge reports the route's WyPie relay online; null when unknown. */
const wypieConnected = (
  status: BridgeAgentPollOutcome | null,
  routeId: string,
): boolean | null => {
  if (
    status?.kind !== "ok" ||
    !status.wypieInstances ||
    status.unreadableWypieRouteIds?.includes(routeId)
  ) {
    return null;
  }
  return status.wypieInstances.some(
    (instance) => instance.routeId === routeId && instance.online,
  );
};

export class BridgeTransportController {
  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly operationTimeoutMs: number;
  private readonly postApplyPollDelayMs: number;
  /** Bridges with a transport or frps change running (one control-api instance). */
  private readonly busyBridges = new Set<string>();

  constructor(private readonly options: BridgeTransportControllerOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.operationTimeoutMs = options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
    this.postApplyPollDelayMs =
      options.postApplyPollDelayMs ?? DEFAULT_POST_APPLY_POLL_DELAY_MS;
  }

  /**
   * Runs one change per bridge. A second one is refused rather than queued, so
   * it cannot run minutes after the administrator's request has timed out.
   */
  private async withBridge<T>(bridgeId: string, change: () => Promise<T>): Promise<T> {
    if (this.busyBridges.has(bridgeId)) {
      throw new ApiError(
        409,
        "Another transport change is running on this bridge; try again when it finishes",
        "BRIDGE_TRANSPORT_BUSY",
      );
    }
    this.busyBridges.add(bridgeId);
    try {
      return await change();
    } finally {
      this.busyBridges.delete(bridgeId);
    }
  }

  /**
   * Refuses to stop frps while it may carry traffic. The saved transport is not
   * enough: it changes before the hosts do, and stays when they fall back to frpc.
   */
  private async assertFrpsUnused(
    bridgeId: string,
    bridgeEndpoint: { baseUrl: string; apiKey: string },
    activeRoutes: ReadonlyArray<{ id: string; publicUdpPort: number }>,
  ): Promise<void> {
    const status = await readBridgeAgentStatus(bridgeId, {
      baseUrl: bridgeEndpoint.baseUrl,
      apiKey: bridgeEndpoint.apiKey,
      fetchImpl: this.fetchImpl,
      timeoutMs: BRIDGE_AGENT_REQUEST_TIMEOUT_MS,
    });
    if (
      status.kind !== "ok" ||
      (status.frpsEnabled !== false &&
        (!status.frpsReachable || status.errorCode === "PROXY_ENTRY_INVALID"))
    ) {
      throw new ApiError(
        409,
        "The bridge's live status could not be read, so frps may still be in use",
        "BRIDGE_STATUS_UNAVAILABLE",
      );
    }
    const onWytunnel = (route: { id: string; publicUdpPort: number }) =>
      status.wytunnelInstances?.some(
        (instance) =>
          instance.routeId === route.id &&
          instance.online &&
          instance.remotePort === route.publicUdpPort,
      ) === true;
    const onWypie = (route: { id: string; publicUdpPort: number }) =>
      status.wypieInstances?.some(
        (instance) =>
          instance.routeId === route.id &&
          instance.online &&
          instance.remotePort === route.publicUdpPort,
      ) === true;
    if (
      status.proxies.some((proxy) => proxy.online) ||
      !activeRoutes.every((route) => onWytunnel(route) || onWypie(route))
    ) {
      throw new ApiError(
        409,
        "frps still carries a route, or an active route is not confirmed online through WyTunnel or WyPie",
        "BRIDGE_FRPS_IN_USE",
      );
    }
  }

  private resolveBridgeEndpoint(bridge: LoadedRouteContext["bridge"]): {
    baseUrl: string;
    apiKey: string;
  } {
    if (
      !bridge.managementApiUrl ||
      !bridge.managementCredentialCiphertext ||
      !bridge.managementCredentialNonce ||
      !bridge.managementCredentialAuthTag ||
      bridge.managementCredentialKeyVersion === null
    ) {
      throw new ApiError(
        409,
        "Bridge has no enrolled management endpoint",
        "BRIDGE_UPDATE_NOT_ENROLLED",
      );
    }
    if (!isAllowedBridgeManagementUrl(bridge.managementApiUrl, this.options.managementHosts)) {
      throw new ApiError(
        400,
        "Bridge management URL is not an allowed destination",
        "BRIDGE_MANAGEMENT_URL_NOT_ALLOWED",
      );
    }
    const apiKey = decryptSecret(
      {
        ciphertext: bridge.managementCredentialCiphertext,
        nonce: bridge.managementCredentialNonce,
        authTag: bridge.managementCredentialAuthTag,
        keyVersion: bridge.managementCredentialKeyVersion,
      },
      this.options.keyring,
    );
    return { baseUrl: bridge.managementApiUrl.replace(/\/$/, ""), apiKey };
  }

  private resolveNodeEndpoint(node: LoadedRouteContext["node"]): {
    baseUrl: string;
    apiKey: string;
  } {
    const apiKey = decryptSecret(
      {
        ciphertext: node.credentialsCiphertext,
        nonce: node.credentialsNonce,
        authTag: node.credentialsAuthTag,
        keyVersion: node.credentialsKeyVersion,
      },
      this.options.keyring,
    );
    return { baseUrl: node.apiBaseUrl.replace(/\/$/, ""), apiKey };
  }

  private async ensureNodeTransportAvailable(nodeEndpoint: {
    baseUrl: string;
    apiKey: string;
  }): Promise<{ capabilities: string[] }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${nodeEndpoint.baseUrl}/server/transport`, {
        method: "GET",
        headers: { "x-api-key": nodeEndpoint.apiKey },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ApiError(502, "Could not reach node agent", "NODE_AGENT_UNREACHABLE");
    }
    if (!res.ok) {
      throw new ApiError(
        409,
        `Node transport control endpoint returned HTTP ${res.status}`,
        "NODE_TRANSPORT_UNSUPPORTED",
      );
    }
    const body = (await res.json().catch(() => null)) as {
      available?: unknown;
      capabilities?: unknown;
    } | null;
    if (!body || body.available !== true) {
      throw new ApiError(
        409,
        "Node agent does not have host transport applier installed",
        "NODE_TRANSPORT_UNSUPPORTED",
      );
    }
    const capabilities = Array.isArray(body.capabilities)
      ? body.capabilities.filter((item): item is string => typeof item === "string")
      : [];
    return { capabilities };
  }

  private async ensureBridgeTransportCapable(
    bridgeId: string,
    bridgeEndpoint: { baseUrl: string; apiKey: string },
  ): Promise<{ capabilities: string[] }> {
    const idCheck = await readBridgeAgentIdentity(bridgeId, {
      baseUrl: bridgeEndpoint.baseUrl,
      apiKey: bridgeEndpoint.apiKey,
      fetchImpl: this.fetchImpl,
      timeoutMs: BRIDGE_AGENT_REQUEST_TIMEOUT_MS,
    });
    if (idCheck.kind !== "ok") {
      throw new ApiError(
        502,
        `Bridge agent unreachable (${idCheck.kind})`,
        "BRIDGE_AGENT_UNREACHABLE",
      );
    }
    if (!idCheck.identity.capabilities.includes("transport.v1")) {
      throw new ApiError(
        409,
        "Bridge agent does not support transport.v1 remote control",
        "BRIDGE_TRANSPORT_UNSUPPORTED",
      );
    }
    return { capabilities: [...idCheck.identity.capabilities] };
  }

  private async dispatchNodeTransport(
    nodeEndpoint: { baseUrl: string; apiKey: string },
    payload: Record<string, unknown>,
  ): Promise<NodeTransportDispatchResult> {
    const startedAt = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(`${nodeEndpoint.baseUrl}/server/transport`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": nodeEndpoint.apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return {
        ok: false,
        message: "Timed out or failed reaching node-agent /server/transport",
        durationMs: Date.now() - startedAt,
      };
    }

    if (res.status === 501) {
      throw new ApiError(
        409,
        "Node agent does not have host transport applier installed",
        "NODE_TRANSPORT_UNSUPPORTED",
      );
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        message: `node-agent HTTP ${res.status}: ${errText.slice(0, 200)}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const accepted = (await res.json().catch(() => null)) as { id?: string } | null;
    const opId = accepted?.id;
    if (!opId) {
      return {
        ok: false,
        message: "Invalid response from node-agent /server/transport",
        durationMs: Date.now() - startedAt,
      };
    }

    const deadline = Date.now() + this.operationTimeoutMs;
    while (Date.now() < deadline) {
      if (this.pollIntervalMs > 0) await delay(this.pollIntervalMs);
      let statusRes: Response;
      try {
        statusRes = await this.fetchImpl(`${nodeEndpoint.baseUrl}/server/transport`, {
          method: "GET",
          headers: { "x-api-key": nodeEndpoint.apiKey },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        continue;
      }
      if (!statusRes.ok) continue;
      const st = (await statusRes.json().catch(() => null)) as {
        id?: string | null;
        state?: string;
        message?: string | null;
      } | null;
      if (!st || st.id !== opId) continue;
      if (st.state === "succeeded") {
        return {
          ok: true,
          message: st.message ?? "ok",
          durationMs: Date.now() - startedAt,
        };
      }
      if (st.state === "failed") {
        return {
          ok: false,
          message: st.message ?? "node transport operation failed",
          durationMs: Date.now() - startedAt,
        };
      }
    }

    return {
      ok: false,
      message: "Timed out waiting for node transport operation result",
      durationMs: Date.now() - startedAt,
    };
  }

  private async dispatchBridgeTransport(
    bridgeEndpoint: { baseUrl: string; apiKey: string },
    payload: Record<string, unknown>,
  ): Promise<NodeTransportDispatchResult> {
    const startedAt = Date.now();
    const operationId = randomUUID();
    let res: Response;
    try {
      res = await this.fetchImpl(`${bridgeEndpoint.baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bridgeEndpoint.apiKey}`,
        },
        body: JSON.stringify({ ...payload, operationId }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return {
        ok: false,
        message: "Timed out or failed reaching bridge-agent /v1/transport",
        durationMs: Date.now() - startedAt,
      };
    }

    if (res.status === 404) {
      throw new ApiError(
        409,
        "Bridge agent does not support transport.v1 remote control",
        "BRIDGE_TRANSPORT_UNSUPPORTED",
      );
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      return {
        ok: false,
        message: `bridge-agent HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const deadline = Date.now() + this.operationTimeoutMs;
    while (Date.now() < deadline) {
      if (this.pollIntervalMs > 0) await delay(this.pollIntervalMs);
      let statusRes: Response;
      try {
        statusRes = await this.fetchImpl(
          `${bridgeEndpoint.baseUrl}/v1/transport?operationId=${encodeURIComponent(operationId)}`,
          {
            method: "GET",
            headers: { authorization: `Bearer ${bridgeEndpoint.apiKey}` },
            signal: AbortSignal.timeout(10_000),
          },
        );
      } catch {
        continue;
      }
      if (!statusRes.ok) continue;
      const raw: unknown = await statusRes.json().catch(() => null);
      const parsed = bridgeAgentTransportStatusSchema.safeParse(raw);
      if (!parsed.success) continue;
      if (parsed.data.state === "succeeded") {
        return {
          ok: true,
          message: parsed.data.message ?? "ok",
          durationMs: Date.now() - startedAt,
        };
      }
      if (parsed.data.state === "failed") {
        return {
          ok: false,
          message: parsed.data.message ?? "bridge transport operation failed",
          durationMs: Date.now() - startedAt,
        };
      }
    }

    return {
      ok: false,
      message: "Timed out waiting for bridge transport operation result",
      durationMs: Date.now() - startedAt,
    };
  }

  private async refreshBridgeStatusBestEffort(
    bridge: LoadedRouteContext["bridge"],
    bridgeEndpoint: { baseUrl: string; apiKey: string },
  ): Promise<BridgeAgentPollOutcome | null> {
    if (!bridge.managementEnrolledAt) return null;
    let read: BridgeAgentPollOutcome | null = null;
    try {
      const startedAt = new Date();
      const outcome = await readBridgeAgentStatus(bridge.id, {
        baseUrl: bridgeEndpoint.baseUrl,
        apiKey: bridgeEndpoint.apiKey,
        fetchImpl: this.fetchImpl,
        timeoutMs: BRIDGE_AGENT_REQUEST_TIMEOUT_MS,
      });
      read = outcome;
      await this.options.db.transaction((tx) =>
        applyBridgePollResult(tx, {
          bridgeId: bridge.id,
          enrolledAt: bridge.managementEnrolledAt!,
          startedAt,
          outcome,
        }),
      );
    } catch {
      // Worker's regular 60s poll will pick up telemetry if immediate read failed.
    }
    return read;
  }

  private async loadRouteContext(routeId: string): Promise<LoadedRouteContext> {
    const [row] = await this.options.db
      .select({
        routeId: vpnBridgeRoutes.id,
        nodeId: vpnBridgeRoutes.nodeId,
        bridgeId: vpnBridgeRoutes.bridgeId,
        publicUdpPort: vpnBridgeRoutes.publicUdpPort,
        routeTransport: vpnBridgeRoutes.transport,
        transportPort: vpnBridgeRoutes.transportPort,
        reverseTransportPort: vpnBridgeRoutes.reverseTransportPort,
        transportConfigJson: vpnBridgeRoutes.transportConfigJson,
        transportPskCiphertext: vpnBridgeRoutes.transportPskCiphertext,
        transportPskNonce: vpnBridgeRoutes.transportPskNonce,
        transportPskAuthTag: vpnBridgeRoutes.transportPskAuthTag,
        transportPskKeyVersion: vpnBridgeRoutes.transportPskKeyVersion,
        observedTelemetry: vpnBridgeRoutes.observedTelemetry,
        bridgeName: vpnBridges.name,
        bridgePublicIpv4: vpnBridges.publicIpv4,
        udpPortStart: vpnBridges.udpPortStart,
        frpsEnabled: vpnBridges.frpsEnabled,
        managementApiUrl: vpnBridges.managementApiUrl,
        managementCredentialCiphertext: vpnBridges.managementCredentialCiphertext,
        managementCredentialNonce: vpnBridges.managementCredentialNonce,
        managementCredentialAuthTag: vpnBridges.managementCredentialAuthTag,
        managementCredentialKeyVersion: vpnBridges.managementCredentialKeyVersion,
        managementEnrolledAt: vpnBridges.managementEnrolledAt,
        nodeName: nodes.name,
        nodePublicHost: nodes.publicHost,
        nodeApiBaseUrl: nodes.apiBaseUrl,
        nodeCredCiphertext: nodes.credentialsCiphertext,
        nodeCredNonce: nodes.credentialsNonce,
        nodeCredAuthTag: nodes.credentialsAuthTag,
        nodeCredKeyVersion: nodes.credentialsKeyVersion,
      })
      .from(vpnBridgeRoutes)
      .innerJoin(vpnBridges, eq(vpnBridges.id, vpnBridgeRoutes.bridgeId))
      .innerJoin(nodes, eq(nodes.id, vpnBridgeRoutes.nodeId))
      .where(eq(vpnBridgeRoutes.id, routeId))
      .limit(1);

    if (!row) {
      throw new ApiError(404, "Bridge route not found", "BRIDGE_ROUTE_NOT_FOUND");
    }

    return {
      route: {
        id: row.routeId,
        nodeId: row.nodeId,
        bridgeId: row.bridgeId,
        publicUdpPort: row.publicUdpPort,
        transport:
          row.routeTransport === "wypie"
            ? "wypie"
            : row.routeTransport === "wytunnel"
              ? "wytunnel"
              : "frp_tcp",
        transportPort: row.transportPort,
        reverseTransportPort: row.reverseTransportPort ?? null,
        transportConfigJson: row.transportConfigJson,
        transportPskCiphertext: row.transportPskCiphertext ?? null,
        transportPskNonce: row.transportPskNonce ?? null,
        transportPskAuthTag: row.transportPskAuthTag ?? null,
        transportPskKeyVersion: row.transportPskKeyVersion ?? null,
        observedTelemetry: row.observedTelemetry ?? null,
      },
      bridge: {
        id: row.bridgeId,
        name: row.bridgeName,
        publicIpv4: row.bridgePublicIpv4,
        udpPortStart: row.udpPortStart,
        frpsEnabled: row.frpsEnabled,
        managementApiUrl: row.managementApiUrl,
        managementCredentialCiphertext: row.managementCredentialCiphertext,
        managementCredentialNonce: row.managementCredentialNonce,
        managementCredentialAuthTag: row.managementCredentialAuthTag,
        managementCredentialKeyVersion: row.managementCredentialKeyVersion,
        managementEnrolledAt: row.managementEnrolledAt,
      },
      node: {
        id: row.nodeId,
        name: row.nodeName,
        publicHost: row.nodePublicHost,
        apiBaseUrl: row.nodeApiBaseUrl,
        credentialsCiphertext: row.nodeCredCiphertext,
        credentialsNonce: row.nodeCredNonce,
        credentialsAuthTag: row.nodeCredAuthTag,
        credentialsKeyVersion: row.nodeCredKeyVersion,
      },
    };
  }

  /**
   * Apply or stop the configured transport (`wytunnel` or `frp_tcp`) on both the
   * VPN node and bridge host with zero-key-change UDP port handoff.
   */
  applyRouteTransport = async (
    actor: Actor,
    routeId: string,
    request: ApplyBridgeRouteTransportRequest,
  ): Promise<ApplyBridgeRouteTransportResult> => {
    const { bridge } = await this.loadRouteContext(routeId);
    return this.withBridge(bridge.id, () =>
      this.applyRouteTransportExclusive(actor, routeId, request),
    );
  };

  private applyRouteTransportExclusive = async (
    actor: Actor,
    routeId: string,
    request: ApplyBridgeRouteTransportRequest,
  ): Promise<ApplyBridgeRouteTransportResult> => {
    // Loaded again: another change may have finished before this one started.
    const ctx = await this.loadRouteContext(routeId);
    const bridgeEndpoint = this.resolveBridgeEndpoint(ctx.bridge);
    const nodeEndpoint = this.resolveNodeEndpoint(ctx.node);

    const [nodeCap, bridgeCap] = await Promise.all([
      this.ensureNodeTransportAvailable(nodeEndpoint),
      this.ensureBridgeTransportCapable(ctx.bridge.id, bridgeEndpoint),
    ]);
    const nodeBidirectional = nodeCap.capabilities.includes(WYTUNNEL_BIDIRECTIONAL_CAPABILITY);
    const bridgeBidirectional = bridgeCap.capabilities.includes(WYTUNNEL_BIDIRECTIONAL_CAPABILITY);
    const nodeRawTransports = nodeCap.capabilities.includes(WYTUNNEL_RAW_TRANSPORTS_CAPABILITY);
    const bridgeRawTransports = bridgeCap.capabilities.includes(WYTUNNEL_RAW_TRANSPORTS_CAPABILITY);
    const nodeWypieCapable = nodeCap.capabilities.includes(BRIDGE_AGENT_WYPIE_CAPABILITY);
    const bridgeWypieCapable = bridgeCap.capabilities.includes(BRIDGE_AGENT_WYPIE_CAPABILITY);
    const nodeWypieBidirectional = nodeCap.capabilities.includes(WYPIE_BIDIRECTIONAL_CAPABILITY);
    const bridgeWypieBidirectional = bridgeCap.capabilities.includes(
      WYPIE_BIDIRECTIONAL_CAPABILITY,
    );
    const nodeWypieV14 = nodeCap.capabilities.includes(WYPIE_V14_CAPABILITY);
    const bridgeWypieV14 = bridgeCap.capabilities.includes(WYPIE_V14_CAPABILITY);
    const nodeWypieV21 = nodeCap.capabilities.includes(WYPIE_V21_CAPABILITY);
    const bridgeWypieV21 = bridgeCap.capabilities.includes(WYPIE_V21_CAPABILITY);

    const cfg = normalizeWytunnelTransportConfig(ctx.route.transportConfigJson);
    const wypieCfg = normalizeWypieTransportConfig(ctx.route.transportConfigJson);
    const mode = request.mode ?? "apply";
    const nodeTargetIp =
      request.nodeTargetIp ??
      (ctx.route.transport === "wypie" ? wypieCfg.nodeTargetIp : cfg.nodeTargetIp) ??
      ctx.node.publicHost ??
      "";
    if (
      mode === "apply" &&
      (ctx.route.transport === "wytunnel" || ctx.route.transport === "wypie") &&
      !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(nodeTargetIp)
    ) {
      throw new ApiError(
        409,
        "Node public host is not an IPv4 literal; specify nodeTargetIp explicitly",
        "NODE_TRANSPORT_INVALID_TARGET_IP",
      );
    }

    if (
      mode === "apply" &&
      ctx.route.transport === "wytunnel" &&
      !isWytunnelFecSupported(cfg.fec)
    ) {
      throw new ApiError(
        409,
        `Saved FEC ${cfg.fec?.k}:${cfg.fec?.m} exceeds the supported ${WYTUNNEL_FEC_MAX_K}:${WYTUNNEL_FEC_MAX_M}; change it before applying`,
        "WYTUNNEL_FEC_UNSUPPORTED",
      );
    }

    const steps: ApplyBridgeRouteTransportStep[] = [];
    let rolledBack = false;
    let overallOk = true;

    if (mode === "stop") {
      const bridgeStop = await this.dispatchBridgeTransport(bridgeEndpoint, {
        action: "stop_wytunnel",
        routeId: ctx.route.id,
      });
      steps.push({ target: "bridge", action: "stop_wytunnel", ...bridgeStop });
      let bridgeWypieStopOk = true;
      if (bridgeWypieCapable) {
        const bridgeWypieStop = await this.dispatchBridgeTransport(bridgeEndpoint, {
          action: "stop_wypie",
          routeId: ctx.route.id,
        });
        steps.push({ target: "bridge", action: "stop_wypie", ...bridgeWypieStop });
        bridgeWypieStopOk = bridgeWypieStop.ok;
      }
      const nodeStop = await this.dispatchNodeTransport(nodeEndpoint, {
        action: "stop_all",
        routeId: ctx.route.id,
      });
      steps.push({ target: "node", action: "stop_all", ...nodeStop });
      overallOk = bridgeStop.ok && bridgeWypieStopOk && nodeStop.ok;
    } else if (ctx.route.transport === "wypie") {
      if (!bridgeWypieCapable) {
        throw new ApiError(
          409,
          "Bridge agent does not support WyPie (wypie.v1); update bridge-agent first",
          "BRIDGE_TRANSPORT_UNSUPPORTED",
        );
      }
      if (!nodeWypieCapable) {
        throw new ApiError(
          409,
          "Node agent does not support WyPie (wypie.v1); update node-agent first",
          "NODE_TRANSPORT_UNSUPPORTED",
        );
      }
      const wpRelease = this.options.wypieRelease
        ? await this.options.wypieRelease()
        : null;
      const version = wpRelease?.tag ?? WYPIE_FALLBACK_TAG;
      const repo = wpRelease?.repository;
      const isWypieBidirectional = wypieConfigNeedsReversePort(wypieCfg);
      if (isWypieBidirectional) {
        if (!bridgeWypieBidirectional) {
          throw new ApiError(
            409,
            "Bridge agent does not support bidirectional WyPie (wypie.bidirectional.v1); update bridge-agent first",
            "BRIDGE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (!nodeWypieBidirectional) {
          throw new ApiError(
            409,
            "Node agent does not support bidirectional WyPie (wypie.bidirectional.v1); update node-agent first",
            "NODE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (isWypieVersionOutdated(version, WYPIE_BIDIRECTIONAL_MIN_VERSION)) {
          throw new ApiError(
            409,
            `WyPie ${version} does not support ${wypieCfg.connectMode} mode; requires >= v${WYPIE_BIDIRECTIONAL_MIN_VERSION}`,
            "WYPIE_VERSION_UNSUPPORTED",
          );
        }
      }
      if (wypieConfigHasV14Features(wypieCfg)) {
        if (!bridgeWypieV14) {
          throw new ApiError(
            409,
            "Bridge agent does not support WyPie v1.4+ Synapse/L3.5/:443 transport options (wypie.synapse.v1); update bridge-agent first",
            "BRIDGE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (!nodeWypieV14) {
          throw new ApiError(
            409,
            "Node agent does not support WyPie v1.4+ Synapse/L3.5/:443 transport options (wypie.synapse.v1); update node-agent first",
            "NODE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (isWypieVersionOutdated(version, WYPIE_V14_MIN_VERSION)) {
          throw new ApiError(
            409,
            `WyPie ${version} does not support v1.4+ Synapse/L3.5/:443 transport options; requires >= v${WYPIE_V14_MIN_VERSION}`,
            "WYPIE_VERSION_UNSUPPORTED",
          );
        }
      }
      const hasV21 = wypieConfigHasV21Features(wypieCfg);
      if (hasV21) {
        if (!bridgeWypieV21) {
          throw new ApiError(
            409,
            "Bridge agent does not support WyPie v2.1+ transport options (wypie.v21.v1); update bridge-agent first",
            "BRIDGE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (!nodeWypieV21) {
          throw new ApiError(
            409,
            "Node agent does not support WyPie v2.1+ transport options (wypie.v21.v1); update node-agent first",
            "NODE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (isWypieVersionOutdated(version, WYPIE_V21_MIN_VERSION)) {
          throw new ApiError(
            409,
            `WyPie ${version} does not support v2.1+ transport options; requires >= v${WYPIE_V21_MIN_VERSION}`,
            "WYPIE_VERSION_UNSUPPORTED",
          );
        }
      }
      const udpPoolStart = ctx.bridge.udpPortStart || BRIDGE_DEFAULT_UDP_PORT_START;
      const transportPort =
        ctx.route.transportPort ??
        deriveWypieTransportPort(ctx.route.publicUdpPort, udpPoolStart);
      const effectiveReversePort =
        wypieCfg.reverseTransportPort ?? ctx.route.reverseTransportPort ?? transportPort;

      let routePsk: string;
      if (
        ctx.route.transportPskCiphertext &&
        ctx.route.transportPskNonce &&
        ctx.route.transportPskAuthTag &&
        ctx.route.transportPskKeyVersion !== null
      ) {
        routePsk = decryptSecret(
          {
            ciphertext: ctx.route.transportPskCiphertext,
            nonce: ctx.route.transportPskNonce,
            authTag: ctx.route.transportPskAuthTag,
            keyVersion: ctx.route.transportPskKeyVersion,
          },
          this.options.keyring,
        );
      } else {
        routePsk = randomBytes(32).toString("hex");
        const keyVersions = Object.keys(this.options.keyring).map(Number).filter(Number.isFinite);
        const keyVersion = keyVersions.length > 0 ? Math.max(...keyVersions) : 1;
        const encrypted = encryptSecret(routePsk, this.options.keyring, keyVersion);
        await this.options.db
          .update(vpnBridgeRoutes)
          .set({
            transportPskCiphertext: encrypted.ciphertext,
            transportPskNonce: encrypted.nonce,
            transportPskAuthTag: encrypted.authTag,
            transportPskKeyVersion: encrypted.keyVersion,
            updatedAt: new Date(),
          })
          .where(eq(vpnBridgeRoutes.id, ctx.route.id));
      }

      const tlsEnabled = wypieTlsCarrierEnabled(wypieCfg);
      const altTlsEnabled = wypieAltTlsCarrierEnabled(wypieCfg);
      const anyTlsEnabled = wypieAnyTlsCarrierEnabled(wypieCfg);
      const quicEnabled = wypieQuicCarrierEnabled(wypieCfg);
      const srtpEnabled = wypieSrtpCarrierEnabled(wypieCfg);
      const sshEnabled = wypieSshCarrierEnabled(wypieCfg);
      const cdnWsEnabled = wypieCdnWsCarrierEnabled(wypieCfg);
      const turnEnabled = wypieTurnCarrierEnabled(wypieCfg);
      const isReverse443 =
        wypieCfg.connectMode === "reverse" ||
        (wypieCfg.connectMode === "auto" && wypieCfg.autoPreferredDirection === "reverse");
      const listenerOnBridge =
        wypieCfg.carrierListenerSide === "bridge"
          ? true
          : wypieCfg.carrierListenerSide === "node"
            ? false
            : isReverse443;
      const listenerPeerIpv6 = listenerOnBridge
        ? wypieCfg.nodeIpv6AnyipAddr
        : wypieCfg.bridgeIpv6AnyipAddr;
      const hasIpv6Listener = [
        tlsEnabled ? wypieCfg.tlsListen : null,
        altTlsEnabled ? wypieCfg.altTlsListen : null,
        sshEnabled ? wypieCfg.sshListen : null,
        quicEnabled ? wypieCfg.quicBind : null,
        srtpEnabled ? wypieCfg.srtpBind : null,
        turnEnabled ? wypieCfg.turnBind : null,
      ].some((addr) => typeof addr === "string" && addr.trim().startsWith("["));
      const firewallPeerIpv6 =
        hasV21 && hasIpv6Listener && listenerPeerIpv6 ? listenerPeerIpv6 : null;
      const firewallTurnRelayIp =
        hasV21 && turnEnabled && wypieCfg.turnRelay
          ? extractWypieSocketHost(wypieCfg.turnRelay)
          : null;
      const listenerCarrierFields: Record<string, unknown> = {
        ...(tlsEnabled && wypieCfg.tlsListen ? { tlsListen: wypieCfg.tlsListen } : {}),
        ...(anyTlsEnabled && wypieCfg.tlsDecoy ? { tlsDecoy: wypieCfg.tlsDecoy } : {}),
        ...(hasV21 && altTlsEnabled && wypieCfg.altTlsListen
          ? { altTlsListen: wypieCfg.altTlsListen }
          : {}),
        ...(hasV21 && sshEnabled && wypieCfg.sshListen ? { sshListen: wypieCfg.sshListen } : {}),
        ...(hasV21 && sshEnabled && wypieCfg.sshDecoy ? { sshDecoy: wypieCfg.sshDecoy } : {}),
        ...(quicEnabled && wypieCfg.quicBind ? { quicBind: wypieCfg.quicBind } : {}),
        ...(quicEnabled && wypieCfg.quicDecoy ? { quicDecoy: wypieCfg.quicDecoy } : {}),
        ...(hasV21 && srtpEnabled && wypieCfg.srtpBind ? { srtpBind: wypieCfg.srtpBind } : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsListen
          ? { cdnWsListen: wypieCfg.cdnWsListen }
          : {}),
        ...(hasV21 && turnEnabled && wypieCfg.turnBind ? { turnBind: wypieCfg.turnBind } : {}),
        ...(firewallPeerIpv6 ? { firewallPeerIpv6 } : {}),
        ...(firewallTurnRelayIp ? { firewallTurnRelayIp } : {}),
      };
      const dialerCarrierFields: Record<string, unknown> = {
        ...(tlsEnabled && wypieCfg.tlsRemote ? { tlsRemote: wypieCfg.tlsRemote } : {}),
        ...(hasV21 && altTlsEnabled && wypieCfg.altTlsRemote
          ? { altTlsRemote: wypieCfg.altTlsRemote }
          : {}),
        ...(hasV21 && sshEnabled && wypieCfg.sshRemote ? { sshRemote: wypieCfg.sshRemote } : {}),
        ...(quicEnabled && wypieCfg.quicRemote ? { quicRemote: wypieCfg.quicRemote } : {}),
        ...(hasV21 && srtpEnabled && wypieCfg.srtpRemote
          ? { srtpRemote: wypieCfg.srtpRemote }
          : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsRemote
          ? { cdnWsRemote: wypieCfg.cdnWsRemote }
          : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsTls ? { cdnWsTls: true } : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsTls && wypieCfg.cdnWsSpkiPin
          ? { cdnWsSpkiPin: wypieCfg.cdnWsSpkiPin }
          : {}),
        ...(hasV21 && turnEnabled && wypieCfg.turnRelay ? { turnRelay: wypieCfg.turnRelay } : {}),
      };
      const exitCarrierFields: Record<string, unknown> = listenerOnBridge
        ? dialerCarrierFields
        : listenerCarrierFields;
      const bridgeCarrierFields: Record<string, unknown> = listenerOnBridge
        ? listenerCarrierFields
        : dialerCarrierFields;
      const nodeAnyipFields: Record<string, unknown> = hasV21
        ? {
            ...(wypieCfg.nodeIpv6AnyipPrefix
              ? { ipv6AnyipPrefix: wypieCfg.nodeIpv6AnyipPrefix }
              : {}),
            ...(wypieCfg.bridgeIpv6AnyipPrefix
              ? { ipv6AnyipPeerPrefix: wypieCfg.bridgeIpv6AnyipPrefix }
              : {}),
            ...(wypieCfg.bridgeIpv6AnyipAddr
              ? { ipv6AnyipPeerAddr: wypieCfg.bridgeIpv6AnyipAddr }
              : {}),
          }
        : {};
      const bridgeAnyipFields: Record<string, unknown> = hasV21
        ? {
            ...(wypieCfg.bridgeIpv6AnyipPrefix
              ? { ipv6AnyipPrefix: wypieCfg.bridgeIpv6AnyipPrefix }
              : {}),
            ...(wypieCfg.nodeIpv6AnyipPrefix
              ? { ipv6AnyipPeerPrefix: wypieCfg.nodeIpv6AnyipPrefix }
              : {}),
            ...(wypieCfg.nodeIpv6AnyipAddr
              ? { ipv6AnyipPeerAddr: wypieCfg.nodeIpv6AnyipAddr }
              : {}),
          }
        : {};
      const commonWypieFields: Record<string, unknown> = {
        enableEsp: wypieCfg.enableEsp,
        enableTcp2: wypieCfg.enableTcp2,
        tcp2PortStart: wypieCfg.tcp2PortStart,
        tcp2PortEnd: wypieCfg.tcp2PortEnd,
        citadelSlots: wypieCfg.citadelSlots,
        workhorseSlots: wypieCfg.workhorseSlots,
        dutyQuantumBytes: wypieCfg.dutyQuantumBytes,
        ratchetIntervalSecs: wypieCfg.ratchetIntervalSecs,
        enableCanary: wypieCfg.enableCanary,
        canaryIntervalMs: wypieCfg.canaryIntervalMs,
        grantPps: wypieCfg.grantPps,
        ...(wypieCfg.enableSynapse ? { enableSynapse: true } : {}),
        ...(wypieCfg.l35Protos.length > 0 ? { l35Protos: wypieCfg.l35Protos } : {}),
        ...(wypieCfg.enableIcmpReply ? { enableIcmpReply: true } : {}),
        ...(wypieCfg.enableStunMorph ? { enableStunMorph: true } : {}),
        ...(anyTlsEnabled && wypieCfg.tlsSni ? { tlsSni: wypieCfg.tlsSni } : {}),
        ...(hasV21 && anyTlsEnabled && wypieCfg.tlsPqClientHello
          ? { tlsPqClientHello: true }
          : {}),
        ...(hasV21 && anyTlsEnabled && wypieCfg.tlsStreamQuantumBytes > 0
          ? { tlsStreamQuantumBytes: wypieCfg.tlsStreamQuantumBytes }
          : {}),
        ...(hasV21 && wypieCfg.enableTcp2 && wypieCfg.tcp2Mode !== "stateful"
          ? { tcp2Mode: wypieCfg.tcp2Mode }
          : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsHost ? { cdnWsHost: wypieCfg.cdnWsHost } : {}),
        ...(hasV21 && cdnWsEnabled && wypieCfg.cdnWsPath ? { cdnWsPath: wypieCfg.cdnWsPath } : {}),
        ...(hasV21 && turnEnabled ? { turnChannel: wypieCfg.turnChannel } : {}),
        ...(hasV21 && wypieCfg.ipv6AnyipZeroHeader ? { ipv6AnyipZeroHeader: true } : {}),
        ...(hasV21 && wypieCfg.chiralBipartiteAf ? { chiralBipartiteAf: true } : {}),
        ...(hasV21 && wypieCfg.pqHybrid ? { pqHybrid: true } : {}),
        ...(hasV21 && wypieCfg.adaptProbeSecs !== BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS
          ? { adaptProbeSecs: wypieCfg.adaptProbeSecs }
          : {}),
        ...(hasV21 && wypieCfg.mirageMode !== "off" ? { mirageMode: wypieCfg.mirageMode } : {}),
        ...(hasV21 && wypieCfg.morphProfile !== "auto"
          ? { morphProfile: wypieCfg.morphProfile }
          : {}),
        ...(hasV21 && wypieCfg.parasiteProfile !== "off"
          ? { parasiteProfile: wypieCfg.parasiteProfile }
          : {}),
        ...(isWypieBidirectional
          ? {
              connectMode: wypieCfg.connectMode,
              reverseTransportPort: effectiveReversePort,
              autoPreferredDirection: wypieCfg.autoPreferredDirection,
              autoFailoverDelaySec: wypieCfg.autoFailoverDelaySec,
              autoFailback: wypieCfg.autoFailback,
              autoFailbackProbeSec: wypieCfg.autoFailbackProbeSec,
            }
          : {}),
        psk: routePsk,
        version,
        ...(repo ? { repo } : {}),
      };

      const downloadGrant = this.options.wypieArtifacts
        ? await this.options.wypieArtifacts.createDownloadGrant(version, wpRelease)
        : null;
      const downloadFields: Record<string, unknown> = downloadGrant
        ? {
            downloadBaseUrl: downloadGrant.downloadBaseUrl,
            downloadToken: downloadGrant.downloadToken,
            ...(downloadGrant.sha256Amd64 ? { sha256Amd64: downloadGrant.sha256Amd64 } : {}),
            ...(downloadGrant.sha256Arm64 ? { sha256Arm64: downloadGrant.sha256Arm64 } : {}),
          }
        : {};

      // Phase 1: pre-stage WyPie binaries on both hosts before disrupting active traffic.
      const bridgeStage = await this.dispatchBridgeTransport(bridgeEndpoint, {
        action: "stage_wypie",
        version,
        ...(repo ? { repo } : {}),
        ...downloadFields,
      });
      steps.push({ target: "bridge", action: "stage_wypie", ...bridgeStage });
      if (!bridgeStage.ok) {
        overallOk = false;
      } else {
        const nodeDownload = await this.dispatchNodeTransport(nodeEndpoint, {
          action: "download_wypie",
          routeId: ctx.route.id,
          version,
          ...(repo ? { repo } : {}),
          ...downloadFields,
        });
        steps.push({ target: "node", action: "download_wypie", ...nodeDownload });
        if (!nodeDownload.ok) {
          overallOk = false;
        } else {
          // Phase 2: stage node exit, stop competing transports on bridge/node, apply bridge relay.
          const nodeStage = await this.dispatchNodeTransport(nodeEndpoint, {
            action: "stage_wypie",
            routeId: ctx.route.id,
            bridgeIp: ctx.bridge.publicIpv4,
            nodePrimaryIp: nodeTargetIp,
            remotePort: ctx.route.publicUdpPort,
            transportPort,
            ...commonWypieFields,
            ...exitCarrierFields,
            ...nodeAnyipFields,
          });
          steps.push({ target: "node", action: "stage_wypie", ...nodeStage });
          if (!nodeStage.ok) {
            overallOk = false;
          } else {
            const stopWtBridge = await this.dispatchBridgeTransport(bridgeEndpoint, {
              action: "stop_wytunnel",
              routeId: ctx.route.id,
            });
            steps.push({ target: "bridge", action: "stop_wytunnel", ...stopWtBridge });
            const stopWtNode = await this.dispatchNodeTransport(nodeEndpoint, {
              action: "stop_wytunnel",
              routeId: ctx.route.id,
            });
            steps.push({ target: "node", action: "stop_wytunnel", ...stopWtNode });
            let frpcStopped = true;
            if (ctx.bridge.frpsEnabled) {
              const stopFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
                action: "stop_frpc",
                routeId: ctx.route.id,
              });
              steps.push({ target: "node", action: "stop_frpc", ...stopFrpc });
              frpcStopped = stopFrpc.ok;
            }
            if (!stopWtBridge.ok || !stopWtNode.ok || !frpcStopped) {
              overallOk = false;
            } else {
              const bridgeApply = await this.dispatchBridgeTransport(bridgeEndpoint, {
                action: "apply_wypie",
                routeId: ctx.route.id,
                remotePort: ctx.route.publicUdpPort,
                nodeIp: nodeTargetIp,
                ...(bridgeWypieBidirectional ? { bridgeIp: ctx.bridge.publicIpv4 } : {}),
                transportPort,
                ...commonWypieFields,
                ...bridgeCarrierFields,
                ...bridgeAnyipFields,
              });
              steps.push({ target: "bridge", action: "apply_wypie", ...bridgeApply });
              if (!bridgeApply.ok) {
                overallOk = false;
                const stopWpNode = await this.dispatchNodeTransport(nodeEndpoint, {
                  action: "stop_wypie",
                  routeId: ctx.route.id,
                });
                steps.push({ target: "node", action: "rollback_stop_wypie", ...stopWpNode });
                if (ctx.bridge.frpsEnabled) {
                  const restoreFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
                    action: "start_frpc",
                    routeId: ctx.route.id,
                    removeWytunnel: false,
                  });
                  steps.push({
                    target: "node",
                    action: "rollback_start_frpc",
                    ...restoreFrpc,
                  });
                  rolledBack = stopWpNode.ok && restoreFrpc.ok;
                } else {
                  rolledBack = false;
                }
              }
            }
          }
        }
      }
    } else if (ctx.route.transport === "wytunnel") {
      const wtRelease = this.options.wytunnelRelease
        ? await this.options.wytunnelRelease()
        : null;
      const version = wtRelease?.tag ?? WYTUNNEL_FALLBACK_TAG;
      const repo = wtRelease?.repository;
      const udpPoolStart = ctx.bridge.udpPortStart || BRIDGE_DEFAULT_UDP_PORT_START;
      const transportPort =
        ctx.route.transportPort ??
        deriveWytunnelTransportPort(ctx.route.publicUdpPort, udpPoolStart);
      const isSymmetricFaketcp = isSymmetricFaketcpConfig(cfg);
      const isBidirectional = isSymmetricFaketcp && cfg.connectMode !== "forward";
      const requiresRaw = wytunnelConfigRequiresRawTransports(cfg);
      const requiresPsk = wytunnelConfigRequiresPsk(cfg);
      const needsReversePort = wytunnelConfigNeedsReversePort(cfg);

      if (requiresRaw) {
        if (!bridgeRawTransports) {
          throw new ApiError(
            409,
            "Bridge agent does not support raw/asymmetric WyTunnel transports (wytunnel.raw_transports.v1); update bridge-agent first",
            "BRIDGE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (!nodeRawTransports) {
          throw new ApiError(
            409,
            "Node agent does not support raw/asymmetric WyTunnel transports (wytunnel.raw_transports.v1); update node-agent first",
            "NODE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (isWytunnelVersionOutdated(version, WYTUNNEL_RAW_TRANSPORTS_MIN_VERSION)) {
          throw new ApiError(
            409,
            `WyTunnel ${version} does not support ESP/L2TPv3 or asymmetric wire transports; requires >= v${WYTUNNEL_RAW_TRANSPORTS_MIN_VERSION}`,
            "WYTUNNEL_VERSION_UNSUPPORTED",
          );
        }
      }

      if (isBidirectional) {
        if (!bridgeBidirectional) {
          throw new ApiError(
            409,
            "Bridge agent does not support bidirectional WyTunnel (wytunnel.bidirectional.v1); update bridge-agent first",
            "BRIDGE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (!nodeBidirectional) {
          throw new ApiError(
            409,
            "Node agent does not support bidirectional WyTunnel (wytunnel.bidirectional.v1); update node-agent first",
            "NODE_TRANSPORT_UNSUPPORTED",
          );
        }
        if (isWytunnelVersionOutdated(version, WYTUNNEL_BIDIRECTIONAL_MIN_VERSION)) {
          throw new ApiError(
            409,
            `WyTunnel ${version} does not support ${cfg.connectMode} mode; requires >= v${WYTUNNEL_BIDIRECTIONAL_MIN_VERSION}`,
            "WYTUNNEL_VERSION_UNSUPPORTED",
          );
        }
      }

      let routePsk: string | undefined;
      if (requiresPsk) {
        if (
          ctx.route.transportPskCiphertext &&
          ctx.route.transportPskNonce &&
          ctx.route.transportPskAuthTag &&
          ctx.route.transportPskKeyVersion !== null
        ) {
          routePsk = decryptSecret(
            {
              ciphertext: ctx.route.transportPskCiphertext,
              nonce: ctx.route.transportPskNonce,
              authTag: ctx.route.transportPskAuthTag,
              keyVersion: ctx.route.transportPskKeyVersion,
            },
            this.options.keyring,
          );
        } else {
          routePsk = randomBytes(32).toString("hex");
          const keyVersions = Object.keys(this.options.keyring).map(Number).filter(Number.isFinite);
          const keyVersion = keyVersions.length > 0 ? Math.max(...keyVersions) : 1;
          const encrypted = encryptSecret(routePsk, this.options.keyring, keyVersion);
          await this.options.db
            .update(vpnBridgeRoutes)
            .set({
              transportPskCiphertext: encrypted.ciphertext,
              transportPskNonce: encrypted.nonce,
              transportPskAuthTag: encrypted.authTag,
              transportPskKeyVersion: encrypted.keyVersion,
              updatedAt: new Date(),
            })
            .where(eq(vpnBridgeRoutes.id, ctx.route.id));
        }
      }

      const effectiveReversePort =
        cfg.reverseTransportPort ?? ctx.route.reverseTransportPort ?? transportPort;
      const bidirectionalNodeFields: Record<string, unknown> = isBidirectional
        ? {
            connectMode: cfg.connectMode,
            reverseTransportPort: effectiveReversePort,
            poolSize: cfg.poolSize,
            poolRotateIntervalSec: cfg.poolRotateIntervalSec,
            poolRotateDrainSec: cfg.poolRotateDrainSec,
            ...(cfg.connectMode === "auto"
              ? {
                  autoPreferredDirection: cfg.autoPreferredDirection,
                  autoFailoverDelaySec: cfg.autoFailoverDelaySec,
                  autoFailback: cfg.autoFailback,
                  autoFailbackProbeSec: cfg.autoFailbackProbeSec,
                }
              : {}),
          }
        : needsReversePort
          ? { reverseTransportPort: effectiveReversePort }
          : {};
      const bidirectionalBridgeFields: Record<string, unknown> = isBidirectional
        ? {
            connectMode: cfg.connectMode,
            reverseTransportPort: effectiveReversePort,
            ...(cfg.connectMode === "auto"
              ? {
                  autoPreferredDirection: cfg.autoPreferredDirection,
                  autoFailoverDelaySec: cfg.autoFailoverDelaySec,
                  autoFailback: cfg.autoFailback,
                  autoFailbackProbeSec: cfg.autoFailbackProbeSec,
                }
              : {}),
          }
        : needsReversePort
          ? { reverseTransportPort: effectiveReversePort }
          : {};

      // Mirror TX/RX directions for the node (server): bridge TX == node RX, bridge RX == node TX.
      const rawNodeFields: Record<string, unknown> = requiresRaw
        ? {
            txTransport: cfg.rxTransport,
            rxTransport: cfg.txTransport,
            fallbackTxTransports: cfg.fallbackRxTransports,
            fallbackRxTransports: cfg.fallbackTxTransports,
            fallbackDelaySec: cfg.fallbackDelaySec,
            fallbackFailback: cfg.fallbackFailback,
            fallbackProbeSec: cfg.fallbackProbeSec,
            cipher: cfg.cipher,
            ...(routePsk ? { psk: routePsk } : {}),
          }
        : {};
      const rawBridgeFields: Record<string, unknown> = requiresRaw
        ? {
            txTransport: cfg.txTransport,
            rxTransport: cfg.rxTransport,
            fallbackTxTransports: cfg.fallbackTxTransports,
            fallbackRxTransports: cfg.fallbackRxTransports,
            fallbackDelaySec: cfg.fallbackDelaySec,
            fallbackFailback: cfg.fallbackFailback,
            fallbackProbeSec: cfg.fallbackProbeSec,
            cipher: cfg.cipher,
            ...(routePsk ? { psk: routePsk } : {}),
          }
        : {};

      const nodeStageBasePayload: Record<string, unknown> = {
        action: "stage_wytunnel",
        routeId: ctx.route.id,
        bridgeIp: ctx.bridge.publicIpv4,
        nodePrimaryIp: nodeTargetIp,
        remotePort: ctx.route.publicUdpPort,
        transportPort,
        udpPoolStart,
        poolMode: cfg.poolSize > 0,
        keepaliveSec: cfg.keepaliveSec,
        handshakeMode: cfg.handshakeMode,
        ...(cfg.handshakeSni ? { handshakeSni: cfg.handshakeSni } : {}),
        ...(cfg.handshakePath ? { handshakePath: cfg.handshakePath } : {}),
        ...(cfg.handshakePacketData ? { handshakePacketData: cfg.handshakePacketData } : {}),
        ...(cfg.fec ? { fec: cfg.fec } : {}),
        ebpfEnabled: cfg.ebpfEnabled,
        version,
        ...(repo ? { repo } : {}),
      };
      const nodeStagePayload: Record<string, unknown> = {
        ...nodeStageBasePayload,
        ...bidirectionalNodeFields,
        ...rawNodeFields,
      };
      const bridgeApplyPayload: Record<string, unknown> = {
        action: "apply_wytunnel",
        routeId: ctx.route.id,
        remotePort: ctx.route.publicUdpPort,
        nodeIp: nodeTargetIp,
        transportPort,
        udpPoolStart,
        poolSize: cfg.poolSize,
        poolRotateIntervalSec: cfg.poolRotateIntervalSec,
        poolRotateDrainSec: cfg.poolRotateDrainSec,
        keepaliveSec: cfg.keepaliveSec,
        handshakeMode: cfg.handshakeMode,
        ...(cfg.handshakeSni ? { handshakeSni: cfg.handshakeSni } : {}),
        ...(cfg.handshakePath ? { handshakePath: cfg.handshakePath } : {}),
        ...(cfg.handshakePacketData ? { handshakePacketData: cfg.handshakePacketData } : {}),
        ...(cfg.fec ? { fec: cfg.fec } : {}),
        ebpfEnabled: cfg.ebpfEnabled,
        version,
        ...(repo ? { repo } : {}),
        ...bidirectionalBridgeFields,
        ...rawBridgeFields,
      };

      const rollbackAfterBridgeApplyFailure = async (): Promise<void> => {
        const dispatchWytunnelRollback = async (): Promise<void> => {
          const priorTelemetry = bridgeRouteTelemetrySchema.safeParse(ctx.route.observedTelemetry);
          const priorConnectMode = priorTelemetry.success
            ? priorTelemetry.data.connectMode
            : undefined;
          const priorTx = priorTelemetry.success ? priorTelemetry.data.txTransport : undefined;
          const priorRx = priorTelemetry.success ? priorTelemetry.data.rxTransport : undefined;
          const priorFbTx = priorTelemetry.success
            ? (priorTelemetry.data.fallbackTxTransports ?? [])
            : [];
          const priorFbRx = priorTelemetry.success
            ? (priorTelemetry.data.fallbackRxTransports ?? [])
            : [];
          const priorRequiresRaw =
            (priorTx !== undefined && priorTx !== "faketcp") ||
            (priorRx !== undefined && priorRx !== "faketcp") ||
            priorFbTx.length > 0 ||
            priorFbRx.length > 0;
          const priorTxAll = [priorTx ?? "faketcp", ...priorFbTx];
          const priorRxAll = [priorRx ?? "faketcp", ...priorFbRx];
          const priorSymmetricFaketcp =
            priorTxAll.includes("faketcp") && priorRxAll.includes("faketcp");
          const priorNeedsReversePort =
            (priorSymmetricFaketcp && priorConnectMode !== undefined && priorConnectMode !== "forward") ||
            (!priorSymmetricFaketcp && priorRxAll.includes("faketcp"));
          let priorPsk = routePsk;
          if (
            priorRequiresRaw &&
            !priorPsk &&
            ctx.route.transportPskCiphertext &&
            ctx.route.transportPskNonce &&
            ctx.route.transportPskAuthTag &&
            ctx.route.transportPskKeyVersion !== null
          ) {
            priorPsk = decryptSecret(
              {
                ciphertext: ctx.route.transportPskCiphertext,
                nonce: ctx.route.transportPskNonce,
                authTag: ctx.route.transportPskAuthTag,
                keyVersion: ctx.route.transportPskKeyVersion,
              },
              this.options.keyring,
            );
          }
          const rollbackPoolSize =
            priorTelemetry.success &&
            typeof priorTelemetry.data.targetStreams === "number" &&
            priorTelemetry.data.targetStreams >= 1
              ? priorTelemetry.data.targetStreams
              : cfg.poolSize >= 1
                ? cfg.poolSize
                : BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE;
          const priorRawFields: Record<string, unknown> = priorRequiresRaw
            ? {
                // Mirror prior bridge telemetry to node (bridge TX == node RX, bridge RX == node TX).
                txTransport: priorRx ?? "faketcp",
                rxTransport: priorTx ?? "faketcp",
                fallbackTxTransports: priorFbRx,
                fallbackRxTransports: priorFbTx,
                fallbackDelaySec: cfg.fallbackDelaySec,
                fallbackFailback: cfg.fallbackFailback,
                fallbackProbeSec: cfg.fallbackProbeSec,
                cipher:
                  priorTelemetry.success && priorTelemetry.data.cipher
                    ? priorTelemetry.data.cipher
                    : cfg.cipher,
                ...(priorPsk ? { psk: priorPsk } : {}),
                ...(priorSymmetricFaketcp ? { poolMode: true, poolSize: rollbackPoolSize } : {}),
              }
            : {};
          const rollbackPayload: Record<string, unknown> = {
            ...nodeStageBasePayload,
            ...(priorSymmetricFaketcp && priorConnectMode && priorConnectMode !== "forward"
              ? {
                  poolMode: true,
                  connectMode: priorConnectMode,
                  reverseTransportPort: effectiveReversePort,
                  poolSize: rollbackPoolSize,
                  poolRotateIntervalSec: cfg.poolRotateIntervalSec,
                  poolRotateDrainSec: cfg.poolRotateDrainSec,
                  ...(priorConnectMode === "auto"
                    ? {
                        autoPreferredDirection: cfg.autoPreferredDirection,
                        autoFailoverDelaySec: cfg.autoFailoverDelaySec,
                        autoFailback: cfg.autoFailback,
                        autoFailbackProbeSec: cfg.autoFailbackProbeSec,
                      }
                    : {}),
                }
              : priorNeedsReversePort
                ? { reverseTransportPort: effectiveReversePort }
                : {}),
            ...priorRawFields,
          };
          const restoreWytunnel = await this.dispatchNodeTransport(
            nodeEndpoint,
            rollbackPayload,
          );
          steps.push({
            target: "node",
            action: "rollback_wytunnel",
            ...restoreWytunnel,
          });
          rolledBack = restoreWytunnel.ok;
        };

        const shouldRollbackToWytunnel =
          !ctx.bridge.frpsEnabled || ctx.route.observedTelemetry !== null;
        if (shouldRollbackToWytunnel) {
          await dispatchWytunnelRollback();
          return;
        }
        const restoreFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
          action: "start_frpc",
          routeId: ctx.route.id,
          removeWytunnel: false,
        });
        steps.push({ target: "node", action: "rollback_start_frpc", ...restoreFrpc });
        if (!restoreFrpc.ok && restoreFrpc.message.includes("FRPC_UNIT_NOT_INSTALLED")) {
          await dispatchWytunnelRollback();
          return;
        }
        rolledBack = restoreFrpc.ok;
      };

      const useTwoPhaseStaging = nodeBidirectional && bridgeBidirectional;
      if (useTwoPhaseStaging) {
        // Phase 1: pre-download binaries on both hosts before restarting either live tunnel.
        const bridgeStage = await this.dispatchBridgeTransport(bridgeEndpoint, {
          action: "stage_wytunnel",
          version,
          ...(repo ? { repo } : {}),
        });
        steps.push({ target: "bridge", action: "stage_wytunnel", ...bridgeStage });
        if (!bridgeStage.ok) {
          overallOk = false;
        } else {
          const nodeDownload = await this.dispatchNodeTransport(nodeEndpoint, {
            action: "download_wytunnel",
            routeId: ctx.route.id,
            version,
            ...(repo ? { repo } : {}),
          });
          steps.push({ target: "node", action: "download_wytunnel", ...nodeDownload });
          if (!nodeDownload.ok) {
            overallOk = false;
          } else {
            // Phase 2: apply node, stop legacy frpc only if enabled on bridge, then apply bridge.
            const nodeStage = await this.dispatchNodeTransport(nodeEndpoint, nodeStagePayload);
            steps.push({ target: "node", action: "stage_wytunnel", ...nodeStage });
            if (!nodeStage.ok) {
              overallOk = false;
            } else {
              let frpcStopped = true;
              if (ctx.bridge.frpsEnabled) {
                const stopFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
                  action: "stop_frpc",
                  routeId: ctx.route.id,
                });
                steps.push({ target: "node", action: "stop_frpc", ...stopFrpc });
                frpcStopped = stopFrpc.ok;
              }
              if (!frpcStopped) {
                overallOk = false;
              } else {
                let wypieStopped = true;
                if (bridgeWypieCapable) {
                  const stopWpBridge = await this.dispatchBridgeTransport(bridgeEndpoint, {
                    action: "stop_wypie",
                    routeId: ctx.route.id,
                  });
                  steps.push({ target: "bridge", action: "stop_wypie", ...stopWpBridge });
                  if (!stopWpBridge.ok) wypieStopped = false;
                }
                if (nodeWypieCapable) {
                  const stopWpNode = await this.dispatchNodeTransport(nodeEndpoint, {
                    action: "stop_wypie",
                    routeId: ctx.route.id,
                  });
                  steps.push({ target: "node", action: "stop_wypie", ...stopWpNode });
                  if (!stopWpNode.ok) wypieStopped = false;
                }
                if (!wypieStopped) {
                  overallOk = false;
                } else {
                  const bridgeApply = await this.dispatchBridgeTransport(
                    bridgeEndpoint,
                    bridgeApplyPayload,
                  );
                  steps.push({ target: "bridge", action: "apply_wytunnel", ...bridgeApply });
                  if (!bridgeApply.ok) {
                    overallOk = false;
                    await rollbackAfterBridgeApplyFailure();
                  }
                }
              }
            }
          }
        }
      } else {
        // Legacy forward-only cutover for older bridge/node agents without wytunnel.bidirectional.v1.
        const nodeStage = await this.dispatchNodeTransport(nodeEndpoint, nodeStagePayload);
        steps.push({ target: "node", action: "stage_wytunnel", ...nodeStage });

        if (!nodeStage.ok) {
          overallOk = false;
        } else {
          const bridgeStage = await this.dispatchBridgeTransport(bridgeEndpoint, {
            action: "stage_wytunnel",
            version,
            ...(repo ? { repo } : {}),
          });
          steps.push({ target: "bridge", action: "stage_wytunnel", ...bridgeStage });
          if (!bridgeStage.ok) {
            overallOk = false;
          } else {
            const stopFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
              action: "stop_frpc",
              routeId: ctx.route.id,
            });
            steps.push({ target: "node", action: "stop_frpc", ...stopFrpc });
            if (!stopFrpc.ok) {
              overallOk = false;
            } else {
              let wypieStopped = true;
              if (bridgeWypieCapable) {
                const stopWpBridge = await this.dispatchBridgeTransport(bridgeEndpoint, {
                  action: "stop_wypie",
                  routeId: ctx.route.id,
                });
                steps.push({ target: "bridge", action: "stop_wypie", ...stopWpBridge });
                if (!stopWpBridge.ok) wypieStopped = false;
              }
              if (nodeWypieCapable) {
                const stopWpNode = await this.dispatchNodeTransport(nodeEndpoint, {
                  action: "stop_wypie",
                  routeId: ctx.route.id,
                });
                steps.push({ target: "node", action: "stop_wypie", ...stopWpNode });
                if (!stopWpNode.ok) wypieStopped = false;
              }
              if (!wypieStopped) {
                overallOk = false;
              } else {
                const bridgeApply = await this.dispatchBridgeTransport(
                  bridgeEndpoint,
                  bridgeApplyPayload,
                );
                steps.push({ target: "bridge", action: "apply_wytunnel", ...bridgeApply });
                if (!bridgeApply.ok) {
                  overallOk = false;
                  await rollbackAfterBridgeApplyFailure();
                }
              }
            }
          }
        }
      }
    } else {
      // Target: frp_tcp
      const stopWt = await this.dispatchBridgeTransport(bridgeEndpoint, {
        action: "stop_wytunnel",
        routeId: ctx.route.id,
      });
      steps.push({ target: "bridge", action: "stop_wytunnel", ...stopWt });
      let stopWpOk = true;
      if (bridgeWypieCapable) {
        const stopWp = await this.dispatchBridgeTransport(bridgeEndpoint, {
          action: "stop_wypie",
          routeId: ctx.route.id,
        });
        steps.push({ target: "bridge", action: "stop_wypie", ...stopWp });
        stopWpOk = stopWp.ok;
      }
      if (!stopWt.ok || !stopWpOk) {
        overallOk = false;
      } else {
        if (!ctx.bridge.frpsEnabled) {
          const enableFrps = await this.dispatchBridgeTransport(bridgeEndpoint, {
            action: "set_frps",
            enabled: true,
          });
          steps.push({ target: "bridge", action: "set_frps", ...enableFrps });
          if (!enableFrps.ok) {
            overallOk = false;
          } else {
            await this.options.db
              .update(vpnBridges)
              .set({ frpsEnabled: true, updatedAt: new Date() })
              .where(eq(vpnBridges.id, ctx.bridge.id));
          }
        }
        if (overallOk) {
          const startFrpc = await this.dispatchNodeTransport(nodeEndpoint, {
            action: "start_frpc",
            routeId: ctx.route.id,
            removeWytunnel: true,
            ...(nodeWypieCapable ? { removeWypie: true } : {}),
          });
          steps.push({ target: "node", action: "start_frpc", ...startFrpc });
          overallOk = startFrpc.ok;
        }
      }
    }

    if (overallOk && mode === "apply" && this.postApplyPollDelayMs > 0) {
      await delay(this.postApplyPollDelayMs);
    }
    const status = await this.refreshBridgeStatusBestEffort(ctx.bridge, bridgeEndpoint);
    const appliedWytunnel =
      overallOk && mode === "apply" && ctx.route.transport === "wytunnel";
    const appliedWypie =
      overallOk && mode === "apply" && ctx.route.transport === "wypie";

    await this.options.db.insert(auditEvents).values({
      actorUserId: actor.id,
      actorType: "user",
      action: "admin.bridge-route.transport-apply",
      targetType: "vpn_bridge_route",
      targetId: routeId,
      metadata: {
        bridgeId: ctx.bridge.id,
        nodeId: ctx.node.id,
        transport: ctx.route.transport,
        mode,
        nodeTargetIp,
        ok: overallOk,
        rolledBack,
      },
    });

    return {
      ok: overallOk,
      routeId: ctx.route.id,
      transport: ctx.route.transport,
      mode,
      nodeTargetIp,
      ...(rolledBack ? { rolledBack } : {}),
      ...(appliedWytunnel
        ? {
            connected:
              cfg.poolSize > 0 || isPureRawWytunnelConfig(cfg)
                ? wytunnelConnected(status, ctx.route.id)
                : null,
          }
        : appliedWypie
          ? { connected: wypieConnected(status, ctx.route.id) }
          : {}),
      steps,
    };
  };

  /**
   * Persist and live-apply `frps` enabled state (`amnezia-frps.service`) on a bridge host.
   */
  applyBridgeFrps = (
    actor: Actor,
    bridgeId: string,
    enabled: boolean,
  ): Promise<ApplyBridgeFrpsResult> =>
    this.withBridge(bridgeId, () => this.applyBridgeFrpsExclusive(actor, bridgeId, enabled));

  private applyBridgeFrpsExclusive = async (
    actor: Actor,
    bridgeId: string,
    enabled: boolean,
  ): Promise<ApplyBridgeFrpsResult> => {
    let activeRoutes: Array<{ id: string; publicUdpPort: number }> = [];
    const bridge = await this.options.db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: vpnBridges.id,
          name: vpnBridges.name,
          publicIpv4: vpnBridges.publicIpv4,
          udpPortStart: vpnBridges.udpPortStart,
          defaultTransport: vpnBridges.defaultTransport,
          frpsEnabled: vpnBridges.frpsEnabled,
          managementApiUrl: vpnBridges.managementApiUrl,
          managementCredentialCiphertext: vpnBridges.managementCredentialCiphertext,
          managementCredentialNonce: vpnBridges.managementCredentialNonce,
          managementCredentialAuthTag: vpnBridges.managementCredentialAuthTag,
          managementCredentialKeyVersion: vpnBridges.managementCredentialKeyVersion,
          managementEnrolledAt: vpnBridges.managementEnrolledAt,
        })
        .from(vpnBridges)
        .where(eq(vpnBridges.id, bridgeId))
        .for("update");
      if (!current) {
        throw new ApiError(404, "Bridge not found", "BRIDGE_NOT_FOUND");
      }
      if (!enabled) {
        if (current.defaultTransport === "frp_tcp") {
          throw new ApiError(
            409,
            "Switch bridge default transport to WyTunnel or WyPie before disabling frps",
            "BRIDGE_FRPS_DISABLED_CONFLICT",
          );
        }
        const [frpRoute] = await tx
          .select({ id: vpnBridgeRoutes.id })
          .from(vpnBridgeRoutes)
          .where(
            and(
              eq(vpnBridgeRoutes.bridgeId, bridgeId),
              eq(vpnBridgeRoutes.transport, "frp_tcp"),
            ),
          )
          .limit(1);
        if (frpRoute) {
          throw new ApiError(
            409,
            "Switch all FRP routes on this bridge to WyTunnel or WyPie before disabling frps",
            "BRIDGE_FRPS_ROUTES_EXIST",
          );
        }
        // A bridge has at most one route per public UDP port.
        activeRoutes = await tx
          .select({ id: vpnBridgeRoutes.id, publicUdpPort: vpnBridgeRoutes.publicUdpPort })
          .from(vpnBridgeRoutes)
          .where(
            and(eq(vpnBridgeRoutes.bridgeId, bridgeId), eq(vpnBridgeRoutes.state, "active")),
          )
          .limit(65_535);
      }
      return current;
    });

    const bridgeEndpoint = this.resolveBridgeEndpoint({
      id: bridge.id,
      name: bridge.name,
      publicIpv4: bridge.publicIpv4,
      udpPortStart: bridge.udpPortStart,
      frpsEnabled: bridge.frpsEnabled,
      managementApiUrl: bridge.managementApiUrl,
      managementCredentialCiphertext: bridge.managementCredentialCiphertext,
      managementCredentialNonce: bridge.managementCredentialNonce,
      managementCredentialAuthTag: bridge.managementCredentialAuthTag,
      managementCredentialKeyVersion: bridge.managementCredentialKeyVersion,
      managementEnrolledAt: bridge.managementEnrolledAt,
    });

    await this.ensureBridgeTransportCapable(bridge.id, bridgeEndpoint);
    if (!enabled) await this.assertFrpsUnused(bridge.id, bridgeEndpoint, activeRoutes);

    const res = await this.dispatchBridgeTransport(bridgeEndpoint, {
      action: "set_frps",
      enabled,
    });

    if (res.ok) {
      await this.options.db
        .update(vpnBridges)
        .set({ frpsEnabled: enabled, updatedAt: new Date() })
        .where(eq(vpnBridges.id, bridgeId));
      await this.refreshBridgeStatusBestEffort(
        {
          id: bridge.id,
          name: bridge.name,
          publicIpv4: bridge.publicIpv4,
          udpPortStart: bridge.udpPortStart,
          frpsEnabled: enabled,
          managementApiUrl: bridge.managementApiUrl,
          managementCredentialCiphertext: bridge.managementCredentialCiphertext,
          managementCredentialNonce: bridge.managementCredentialNonce,
          managementCredentialAuthTag: bridge.managementCredentialAuthTag,
          managementCredentialKeyVersion: bridge.managementCredentialKeyVersion,
          managementEnrolledAt: bridge.managementEnrolledAt,
        },
        bridgeEndpoint,
      );
    }

    await this.options.db.insert(auditEvents).values({
      actorUserId: actor.id,
      actorType: "user",
      action: "admin.bridge.frps-apply",
      targetType: "vpn_bridge",
      targetId: bridgeId,
      metadata: { enabled, ok: res.ok, message: res.message },
    });

    return {
      ok: res.ok,
      bridgeId,
      frpsEnabled: res.ok ? enabled : bridge.frpsEnabled,
      message: res.message,
    };
  };
}
