import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";

import type { WypieCarriers, WypieInstanceStatus, WypieTelemetry, WypieWeatherMode } from "./types.js";

export const DEFAULT_WYPIE_RUN_DIR = "/run/amnezia-wypie";
export const DEFAULT_WYPIE_TIMEOUT_MS = 1000;
const SOCKET_RE = /^bridge-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.sock$/;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_META_BYTES = 4096;

type RawMeta = {
  remotePort?: unknown;
  startedAt?: unknown;
};

type RawCarrierWeight = {
  up?: unknown;
  down?: unknown;
};

type RawPeer = {
  handshakeComplete?: unknown;
  synapsePhase?: unknown;
  localRxCarrierMask?: unknown;
  peerRxCarrierMask?: unknown;
  pathDecision?: unknown;
  bidirectionalDirect?: unknown;
  activeUplinkCarrier?: unknown;
  activeDownlinkCarrier?: unknown;
  aliveCarriersMask?: unknown;
  carrierSwitchesTotal?: unknown;
  lastSwitchReason?: unknown;
  antiFlapCooldownMs?: unknown;
  zeroHeaderFallbackActive?: unknown;
  activeMorphProfile?: unknown;
  effectiveInnerMtu?: unknown;
  uplinkPlane?: unknown;
  downlinkPlane?: unknown;
  spoofedSrcDrops?: unknown;
  decoySplicesTotal?: unknown;
  quicRxFrames?: unknown;
  tlsRxFrames?: unknown;
  wsRxFrames?: unknown;
  turnRxFrames?: unknown;
  txPackets?: unknown;
  rxPackets?: unknown;
  carriers?: {
    datagram?: RawCarrierWeight;
    rawEsp?: RawCarrierWeight;
    statefulTcpV2?: RawCarrierWeight;
  };
};

type RawWypieMetrics = {
  version?: unknown;
  mode?: unknown;
  connectMode?: unknown;
  activeDirection?: unknown;
  uptimeSec?: unknown;
  activeSessions?: unknown;
  handshakeComplete?: unknown;
  weatherMode?: unknown;
  citadelAlive?: unknown;
  workhorseAlive?: unknown;
  quarantinedSlots?: unknown;
  quarantineTransitionsTotal?: unknown;
  halfOpenHandshakes?: unknown;
  tlsStreamRotations?: unknown;
  activeUplinkCarrier?: unknown;
  activeDownlinkCarrier?: unknown;
  aliveCarriersMask?: unknown;
  carrierSwitchesTotal?: unknown;
  lastSwitchReason?: unknown;
  antiFlapCooldownMs?: unknown;
  zeroHeaderFallbackActive?: unknown;
  activeMorphProfile?: unknown;
  effectiveInnerMtu?: unknown;
  uplinkPlane?: unknown;
  downlinkPlane?: unknown;
  spoofedSrcDrops?: unknown;
  decoySplicesTotal?: unknown;
  quicRxFrames?: unknown;
  tlsRxFrames?: unknown;
  wsRxFrames?: unknown;
  turnRxFrames?: unknown;
  activeEpoch?: unknown;
  ratchetCount?: unknown;
  gf256Recoveries?: unknown;
  chiralShifts?: unknown;
  seedCoordCount?: unknown;
  silentDrops?: unknown;
  failoversTotal?: unknown;
  failbacksTotal?: unknown;
  txPackets?: unknown;
  rxPackets?: unknown;
  peers?: unknown;
};

const isWeatherMode = (v: unknown): v is WypieWeatherMode =>
  v === "Calm" || v === "Turbulent" || v === "SiegeLock" || v === "FailOpenHarvest";

const nonNegInt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

const unitWeight = (w: RawCarrierWeight | undefined): { up: number; down: number } | undefined => {
  if (!w || typeof w !== "object") return undefined;
  const up = typeof w.up === "number" && Number.isFinite(w.up) && w.up >= 0 && w.up <= 1 ? w.up : undefined;
  const down =
    typeof w.down === "number" && Number.isFinite(w.down) && w.down >= 0 && w.down <= 1 ? w.down : undefined;
  if (up === undefined || down === undefined) return undefined;
  return { up, down };
};

const parseCarriers = (raw: RawPeer | undefined): WypieCarriers | undefined => {
  const c = raw?.carriers;
  if (!c || typeof c !== "object") return undefined;
  const datagram = unitWeight(c.datagram);
  const rawEsp = unitWeight(c.rawEsp);
  const statefulTcpV2 = unitWeight(c.statefulTcpV2);
  if (!datagram && !rawEsp && !statefulTcpV2) return undefined;
  return {
    ...(datagram ? { datagram } : {}),
    ...(rawEsp ? { rawEsp } : {}),
    ...(statefulTcpV2 ? { statefulTcpV2 } : {}),
  };
};

