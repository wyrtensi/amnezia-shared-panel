import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { join } from "node:path";
import { z } from "zod";

import { SpoolError, UUID, type UpdateSpool } from "./update.js";

export type TransportSpool = UpdateSpool;

export const TRANSPORT_READY_MARKER = ".applier-ready";

export const isTransportReady = (spool: TransportSpool): boolean =>
  existsSync(join(spool.resultsDir, TRANSPORT_READY_MARKER));

export const MAX_TRANSPORT_RECORD_BYTES = 8192;
const IN_FLIGHT_DEADLINE_MS = 240_000;

const VERSION_TAG = /^v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;
const REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const SNI_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const PATH_RE = /^\/[A-Za-z0-9._~:@+%,/-]{0,127}$/;
const B64_RE = /^[A-Za-z0-9+/_-]{2,804}={0,2}$/;
const PSK_RE = /^[0-9a-fA-F]{64}$|^[A-Za-z0-9+/_-]{43,44}={0,2}$/;
const SPKI_PIN_RE = /^(?:[0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43}=?)$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const DOWNLOAD_BASE_URL_RE = /^https:\/\/[^\s"'<>]{1,500}$/;
const DOWNLOAD_TOKEN_RE = /^[A-Za-z0-9._-]{16,512}$/;
const WYPIE_L35_PROTO_SCHEMA = z.enum([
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
const isValidIpv6AnyipPrefix = (value: string): boolean => {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const addr = value.slice(0, slash);
  const prefixLen = value.slice(slash + 1);
  if (prefixLen !== "48" && prefixLen !== "64") return false;
  return isIP(addr) === 6;
};
const wypieIpv6AnyipPrefixSchema = z.string().min(4).max(48).refine(isValidIpv6AnyipPrefix, {
  message: "must be a valid IPv6 /48 or /64 CIDR prefix",
});
const wypieIpv6AddrSchema = z
  .string()
  .min(2)
  .max(45)
  .refine((v) => isIP(v) === 6, {
    message: "must be a valid plain IPv6 address",
  });
const isValidSocketAddr = (value: string): boolean => {
  const v4 = /^((?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}):([1-9]\d{0,4})$/.exec(value);
  if (v4) {
    const octets = v4[1]!.split(".").map(Number);
    const port = Number(v4[2]);
    return octets.every((o) => o <= 255) && port >= 1 && port <= 65_535;
  }
  const v6 = /^\[([0-9A-Fa-f:]+)\]:([1-9]\d{0,4})$/.exec(value);
  if (v6) {
    const port = Number(v6[2]);
    return isIP(v6[1]!) === 6 && port >= 1 && port <= 65_535;
  }
  return false;
};
const wypieSocketAddrSchema = z.string().min(3).max(64).refine(isValidSocketAddr, {
  message: "must be IPv4:PORT or [IPv6]:PORT with port 1..65535",
});
const wireTransportSchema = z.enum(["faketcp", "esp", "l2tpv3"]);
const cipherSchema = z.enum(["chacha20poly1305", "none"]);

const ipv4Schema = z
  .string()
  .refine((v) => isIP(v) === 4 && /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(v), {
    message: "must be a plain dotted-quad IPv4 address",
  });

const portSchema = z.number().int().min(1).max(65_535);

const fecSchema = z
  .object({
    k: z.number().int().min(1).max(64),
    m: z.number().int().min(1).max(16),
  })
  .strict();

export const stageWytunnelSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("stage_wytunnel"),
    version: z.string().regex(VERSION_TAG),
    repo: z.string().regex(REPO).optional(),
  })
  .strict();

export const applyWytunnelSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("apply_wytunnel"),
    routeId: z.string().regex(UUID),
    remotePort: portSchema,
    nodeIp: ipv4Schema,
    transportPort: portSchema,
    udpPoolStart: portSchema,
    poolSize: z.number().int().min(0).max(64),
    poolRotateIntervalSec: z
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 60 && v <= 86_400)),
    poolRotateDrainSec: z.number().int().min(1).max(60),
    keepaliveSec: z
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 5 && v <= 300)),
    handshakeMode: z.enum(["none", "tls_client_hello", "http_ws_upgrade", "custom"]),
    handshakeSni: z.string().min(1).max(253).regex(SNI_RE).optional(),
    handshakePath: z.string().min(1).max(128).regex(PATH_RE).optional(),
    handshakePacketData: z.string().min(2).max(808).regex(B64_RE).optional(),
    fec: fecSchema.nullable().optional(),
    ebpfEnabled: z.boolean().optional(),
    connectMode: z.enum(["forward", "reverse", "auto"]).optional(),
    bridgeIp: ipv4Schema.optional(),
    reverseTransportPort: portSchema.optional(),
    autoPreferredDirection: z.enum(["forward", "reverse"]).optional(),
    autoFailoverDelaySec: z.number().int().min(5).max(300).optional(),
    autoFailback: z.boolean().optional(),
    autoFailbackProbeSec: z.number().int().min(30).max(3600).optional(),
    txTransport: wireTransportSchema.optional(),
    rxTransport: wireTransportSchema.optional(),
    fallbackTxTransports: z.array(wireTransportSchema).max(2).optional(),
    fallbackRxTransports: z.array(wireTransportSchema).max(2).optional(),
    fallbackDelaySec: z.number().int().min(3).max(120).optional(),
    fallbackFailback: z.boolean().optional(),
    fallbackProbeSec: z.number().int().min(5).max(3600).optional(),
    cipher: cipherSchema.optional(),
    psk: z.string().regex(PSK_RE).optional(),
    version: z.string().regex(VERSION_TAG).optional(),
    repo: z.string().regex(REPO).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.handshakeMode === "custom" && !v.handshakePacketData) {
      ctx.addIssue({
        code: "custom",
        path: ["handshakePacketData"],
        message: "custom handshake mode requires handshakePacketData",
      });
    }
    const tx = v.txTransport ?? "faketcp";
    const rx = v.rxTransport ?? "faketcp";
    const fbTx = v.fallbackTxTransports ?? [];
    const fbRx = v.fallbackRxTransports ?? [];
    const checkFallbacks = (
      primary: "faketcp" | "esp" | "l2tpv3",
      list: Array<"faketcp" | "esp" | "l2tpv3">,
      field: string,
    ) => {
      const seen = new Set([primary]);
      for (const item of list) {
        if (seen.has(item)) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `${field} must not repeat primary or contain duplicates`,
          });
          return;
        }
        seen.add(item);
      }
    };
    checkFallbacks(tx, fbTx, "fallbackTxTransports");
    checkFallbacks(rx, fbRx, "fallbackRxTransports");
    const symmetricFaketcp =
      [tx, ...fbTx].includes("faketcp") && [rx, ...fbRx].includes("faketcp");
    const hasFallbacks = fbTx.length > 0 || fbRx.length > 0;
    if (symmetricFaketcp && v.connectMode && v.connectMode !== "forward" && v.poolSize < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["poolSize"],
        message: "reverse and auto connect modes require poolSize >= 1",
      });
    }
    if (symmetricFaketcp && hasFallbacks && v.poolSize < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["poolSize"],
        message: "symmetric FakeTCP with fallbacks requires poolSize >= 1",
      });
    }
  });

