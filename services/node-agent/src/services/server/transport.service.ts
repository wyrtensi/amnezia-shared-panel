import { randomUUID } from "crypto";
import { accessSync, constants } from "fs";
import fs from "fs/promises";
import { isIP } from "net";
import path from "path";

import appConfig from "@/constants/appConfig";
import { appLogger } from "@/config/winstonLogger";
import {
  NodeTransportAction,
  NodeTransportRequestPayload,
  NodeTransportState,
  NodeTransportStatus,
} from "@/types/server";
import { APIError } from "@/utils/APIError";
import { MAX_LOG_BYTES, readLogTail } from "@/utils/logTail";
import { ClientErrorCode, ServerErrorCode } from "@/types/shared";

const REQUEST_FILE = "request.json";
const PENDING_FILE = "pending.json";
const RESULT_FILE = "result.json";
const LOG_FILE = "apply.log";

const TRANSPORT_DEADLINE_MS = 5 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SNI_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const PATH_RE = /^\/[A-Za-z0-9._~:@+%,/-]{0,127}$/;
const B64_RE = /^[A-Za-z0-9+/_-]{2,804}={0,2}$/;
const VERSION_RE = /^v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const PSK_RE = /^[0-9a-fA-F]{64}$|^[A-Za-z0-9+/_-]{43,44}={0,2}$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const DOWNLOAD_BASE_URL_RE = /^https:\/\/[^\s"'<>]{1,500}$/;
const DOWNLOAD_TOKEN_RE = /^[A-Za-z0-9._-]{16,512}$/;
const WIRE_TRANSPORTS = new Set(["faketcp", "esp", "l2tpv3"]);
const WYPIE_L35_PROTOS = new Set([
  "esp",
  "gre",
  "l2tpv3",
  "mpls",
  "sit",
  "ipip",
  "udplite",
  "sctp",
]);

const isSocketAddr = (value: string | undefined): value is string => {
  if (typeof value !== "string" || value.length < 3 || value.length > 64) return false;
  const v4 = /^((?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}):([1-9]\d{0,4})$/.exec(value);
  if (v4) {
    const octets = v4[1].split(".").map(Number);
    const port = Number(v4[2]);
    return octets.every((o) => o <= 255) && port >= 1 && port <= 65_535;
  }
  const v6 = /^\[([0-9A-Fa-f:]+)\]:([1-9]\d{0,4})$/.exec(value);
  if (v6) {
    const port = Number(v6[2]);
    return isIP(v6[1]) === 6 && port >= 1 && port <= 65_535;
  }
  return false;
};

const NODE_TRANSPORT_CAPABILITIES = [
  "wytunnel.bidirectional.v1",
  "wytunnel.raw_transports.v1",
  "wypie.v1",
  "wypie.bidirectional.v1",
  "wypie.synapse.v1",
] as const;

const VALID_ACTIONS = new Set<NodeTransportAction>([
  "download_wytunnel",
  "stage_wytunnel",
  "download_wypie",
  "stage_wypie",
  "stop_wypie",
  "stop_frpc",
  "start_frpc",
  "stop_wytunnel",
  "stop_all",
]);

const isIpv4 = (ip: string | undefined): ip is string =>
  typeof ip === "string" &&
  isIP(ip) === 4 &&
  /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip);

const isPort = (port: number | undefined): port is number =>
  typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65_535;

interface SpoolResult {
  id?: string;
  action?: NodeTransportAction;
  finishedAt?: string;
  ok?: boolean;
  message?: string;
}

interface PendingRequest {
  id?: string;
  action?: NodeTransportAction;
  requestedAt?: string;
}

/**
 * Node-agent half of host bridge-route transport operations (`/server/transport`).
 * Writes validated requests into `NODE_AGENT_TRANSPORT_SPOOL` and reads results
 * written by `infra/node/scripts/transport-apply.sh` under `amnezia-node-transport.path`.
 */
export class TransportService {
  static key = "transportService";

  private readonly spoolDir: string;

  constructor(options: { spoolDir?: string } = {}) {
    const spoolDir = options.spoolDir ?? appConfig.NODE_AGENT_TRANSPORT_SPOOL;
    this.spoolDir = spoolDir?.trim() ?? "";
  }