const readMeta = (runDir: string, routeId: string): { remotePort: number | null; startedAt: string | null } => {
  let fd: number | null = null;
  try {
    fd = openSync(join(runDir, `bridge-${routeId}.meta.json`), constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_META_BYTES) {
      return { remotePort: null, startedAt: null };
    }
    const buf = Buffer.alloc(st.size);
    const n = readSync(fd, buf, 0, st.size, 0);
    const raw = JSON.parse(buf.subarray(0, n).toString("utf8")) as RawMeta;
    const remotePort =
      typeof raw.remotePort === "number" &&
      Number.isInteger(raw.remotePort) &&
      raw.remotePort >= 1 &&
      raw.remotePort <= 65535
        ? raw.remotePort
        : null;
    const startedAt = typeof raw.startedAt === "string" && raw.startedAt.length > 0 ? raw.startedAt : null;
    return { remotePort, startedAt };
  } catch {
    return { remotePort: null, startedAt: null };
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error on read-only metadata fd.
      }
    }
  }
};

const queryUnixSocketJson = (socketPath: string, timeoutMs: number): Promise<RawWypieMetrics> =>
  new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const req = httpRequest(
      {
        socketPath,
        path: "/status",
        method: "GET",
        headers: { host: "localhost", accept: "application/json" },
        signal,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`status ${res.statusCode ?? 0}`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            req.destroy(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as RawWypieMetrics;
            resolve(parsed);
          } catch (error) {
            reject(error);
          }
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });

const markerFor = (routeId: string, remotePort: number | null, startedAt: string | null, version: string | null): string =>
  createHash("sha256")
    .update(`wypie:${routeId}:${remotePort ?? 0}:${startedAt ?? ""}:${version ?? ""}`)
    .digest("hex")
    .slice(0, 32);