export const stopWytunnelSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("stop_wytunnel"),
    routeId: z.string().regex(UUID),
  })
  .strict();

export const setFrpsSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("set_frps"),
    enabled: z.boolean(),
  })
  .strict();

export const stageWypieSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("stage_wypie"),
    version: z.string().regex(VERSION_TAG),
    repo: z.string().regex(REPO).optional(),
    downloadBaseUrl: z.string().regex(DOWNLOAD_BASE_URL_RE).optional(),
    downloadToken: z.string().regex(DOWNLOAD_TOKEN_RE).optional(),
    sha256Amd64: z.string().regex(SHA256_RE).optional(),
    sha256Arm64: z.string().regex(SHA256_RE).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.downloadToken && !v.downloadBaseUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["downloadBaseUrl"],
        message: "downloadToken requires downloadBaseUrl",
      });
    }
    if (v.downloadBaseUrl && !v.sha256Amd64 && !v.sha256Arm64) {
      ctx.addIssue({
        code: "custom",
        path: ["sha256Amd64"],
        message: "downloadBaseUrl requires at least one architecture sha256",
      });
    }
  });

export const applyWypieSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("apply_wypie"),
    routeId: z.string().regex(UUID),
    remotePort: portSchema,
    nodeIp: ipv4Schema,
    bridgeIp: ipv4Schema.optional(),
    transportPort: portSchema,
    psk: z.string().regex(PSK_RE),
    enableEsp: z.boolean().optional(),
    enableTcp2: z.boolean().optional(),
    tcp2PortStart: z.number().int().min(1).max(65_500).optional(),
    tcp2PortEnd: z.number().int().min(1).max(65_535).optional(),
    citadelSlots: z.number().int().min(1).max(8).optional(),
    workhorseSlots: z.number().int().min(1).max(24).optional(),
    dutyQuantumBytes: z.number().int().min(16_384).max(67_108_864).optional(),
    ratchetIntervalSecs: z.number().int().min(0).max(86_400).optional(),
    enableCanary: z.boolean().optional(),
    canaryIntervalMs: z.number().int().min(200).max(60_000).optional(),
    grantPps: z.number().int().min(100).max(655_350).optional(),
    connectMode: z.enum(["forward", "reverse", "auto"]).optional(),
    reverseTransportPort: portSchema.optional(),
    autoPreferredDirection: z.enum(["forward", "reverse"]).optional(),
    autoFailoverDelaySec: z.number().int().min(5).max(300).optional(),
    autoFailback: z.boolean().optional(),
    autoFailbackProbeSec: z.number().int().min(30).max(3600).optional(),
    enableSynapse: z.boolean().optional(),
    l35Protos: z.array(WYPIE_L35_PROTO_SCHEMA).max(16).optional(),
    enableIcmpReply: z.boolean().optional(),
    enableStunMorph: z.boolean().optional(),
    tlsListen: wypieSocketAddrSchema.optional(),
    tlsRemote: wypieSocketAddrSchema.optional(),
    tlsDecoy: wypieSocketAddrSchema.optional(),
    tlsSni: z.string().min(1).max(253).regex(SNI_RE).optional(),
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
    tcp2Mode: z.enum(["stateful", "phantom", "half-chiral"]).optional(),
    cdnWsListen: wypieSocketAddrSchema.optional(),
    cdnWsRemote: wypieSocketAddrSchema.optional(),
    cdnWsHost: z.string().min(1).max(253).regex(SNI_RE).optional(),
    cdnWsPath: z.string().min(1).max(128).regex(PATH_RE).optional(),
    cdnWsTls: z.boolean().optional(),
    cdnWsSpkiPin: z.string().regex(SPKI_PIN_RE).optional(),
    turnBind: wypieSocketAddrSchema.optional(),
    turnRelay: wypieSocketAddrSchema.optional(),
    turnChannel: z.number().int().min(16_384).max(32_767).optional(),
    ipv6AnyipPrefix: wypieIpv6AnyipPrefixSchema.optional(),
    ipv6AnyipPeerPrefix: wypieIpv6AnyipPrefixSchema.optional(),
    ipv6AnyipPeerAddr: wypieIpv6AddrSchema.optional(),
    ipv6AnyipZeroHeader: z.boolean().optional(),
    chiralBipartiteAf: z.boolean().optional(),
    pqHybrid: z.boolean().optional(),
    tlsPqClientHello: z.boolean().optional(),
    tlsStreamQuantumBytes: z
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 65_536 && v <= 134_217_728), {
        message: "tlsStreamQuantumBytes must be 0 or 65536..134217728",
      })
      .optional(),
    adaptProbeSecs: z.number().int().min(5).max(3_600).optional(),
    mirageMode: z.enum(["off", "citadel", "full"]).optional(),
    morphProfile: z.enum(["auto", "uniform", "srtp", "quic", "dns-edns0"]).optional(),
    parasiteProfile: z.enum(["off", "openssh-git", "webrtc-720p", "dot-853"]).optional(),
    firewallPeerIpv6: wypieIpv6AddrSchema.optional(),
    firewallTurnRelayIp: z.union([ipv4Schema, wypieIpv6AddrSchema]).optional(),
    version: z.string().regex(VERSION_TAG).optional(),
    repo: z.string().regex(REPO).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.tcp2PortStart !== undefined &&
      v.tcp2PortEnd !== undefined &&
      v.tcp2PortStart > v.tcp2PortEnd
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["tcp2PortEnd"],
        message: "tcp2PortEnd must be >= tcp2PortStart",
      });
    }
    if (v.l35Protos && new Set(v.l35Protos).size !== v.l35Protos.length) {
      ctx.addIssue({
        code: "custom",
        path: ["l35Protos"],
        message: "l35Protos must not contain duplicate entries",
      });
    }
    if (v.cdnWsTls === true && !v.cdnWsSpkiPin) {
      ctx.addIssue({
        code: "custom",
        path: ["cdnWsSpkiPin"],
        message: "cdnWsSpkiPin is required when cdnWsTls is true",
      });
    }
    if (v.cdnWsSpkiPin && v.cdnWsTls !== true) {
      ctx.addIssue({
        code: "custom",
        path: ["cdnWsTls"],
        message: "cdnWsTls must be true when cdnWsSpkiPin is set",
      });
    }
    if (v.ipv6AnyipZeroHeader === true) {
      if (!v.ipv6AnyipPrefix) {
        ctx.addIssue({
          code: "custom",
          path: ["ipv6AnyipPrefix"],
          message: "ipv6AnyipPrefix is required when ipv6AnyipZeroHeader is true",
        });
      }
      if (!v.ipv6AnyipPeerPrefix) {
        ctx.addIssue({
          code: "custom",
          path: ["ipv6AnyipPeerPrefix"],
          message: "ipv6AnyipPeerPrefix is required when ipv6AnyipZeroHeader is true",
        });
      }
    }
  });