  isAvailable(): boolean {
    if (!this.spoolDir) return false;
    try {
      accessSync(this.spoolDir, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  async requestTransport(payload: NodeTransportRequestPayload): Promise<{
    id: string;
    action: NodeTransportAction;
  }> {
    this.assertAvailable();
    this.validatePayload(payload);

    if (await this.exists(REQUEST_FILE)) {
      const pending = await this.readJson<PendingRequest>(PENDING_FILE);
      if (!this.isPastDeadline(pending?.requestedAt)) {
        throw new APIError(ClientErrorCode.CONFLICT, {
          msg: "services.server.TRANSPORT_IN_FLIGHT",
        });
      }
    }

    const request = {
      ...payload,
      id: randomUUID(),
      requestedAt: new Date().toISOString(),
    };
    const pendingMeta: PendingRequest = {
      id: request.id,
      action: request.action,
      requestedAt: request.requestedAt,
    };

    await this.writeAtomic(PENDING_FILE, `${JSON.stringify(pendingMeta)}\n`);
    await this.writeAtomic(REQUEST_FILE, `${JSON.stringify(request)}\n`);

    appLogger.info(
      `Запрошена транспортная операция ${request.action} для маршрута ${request.routeId}`,
    );

    return { id: request.id, action: request.action };
  }

  async getStatus(): Promise<NodeTransportStatus> {
    if (!this.isAvailable()) {
      return {
        id: null,
        action: null,
        state: "idle",
        capabilities: [],
        log: "",
        updatedAt: null,
        message: null,
      };
    }

    const [hasRequest, pending, result, log] = await Promise.all([
      this.exists(REQUEST_FILE),
      this.readJson<PendingRequest>(PENDING_FILE),
      this.readJson<SpoolResult>(RESULT_FILE),
      readLogTail(this.spoolPath(LOG_FILE), MAX_LOG_BYTES),
    ]);

    const resultMatchesPending = Boolean(
      pending?.id && result?.id && pending.id === result.id,
    );

    let state: NodeTransportState = "idle";
    let id: string | null = result?.id ?? pending?.id ?? null;
    let action: NodeTransportAction | null = result?.action ?? pending?.action ?? null;
    let message: string | null = null;
    let updatedAt: string | null = null;

    if (pending?.id && !resultMatchesPending) {
      id = pending.id;
      action = pending.action ?? null;
      if (this.isPastDeadline(pending.requestedAt)) {
        state = "failed";
        message = "The host transport applier exited without writing a result before the deadline.";
        updatedAt = new Date().toISOString();
      } else {
        state = hasRequest ? "requested" : "running";
      }
    } else if (result) {
      state = result.ok ? "succeeded" : "failed";
      message = result.message ?? null;
      updatedAt = result.finishedAt ?? null;
    }

    return {
      id,
      action,
      state,
      capabilities: [...NODE_TRANSPORT_CAPABILITIES],
      log,
      updatedAt,
      message,
    };
  }

  private validatePayload(payload: NodeTransportRequestPayload): void {
    const invalid = () =>
      new APIError(ClientErrorCode.BAD_REQUEST, {
        msg: "services.server.TRANSPORT_INVALID",
      });

    if (!payload || !VALID_ACTIONS.has(payload.action) || !UUID_RE.test(payload.routeId)) {
      throw invalid();
    }

    if (payload.action === "download_wytunnel" || payload.action === "download_wypie") {
      if (!payload.version || !VERSION_RE.test(payload.version)) {
        throw invalid();
      }
      if (payload.repo !== undefined && !REPO_RE.test(payload.repo)) {
        throw invalid();
      }
      if (payload.action === "download_wypie") {
        if (
          payload.downloadBaseUrl !== undefined &&
          !DOWNLOAD_BASE_URL_RE.test(payload.downloadBaseUrl)
        ) {
          throw invalid();
        }
        if (
          payload.downloadToken !== undefined &&
          (!DOWNLOAD_TOKEN_RE.test(payload.downloadToken) || !payload.downloadBaseUrl)
        ) {
          throw invalid();
        }
        if (payload.sha256Amd64 !== undefined && !SHA256_RE.test(payload.sha256Amd64)) {
          throw invalid();
        }
        if (payload.sha256Arm64 !== undefined && !SHA256_RE.test(payload.sha256Arm64)) {
          throw invalid();
        }
        if (payload.downloadBaseUrl && !payload.sha256Amd64 && !payload.sha256Arm64) {
          throw invalid();
        }
      } else if (
        payload.downloadBaseUrl !== undefined ||
        payload.downloadToken !== undefined ||
        payload.sha256Amd64 !== undefined ||
        payload.sha256Arm64 !== undefined
      ) {
        throw invalid();
      }
      return;
    }

    if (payload.action === "stage_wypie") {
      if (
        !isIpv4(payload.bridgeIp) ||
        (payload.nodePrimaryIp !== undefined && !isIpv4(payload.nodePrimaryIp)) ||
        !isPort(payload.transportPort) ||
        (payload.remotePort !== undefined && !isPort(payload.remotePort)) ||
        !payload.psk ||
        !PSK_RE.test(payload.psk)
      ) {
        throw invalid();
      }
      if (
        payload.tcp2PortStart !== undefined &&
        (!Number.isInteger(payload.tcp2PortStart) ||
          payload.tcp2PortStart < 1 ||
          payload.tcp2PortStart > 65_500)
      ) {
        throw invalid();
      }
      if (
        payload.tcp2PortEnd !== undefined &&
        (!Number.isInteger(payload.tcp2PortEnd) ||
          payload.tcp2PortEnd < 1 ||
          payload.tcp2PortEnd > 65_535)
      ) {
        throw invalid();
      }
      if (
        payload.tcp2PortStart !== undefined &&
        payload.tcp2PortEnd !== undefined &&
        payload.tcp2PortStart > payload.tcp2PortEnd
      ) {
        throw invalid();
      }
      if (
        payload.connectMode !== undefined &&
        !["forward", "reverse", "auto"].includes(payload.connectMode)
      ) {
        throw invalid();
      }
      if (
        payload.reverseTransportPort !== undefined &&
        !isPort(payload.reverseTransportPort)
      ) {
        throw invalid();
      }
      if (
        payload.autoPreferredDirection !== undefined &&
        !["forward", "reverse"].includes(payload.autoPreferredDirection)
      ) {
        throw invalid();
      }
      if (
        payload.autoFailoverDelaySec !== undefined &&
        (!Number.isInteger(payload.autoFailoverDelaySec) ||
          payload.autoFailoverDelaySec < 5 ||
          payload.autoFailoverDelaySec > 300)
      ) {
        throw invalid();
      }
      if (
        payload.autoFailback !== undefined &&
        typeof payload.autoFailback !== "boolean"
      ) {
        throw invalid();
      }
      if (
        payload.autoFailbackProbeSec !== undefined &&
        (!Number.isInteger(payload.autoFailbackProbeSec) ||
          payload.autoFailbackProbeSec < 30 ||
          payload.autoFailbackProbeSec > 3600)
      ) {
        throw invalid();
      }
      if (payload.version !== undefined && !VERSION_RE.test(payload.version)) {
        throw invalid();
      }
      if (payload.repo !== undefined && !REPO_RE.test(payload.repo)) {
        throw invalid();
      }
      if (payload.enableSynapse !== undefined && typeof payload.enableSynapse !== "boolean") {
        throw invalid();
      }
      if (payload.l35Protos !== undefined) {
        if (!Array.isArray(payload.l35Protos) || payload.l35Protos.length > 8) {
          throw invalid();
        }
        const seen = new Set<string>();
        for (const proto of payload.l35Protos) {
          if (!WYPIE_L35_PROTOS.has(proto) || seen.has(proto)) {
            throw invalid();
          }
          seen.add(proto);
        }
      }
      if (payload.enableIcmpReply !== undefined && typeof payload.enableIcmpReply !== "boolean") {
        throw invalid();
      }
      if (payload.enableStunMorph !== undefined && typeof payload.enableStunMorph !== "boolean") {
        throw invalid();
      }
      for (const addr of [
        payload.tlsListen,
        payload.tlsRemote,
        payload.tlsDecoy,
        payload.quicBind,
        payload.quicRemote,
        payload.quicDecoy,
      ]) {
        if (addr !== undefined && !isSocketAddr(addr)) {
          throw invalid();
        }
      }
      if (
        payload.tlsSni !== undefined &&
        (payload.tlsSni.length > 253 || !SNI_RE.test(payload.tlsSni))
      ) {
        throw invalid();
      }
      return;
    }

    if (payload.action === "stage_wytunnel") {
      if (
        !isIpv4(payload.bridgeIp) ||
        (payload.nodePrimaryIp !== undefined && !isIpv4(payload.nodePrimaryIp)) ||
        !isPort(payload.remotePort) ||
        !isPort(payload.transportPort) ||
        !isPort(payload.udpPoolStart)
      ) {
        throw invalid();
      }
      if (
        payload.connectMode !== undefined &&
        !["forward", "reverse", "auto"].includes(payload.connectMode)
      ) {
        throw invalid();
      }
      if (
        payload.reverseTransportPort !== undefined &&
        !isPort(payload.reverseTransportPort)
      ) {
        throw invalid();
      }
      if (
        payload.poolSize !== undefined &&
        (!Number.isInteger(payload.poolSize) || payload.poolSize < 0 || payload.poolSize > 64)
      ) {
        throw invalid();
      }
      if (
        payload.txTransport !== undefined &&
        !WIRE_TRANSPORTS.has(payload.txTransport)
      ) {
        throw invalid();
      }
      if (
        payload.rxTransport !== undefined &&
        !WIRE_TRANSPORTS.has(payload.rxTransport)
      ) {
        throw invalid();
      }
      const txPrimary = payload.txTransport ?? "faketcp";
      const rxPrimary = payload.rxTransport ?? "faketcp";
      const validateFallbacks = (
        primary: string,
        list: string[] | undefined,
      ): void => {
        if (list === undefined) return;
        if (!Array.isArray(list) || list.length > 2) throw invalid();
        const seen = new Set<string>([primary]);
        for (const item of list) {
          if (!WIRE_TRANSPORTS.has(item) || seen.has(item)) throw invalid();
          seen.add(item);
        }
      };
      validateFallbacks(txPrimary, payload.fallbackTxTransports);
      validateFallbacks(rxPrimary, payload.fallbackRxTransports);
      if (
        payload.fallbackDelaySec !== undefined &&
        (!Number.isInteger(payload.fallbackDelaySec) ||
          payload.fallbackDelaySec < 3 ||
          payload.fallbackDelaySec > 120)
      ) {
        throw invalid();
      }
      if (
        payload.fallbackProbeSec !== undefined &&
        (!Number.isInteger(payload.fallbackProbeSec) ||
          payload.fallbackProbeSec < 5 ||
          payload.fallbackProbeSec > 3600)
      ) {
        throw invalid();
      }
      if (
        payload.cipher !== undefined &&
        payload.cipher !== "chacha20poly1305" &&
        payload.cipher !== "none"
      ) {
        throw invalid();
      }
      if (payload.psk !== undefined && !PSK_RE.test(payload.psk)) {
        throw invalid();
      }
      const txAll = [txPrimary, ...(payload.fallbackTxTransports ?? [])];
      const rxAll = [rxPrimary, ...(payload.fallbackRxTransports ?? [])];
      const symmetricFaketcp = txAll.includes("faketcp") && rxAll.includes("faketcp");
      const hasFallbacks =
        (payload.fallbackTxTransports?.length ?? 0) > 0 ||
        (payload.fallbackRxTransports?.length ?? 0) > 0;
      if (
        symmetricFaketcp &&
        payload.connectMode &&
        payload.connectMode !== "forward" &&
        (payload.poolSize === undefined || payload.poolSize < 1 || payload.poolMode === false)
      ) {
        throw invalid();
      }
      if (
        symmetricFaketcp &&
        hasFallbacks &&
        (payload.poolMode === false || payload.poolSize === 0)
      ) {
        throw invalid();
      }
      if (
        payload.poolRotateIntervalSec !== undefined &&
        (!Number.isInteger(payload.poolRotateIntervalSec) ||
          (payload.poolRotateIntervalSec !== 0 &&
            (payload.poolRotateIntervalSec < 60 || payload.poolRotateIntervalSec > 86_400)))
      ) {
        throw invalid();
      }
      if (
        payload.poolRotateDrainSec !== undefined &&
        (!Number.isInteger(payload.poolRotateDrainSec) ||
          payload.poolRotateDrainSec < 1 ||
          payload.poolRotateDrainSec > 60)
      ) {
        throw invalid();
      }
      if (
        payload.autoPreferredDirection !== undefined &&
        !["forward", "reverse"].includes(payload.autoPreferredDirection)
      ) {
        throw invalid();
      }
      if (
        payload.autoFailoverDelaySec !== undefined &&
        (!Number.isInteger(payload.autoFailoverDelaySec) ||
          payload.autoFailoverDelaySec < 5 ||
          payload.autoFailoverDelaySec > 300)
      ) {
        throw invalid();
      }
      if (
        payload.autoFailbackProbeSec !== undefined &&
        (!Number.isInteger(payload.autoFailbackProbeSec) ||
          payload.autoFailbackProbeSec < 30 ||
          payload.autoFailbackProbeSec > 3600)
      ) {
        throw invalid();
      }
      if (
        payload.keepaliveSec !== undefined &&
        (!Number.isInteger(payload.keepaliveSec) ||
          (payload.keepaliveSec !== 0 &&
            (payload.keepaliveSec < 5 || payload.keepaliveSec > 300)))
      ) {
        throw invalid();
      }
      if (
        payload.handshakeMode &&
        !["none", "tls_client_hello", "http_ws_upgrade", "custom"].includes(
          payload.handshakeMode,
        )
      ) {
        throw invalid();
      }
      if (
        payload.handshakeSni !== undefined &&
        (payload.handshakeSni.length > 253 || !SNI_RE.test(payload.handshakeSni))
      ) {
        throw invalid();
      }
      if (payload.handshakePath !== undefined && !PATH_RE.test(payload.handshakePath)) {
        throw invalid();
      }
      if (
        payload.handshakePacketData !== undefined &&
        (payload.handshakePacketData.length < 2 ||
          payload.handshakePacketData.length > 808 ||
          !B64_RE.test(payload.handshakePacketData))
      ) {
        throw invalid();
      }
      if (payload.handshakeMode === "custom" && !payload.handshakePacketData) {
        throw invalid();
      }
      if (payload.version !== undefined && !VERSION_RE.test(payload.version)) {
        throw invalid();
      }
      if (payload.repo !== undefined && !REPO_RE.test(payload.repo)) {
        throw invalid();
      }
    }
  }

  private isPastDeadline(requestedAt: string | undefined): boolean {
    const deadline = Date.parse(requestedAt ?? "") + TRANSPORT_DEADLINE_MS;
    return !(Date.now() < deadline);
  }

  private assertAvailable(): void {
    if (this.isAvailable()) return;
    throw new APIError(ServerErrorCode.NOT_IMPLEMENTED, {
      msg: "services.server.TRANSPORT_UNAVAILABLE",
    });
  }

  private spoolPath(name: string): string {
    return path.join(this.spoolDir, name);
  }

  private async writeAtomic(name: string, body: string): Promise<void> {
    const target = this.spoolPath(name);
    const tmp = `${target}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, body, { mode: 0o600 });
    try {
      await fs.rename(tmp, target);
    } catch (error) {
      await fs.rm(tmp, { force: true });
      throw error;
    }
  }

  private async exists(name: string): Promise<boolean> {
    try {
      await fs.access(this.spoolPath(name));
      return true;
    } catch {
      return false;
    }
  }

  private async readJson<T>(name: string): Promise<T | null> {
    try {
      const raw = await fs.readFile(this.spoolPath(name), "utf8");
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as T) : null;
    } catch {
      return null;
    }
  }
}