export const parseWypieTelemetry = (raw: RawWypieMetrics): WypieTelemetry => {
  const firstPeer = Array.isArray(raw.peers) && raw.peers.length > 0 ? (raw.peers[0] as RawPeer) : undefined;
  const carriers = parseCarriers(firstPeer);
  const hs =
    typeof raw.handshakeComplete === "boolean"
      ? raw.handshakeComplete
      : typeof firstPeer?.handshakeComplete === "boolean"
        ? firstPeer.handshakeComplete
        : undefined;
  const pickStr = (a: unknown, b: unknown, maxLen: number): string | undefined =>
    typeof a === "string" && a.length <= maxLen
      ? a
      : typeof b === "string" && b.length <= maxLen
        ? b
        : undefined;
  const pickInt = (a: unknown, b: unknown): number | undefined =>
    nonNegInt(a) ?? nonNegInt(b);
  const pickBool = (a: unknown, b: unknown): boolean | undefined =>
    typeof a === "boolean" ? a : typeof b === "boolean" ? b : undefined;
  const activeUplinkCarrier = pickStr(raw.activeUplinkCarrier, firstPeer?.activeUplinkCarrier, 64);
  const activeDownlinkCarrier = pickStr(
    raw.activeDownlinkCarrier,
    firstPeer?.activeDownlinkCarrier,
    64,
  );
  const aliveCarriersMask = pickInt(raw.aliveCarriersMask, firstPeer?.aliveCarriersMask);
  const carrierSwitchesTotal = pickInt(raw.carrierSwitchesTotal, firstPeer?.carrierSwitchesTotal);
  const lastSwitchReason = pickStr(raw.lastSwitchReason, firstPeer?.lastSwitchReason, 128);
  const antiFlapCooldownMs = pickInt(raw.antiFlapCooldownMs, firstPeer?.antiFlapCooldownMs);
  const zeroHeaderFallbackActive = pickBool(
    raw.zeroHeaderFallbackActive,
    firstPeer?.zeroHeaderFallbackActive,
  );
  const activeMorphProfile = pickStr(raw.activeMorphProfile, firstPeer?.activeMorphProfile, 64);
  const effectiveInnerMtu = pickInt(raw.effectiveInnerMtu, firstPeer?.effectiveInnerMtu);
  const uplinkPlane = pickStr(raw.uplinkPlane, firstPeer?.uplinkPlane, 64);
  const downlinkPlane = pickStr(raw.downlinkPlane, firstPeer?.downlinkPlane, 64);
  const spoofedSrcDrops = pickInt(raw.spoofedSrcDrops, firstPeer?.spoofedSrcDrops);
  const decoySplicesTotal = pickInt(raw.decoySplicesTotal, firstPeer?.decoySplicesTotal);
  const quicRxFrames = pickInt(raw.quicRxFrames, firstPeer?.quicRxFrames);
  const tlsRxFrames = pickInt(raw.tlsRxFrames, firstPeer?.tlsRxFrames);
  const wsRxFrames = pickInt(raw.wsRxFrames, firstPeer?.wsRxFrames);
  const turnRxFrames = pickInt(raw.turnRxFrames, firstPeer?.turnRxFrames);
  return {
    ...(typeof raw.version === "string" && raw.version.length <= 64 ? { version: raw.version } : {}),
    ...(raw.mode === "udp_relay" || raw.mode === "fabric" ? { mode: raw.mode } : {}),
    ...(raw.connectMode === "forward" || raw.connectMode === "reverse" || raw.connectMode === "auto"
      ? { connectMode: raw.connectMode }
      : {}),
    ...(raw.activeDirection === "forward" ||
    raw.activeDirection === "reverse" ||
    raw.activeDirection === "none"
      ? { activeDirection: raw.activeDirection }
      : {}),
    ...(hs !== undefined ? { handshakeComplete: hs } : {}),
    ...(isWeatherMode(raw.weatherMode) ? { weatherMode: raw.weatherMode } : {}),
    ...(nonNegInt(raw.uptimeSec) !== undefined ? { uptimeSec: nonNegInt(raw.uptimeSec) } : {}),
    ...(nonNegInt(raw.activeSessions) !== undefined ? { activeSessions: nonNegInt(raw.activeSessions) } : {}),
    ...(nonNegInt(raw.citadelAlive) !== undefined ? { citadelAlive: nonNegInt(raw.citadelAlive) } : {}),
    ...(nonNegInt(raw.workhorseAlive) !== undefined ? { workhorseAlive: nonNegInt(raw.workhorseAlive) } : {}),
    ...(nonNegInt(raw.quarantinedSlots) !== undefined ? { quarantinedSlots: nonNegInt(raw.quarantinedSlots) } : {}),
    ...(nonNegInt(raw.activeEpoch) !== undefined ? { activeEpoch: nonNegInt(raw.activeEpoch) } : {}),
    ...(nonNegInt(raw.ratchetCount) !== undefined ? { ratchetCount: nonNegInt(raw.ratchetCount) } : {}),
    ...(nonNegInt(raw.gf256Recoveries) !== undefined ? { gf256Recoveries: nonNegInt(raw.gf256Recoveries) } : {}),
    ...(nonNegInt(raw.chiralShifts) !== undefined ? { chiralShifts: nonNegInt(raw.chiralShifts) } : {}),
    ...(nonNegInt(raw.seedCoordCount) !== undefined ? { seedCoordCount: nonNegInt(raw.seedCoordCount) } : {}),
    ...(nonNegInt(raw.silentDrops) !== undefined ? { silentDrops: nonNegInt(raw.silentDrops) } : {}),
    ...(nonNegInt(raw.failoversTotal) !== undefined ? { failoversTotal: nonNegInt(raw.failoversTotal) } : {}),
    ...(nonNegInt(raw.failbacksTotal) !== undefined ? { failbacksTotal: nonNegInt(raw.failbacksTotal) } : {}),
    ...(nonNegInt(raw.txPackets) !== undefined ? { txPackets: nonNegInt(raw.txPackets) } : {}),
    ...(nonNegInt(raw.rxPackets) !== undefined ? { rxPackets: nonNegInt(raw.rxPackets) } : {}),
    ...(carriers ? { carriers } : {}),
    ...(typeof firstPeer?.synapsePhase === "string" && firstPeer.synapsePhase.length <= 64
      ? { synapsePhase: firstPeer.synapsePhase }
      : {}),
    ...(nonNegInt(firstPeer?.localRxCarrierMask) !== undefined
      ? { localRxCarrierMask: nonNegInt(firstPeer?.localRxCarrierMask) }
      : {}),
    ...(nonNegInt(firstPeer?.peerRxCarrierMask) !== undefined
      ? { peerRxCarrierMask: nonNegInt(firstPeer?.peerRxCarrierMask) }
      : {}),
    ...(typeof firstPeer?.pathDecision === "string" && firstPeer.pathDecision.length <= 64
      ? { pathDecision: firstPeer.pathDecision }
      : {}),
    ...(typeof firstPeer?.bidirectionalDirect === "boolean"
      ? { bidirectionalDirect: firstPeer.bidirectionalDirect }
      : {}),
    ...(nonNegInt(raw.halfOpenHandshakes) !== undefined
      ? { halfOpenHandshakes: nonNegInt(raw.halfOpenHandshakes) }
      : {}),
    ...(nonNegInt(raw.tlsStreamRotations) !== undefined
      ? { tlsStreamRotations: nonNegInt(raw.tlsStreamRotations) }
      : {}),
    ...(nonNegInt(raw.quarantineTransitionsTotal) !== undefined
      ? { quarantineTransitionsTotal: nonNegInt(raw.quarantineTransitionsTotal) }
      : {}),
    ...(activeUplinkCarrier !== undefined ? { activeUplinkCarrier } : {}),
    ...(activeDownlinkCarrier !== undefined ? { activeDownlinkCarrier } : {}),
    ...(aliveCarriersMask !== undefined ? { aliveCarriersMask } : {}),
    ...(carrierSwitchesTotal !== undefined ? { carrierSwitchesTotal } : {}),
    ...(lastSwitchReason !== undefined ? { lastSwitchReason } : {}),
    ...(antiFlapCooldownMs !== undefined ? { antiFlapCooldownMs } : {}),
    ...(zeroHeaderFallbackActive !== undefined ? { zeroHeaderFallbackActive } : {}),
    ...(activeMorphProfile !== undefined ? { activeMorphProfile } : {}),
    ...(effectiveInnerMtu !== undefined ? { effectiveInnerMtu } : {}),
    ...(uplinkPlane !== undefined ? { uplinkPlane } : {}),
    ...(downlinkPlane !== undefined ? { downlinkPlane } : {}),
    ...(spoofedSrcDrops !== undefined ? { spoofedSrcDrops } : {}),
    ...(decoySplicesTotal !== undefined ? { decoySplicesTotal } : {}),
    ...(quicRxFrames !== undefined ? { quicRxFrames } : {}),
    ...(tlsRxFrames !== undefined ? { tlsRxFrames } : {}),
    ...(wsRxFrames !== undefined ? { wsRxFrames } : {}),
    ...(turnRxFrames !== undefined ? { turnRxFrames } : {}),
  };
};