export const stopWypieSchema = z
  .object({
    operationId: z.string().regex(UUID),
    action: z.literal("stop_wypie"),
    routeId: z.string().regex(UUID),
  })
  .strict();

export const transportRequestSchema = z.discriminatedUnion("action", [
  stageWytunnelSchema,
  applyWytunnelSchema,
  stopWytunnelSchema,
  stageWypieSchema,
  applyWypieSchema,
  stopWypieSchema,
  setFrpsSchema,
]);
export type TransportRequest = z.infer<typeof transportRequestSchema>;

type StoredRequest = TransportRequest & { requestedAt: string };

const resultSchema = z.object({
  operationId: z.string().regex(UUID),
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
  state: z.enum(["running", "succeeded", "failed"]),
  ok: z.boolean().optional(),
  message: z.string().max(500).optional(),
  finishedAt: z.string().max(64).optional(),
});
type StoredResult = z.infer<typeof resultSchema>;

export type TransportStatus = {
  operationId: string;
  action?: TransportRequest["action"];
  state: "queued" | "running" | "succeeded" | "failed";
  ok?: boolean;
  message?: string;
  requestedAt?: string;
  finishedAt?: string | null;
};

const readJsonRecord = (filePath: string): unknown => {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw new SpoolError("transport spool unreadable");
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_TRANSPORT_RECORD_BYTES) {
      throw new SpoolError("transport spool record invalid");
    }
    const buf = Buffer.alloc(MAX_TRANSPORT_RECORD_BYTES + 1);
    const len = readSync(fd, buf, 0, buf.length, 0);
    if (len > MAX_TRANSPORT_RECORD_BYTES) {
      throw new SpoolError("transport spool record invalid");
    }
    return JSON.parse(buf.subarray(0, len).toString("utf8"));
  } catch (error) {
    if (error instanceof SpoolError) throw error;
    throw new SpoolError("transport spool record invalid");
  } finally {
    closeSync(fd);
  }
};

const readResult = (spool: TransportSpool, operationId: string): StoredResult | undefined => {
  const raw = readJsonRecord(join(spool.resultsDir, `${operationId}.json`));
  if (raw === undefined) return undefined;
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success || parsed.data.operationId !== operationId) {
    throw new SpoolError("transport result invalid");
  }
  return parsed.data;
};

const readRequest = (spool: TransportSpool, operationId: string): StoredRequest | undefined => {
  const raw = readJsonRecord(join(spool.requestsDir, `${operationId}.json`));
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null) {
    throw new SpoolError("transport request invalid");
  }
  const { requestedAt: rawRequestedAt, ...rest } = raw as Record<string, unknown>;
  const parsed = transportRequestSchema.safeParse(rest);
  const requestedAt = typeof rawRequestedAt === "string" ? rawRequestedAt : "";
  if (!parsed.success || parsed.data.operationId !== operationId || !requestedAt) {
    throw new SpoolError("transport request invalid");
  }
  return { ...parsed.data, requestedAt };
};

const toResultStatus = (result: StoredResult): TransportStatus => ({
  operationId: result.operationId,
  ...(result.action ? { action: result.action } : {}),
  state: result.state,
  ...(result.ok !== undefined ? { ok: result.ok } : {}),
  ...(result.message !== undefined ? { message: result.message } : {}),
  finishedAt: result.finishedAt ?? null,
});