/**
 * Discovers local WyPie bridge control sockets (`bridge-<routeUuid>.sock`) in
 * `runDir`, queries each with a bounded wall-clock timeout, and returns normalized
 * status entries. Returns `undefined` when `runDir` does not exist (`ENOENT`/`ENOTDIR`)
 * so unmounted/misconfigured hosts stay Unknown rather than marking routes offline.
 */
export const readWypieInstances = async (
  runDir: string = DEFAULT_WYPIE_RUN_DIR,
  timeoutMs: number = DEFAULT_WYPIE_TIMEOUT_MS,
): Promise<WypieInstanceStatus[] | undefined> => {
  let names: string[];
  try {
    names = readdirSync(runDir);
  } catch {
    return undefined;
  }

  const routeSockets: Array<{ routeId: string; socketPath: string }> = [];
  for (const name of names) {
    const match = SOCKET_RE.exec(name);
    if (match?.[1]) {
      const socketPath = join(runDir, name);
      try {
        if (lstatSync(socketPath).isSocket()) {
          routeSockets.push({ routeId: match[1], socketPath });
        }
      } catch {
        // Ignore transient unlinked sockets.
      }
    }
  }
  routeSockets.sort((a, b) => a.routeId.localeCompare(b.routeId));

  const results = await Promise.all(
    routeSockets.map(async ({ routeId, socketPath }): Promise<WypieInstanceStatus> => {
      const meta = readMeta(runDir, routeId);
      try {
        const raw = await queryUnixSocketJson(socketPath, timeoutMs);
        const telemetry = parseWypieTelemetry(raw);
        const online =
          (telemetry.mode === "udp_relay" || telemetry.mode === "fabric") &&
          telemetry.handshakeComplete === true &&
          (telemetry.citadelAlive ?? 0) > 0;
        return {
          routeId,
          remotePort: meta.remotePort,
          online,
          registrationMarker: online
            ? markerFor(routeId, meta.remotePort, meta.startedAt, telemetry.version ?? null)
            : null,
          telemetry,
        };
      } catch {
        return {
          routeId,
          remotePort: meta.remotePort,
          online: false,
          registrationMarker: null,
        };
      }
    }),
  );

  return results;
};