const toPendingStatus = (request: StoredRequest): TransportStatus => ({
  operationId: request.operationId,
  action: request.action,
  state: "queued",
  requestedAt: request.requestedAt,
  finishedAt: null,
});

export const readTransport = (spool: TransportSpool, operationId: string): TransportStatus | undefined => {
  const res = readResult(spool, operationId);
  if (res) return toResultStatus(res);
  const req = readRequest(spool, operationId);
  if (req) return toPendingStatus(req);
  const late = readResult(spool, operationId);
  return late ? toResultStatus(late) : undefined;
};

const pendingIds = (dir: string): string[] => {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return [];
    throw new SpoolError("transport spool unreadable");
  }
  return names
    .filter((name) => name.endsWith(".json") && UUID.test(name.slice(0, -5)))
    .map((name) => name.slice(0, -5));
};

const anotherInFlight = (spool: TransportSpool, operationId: string, now: Date): boolean => {
  const ids = pendingIds(spool.requestsDir).filter((id) => id !== operationId);
  for (const id of ids) {
    if (readResult(spool, id)) continue;
    try {
      const req = readRequest(spool, id);
      if (req) {
        const ageMs = now.getTime() - Date.parse(req.requestedAt);
        if (!Number.isFinite(ageMs) || ageMs < IN_FLIGHT_DEADLINE_MS) {
          return true;
        }
      }
    } catch {
      return true;
    }
  }
  return false;
};

const writeRequest = (spool: TransportSpool, record: StoredRequest): void => {
  const tmp = join(spool.requestsDir, `.${record.operationId}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(record)}\n`);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    unlinkSync(tmp);
    throw error;
  }
  closeSync(fd);
  try {
    renameSync(tmp, join(spool.requestsDir, `${record.operationId}.json`));
  } catch (error) {
    unlinkSync(tmp);
    throw error;
  }
};

export type SubmitTransportOutcome =
  | { kind: "accepted"; created: boolean; status: TransportStatus }
  | { kind: "conflict" }
  | { kind: "busy" };

export const submitTransport = (
  spool: TransportSpool,
  request: TransportRequest,
  now: Date,
): SubmitTransportOutcome => {
  const existing = readTransport(spool, request.operationId);
  if (existing) {
    if (existing.action && existing.action !== request.action) {
      return { kind: "conflict" };
    }
    return { kind: "accepted", created: false, status: existing };
  }
  if (anotherInFlight(spool, request.operationId, now)) {
    return { kind: "busy" };
  }
  const record: StoredRequest = { ...request, requestedAt: now.toISOString() };
  writeRequest(spool, record);
  return { kind: "accepted", created: true, status: toPendingStatus(record) };
};
