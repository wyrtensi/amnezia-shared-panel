"use client";

import * as React from "react";
import { SlidersHorizontal, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS,
  BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END,
  BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START,
  BRIDGE_WYPIE_DEFAULT_TURN_CHANNEL,
  BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_DELAY_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_PROBE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_KEEPALIVE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE,
  BRIDGE_WYTUNNEL_DEFAULT_ROTATE_DRAIN_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_ROTATE_INTERVAL_SEC,
  DEFAULT_WYPIE_TRANSPORT_CONFIG,
  WYPIE_CARRIER_LISTENER_SIDES,
  WYPIE_L35_PROTOS,
  WYPIE_MIRAGE_MODES,
  WYPIE_MORPH_PROFILES,
  WYPIE_PARASITE_PROFILES,
  WYPIE_TCP2_MODES,
  WYTUNNEL_WIRE_TRANSPORTS,
  isSymmetricFaketcpConfig,
  isWypieVersionOutdated,
  isWytunnelVersionOutdated,
  normalizeWypieTransportConfig,
  normalizeWytunnelTransportConfig,
  wypieAltTlsCarrierEnabled,
  wypieCdnWsCarrierEnabled,
  wypieSrtpCarrierEnabled,
  wypieSshCarrierEnabled,
  wypieTransportConfigSchema,
  wypieTurnCarrierEnabled,
  wytunnelConfigNeedsReversePort,
  wytunnelConfigRequiresRawTransports,
  type ApplyBridgeRouteTransportResult,
  type BridgeRouteTelemetry,
  type BridgeRouteTransport,
  type WypieAutoDirection,
  type WypieCarrierListenerSide,
  type WypieConnectMode,
  type WypieL35Proto,
  type WypieMirageMode,
  type WypieMorphProfile,
  type WypieParasiteProfile,
  type WypieTcp2Mode,
  type WypieTransportConfig,
  type WytunnelAutoDirection,
  type WytunnelCipher,
  type WytunnelConnectMode,
  type WytunnelHandshakeMode,
  type WytunnelTransportConfig,
  type WytunnelWireTransport,
} from "@amnezia/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Callout } from "@/components/ui/hint";
import { applyRouteTransport, updateRouteTransport, type Requester } from "@/lib/bridge-api";
import { describeBridgeError } from "@/lib/bridge-ui";
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const POOL_PRESETS = [0, 4, 8, 10, 16] as const;
const FAILOVER_DELAY_PRESETS = [5, 15, 30, 60] as const;
const ROTATE_PRESETS = [
  { labelKey: "bridge.wytunnel.rotateOff", sec: 0 },
  { label: "15m", sec: 900 },
  { label: "30m", sec: 1800 },
  { label: "45m", sec: 2700 },
  { label: "60m", sec: 3600 },
] as const;

export const PROVEN_V21_L35_PROTOS = ["ipcomp", "rohc", "wesp", "dccp", "ah"] as const;
const WYPIE_L35_PROTO_SET: ReadonlySet<string> = new Set(WYPIE_L35_PROTOS);

export type WypieFormState = {
  enableEsp: boolean;
  enableTcp2: boolean;
  tcp2PortStart: string;
  tcp2PortEnd: string;
  tcp2Mode: WypieTcp2Mode;
  citadelSlots: string;
  workhorseSlots: string;
  dutyQuantumBytes: number;
  ratchetIntervalSecs: string;
  enableCanary: boolean;
  canaryIntervalMs: number;
  grantPps: number;
  enableSynapse: boolean;
  l35Protos: string;
  enableIcmpReply: boolean;
  enableStunMorph: boolean;
  carrierListenerSide: WypieCarrierListenerSide;
  tlsListen: string;
  tlsRemote: string;
  tlsDecoy: string;
  tlsSni: string;
  tlsPqClientHello: boolean;
  tlsStreamQuantumBytes: string;
  quicBind: string;
  quicRemote: string;
  quicDecoy: string;
  altTlsListen: string;
  altTlsRemote: string;
  srtpBind: string;
  srtpRemote: string;
  sshListen: string;
  sshRemote: string;
  sshDecoy: string;
  cdnWsListen: string;
  cdnWsRemote: string;
  cdnWsHost: string;
  cdnWsPath: string;
  cdnWsTls: boolean;
  cdnWsSpkiPin: string;
  turnBind: string;
  turnRelay: string;
  turnChannel: string;
  bridgeIpv6AnyipPrefix: string;
  nodeIpv6AnyipPrefix: string;
  bridgeIpv6AnyipAddr: string;
  nodeIpv6AnyipAddr: string;
  ipv6AnyipZeroHeader: boolean;
  chiralBipartiteAf: boolean;
  pqHybrid: boolean;
  adaptProbeSecs: string;
  mirageMode: WypieMirageMode;
  morphProfile: WypieMorphProfile;
  parasiteProfile: WypieParasiteProfile;
  connectMode: WypieConnectMode;
  autoPreferredDirection: WypieAutoDirection;
  autoFailoverDelaySec: number;
  autoFailback: boolean;
  autoFailbackProbeSec: number;
  reverseTransportPort: string;
};

export const wypieFormStateFromConfig = (
  input?: Partial<WypieTransportConfig>,
): WypieFormState => {
  const cfg = normalizeWypieTransportConfig(input);
  return {
    enableEsp: cfg.enableEsp,
    enableTcp2: cfg.enableTcp2,
    tcp2PortStart: String(cfg.tcp2PortStart),
    tcp2PortEnd: String(cfg.tcp2PortEnd),
    tcp2Mode: cfg.tcp2Mode,
    citadelSlots: String(cfg.citadelSlots),
    workhorseSlots: String(cfg.workhorseSlots),
    dutyQuantumBytes: cfg.dutyQuantumBytes,
    ratchetIntervalSecs: String(cfg.ratchetIntervalSecs),
    enableCanary: cfg.enableCanary,
    canaryIntervalMs: cfg.canaryIntervalMs,
    grantPps: cfg.grantPps,
    enableSynapse: cfg.enableSynapse,
    l35Protos: cfg.l35Protos.join(","),
    enableIcmpReply: cfg.enableIcmpReply,
    enableStunMorph: cfg.enableStunMorph,
    carrierListenerSide: cfg.carrierListenerSide,
    tlsListen: cfg.tlsListen ?? "",
    tlsRemote: cfg.tlsRemote ?? "",
    tlsDecoy: cfg.tlsDecoy ?? "",
    tlsSni: cfg.tlsSni ?? "",
    tlsPqClientHello: cfg.tlsPqClientHello,
    tlsStreamQuantumBytes: String(cfg.tlsStreamQuantumBytes),
    quicBind: cfg.quicBind ?? "",
    quicRemote: cfg.quicRemote ?? "",
    quicDecoy: cfg.quicDecoy ?? "",
    altTlsListen: cfg.altTlsListen ?? "",
    altTlsRemote: cfg.altTlsRemote ?? "",
    srtpBind: cfg.srtpBind ?? "",
    srtpRemote: cfg.srtpRemote ?? "",
    sshListen: cfg.sshListen ?? "",
    sshRemote: cfg.sshRemote ?? "",
    sshDecoy: cfg.sshDecoy ?? "",
    cdnWsListen: cfg.cdnWsListen ?? "",
    cdnWsRemote: cfg.cdnWsRemote ?? "",
    cdnWsHost: cfg.cdnWsHost ?? "",
    cdnWsPath: cfg.cdnWsPath ?? "",
    cdnWsTls: cfg.cdnWsTls,
    cdnWsSpkiPin: cfg.cdnWsSpkiPin ?? "",
    turnBind: cfg.turnBind ?? "",
    turnRelay: cfg.turnRelay ?? "",
    turnChannel: String(cfg.turnChannel),
    bridgeIpv6AnyipPrefix: cfg.bridgeIpv6AnyipPrefix ?? "",
    nodeIpv6AnyipPrefix: cfg.nodeIpv6AnyipPrefix ?? "",
    bridgeIpv6AnyipAddr: cfg.bridgeIpv6AnyipAddr ?? "",
    nodeIpv6AnyipAddr: cfg.nodeIpv6AnyipAddr ?? "",
    ipv6AnyipZeroHeader: cfg.ipv6AnyipZeroHeader,
    chiralBipartiteAf: cfg.chiralBipartiteAf,
    pqHybrid: cfg.pqHybrid,
    adaptProbeSecs: String(cfg.adaptProbeSecs),
    mirageMode: cfg.mirageMode,
    morphProfile: cfg.morphProfile,
    parasiteProfile: cfg.parasiteProfile,
    connectMode: cfg.connectMode,
    autoPreferredDirection: cfg.autoPreferredDirection,
    autoFailoverDelaySec: cfg.autoFailoverDelaySec,
    autoFailback: cfg.autoFailback,
    autoFailbackProbeSec: cfg.autoFailbackProbeSec,
    reverseTransportPort: cfg.reverseTransportPort ? String(cfg.reverseTransportPort) : "",
  };
};

export const getWypieSectionDefaults = (
  cfg: WypieTransportConfig,
): { non443: boolean; overlay: boolean; stealth: boolean } => ({
  non443:
    cfg.carrierListenerSide !== "auto" ||
    cfg.l35Protos.length > 0 ||
    cfg.altTlsListen != null ||
    cfg.altTlsRemote != null ||
    cfg.srtpBind != null ||
    cfg.srtpRemote != null ||
    cfg.sshListen != null ||
    cfg.sshRemote != null ||
    cfg.sshDecoy != null ||
    cfg.tlsListen != null ||
    cfg.tlsRemote != null ||
    cfg.tlsDecoy != null ||
    cfg.tlsSni != null ||
    cfg.quicBind != null ||
    cfg.quicRemote != null ||
    cfg.quicDecoy != null ||
    cfg.tlsPqClientHello === true ||
    cfg.tlsStreamQuantumBytes > 0,
  overlay:
    cfg.cdnWsListen != null ||
    cfg.cdnWsRemote != null ||
    cfg.cdnWsHost != null ||
    cfg.cdnWsPath != null ||
    cfg.cdnWsTls === true ||
    cfg.cdnWsSpkiPin != null ||
    cfg.turnBind != null ||
    cfg.turnRelay != null ||
    cfg.turnChannel !== BRIDGE_WYPIE_DEFAULT_TURN_CHANNEL ||
    cfg.bridgeIpv6AnyipPrefix != null ||
    cfg.nodeIpv6AnyipPrefix != null ||
    cfg.bridgeIpv6AnyipAddr != null ||
    cfg.nodeIpv6AnyipAddr != null ||
    cfg.ipv6AnyipZeroHeader === true ||
    cfg.chiralBipartiteAf === true,
  stealth:
    cfg.pqHybrid === true ||
    cfg.mirageMode !== "off" ||
    cfg.morphProfile !== "auto" ||
    cfg.parasiteProfile !== "off" ||
    cfg.adaptProbeSecs !== BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS,
});

export const toggleWypieL35Proto = (csv: string, proto: WypieL35Proto): string => {
  const tokens = csv
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const exists = tokens.includes(proto);
  const next = exists ? tokens.filter((item) => item !== proto) : [...tokens, proto];
  return Array.from(new Set(next)).join(",");
};

const parseStrictInt = (raw: string, emptyFallback?: number): number => {
  const trimmed = raw.trim();
  if (trimmed === "") return emptyFallback ?? Number.NaN;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? parsed : Number.NaN;
};

const trimOrNull = (raw: string): string | null => {
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
};

export const validateAndBuildWypieConfig = (
  form: WypieFormState,
  nodeTargetIp: string,
  t: Translate,
): { ok: true; config: WypieTransportConfig } | { ok: false; error: string } => {
  const parsedTcp2Start = parseStrictInt(form.tcp2PortStart);
  const parsedTcp2End = parseStrictInt(form.tcp2PortEnd);
  const parsedCitadel = parseStrictInt(form.citadelSlots);
  const parsedWorkhorse = parseStrictInt(form.workhorseSlots);
  const parsedRatchet = parseStrictInt(form.ratchetIntervalSecs);
  const parsedTurnChannel = parseStrictInt(form.turnChannel);
  const parsedTlsStreamQuantumBytes = parseStrictInt(form.tlsStreamQuantumBytes, 0);
  const parsedAdaptProbeSecs = parseStrictInt(form.adaptProbeSecs);

  if (
    !Number.isInteger(parsedCitadel) ||
    parsedCitadel < 1 ||
    parsedCitadel > 8 ||
    !Number.isInteger(parsedWorkhorse) ||
    parsedWorkhorse < 1 ||
    parsedWorkhorse > 24 ||
    parsedCitadel + parsedWorkhorse > 20
  ) {
    return { ok: false, error: t("bridge.wypie.validation.slots") };
  }
  if (
    form.enableTcp2 &&
    (!Number.isInteger(parsedTcp2Start) ||
      parsedTcp2Start < 1 ||
      parsedTcp2Start > 65500 ||
      !Number.isInteger(parsedTcp2End) ||
      parsedTcp2End < parsedTcp2Start ||
      parsedTcp2End > 65535)
  ) {
    return { ok: false, error: t("bridge.wypie.validation.tcp2Ports") };
  }
  if (!Number.isInteger(parsedRatchet) || parsedRatchet < 0 || parsedRatchet > 86400) {
    return { ok: false, error: t("bridge.wypie.validation.ratchet") };
  }
  let parsedReversePort: number | null = null;
  if (form.connectMode !== "forward" && form.reverseTransportPort.trim() !== "") {
    parsedReversePort = parseStrictInt(form.reverseTransportPort);
    if (!Number.isInteger(parsedReversePort) || parsedReversePort < 1 || parsedReversePort > 65535) {
      return { ok: false, error: t("bridge.wypie.validation.reversePort") };
    }
  }

  const rawL35 = Array.from(
    new Set(
      form.l35Protos
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
  for (const proto of rawL35) {
    if (!WYPIE_L35_PROTO_SET.has(proto)) {
      return { ok: false, error: t("bridge.wypie.validation.l35InvalidProto", { proto }) };
    }
  }

  const tlsListen = trimOrNull(form.tlsListen);
  const tlsRemote = trimOrNull(form.tlsRemote);
  const altTlsListen = trimOrNull(form.altTlsListen);
  const altTlsRemote = trimOrNull(form.altTlsRemote);
  const quicBind = trimOrNull(form.quicBind);
  const quicRemote = trimOrNull(form.quicRemote);
  const srtpBind = trimOrNull(form.srtpBind);
  const srtpRemote = trimOrNull(form.srtpRemote);
  const sshListen = trimOrNull(form.sshListen);
  const sshRemote = trimOrNull(form.sshRemote);
  const cdnWsListen = trimOrNull(form.cdnWsListen);
  const cdnWsRemote = trimOrNull(form.cdnWsRemote);
  const cdnWsSpkiPin = trimOrNull(form.cdnWsSpkiPin);
  const turnBind = trimOrNull(form.turnBind);
  const turnRelay = trimOrNull(form.turnRelay);
  const bridgeIpv6AnyipPrefix = trimOrNull(form.bridgeIpv6AnyipPrefix);
  const nodeIpv6AnyipPrefix = trimOrNull(form.nodeIpv6AnyipPrefix);

  const endpointPairs: ReadonlyArray<readonly [string, string | null, string | null]> = [
    ["TLS", tlsListen, tlsRemote],
    ["Alt-TLS", altTlsListen, altTlsRemote],
    ["QUIC", quicBind, quicRemote],
    ["DTLS-SRTP", srtpBind, srtpRemote],
    ["SSH-2", sshListen, sshRemote],
    ["CDN WS", cdnWsListen, cdnWsRemote],
    ["TURN", turnBind, turnRelay],
  ];
  for (const [carrier, a, b] of endpointPairs) {
    if (Boolean(a) !== Boolean(b)) {
      return {
        ok: false,
        error: t("bridge.wypie.validation.carrierPairRequired", { carrier }),
      };
    }
  }

  if (form.cdnWsTls && cdnWsSpkiPin === null) {
    return { ok: false, error: t("bridge.wypie.validation.cdnWsSpkiRequired") };
  }
  if (!form.cdnWsTls && cdnWsSpkiPin !== null) {
    return { ok: false, error: t("bridge.wypie.validation.cdnWsTlsRequired") };
  }
  if (
    form.ipv6AnyipZeroHeader &&
    (bridgeIpv6AnyipPrefix === null || nodeIpv6AnyipPrefix === null)
  ) {
    return { ok: false, error: t("bridge.wypie.validation.ipv6ZeroHeaderPrefixes") };
  }
  if (
    !Number.isInteger(parsedTurnChannel) ||
    parsedTurnChannel < 16_384 ||
    parsedTurnChannel > 32_767
  ) {
    return { ok: false, error: t("bridge.wypie.validation.turnChannelRange") };
  }
  if (
    !Number.isInteger(parsedTlsStreamQuantumBytes) ||
    (parsedTlsStreamQuantumBytes !== 0 &&
      (parsedTlsStreamQuantumBytes < 65_536 || parsedTlsStreamQuantumBytes > 134_217_728))
  ) {
    return { ok: false, error: t("bridge.wypie.validation.tlsStreamQuantumRange") };
  }
  if (
    !Number.isInteger(parsedAdaptProbeSecs) ||
    parsedAdaptProbeSecs < 5 ||
    parsedAdaptProbeSecs > 3_600
  ) {
    return { ok: false, error: t("bridge.wypie.validation.adaptProbeRange") };
  }

  const hasSynapseCarriers =
    rawL35.length > 0 ||
    form.enableIcmpReply ||
    form.enableStunMorph ||
    Boolean(tlsListen || tlsRemote) ||
    Boolean(altTlsListen || altTlsRemote) ||
    Boolean(quicBind || quicRemote) ||
    Boolean(srtpBind || srtpRemote) ||
    Boolean(sshListen || sshRemote) ||
    Boolean(cdnWsListen || cdnWsRemote) ||
    Boolean(turnBind || turnRelay);
  if (hasSynapseCarriers && !form.enableSynapse) {
    return { ok: false, error: t("bridge.wypie.validation.synapseRequired") };
  }

  const safeTcp2Start =
    Number.isInteger(parsedTcp2Start) && parsedTcp2Start >= 1 && parsedTcp2Start <= 65500
      ? parsedTcp2Start
      : BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START;
  const safeTcp2End =
    Number.isInteger(parsedTcp2End) && parsedTcp2End >= safeTcp2Start && parsedTcp2End <= 65535
      ? parsedTcp2End
      : Math.max(safeTcp2Start, BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END);

  const candidate: WypieTransportConfig = {
    enableEsp: form.enableEsp,
    enableTcp2: form.enableTcp2,
    tcp2PortStart: safeTcp2Start,
    tcp2PortEnd: safeTcp2End,
    tcp2Mode: form.tcp2Mode,
    citadelSlots: parsedCitadel,
    workhorseSlots: parsedWorkhorse,
    dutyQuantumBytes: form.dutyQuantumBytes,
    ratchetIntervalSecs: parsedRatchet,
    enableCanary: form.enableCanary,
    canaryIntervalMs: form.canaryIntervalMs,
    grantPps: form.grantPps,
    nodeTargetIp: trimOrNull(nodeTargetIp),
    connectMode: form.connectMode,
    autoPreferredDirection: form.autoPreferredDirection,
    autoFailoverDelaySec: form.autoFailoverDelaySec,
    autoFailback: form.autoFailback,
    autoFailbackProbeSec: form.autoFailbackProbeSec,
    reverseTransportPort: form.connectMode !== "forward" ? parsedReversePort : null,
    enableSynapse: form.enableSynapse,
    l35Protos: rawL35 as WypieL35Proto[],
    enableIcmpReply: form.enableIcmpReply,
    enableStunMorph: form.enableStunMorph,
    carrierListenerSide: form.carrierListenerSide,
    tlsListen,
    tlsRemote,
    tlsDecoy: trimOrNull(form.tlsDecoy),
    tlsSni: trimOrNull(form.tlsSni),
    tlsPqClientHello: form.tlsPqClientHello,
    tlsStreamQuantumBytes: parsedTlsStreamQuantumBytes,
    quicBind,
    quicRemote,
    quicDecoy: trimOrNull(form.quicDecoy),
    altTlsListen,
    altTlsRemote,
    srtpBind,
    srtpRemote,
    sshListen,
    sshRemote,
    sshDecoy: trimOrNull(form.sshDecoy),
    cdnWsListen,
    cdnWsRemote,
    cdnWsHost: trimOrNull(form.cdnWsHost),
    cdnWsPath: trimOrNull(form.cdnWsPath),
    cdnWsTls: form.cdnWsTls,
    cdnWsSpkiPin,
    turnBind,
    turnRelay,
    turnChannel: parsedTurnChannel,
    bridgeIpv6AnyipPrefix,
    nodeIpv6AnyipPrefix,
    bridgeIpv6AnyipAddr: trimOrNull(form.bridgeIpv6AnyipAddr),
    nodeIpv6AnyipAddr: trimOrNull(form.nodeIpv6AnyipAddr),
    ipv6AnyipZeroHeader: form.ipv6AnyipZeroHeader,
    chiralBipartiteAf: form.chiralBipartiteAf,
    pqHybrid: form.pqHybrid,
    adaptProbeSecs: parsedAdaptProbeSecs,
    mirageMode: form.mirageMode,
    morphProfile: form.morphProfile,
    parasiteProfile: form.parasiteProfile,
  };

  const parsed = wypieTransportConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.length ? issue.path.map(String).join(".") : null;
    const message = issue?.message ?? "Invalid WyPie transport configuration.";
    return {
      ok: false,
      error: field ? `${field}: ${message}` : message,
    };
  }

  return {
    ok: true,
    config: parsed.data,
  };
};

export const submitWypieTransportUpdate = async (
  request: Requester,
  routeId: string,
  transportPort: number | null,
  form: WypieFormState,
  nodeTargetIp: string,
  t: Translate,
): Promise<{ ok: true; config: WypieTransportConfig } | { ok: false; error: string }> => {
  const built = validateAndBuildWypieConfig(form, nodeTargetIp, t);
  if (!built.ok) return built;
  await updateRouteTransport(request, routeId, {
    transport: "wypie",
    transportPort,
    wypieConfig: built.config,
  });
  return built;
};

/** Enforce pool mode (`poolSize >= 1`) whenever `reverse` or `auto` is chosen. */
export const normalizePoolSizeForConnectMode = (
  mode: WytunnelConnectMode,
  currentPoolSize: number,
): number =>
  mode !== "forward" && currentPoolSize === 0
    ? BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE
    : currentPoolSize;

export type EditableRouteTransportTarget = {
  id: string;
  publicUdpPort: number;
  transport?: BridgeRouteTransport;
  transportPort?: number | null;
  transportConfig?: WytunnelTransportConfig;
  wypieConfig?: WypieTransportConfig;
  label?: string;
};

const WIRE_LABELS: Record<WytunnelWireTransport, string> = {
  faketcp: "FakeTCP",
  esp: "ESP",
  l2tpv3: "L2TPv3",
};

/**
 * Compact transport badge & live WyTunnel telemetry readout for bridge cards
 * and node route rows.
 */
export function BridgeRouteTransportStrip({
  transport,
  transportPort,
  transportConfig,
  wypieConfig,
  telemetry,
  latestWytunnelVersion,
  latestWypieVersion,
  t,
}: {
  transport?: BridgeRouteTransport;
  transportPort?: number | null;
  transportConfig?: Partial<WytunnelTransportConfig>;
  wypieConfig?: Partial<WypieTransportConfig>;
  telemetry?: BridgeRouteTelemetry | null;
  latestWytunnelVersion?: string | null;
  latestWypieVersion?: string | null;
  t: Translate;
}) {
  if (transport === "wypie") {
    const wpCfg = normalizeWypieTransportConfig(wypieConfig);
    const outdated = isWypieVersionOutdated(telemetry?.version, latestWypieVersion);
    const wpConnectMode = telemetry?.connectMode ?? wpCfg.connectMode;
    const modeShort =
      wpConnectMode === "reverse" ? "rev" : wpConnectMode === "auto" ? "auto" : null;
    const activeDirArrow =
      telemetry?.activeDirection === "reverse"
        ? "←"
        : telemetry?.activeDirection === "forward" && wpConnectMode !== "forward"
          ? "→"
          : null;
    const onReserveDirection =
      wpConnectMode === "auto" &&
      telemetry?.activeDirection != null &&
      telemetry.activeDirection !== "none" &&
      telemetry.activeDirection !== "mixed" &&
      telemetry.activeDirection !== wpCfg.autoPreferredDirection;
    const slotsLabel =
      telemetry?.citadelAlive !== undefined || telemetry?.workhorseAlive !== undefined
        ? `C${telemetry.citadelAlive ?? 0}/W${telemetry.workhorseAlive ?? 0}`
        : `C${wpCfg.citadelSlots}/W${wpCfg.workhorseSlots}`;
    const hasAltTls = wypieAltTlsCarrierEnabled(wpCfg);
    const hasSrtp = wypieSrtpCarrierEnabled(wpCfg);
    const hasSsh = wypieSshCarrierEnabled(wpCfg);
    const hasWss = wypieCdnWsCarrierEnabled(wpCfg);
    const hasTurn = wypieTurnCarrierEnabled(wpCfg);
    const hasPq = wpCfg.pqHybrid || wpCfg.tlsPqClientHello;
    const hasAnyIp = Boolean(
      wpCfg.bridgeIpv6AnyipPrefix ||
        wpCfg.nodeIpv6AnyipPrefix ||
        wpCfg.bridgeIpv6AnyipAddr ||
        wpCfg.nodeIpv6AnyipAddr,
    );
    const hasMirage = wpCfg.mirageMode !== "off";
    const activeUp = telemetry?.activeUplinkCarrier ?? null;
    const activeDown = telemetry?.activeDownlinkCarrier ?? null;
    const showActiveCarriers =
      (activeUp != null || activeDown != null) &&
      (activeUp !== activeDown ||
        (activeUp != null && activeUp !== "direct_udp") ||
        (activeDown != null && activeDown !== "direct_udp"));
    const activeCarriersTag = showActiveCarriers
      ? activeUp && activeDown && activeUp === activeDown
        ? activeUp
        : `${activeUp ?? "-"}→/${activeDown ?? "-"}←`
      : null;
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
          <Zap className="size-3 text-primary" />
          WyPie
          {transportPort ? ` :${transportPort}` : ""}
          {modeShort ? ` · ${modeShort}` : ""}
          {activeDirArrow ? ` ${activeDirArrow}` : ""}
          {" · "}
          {slotsLabel}
          {telemetry?.weatherMode ? ` · ${telemetry.weatherMode}` : ""}
          {telemetry?.activeEpoch !== undefined ? ` · E${telemetry.activeEpoch}` : ""}
        </Badge>
        {onReserveDirection ? (
          <Badge
            variant="warning"
            className="font-mono text-[10px]"
            title={t("bridge.wytunnel.reserveDirectionHint")}
          >
            {t("bridge.wytunnel.reserveDirectionBadge")}
          </Badge>
        ) : null}
        {wpCfg.enableEsp ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            ESP
          </Badge>
        ) : null}
        {wpCfg.enableTcp2 ? (
          <Badge
            variant="outline"
            className="font-mono text-[10px]"
            title={wpCfg.tcp2Mode !== "stateful" ? `TCP2 (${wpCfg.tcp2Mode})` : undefined}
          >
            TCP2
          </Badge>
        ) : null}
        {hasAltTls ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            AltTLS
          </Badge>
        ) : null}
        {hasSrtp ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            SRTP
          </Badge>
        ) : null}
        {hasSsh ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            SSH
          </Badge>
        ) : null}
        {hasWss ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            WSS
          </Badge>
        ) : null}
        {hasTurn ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            TURN
          </Badge>
        ) : null}
        {hasPq ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            PQ
          </Badge>
        ) : null}
        {hasAnyIp ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            AnyIP
          </Badge>
        ) : null}
        {hasMirage ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            Mirage
          </Badge>
        ) : null}
        {activeCarriersTag ? (
          <Badge
            variant="secondary"
            className="font-mono text-[10px]"
            title={t("bridge.wypie.activeCarriers")}
          >
            {activeCarriersTag}
          </Badge>
        ) : null}
        {outdated && telemetry?.version && latestWypieVersion ? (
          <Badge variant="warning" className="font-mono text-[10px]">
            v{telemetry.version} → v{latestWypieVersion}
          </Badge>
        ) : null}
        {telemetry?.activeMorphProfile ? (
          <span
            className="font-mono text-[11px] text-muted-foreground"
            title={t("bridge.wypie.activeMorphProfile")}
          >
            morph {telemetry.activeMorphProfile}
          </span>
        ) : null}
        {telemetry?.effectiveInnerMtu != null ? (
          <span
            className="font-mono text-[11px] text-muted-foreground tabular"
            title={t("bridge.wypie.effectiveInnerMtu")}
          >
            MTU {telemetry.effectiveInnerMtu}
          </span>
        ) : null}
        {telemetry?.spoofedSrcDrops != null && telemetry.spoofedSrcDrops > 0 ? (
          <span
            className="text-[11px] text-warning tabular"
            title={t("bridge.wypie.spoofedSrcDrops")}
          >
            spoof {telemetry.spoofedSrcDrops}
          </span>
        ) : null}
        {telemetry?.wsRxFrames != null && telemetry.wsRxFrames > 0 ? (
          <span
            className="text-[11px] text-muted-foreground tabular"
            title={t("bridge.wypie.wsRxFrames")}
          >
            ws {telemetry.wsRxFrames}
          </span>
        ) : null}
        {telemetry?.turnRxFrames != null && telemetry.turnRxFrames > 0 ? (
          <span
            className="text-[11px] text-muted-foreground tabular"
            title={t("bridge.wypie.turnRxFrames")}
          >
            turn {telemetry.turnRxFrames}
          </span>
        ) : null}
        {telemetry?.failoversTotal ? (
          <span
            className="text-[11px] text-warning tabular"
            title={t("bridge.wytunnel.failovers")}
          >
            fo {telemetry.failoversTotal}
          </span>
        ) : null}
        {telemetry?.failbacksTotal ? (
          <span
            className="text-[11px] text-muted-foreground tabular"
            title={t("bridge.wytunnel.failbacks")}
          >
            fb {telemetry.failbacksTotal}
          </span>
        ) : null}
      </span>
    );
  }
  if (transport !== "wytunnel") {
    return (
      <Badge variant="outline" className="text-[11px]">
        {t("bridge.transport.frp_tcp")}
      </Badge>
    );
  }
  const cfg = normalizeWytunnelTransportConfig(transportConfig);
  const txPrimary = telemetry?.txTransport ?? cfg.txTransport;
  const rxPrimary = telemetry?.rxTransport ?? cfg.rxTransport;
  const activeTx = telemetry?.activeTxTransport ?? txPrimary;
  const activeRx = telemetry?.activeRxTransport ?? rxPrimary;
  const requiresRaw =
    wytunnelConfigRequiresRawTransports(cfg) ||
    txPrimary !== "faketcp" ||
    rxPrimary !== "faketcp";
  const symmetricFaketcp = isSymmetricFaketcpConfig(cfg);
  const wireTag = requiresRaw
    ? activeTx === activeRx
      ? WIRE_LABELS[activeTx]
      : `${WIRE_LABELS[activeTx]}→/${WIRE_LABELS[activeRx]}←`
    : null;
  const onWireFallback =
    requiresRaw &&
    ((telemetry?.activeTxTransport != null && telemetry.activeTxTransport !== txPrimary) ||
      (telemetry?.activeRxTransport != null && telemetry.activeRxTransport !== rxPrimary));
  const wireConfigSummary =
    onWireFallback && (txPrimary !== activeTx || rxPrimary !== activeRx)
      ? `${WIRE_LABELS[txPrimary]}→/${WIRE_LABELS[rxPrimary]}←`
      : null;

  const connectMode = telemetry?.connectMode ?? cfg.connectMode;
  const modeShort =
    symmetricFaketcp && connectMode === "reverse"
      ? "rev"
      : symmetricFaketcp && connectMode === "auto"
        ? "auto"
        : null;
  const fwdHealthy = telemetry?.forwardHealthyStreams;
  const revHealthy = telemetry?.reverseHealthyStreams;
  const dirCounts =
    symmetricFaketcp && (fwdHealthy !== undefined || revHealthy !== undefined)
      ? (() => {
          const f = fwdHealthy ?? 0;
          const r = revHealthy ?? 0;
          if (f > 0 && r > 0) return `(${f}→ ${r}←)`;
          if (r > 0) return `(${r}←)`;
          if (f > 0 && connectMode !== "forward") return `(${f}→)`;
          return null;
        })()
      : null;
  const onReserveDirection =
    symmetricFaketcp &&
    connectMode === "auto" &&
    telemetry?.activeDirection != null &&
    telemetry.activeDirection !== "none" &&
    telemetry.activeDirection !== "mixed" &&
    telemetry.activeDirection !== cfg.autoPreferredDirection;
  const poolHealth =
    telemetry?.mode === "pool" && telemetry.targetStreams !== undefined
      ? `${telemetry.healthyStreams ?? 0}/${telemetry.targetStreams}`
      : !symmetricFaketcp
        ? "raw"
        : cfg.poolSize > 0
          ? `×${cfg.poolSize}`
          : "direct";
  const rtt =
    telemetry?.poolRttMs != null ? `${Math.round(telemetry.poolRttMs)} ms` : null;
  const outdated = isWytunnelVersionOutdated(telemetry?.version, latestWytunnelVersion);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
        <Zap className="size-3 text-primary" />
        WyTunnel
        {wireTag ? ` ${wireTag}` : ""}
        {transportPort && symmetricFaketcp ? ` :${transportPort}` : ""}
        {modeShort ? ` · ${modeShort}` : ""}
        {" · "}
        {poolHealth}
        {dirCounts ? ` ${dirCounts}` : ""}
        {rtt ? ` · ${rtt}` : ""}
      </Badge>
      {onWireFallback ? (
        <Badge
          variant="warning"
          className="font-mono text-[10px]"
          title={
            wireConfigSummary
              ? `${t("bridge.wytunnel.fallbackActiveHint")} (${wireConfigSummary})`
              : t("bridge.wytunnel.fallbackActiveHint")
          }
        >
          {t("bridge.wytunnel.fallbackActiveBadge")}
          {wireConfigSummary ? ` (${wireConfigSummary})` : ""}
        </Badge>
      ) : null}
      {onReserveDirection ? (
        <Badge
          variant="warning"
          className="font-mono text-[10px]"
          title={t("bridge.wytunnel.reserveDirectionHint")}
        >
          {t("bridge.wytunnel.reserveDirectionBadge")}
        </Badge>
      ) : null}
      {outdated && telemetry?.version && latestWytunnelVersion ? (
        <Badge
          variant="warning"
          className="font-mono text-[10px]"
          title={t("bridge.wytunnel.upgradeHint", { target: latestWytunnelVersion })}
        >
          v{telemetry.version} → v{latestWytunnelVersion}
        </Badge>
      ) : null}
      {telemetry?.rotationsTotal ? (
        <span
          className="text-[11px] text-muted-foreground tabular"
          title={t("bridge.wytunnel.rotations")}
        >
          rot {telemetry.rotationsTotal}
        </span>
      ) : null}
      {telemetry?.failoversTotal ? (
        <span
          className="text-[11px] text-warning tabular"
          title={t("bridge.wytunnel.failovers")}
        >
          fo {telemetry.failoversTotal}
        </span>
      ) : null}
      {telemetry?.failbacksTotal ? (
        <span
          className="text-[11px] text-muted-foreground tabular"
          title={t("bridge.wytunnel.failbacks")}
        >
          fb {telemetry.failbacksTotal}
        </span>
      ) : null}
      {telemetry?.transportFailoversTotal ? (
        <span
          className="text-[11px] text-warning tabular"
          title={t("bridge.wytunnel.transportFailovers")}
        >
          tfo {telemetry.transportFailoversTotal}
        </span>
      ) : null}
      {telemetry?.transportFailbacksTotal ? (
        <span
          className="text-[11px] text-muted-foreground tabular"
          title={t("bridge.wytunnel.transportFailbacks")}
        >
          tfb {telemetry.transportFailbacksTotal}
        </span>
      ) : null}
    </span>
  );
}

const TLS_HEADER_PRESET_BASE64 = "FgMBAAUAAAAAAQ==";

/**
 * Modal editor for switching a bridge route between FRP (TCP) and WyTunnel
 * (FakeTCP multi-tunnel pool with auto-rotation) and tuning all parameters.
 */
export function BridgeTransportDialog({
  route,
  onClose,
  onDone,
  request,
}: {
  route: EditableRouteTransportTarget | null;
  onClose: () => void;
  onDone: () => Promise<void>;
  request: Requester;
}) {
  const { t } = useT();
  const initialWpCfg = normalizeWypieTransportConfig(route?.wypieConfig);
  const initialSections = getWypieSectionDefaults(initialWpCfg);
  const [transport, setTransport] = React.useState<BridgeRouteTransport>(
    route?.transport ?? "wytunnel",
  );
  const [transportPort, setTransportPort] = React.useState(
    route?.transportPort ? String(route.transportPort) : "",
  );
  const [connectMode, setConnectMode] = React.useState<WytunnelConnectMode>("forward");
  const [autoPreferredDirection, setAutoPreferredDirection] =
    React.useState<WytunnelAutoDirection>("forward");
  const [autoFailoverDelaySec, setAutoFailoverDelaySec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  );
  const [autoFailback, setAutoFailback] = React.useState(true);
  const [autoFailbackProbeSec, setAutoFailbackProbeSec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  );
  const [reverseTransportPort, setReverseTransportPort] = React.useState("");
  const [poolSize, setPoolSize] = React.useState(BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE);
  const [rotateIntervalSec, setRotateIntervalSec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_ROTATE_INTERVAL_SEC,
  );
  const [rotateDrainSec, setRotateDrainSec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_ROTATE_DRAIN_SEC,
  );
  const [keepaliveSec, setKeepaliveSec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_KEEPALIVE_SEC,
  );
  const [fecPreset, setFecPreset] = React.useState<string>("off");
  const [handshakeMode, setHandshakeMode] =
    React.useState<WytunnelHandshakeMode>("none");
  const [handshakeSni, setHandshakeSni] = React.useState("");
  const [handshakePath, setHandshakePath] = React.useState("");
  const [handshakePacketData, setHandshakePacketData] = React.useState("");
  const [ebpfEnabled, setEbpfEnabled] = React.useState(true);
  const [nodeTargetIp, setNodeTargetIp] = React.useState(
    route?.transport === "wypie" ? (initialWpCfg.nodeTargetIp ?? "") : "",
  );
  const [txTransport, setTxTransport] = React.useState<WytunnelWireTransport>("faketcp");
  const [rxTransport, setRxTransport] = React.useState<WytunnelWireTransport>("faketcp");
  const [fallbackTxTransports, setFallbackTxTransports] = React.useState<WytunnelWireTransport[]>(
    [],
  );
  const [fallbackRxTransports, setFallbackRxTransports] = React.useState<WytunnelWireTransport[]>(
    [],
  );
  const [fallbackDelaySec, setFallbackDelaySec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_DELAY_SEC,
  );
  const [fallbackFailback, setFallbackFailback] = React.useState(true);
  const [fallbackProbeSec, setFallbackProbeSec] = React.useState(
    BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_PROBE_SEC,
  );
  const [cipher, setCipher] = React.useState<WytunnelCipher>("chacha20poly1305");
  const [wpForm, setWpForm] = React.useState<WypieFormState>(() =>
    wypieFormStateFromConfig(route?.wypieConfig ?? DEFAULT_WYPIE_TRANSPORT_CONFIG),
  );
  const [openWpCore, setOpenWpCore] = React.useState(true);
  const [openWpNon443, setOpenWpNon443] = React.useState(initialSections.non443);
  const [openWpOverlay, setOpenWpOverlay] = React.useState(initialSections.overlay);
  const [openWpStealth, setOpenWpStealth] = React.useState(initialSections.stealth);
  const [busyMode, setBusyMode] = React.useState<"save" | "apply" | null>(null);
  const [applyResult, setApplyResult] = React.useState<ApplyBridgeRouteTransportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const patchWp = <K extends keyof WypieFormState>(key: K, value: WypieFormState[K]) => {
    setWpForm((prev) => ({ ...prev, [key]: value }));
  };
  const setWpConnectMode = (nextMode: WypieConnectMode) => patchWp("connectMode", nextMode);

  React.useEffect(() => {
    if (!route) return;
    const cfg = normalizeWytunnelTransportConfig(route.transportConfig);
    setTransport(route.transport ?? "frp_tcp");
    setTransportPort(route.transportPort ? String(route.transportPort) : "");
    setConnectMode(cfg.connectMode);
    setAutoPreferredDirection(cfg.autoPreferredDirection);
    setAutoFailoverDelaySec(cfg.autoFailoverDelaySec);
    setAutoFailback(cfg.autoFailback);
    setAutoFailbackProbeSec(cfg.autoFailbackProbeSec);
    setReverseTransportPort(cfg.reverseTransportPort ? String(cfg.reverseTransportPort) : "");
    setPoolSize(cfg.poolSize);
    setRotateIntervalSec(cfg.poolRotateIntervalSec);
    setRotateDrainSec(cfg.poolRotateDrainSec);
    setKeepaliveSec(cfg.keepaliveSec);
    setFecPreset(cfg.fec ? `${cfg.fec.k}:${cfg.fec.m}` : "off");
    setHandshakeMode(cfg.handshakeMode);
    setHandshakeSni(cfg.handshakeSni ?? "");
    setHandshakePath(cfg.handshakePath ?? "");
    setHandshakePacketData(cfg.handshakePacketData ?? "");
    setEbpfEnabled(cfg.ebpfEnabled);
    setNodeTargetIp(cfg.nodeTargetIp ?? "");
    setTxTransport(cfg.txTransport);
    setRxTransport(cfg.rxTransport);
    setFallbackTxTransports(cfg.fallbackTxTransports);
    setFallbackRxTransports(cfg.fallbackRxTransports);
    setFallbackDelaySec(cfg.fallbackDelaySec);
    setFallbackFailback(cfg.fallbackFailback);
    setFallbackProbeSec(cfg.fallbackProbeSec);
    setCipher(cfg.cipher);
    const wpCfg = normalizeWypieTransportConfig(route.wypieConfig);
    setWpForm(wypieFormStateFromConfig(wpCfg));
    const sections = getWypieSectionDefaults(wpCfg);
    setOpenWpCore(true);
    setOpenWpNon443(sections.non443);
    setOpenWpOverlay(sections.overlay);
    setOpenWpStealth(sections.stealth);
    if (route.transport === "wypie" && wpCfg.nodeTargetIp) {
      setNodeTargetIp(wpCfg.nodeTargetIp);
    }
    setApplyResult(null);
    setError(null);
  }, [route]);

  const busy = busyMode !== null;
  const wireCfgView = {
    txTransport,
    rxTransport,
    fallbackTxTransports,
    fallbackRxTransports,
    connectMode,
  };
  const symmetricFaketcp = isSymmetricFaketcpConfig(wireCfgView);
  const requiresRaw = wytunnelConfigRequiresRawTransports(wireCfgView);
  const hasFallbacks = fallbackTxTransports.length > 0 || fallbackRxTransports.length > 0;
  const needsReversePort = wytunnelConfigNeedsReversePort(wireCfgView);

  const toggleFallback = (
    kind: WytunnelWireTransport,
    current: WytunnelWireTransport[],
    setter: React.Dispatch<React.SetStateAction<WytunnelWireTransport[]>>,
  ) => {
    setter(current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]);
  };

  const activeL35ProtoSet = React.useMemo(
    () =>
      new Set(
        wpForm.l35Protos
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      ),
    [wpForm.l35Protos],
  );

  const save = async (andApply: boolean) => {
    if (!route) return;
    if (transport === "wytunnel" && keepaliveSec !== 0 && (keepaliveSec < 5 || keepaliveSec > 300)) {
      setError(t("bridge.wytunnel.keepaliveInvalid"));
      return;
    }
    if (transport === "wytunnel" && handshakeMode === "custom" && handshakePacketData.trim() === "") {
      setError(t("bridge.wytunnel.handshakeCustomRequired"));
      return;
    }
    const parsedPort = transportPort.trim() === "" ? null : Number(transportPort);
    const trimmedTargetIp = nodeTargetIp.trim();
    if (transport === "wypie") {
      const precheck = validateAndBuildWypieConfig(wpForm, trimmedTargetIp, t);
      if (!precheck.ok) {
        setError(precheck.error);
        return;
      }
    }
    setBusyMode(andApply ? "apply" : "save");
    setError(null);
    setApplyResult(null);
    let saved = false;
    try {
      const fec =
        fecPreset === "off"
          ? null
          : (() => {
              const [k, m] = fecPreset.split(":").map(Number);
              return k && m ? { k, m } : null;
            })();
      const parsedReversePort =
        reverseTransportPort.trim() === "" ? null : Number(reverseTransportPort);
      const effectivePoolSize = symmetricFaketcp
        ? hasFallbacks && poolSize === 0
          ? BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE
          : normalizePoolSizeForConnectMode(connectMode, poolSize)
        : poolSize;
      if (transport === "wypie") {
        const res = await submitWypieTransportUpdate(
          request,
          route.id,
          parsedPort,
          wpForm,
          trimmedTargetIp,
          t,
        );
        if (!res.ok) {
          setError(res.error);
          return;
        }
      } else {
        await updateRouteTransport(request, route.id, {
          transport,
          ...(transport === "wytunnel"
            ? {
                transportPort: parsedPort,
                transportConfig: {
                  connectMode,
                  autoPreferredDirection,
                  autoFailoverDelaySec,
                  autoFailback,
                  autoFailbackProbeSec,
                  reverseTransportPort: needsReversePort ? parsedReversePort : null,
                  poolSize: effectivePoolSize,
                  poolRotateIntervalSec: rotateIntervalSec,
                  poolRotateDrainSec: rotateDrainSec,
                  keepaliveSec,
                  fec,
                  handshakeMode,
                  handshakeSni:
                    handshakeMode === "tls_client_hello" || handshakeMode === "http_ws_upgrade"
                      ? handshakeSni.trim() || null
                      : null,
                  handshakePath:
                    handshakeMode === "http_ws_upgrade" ? handshakePath.trim() || null : null,
                  handshakePacketData:
                    handshakeMode === "custom" ? handshakePacketData.trim() || null : null,
                  ebpfEnabled,
                  nodeTargetIp: trimmedTargetIp || null,
                  txTransport,
                  rxTransport,
                  fallbackTxTransports,
                  fallbackRxTransports,
                  fallbackDelaySec,
                  fallbackFailback,
                  fallbackProbeSec,
                  cipher,
                },
              }
            : { transportPort: null }),
        });
      }
      saved = true;
      if (!andApply) {
        toast.success(t("bridge.transport.saved"));
        onClose();
        await onDone();
        return;
      }
      const res = await applyRouteTransport(request, route.id, {
        mode: "apply",
        ...((transport === "wytunnel" || transport === "wypie") && trimmedTargetIp
          ? { nodeTargetIp: trimmedTargetIp }
          : {}),
      });
      setApplyResult(res);
      await onDone();
      if (res.ok) {
        toast.success(
          t("bridge.transport.applied", {
            transport: t(`bridge.transport.${res.transport}`),
            ip: res.nodeTargetIp,
          }),
        );
        if (res.connected === false) toast.warning(t("bridge.transport.notConnected"));
        onClose();
      } else {
        setError(
          res.rolledBack
            ? `${t("bridge.transport.applyFailed")}: ${t("bridge.transport.rolledBack")}`
            : t("bridge.transport.applyFailed"),
        );
      }
    } catch (cause) {
      const { message } = describeBridgeError(cause, t);
      if (saved && andApply) {
        // The new settings are stored although the hosts still run the old ones.
        setError(`${t("bridge.transport.savedNotApplied")}: ${message}`);
        await onDone();
      } else {
        setError(message);
      }
    } finally {
      setBusyMode(null);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    await save(true);
  };

  return (
    <Dialog open={Boolean(route)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" />
            {t("bridge.transport.title")}
            {route?.label ? (
              <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                · {route.label}
              </span>
            ) : null}
          </DialogTitle>
          <DialogDescription>{t("bridge.transport.desc")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                if (transport === "wytunnel") setTransportPort("");
                setTransport("wypie");
              }}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors",
                transport === "wypie"
                  ? "border-primary bg-primary/[0.06] ring-1 ring-primary/40"
                  : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Zap className="size-3.5 text-primary" />
                {t("bridge.transport.wypie")}
              </span>
              <p className="text-xs text-muted-foreground">
                {t("bridge.transport.wypieDesc")}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                if (transport === "wypie") setTransportPort("");
                setTransport("wytunnel");
              }}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors",
                transport === "wytunnel"
                  ? "border-primary bg-primary/[0.06] ring-1 ring-primary/40"
                  : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Zap className="size-3.5 text-primary" />
                  {t("bridge.transport.wytunnel")}
                </span>
                <Badge variant="success" className="text-[10px]">
                  {t("wizard.recommended")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("bridge.transport.wytunnelDesc")}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setTransport("frp_tcp")}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors",
                transport === "frp_tcp"
                  ? "border-primary bg-primary/[0.06] ring-1 ring-primary/40"
                  : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <span className="text-sm font-medium">{t("bridge.transport.frp_tcp")}</span>
              <p className="text-xs text-muted-foreground">
                {t("bridge.transport.frpDesc")}
              </p>
            </button>
          </div>

          {transport === "wypie" ? (
            <div className="space-y-3 rounded-lg border bg-well p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="text-[11px]">
                  {t("bridge.wypie.datagramAlwaysOn")}
                </Badge>
                <Badge variant="outline" className="font-mono text-[10px]">
                  Private Release
                </Badge>
              </div>

              <details
                open={openWpCore}
                className="rounded-md border bg-card px-2.5 py-2"
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setOpenWpCore((prev) => !prev);
                  }}
                  className="cursor-pointer select-none text-xs font-medium"
                >
                  {t("bridge.wypie.section.core")}
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.enableEsp")}</span>
                      <Switch
                        checked={wpForm.enableEsp}
                        onCheckedChange={(v) => patchWp("enableEsp", v)}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.enableTcp2")}</span>
                      <Switch
                        checked={wpForm.enableTcp2}
                        onCheckedChange={(v) => patchWp("enableTcp2", v)}
                      />
                    </label>
                  </div>
                  {wpForm.enableTcp2 ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="wp-tcp2-start" className="text-xs">
                          {t("bridge.wypie.tcp2PortStart")}
                        </Label>
                        <Input
                          id="wp-tcp2-start"
                          type="number"
                          min={1}
                          max={65500}
                          className="h-8 text-xs"
                          value={wpForm.tcp2PortStart}
                          onChange={(e) => patchWp("tcp2PortStart", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-tcp2-end" className="text-xs">
                          {t("bridge.wypie.tcp2PortEnd")}
                        </Label>
                        <Input
                          id="wp-tcp2-end"
                          type="number"
                          min={1}
                          max={65535}
                          className="h-8 text-xs"
                          value={wpForm.tcp2PortEnd}
                          onChange={(e) => patchWp("tcp2PortEnd", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-tcp2-mode" className="text-xs">
                          {t("bridge.wypie.tcp2Mode")}
                        </Label>
                        <Select
                          value={wpForm.tcp2Mode}
                          onValueChange={(v) => patchWp("tcp2Mode", v as WypieTcp2Mode)}
                        >
                          <SelectTrigger id="wp-tcp2-mode" className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {WYPIE_TCP2_MODES.map((mode) => (
                              <SelectItem key={mode} value={mode}>
                                {t(`bridge.wypie.tcp2Mode.${mode}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  ) : null}

                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.enableSynapse")}</span>
                      <Switch
                        checked={wpForm.enableSynapse}
                        onCheckedChange={(v) => patchWp("enableSynapse", v)}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.enableStunMorph")}</span>
                      <Switch
                        checked={wpForm.enableStunMorph}
                        onCheckedChange={(v) => patchWp("enableStunMorph", v)}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.enableIcmpReply")}</span>
                      <Switch
                        checked={wpForm.enableIcmpReply}
                        onCheckedChange={(v) => patchWp("enableIcmpReply", v)}
                      />
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="wp-citadel" className="text-xs">
                        {t("bridge.wypie.citadelSlots")}
                      </Label>
                      <Input
                        id="wp-citadel"
                        type="number"
                        min={1}
                        max={8}
                        className="h-8 text-xs"
                        value={wpForm.citadelSlots}
                        onChange={(e) => patchWp("citadelSlots", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-workhorse" className="text-xs">
                        {t("bridge.wypie.workhorseSlots")}
                      </Label>
                      <Input
                        id="wp-workhorse"
                        type="number"
                        min={1}
                        max={24}
                        className="h-8 text-xs"
                        value={wpForm.workhorseSlots}
                        onChange={(e) => patchWp("workhorseSlots", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-ratchet" className="text-xs">
                        {t("bridge.wypie.ratchetInterval")}
                      </Label>
                      <Input
                        id="wp-ratchet"
                        type="number"
                        min={0}
                        max={86400}
                        className="h-8 text-xs"
                        value={wpForm.ratchetIntervalSecs}
                        onChange={(e) => patchWp("ratchetIntervalSecs", e.target.value)}
                      />
                    </div>
                  </div>
                  <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                    <span>{t("bridge.wypie.enableCanary")}</span>
                    <Switch
                      checked={wpForm.enableCanary}
                      onCheckedChange={(v) => patchWp("enableCanary", v)}
                    />
                  </label>

                  <div className="space-y-2">
                    <Label className="text-xs">{t("bridge.wypie.connectMode")}</Label>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(["forward", "reverse", "auto"] as const).map((modeOption) => (
                        <button
                          key={modeOption}
                          type="button"
                          onClick={() => setWpConnectMode(modeOption)}
                          className={cn(
                            "flex flex-col gap-0.5 rounded-md border p-2 text-left transition-colors",
                            wpForm.connectMode === modeOption
                              ? "border-primary bg-primary/[0.08] ring-1 ring-primary/40"
                              : "border-border bg-card hover:bg-accent/40",
                          )}
                        >
                          <span className="text-xs font-medium">
                            {t(`bridge.wytunnel.mode.${modeOption}`)}
                          </span>
                          <span className="text-[11px] leading-snug text-muted-foreground">
                            {modeOption === "auto"
                              ? t("bridge.wypie.mode.autoDesc")
                              : t(`bridge.wytunnel.mode.${modeOption}Desc`)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {wpForm.connectMode === "auto" ? (
                    <div className="space-y-3 rounded-md border bg-well/60 p-2.5">
                      <div className="space-y-1.5">
                        <Label className="text-xs">{t("bridge.wytunnel.autoPreferred")}</Label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(["forward", "reverse"] as const).map((dir) => (
                            <button
                              key={dir}
                              type="button"
                              onClick={() => patchWp("autoPreferredDirection", dir)}
                              className={cn(
                                "rounded border px-2 py-1 text-xs transition-colors",
                                wpForm.autoPreferredDirection === dir
                                  ? "border-primary bg-primary/10 font-medium text-primary"
                                  : "border-border bg-card text-muted-foreground hover:bg-accent",
                              )}
                            >
                              {t(
                                dir === "forward"
                                  ? "bridge.wytunnel.autoPreferredForward"
                                  : "bridge.wytunnel.autoPreferredReverse",
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="wp-failover-delay" className="text-xs">
                            {t("bridge.wytunnel.autoFailoverDelay")}
                          </Label>
                          <Input
                            id="wp-failover-delay"
                            type="number"
                            min={5}
                            max={300}
                            className="h-8 text-xs"
                            value={wpForm.autoFailoverDelaySec}
                            onChange={(e) =>
                              patchWp(
                                "autoFailoverDelaySec",
                                Math.max(5, Math.min(300, Number(e.target.value) || 15)),
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="wp-failback-probe" className="text-xs">
                            {t("bridge.wytunnel.autoFailbackProbe")}
                          </Label>
                          <Input
                            id="wp-failback-probe"
                            type="number"
                            min={30}
                            max={3600}
                            className="h-8 text-xs"
                            value={wpForm.autoFailbackProbeSec}
                            onChange={(e) =>
                              patchWp(
                                "autoFailbackProbeSec",
                                Math.max(30, Math.min(3600, Number(e.target.value) || 120)),
                              )
                            }
                          />
                        </div>
                      </div>
                      <label className="flex items-start justify-between gap-2 text-xs">
                        <span className="space-y-0.5">
                          <span className="block font-medium">
                            {t("bridge.wytunnel.autoFailback")}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {t("bridge.wypie.autoFailbackHint")}
                          </span>
                        </span>
                        <Switch
                          checked={wpForm.autoFailback}
                          onCheckedChange={(v) => patchWp("autoFailback", v)}
                        />
                      </label>
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="wp-port" className="text-xs">
                        {t("bridge.wytunnel.transportPort")}
                      </Label>
                      <Input
                        id="wp-port"
                        type="number"
                        min={1}
                        max={65535}
                        placeholder={t("bridge.portAuto")}
                        className="h-8 text-xs"
                        value={transportPort}
                        onChange={(e) => setTransportPort(e.target.value)}
                      />
                    </div>
                    {wpForm.connectMode !== "forward" ? (
                      <div className="space-y-1">
                        <Label htmlFor="wp-reverse-port" className="text-xs">
                          {t("bridge.wypie.reversePort")}
                        </Label>
                        <Input
                          id="wp-reverse-port"
                          type="number"
                          min={1}
                          max={65535}
                          placeholder={t("bridge.wypie.reversePortAuto")}
                          className="h-8 text-xs"
                          value={wpForm.reverseTransportPort}
                          onChange={(e) => patchWp("reverseTransportPort", e.target.value)}
                        />
                      </div>
                    ) : null}
                    <div className="space-y-1">
                      <Label htmlFor="wp-node-ip" className="text-xs">
                        {t("bridge.wytunnel.nodeTargetIp")}
                      </Label>
                      <Input
                        id="wp-node-ip"
                        className="h-8 font-mono text-xs"
                        placeholder={t("bridge.wytunnel.nodeTargetIpPlaceholder")}
                        value={nodeTargetIp}
                        onChange={(e) => setNodeTargetIp(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </details>

              <details
                open={openWpNon443}
                className="rounded-md border bg-card px-2.5 py-2"
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setOpenWpNon443((prev) => !prev);
                  }}
                  className="cursor-pointer select-none text-xs font-medium"
                >
                  {t("bridge.wypie.section.non443")}
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="wp-carrier-listener-side" className="text-xs">
                      {t("bridge.wypie.carrierListenerSide")}
                    </Label>
                    <Select
                      value={wpForm.carrierListenerSide}
                      onValueChange={(v) =>
                        patchWp("carrierListenerSide", v as WypieCarrierListenerSide)
                      }
                    >
                      <SelectTrigger id="wp-carrier-listener-side" className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WYPIE_CARRIER_LISTENER_SIDES.map((side) => (
                          <SelectItem key={side} value={side}>
                            {t(`bridge.wypie.carrierListenerSide.${side}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="wp-l35-protos" className="text-xs">
                      {t("bridge.wypie.l35Protos")}
                    </Label>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        {t("bridge.wypie.l35QuickChips")}
                      </span>
                      {PROVEN_V21_L35_PROTOS.map((proto) => {
                        const active = activeL35ProtoSet.has(proto);
                        return (
                          <button
                            key={proto}
                            type="button"
                            onClick={() =>
                              patchWp("l35Protos", toggleWypieL35Proto(wpForm.l35Protos, proto))
                            }
                            className={cn(
                              "rounded border px-2 py-0.5 font-mono text-[11px] transition-colors",
                              active
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border bg-card text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {active ? "✓ " : "+ "}
                            {proto}
                          </button>
                        );
                      })}
                    </div>
                    <Input
                      id="wp-l35-protos"
                      className="h-8 font-mono text-xs"
                      placeholder={WYPIE_L35_PROTOS.join(",")}
                      value={wpForm.l35Protos}
                      onChange={(e) => patchWp("l35Protos", e.target.value)}
                    />
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="wp-alt-tls-listen" className="text-xs">
                        {t("bridge.wypie.altTlsListen")}
                      </Label>
                      <Input
                        id="wp-alt-tls-listen"
                        className="h-8 font-mono text-xs"
                        placeholder="0.0.0.0:8443"
                        value={wpForm.altTlsListen}
                        onChange={(e) => patchWp("altTlsListen", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-alt-tls-remote" className="text-xs">
                        {t("bridge.wypie.altTlsRemote")}
                      </Label>
                      <Input
                        id="wp-alt-tls-remote"
                        className="h-8 font-mono text-xs"
                        placeholder="203.0.113.2:8443"
                        value={wpForm.altTlsRemote}
                        onChange={(e) => patchWp("altTlsRemote", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-srtp-bind" className="text-xs">
                        {t("bridge.wypie.srtpBind")}
                      </Label>
                      <Input
                        id="wp-srtp-bind"
                        className="h-8 font-mono text-xs"
                        placeholder="0.0.0.0:5004"
                        value={wpForm.srtpBind}
                        onChange={(e) => patchWp("srtpBind", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-srtp-remote" className="text-xs">
                        {t("bridge.wypie.srtpRemote")}
                      </Label>
                      <Input
                        id="wp-srtp-remote"
                        className="h-8 font-mono text-xs"
                        placeholder="203.0.113.2:5004"
                        value={wpForm.srtpRemote}
                        onChange={(e) => patchWp("srtpRemote", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-ssh-listen" className="text-xs">
                        {t("bridge.wypie.sshListen")}
                      </Label>
                      <Input
                        id="wp-ssh-listen"
                        className="h-8 font-mono text-xs"
                        placeholder="0.0.0.0:2222"
                        value={wpForm.sshListen}
                        onChange={(e) => patchWp("sshListen", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-ssh-remote" className="text-xs">
                        {t("bridge.wypie.sshRemote")}
                      </Label>
                      <Input
                        id="wp-ssh-remote"
                        className="h-8 font-mono text-xs"
                        placeholder="203.0.113.2:2222"
                        value={wpForm.sshRemote}
                        onChange={(e) => patchWp("sshRemote", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="wp-ssh-decoy" className="text-xs">
                        {t("bridge.wypie.sshDecoy")}
                      </Label>
                      <Input
                        id="wp-ssh-decoy"
                        className="h-8 font-mono text-xs"
                        placeholder="127.0.0.1:22"
                        value={wpForm.sshDecoy}
                        onChange={(e) => patchWp("sshDecoy", e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid gap-2 border-t pt-2.5 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="wp-tls-listen" className="text-xs">
                        {t("bridge.wypie.tlsListen")}
                      </Label>
                      <Input
                        id="wp-tls-listen"
                        className="h-8 font-mono text-xs"
                        placeholder="0.0.0.0:443"
                        value={wpForm.tlsListen}
                        onChange={(e) => patchWp("tlsListen", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-tls-remote" className="text-xs">
                        {t("bridge.wypie.tlsRemote")}
                      </Label>
                      <Input
                        id="wp-tls-remote"
                        className="h-8 font-mono text-xs"
                        placeholder="203.0.113.2:443"
                        value={wpForm.tlsRemote}
                        onChange={(e) => patchWp("tlsRemote", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-tls-decoy" className="text-xs">
                        {t("bridge.wypie.tlsDecoy")}
                      </Label>
                      <Input
                        id="wp-tls-decoy"
                        className="h-8 font-mono text-xs"
                        placeholder="127.0.0.1:8443"
                        value={wpForm.tlsDecoy}
                        onChange={(e) => patchWp("tlsDecoy", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-tls-sni" className="text-xs">
                        {t("bridge.wypie.tlsSni")}
                      </Label>
                      <Input
                        id="wp-tls-sni"
                        className="h-8 font-mono text-xs"
                        placeholder="cdn.example.com"
                        value={wpForm.tlsSni}
                        onChange={(e) => patchWp("tlsSni", e.target.value)}
                      />
                    </div>
                    <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                      <span>{t("bridge.wypie.tlsPqClientHello")}</span>
                      <Switch
                        checked={wpForm.tlsPqClientHello}
                        onCheckedChange={(v) => patchWp("tlsPqClientHello", v)}
                      />
                    </label>
                    <div className="space-y-1">
                      <Label htmlFor="wp-tls-quantum" className="text-xs">
                        {t("bridge.wypie.tlsStreamQuantumBytes")}
                      </Label>
                      <Input
                        id="wp-tls-quantum"
                        type="number"
                        min={0}
                        max={134217728}
                        className="h-8 font-mono text-xs"
                        placeholder="0"
                        value={wpForm.tlsStreamQuantumBytes}
                        onChange={(e) => patchWp("tlsStreamQuantumBytes", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-quic-bind" className="text-xs">
                        {t("bridge.wypie.quicBind")}
                      </Label>
                      <Input
                        id="wp-quic-bind"
                        className="h-8 font-mono text-xs"
                        placeholder="0.0.0.0:443"
                        value={wpForm.quicBind}
                        onChange={(e) => patchWp("quicBind", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-quic-remote" className="text-xs">
                        {t("bridge.wypie.quicRemote")}
                      </Label>
                      <Input
                        id="wp-quic-remote"
                        className="h-8 font-mono text-xs"
                        placeholder="203.0.113.2:443"
                        value={wpForm.quicRemote}
                        onChange={(e) => patchWp("quicRemote", e.target.value)}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="wp-quic-decoy" className="text-xs">
                        {t("bridge.wypie.quicDecoy")}
                      </Label>
                      <Input
                        id="wp-quic-decoy"
                        className="h-8 font-mono text-xs"
                        placeholder="127.0.0.1:8443"
                        value={wpForm.quicDecoy}
                        onChange={(e) => patchWp("quicDecoy", e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </details>

              <details
                open={openWpOverlay}
                className="rounded-md border bg-card px-2.5 py-2"
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setOpenWpOverlay((prev) => !prev);
                  }}
                  className="cursor-pointer select-none text-xs font-medium"
                >
                  {t("bridge.wypie.section.overlay")}
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      {t("bridge.wypie.cdnWsHeading")}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="wp-cdn-ws-listen" className="text-xs">
                          {t("bridge.wypie.cdnWsListen")}
                        </Label>
                        <Input
                          id="wp-cdn-ws-listen"
                          className="h-8 font-mono text-xs"
                          placeholder="0.0.0.0:8080"
                          value={wpForm.cdnWsListen}
                          onChange={(e) => patchWp("cdnWsListen", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-cdn-ws-remote" className="text-xs">
                          {t("bridge.wypie.cdnWsRemote")}
                        </Label>
                        <Input
                          id="wp-cdn-ws-remote"
                          className="h-8 font-mono text-xs"
                          placeholder="203.0.113.2:8080"
                          value={wpForm.cdnWsRemote}
                          onChange={(e) => patchWp("cdnWsRemote", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-cdn-ws-host" className="text-xs">
                          {t("bridge.wypie.cdnWsHost")}
                        </Label>
                        <Input
                          id="wp-cdn-ws-host"
                          className="h-8 font-mono text-xs"
                          placeholder="edge.example.com"
                          value={wpForm.cdnWsHost}
                          onChange={(e) => patchWp("cdnWsHost", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-cdn-ws-path" className="text-xs">
                          {t("bridge.wypie.cdnWsPath")}
                        </Label>
                        <Input
                          id="wp-cdn-ws-path"
                          className="h-8 font-mono text-xs"
                          placeholder="/ws"
                          value={wpForm.cdnWsPath}
                          onChange={(e) => patchWp("cdnWsPath", e.target.value)}
                        />
                      </div>
                      <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs sm:col-span-2">
                        <span>{t("bridge.wypie.cdnWsTls")}</span>
                        <Switch
                          checked={wpForm.cdnWsTls}
                          onCheckedChange={(v) => patchWp("cdnWsTls", v)}
                        />
                      </label>
                      <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="wp-cdn-ws-spki" className="text-xs">
                          {t("bridge.wypie.cdnWsSpkiPin")}
                        </Label>
                        <Input
                          id="wp-cdn-ws-spki"
                          className="h-8 font-mono text-xs"
                          placeholder="64-hex or base64 SHA-256"
                          value={wpForm.cdnWsSpkiPin}
                          onChange={(e) => patchWp("cdnWsSpkiPin", e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 border-t pt-2.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      {t("bridge.wypie.turnHeading")}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="wp-turn-bind" className="text-xs">
                          {t("bridge.wypie.turnBind")}
                        </Label>
                        <Input
                          id="wp-turn-bind"
                          className="h-8 font-mono text-xs"
                          placeholder="0.0.0.0:3478"
                          value={wpForm.turnBind}
                          onChange={(e) => patchWp("turnBind", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-turn-relay" className="text-xs">
                          {t("bridge.wypie.turnRelay")}
                        </Label>
                        <Input
                          id="wp-turn-relay"
                          className="h-8 font-mono text-xs"
                          placeholder="203.0.113.2:3478"
                          value={wpForm.turnRelay}
                          onChange={(e) => patchWp("turnRelay", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-turn-channel" className="text-xs">
                          {t("bridge.wypie.turnChannel")}
                        </Label>
                        <Input
                          id="wp-turn-channel"
                          type="number"
                          min={16384}
                          max={32767}
                          className="h-8 font-mono text-xs"
                          value={wpForm.turnChannel}
                          onChange={(e) => patchWp("turnChannel", e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 border-t pt-2.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      {t("bridge.wypie.ipv6AnyipHeading")}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="wp-bridge-anyip-prefix" className="text-xs">
                          {t("bridge.wypie.bridgeIpv6AnyipPrefix")}
                        </Label>
                        <Input
                          id="wp-bridge-anyip-prefix"
                          className="h-8 font-mono text-xs"
                          placeholder="2001:db8:1::/64"
                          value={wpForm.bridgeIpv6AnyipPrefix}
                          onChange={(e) => patchWp("bridgeIpv6AnyipPrefix", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-node-anyip-prefix" className="text-xs">
                          {t("bridge.wypie.nodeIpv6AnyipPrefix")}
                        </Label>
                        <Input
                          id="wp-node-anyip-prefix"
                          className="h-8 font-mono text-xs"
                          placeholder="2001:db8:2::/64"
                          value={wpForm.nodeIpv6AnyipPrefix}
                          onChange={(e) => patchWp("nodeIpv6AnyipPrefix", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-bridge-anyip-addr" className="text-xs">
                          {t("bridge.wypie.bridgeIpv6AnyipAddr")}
                        </Label>
                        <Input
                          id="wp-bridge-anyip-addr"
                          className="h-8 font-mono text-xs"
                          placeholder="2001:db8:1::1"
                          value={wpForm.bridgeIpv6AnyipAddr}
                          onChange={(e) => patchWp("bridgeIpv6AnyipAddr", e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-node-anyip-addr" className="text-xs">
                          {t("bridge.wypie.nodeIpv6AnyipAddr")}
                        </Label>
                        <Input
                          id="wp-node-anyip-addr"
                          className="h-8 font-mono text-xs"
                          placeholder="2001:db8:2::1"
                          value={wpForm.nodeIpv6AnyipAddr}
                          onChange={(e) => patchWp("nodeIpv6AnyipAddr", e.target.value)}
                        />
                      </div>
                      <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs sm:col-span-2">
                        <span>{t("bridge.wypie.ipv6AnyipZeroHeader")}</span>
                        <Switch
                          checked={wpForm.ipv6AnyipZeroHeader}
                          onCheckedChange={(v) => patchWp("ipv6AnyipZeroHeader", v)}
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs sm:col-span-2">
                        <span>{t("bridge.wypie.chiralBipartiteAf")}</span>
                        <Switch
                          checked={wpForm.chiralBipartiteAf}
                          onCheckedChange={(v) => patchWp("chiralBipartiteAf", v)}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </details>

              <details
                open={openWpStealth}
                className="rounded-md border bg-card px-2.5 py-2"
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setOpenWpStealth((prev) => !prev);
                  }}
                  className="cursor-pointer select-none text-xs font-medium"
                >
                  {t("bridge.wypie.section.stealth")}
                </summary>
                <div className="mt-3 space-y-3">
                  <label className="flex items-center justify-between gap-2 rounded-md border bg-well/60 px-2.5 py-2 text-xs">
                    <span>{t("bridge.wypie.pqHybrid")}</span>
                    <Switch
                      checked={wpForm.pqHybrid}
                      onCheckedChange={(v) => patchWp("pqHybrid", v)}
                    />
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="wp-mirage-mode" className="text-xs">
                        {t("bridge.wypie.mirageMode")}
                      </Label>
                      <Select
                        value={wpForm.mirageMode}
                        onValueChange={(v) => patchWp("mirageMode", v as WypieMirageMode)}
                      >
                        <SelectTrigger id="wp-mirage-mode" className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WYPIE_MIRAGE_MODES.map((mode) => (
                            <SelectItem key={mode} value={mode}>
                              {t(`bridge.wypie.mirageMode.${mode}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-morph-profile" className="text-xs">
                        {t("bridge.wypie.morphProfile")}
                      </Label>
                      <Select
                        value={wpForm.morphProfile}
                        onValueChange={(v) => patchWp("morphProfile", v as WypieMorphProfile)}
                      >
                        <SelectTrigger id="wp-morph-profile" className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WYPIE_MORPH_PROFILES.map((profile) => (
                            <SelectItem key={profile} value={profile}>
                              {t(`bridge.wypie.morphProfile.${profile}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-parasite-profile" className="text-xs">
                        {t("bridge.wypie.parasiteProfile")}
                      </Label>
                      <Select
                        value={wpForm.parasiteProfile}
                        onValueChange={(v) =>
                          patchWp("parasiteProfile", v as WypieParasiteProfile)
                        }
                      >
                        <SelectTrigger id="wp-parasite-profile" className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WYPIE_PARASITE_PROFILES.map((profile) => (
                            <SelectItem key={profile} value={profile}>
                              {t(`bridge.wypie.parasiteProfile.${profile}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wp-adapt-probe" className="text-xs">
                        {t("bridge.wypie.adaptProbeSecs")}
                      </Label>
                      <Input
                        id="wp-adapt-probe"
                        type="number"
                        min={5}
                        max={3600}
                        className="h-8 text-xs"
                        value={wpForm.adaptProbeSecs}
                        onChange={(e) => patchWp("adaptProbeSecs", e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </details>
            </div>
          ) : null}

          {transport === "wytunnel" ? (
            <div className="space-y-4 rounded-lg border bg-well p-3">
              <div className="space-y-3 rounded-md border bg-card p-2.5">
                <div className="space-y-0.5">
                  <Label className="text-xs font-medium">
                    {t("bridge.wytunnel.wireTransportSection")}
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    {t("bridge.wytunnel.wireTransportHint")}
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("bridge.wytunnel.txTransport")}</Label>
                    <div className="grid grid-cols-3 gap-1">
                      {WYTUNNEL_WIRE_TRANSPORTS.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setTxTransport(mode);
                            setFallbackTxTransports((prev) => prev.filter((item) => item !== mode));
                          }}
                          className={cn(
                            "rounded border px-2 py-1 text-[11px] font-medium transition-colors",
                            txTransport === mode
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {t(`bridge.wytunnel.wire.${mode}`)}
                        </button>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.fallbackTx")}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {WYTUNNEL_WIRE_TRANSPORTS.filter((m) => m !== txTransport).map((fb) => {
                          const active = fallbackTxTransports.includes(fb);
                          return (
                            <button
                              key={fb}
                              type="button"
                              onClick={() =>
                                toggleFallback(fb, fallbackTxTransports, setFallbackTxTransports)
                              }
                              className={cn(
                                "rounded border px-2 py-0.5 font-mono text-[11px] transition-colors",
                                active
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border bg-card text-muted-foreground hover:bg-accent",
                              )}
                            >
                              {active ? "✓ " : "+ "}
                              {t(`bridge.wytunnel.wire.${fb}`)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("bridge.wytunnel.rxTransport")}</Label>
                    <div className="grid grid-cols-3 gap-1">
                      {WYTUNNEL_WIRE_TRANSPORTS.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setRxTransport(mode);
                            setFallbackRxTransports((prev) => prev.filter((item) => item !== mode));
                          }}
                          className={cn(
                            "rounded border px-2 py-1 text-[11px] font-medium transition-colors",
                            rxTransport === mode
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {t(`bridge.wytunnel.wire.${mode}`)}
                        </button>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.fallbackRx")}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {WYTUNNEL_WIRE_TRANSPORTS.filter((m) => m !== rxTransport).map((fb) => {
                          const active = fallbackRxTransports.includes(fb);
                          return (
                            <button
                              key={fb}
                              type="button"
                              onClick={() =>
                                toggleFallback(fb, fallbackRxTransports, setFallbackRxTransports)
                              }
                              className={cn(
                                "rounded border px-2 py-0.5 font-mono text-[11px] transition-colors",
                                active
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border bg-card text-muted-foreground hover:bg-accent",
                              )}
                            >
                              {active ? "✓ " : "+ "}
                              {t(`bridge.wytunnel.wire.${fb}`)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {requiresRaw ? (
                  <div className="space-y-2 border-t pt-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="wt-cipher" className="text-xs">
                        {t("bridge.wytunnel.cipher")}
                      </Label>
                      <Select
                        value={cipher}
                        onValueChange={(v) => setCipher(v as WytunnelCipher)}
                      >
                        <SelectTrigger id="wt-cipher" className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="chacha20poly1305">
                            {t("bridge.wytunnel.cipherAead")}
                          </SelectItem>
                          <SelectItem value="none">
                            {t("bridge.wytunnel.cipherNone")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.cipherHint")}
                      </p>
                    </div>
                  </div>
                ) : null}

                {hasFallbacks ? (
                  <div className="space-y-2.5 border-t pt-2.5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="wt-fb-delay" className="text-xs">
                          {t("bridge.wytunnel.fallbackDelay")}
                        </Label>
                        <Input
                          id="wt-fb-delay"
                          type="number"
                          min={3}
                          max={120}
                          className="h-8 text-xs"
                          value={fallbackDelaySec}
                          onChange={(e) =>
                            setFallbackDelaySec(
                              Math.max(3, Math.min(120, Number(e.target.value) || 10)),
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wt-fb-probe" className="text-xs">
                          {t("bridge.wytunnel.fallbackProbe")}
                        </Label>
                        <Input
                          id="wt-fb-probe"
                          type="number"
                          min={5}
                          max={3600}
                          className="h-8 text-xs"
                          value={fallbackProbeSec}
                          onChange={(e) =>
                            setFallbackProbeSec(
                              Math.max(5, Math.min(3600, Number(e.target.value) || 60)),
                            )
                          }
                        />
                      </div>
                    </div>
                    <label className="flex items-start justify-between gap-2 text-xs">
                      <span className="space-y-0.5">
                        <span className="block font-medium">
                          {t("bridge.wytunnel.fallbackFailback")}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {t("bridge.wytunnel.fallbackFailbackHint")}
                        </span>
                      </span>
                      <Switch
                        checked={fallbackFailback}
                        onCheckedChange={setFallbackFailback}
                      />
                    </label>
                  </div>
                ) : null}
              </div>

              {symmetricFaketcp ? (
                <>
              <div className="space-y-2">
                <Label>{t("bridge.wytunnel.connectMode")}</Label>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(["forward", "reverse", "auto"] as const).map((modeOption) => (
                    <button
                      key={modeOption}
                      type="button"
                      onClick={() => {
                        setConnectMode(modeOption);
                        setPoolSize((prev) => normalizePoolSizeForConnectMode(modeOption, prev));
                      }}
                      className={cn(
                        "flex flex-col gap-0.5 rounded-md border p-2 text-left transition-colors",
                        connectMode === modeOption
                          ? "border-primary bg-primary/[0.08] ring-1 ring-primary/40"
                          : "border-border bg-card hover:bg-accent/40",
                      )}
                    >
                      <span className="text-xs font-medium">
                        {t(`bridge.wytunnel.mode.${modeOption}`)}
                      </span>
                      <span className="text-[11px] leading-snug text-muted-foreground">
                        {t(`bridge.wytunnel.mode.${modeOption}Desc`)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {connectMode === "auto" ? (
                <div className="space-y-3 rounded-md border bg-card p-2.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("bridge.wytunnel.autoPreferred")}</Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["forward", "reverse"] as const).map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => setAutoPreferredDirection(dir)}
                          className={cn(
                            "rounded border px-2 py-1 text-xs transition-colors",
                            autoPreferredDirection === dir
                              ? "border-primary bg-primary/10 font-medium text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {t(
                            dir === "forward"
                              ? "bridge.wytunnel.autoPreferredForward"
                              : "bridge.wytunnel.autoPreferredReverse",
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="wt-failover-delay" className="text-xs">
                        {t("bridge.wytunnel.autoFailoverDelay")}
                      </Label>
                      <div className="flex flex-wrap gap-1">
                        {FAILOVER_DELAY_PRESETS.map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setAutoFailoverDelaySec(sec)}
                            className={cn(
                              "rounded border px-2 py-0.5 font-mono text-xs transition-colors",
                              autoFailoverDelaySec === sec
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border bg-card text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                    <Input
                      id="wt-failover-delay"
                      type="number"
                      min={5}
                      max={300}
                      className="h-8 text-xs"
                      value={autoFailoverDelaySec}
                      onChange={(e) =>
                        setAutoFailoverDelaySec(
                          Math.max(5, Math.min(300, Number(e.target.value) || 15)),
                        )
                      }
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {t("bridge.wytunnel.autoFailoverDelayHint")}
                    </p>
                  </div>
                  <label className="flex items-start justify-between gap-2 text-xs">
                    <span className="space-y-0.5">
                      <span className="block font-medium">{t("bridge.wytunnel.autoFailback")}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.autoFailbackHint")}
                      </span>
                    </span>
                    <Switch checked={autoFailback} onCheckedChange={setAutoFailback} />
                  </label>
                </div>
              ) : null}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="wt-pool-size">{t("bridge.wytunnel.poolSize")}</Label>
                  <div className="flex flex-wrap gap-1">
                    {POOL_PRESETS.map((preset) => {
                      const disabled =
                        preset === 0 && (connectMode !== "forward" || hasFallbacks);
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={disabled}
                          onClick={() => setPoolSize(preset)}
                          className={cn(
                            "rounded border px-2 py-0.5 font-mono text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                            poolSize === preset
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {preset === 0 ? t("bridge.wytunnel.directMode") : preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Input
                  id="wt-pool-size"
                  type="number"
                  min={connectMode === "forward" && !hasFallbacks ? 0 : 1}
                  max={64}
                  value={poolSize}
                  onChange={(e) => {
                    const minPool = connectMode === "forward" && !hasFallbacks ? 0 : 1;
                    setPoolSize(Math.max(minPool, Math.min(64, Number(e.target.value) || minPool)));
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  {t("bridge.wytunnel.poolSizeHint")}
                </p>
              </div>

              {poolSize > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>{t("bridge.wytunnel.rotateInterval")}</Label>
                    <div className="flex flex-wrap gap-1">
                      {ROTATE_PRESETS.map((preset) => (
                        <button
                          key={preset.sec}
                          type="button"
                          onClick={() => setRotateIntervalSec(preset.sec)}
                          className={cn(
                            "rounded border px-2 py-0.5 font-mono text-xs transition-colors",
                            rotateIntervalSec === preset.sec
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {"labelKey" in preset ? t(preset.labelKey) : preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("bridge.wytunnel.rotateIntervalHint")}
                  </p>
                </div>
              ) : null}
                </>
              ) : null}

              <details className="rounded-md border bg-card px-2.5 py-2">
                <summary className="cursor-pointer text-xs font-medium">
                  {t("bridge.wytunnel.advanced")}
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="wt-port" className="text-xs">
                        {t("bridge.wytunnel.transportPort")}
                      </Label>
                      <Input
                        id="wt-port"
                        type="number"
                        min={1}
                        max={65535}
                        placeholder={t("bridge.portAuto")}
                        value={transportPort}
                        onChange={(e) => setTransportPort(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wt-keepalive" className="text-xs">
                        {t("bridge.wytunnel.keepalive")}
                      </Label>
                      <Input
                        id="wt-keepalive"
                        type="number"
                        min={0}
                        max={300}
                        value={keepaliveSec}
                        onChange={(e) => setKeepaliveSec(Number(e.target.value) || 0)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="wt-drain" className="text-xs">
                        {t("bridge.wytunnel.rotateDrain")}
                      </Label>
                      <Input
                        id="wt-drain"
                        type="number"
                        min={1}
                        max={60}
                        value={rotateDrainSec}
                        onChange={(e) => setRotateDrainSec(Math.max(1, Number(e.target.value) || 5))}
                      />
                    </div>
                  </div>

                  {needsReversePort ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="wt-reverse-port" className="text-xs">
                          {t("bridge.wytunnel.reversePort")}
                        </Label>
                        <Input
                          id="wt-reverse-port"
                          type="number"
                          min={1}
                          max={65535}
                          placeholder={t("bridge.wytunnel.reversePortAuto")}
                          value={reverseTransportPort}
                          onChange={(e) => setReverseTransportPort(e.target.value)}
                        />
                      </div>
                      {symmetricFaketcp && connectMode === "auto" ? (
                        <div className="space-y-1">
                          <Label htmlFor="wt-failback-probe" className="text-xs">
                            {t("bridge.wytunnel.autoFailbackProbe")}
                          </Label>
                          <Input
                            id="wt-failback-probe"
                            type="number"
                            min={30}
                            max={3600}
                            value={autoFailbackProbeSec}
                            onChange={(e) =>
                              setAutoFailbackProbeSec(
                                Math.max(30, Math.min(3600, Number(e.target.value) || 120)),
                              )
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">{t("bridge.wytunnel.fec")}</Label>
                      <Select value={fecPreset} onValueChange={setFecPreset}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="off">{t("bridge.wytunnel.fecOff")}</SelectItem>
                          <SelectItem value="20:1">20:1 (+5%)</SelectItem>
                          <SelectItem value="10:1">10:1 (+10%)</SelectItem>
                          <SelectItem value="20:2">20:2 (+10%)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("bridge.wytunnel.handshake")}</Label>
                      <Select
                        value={handshakeMode}
                        onValueChange={(v) => setHandshakeMode(v as WytunnelHandshakeMode)}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {t("bridge.wytunnel.handshakeNone")}
                          </SelectItem>
                          <SelectItem value="tls_client_hello">
                            {t("bridge.wytunnel.handshakeTls")}
                          </SelectItem>
                          <SelectItem value="http_ws_upgrade">
                            {t("bridge.wytunnel.handshakeWs")}
                          </SelectItem>
                          <SelectItem value="custom">
                            {t("bridge.wytunnel.handshakeCustom")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {handshakeMode === "tls_client_hello" ? (
                    <div className="space-y-1 rounded border bg-well/60 p-2.5">
                      <Label htmlFor="wt-hs-sni" className="text-xs">
                        {t("bridge.wytunnel.handshakeSni")}
                      </Label>
                      <Input
                        id="wt-hs-sni"
                        className="h-8 font-mono text-xs"
                        placeholder="edge.example.com"
                        value={handshakeSni}
                        onChange={(e) => setHandshakeSni(e.target.value)}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.handshakeSniHint")}
                      </p>
                    </div>
                  ) : null}

                  {handshakeMode === "http_ws_upgrade" ? (
                    <div className="space-y-2 rounded border bg-well/60 p-2.5">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="wt-ws-host" className="text-xs">
                            {t("bridge.wytunnel.handshakeHost")}
                          </Label>
                          <Input
                            id="wt-ws-host"
                            className="h-8 font-mono text-xs"
                            placeholder="ws.local"
                            value={handshakeSni}
                            onChange={(e) => setHandshakeSni(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="wt-ws-path" className="text-xs">
                            {t("bridge.wytunnel.handshakePath")}
                          </Label>
                          <Input
                            id="wt-ws-path"
                            className="h-8 font-mono text-xs"
                            placeholder="/ws"
                            value={handshakePath}
                            onChange={(e) => setHandshakePath(e.target.value)}
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.handshakeWsHint")}
                      </p>
                    </div>
                  ) : null}

                  {handshakeMode === "custom" ? (
                    <div className="space-y-1.5 rounded border bg-well/60 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="wt-hs-data" className="text-xs">
                          {t("bridge.wytunnel.handshakeData")}
                        </Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => setHandshakePacketData(TLS_HEADER_PRESET_BASE64)}
                        >
                          {t("bridge.wytunnel.handshakeDataPreset")}
                        </Button>
                      </div>
                      <Input
                        id="wt-hs-data"
                        className="h-8 font-mono text-xs"
                        placeholder={TLS_HEADER_PRESET_BASE64}
                        value={handshakePacketData}
                        onChange={(e) => setHandshakePacketData(e.target.value)}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {t("bridge.wytunnel.handshakeDataHint")}
                      </p>
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label htmlFor="wt-node-target-ip">{t("bridge.wytunnel.nodeTargetIp")}</Label>
                    <Input
                      id="wt-node-target-ip"
                      className="h-8 font-mono text-xs"
                      placeholder={t("bridge.wytunnel.nodeTargetIpPlaceholder")}
                      value={nodeTargetIp}
                      onChange={(e) => setNodeTargetIp(e.target.value)}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {t("bridge.wytunnel.nodeTargetIpHint")}
                    </p>
                  </div>

                  <label className="flex items-center justify-between gap-2 text-xs">
                    <span>{t("bridge.wytunnel.ebpf")}</span>
                    <Switch checked={ebpfEnabled} onCheckedChange={setEbpfEnabled} />
                  </label>
                </div>
              </details>
            </div>
          ) : null}

          {error ? (
            <Callout tone="danger" className="text-xs">
              {error}
            </Callout>
          ) : null}

          {applyResult && !applyResult.ok ? (
            <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-xs">
              {applyResult.steps.map((step, idx) => (
                <div key={`${step.target}-${step.action}-${idx}`} className="flex items-start gap-2 font-mono">
                  <span className={step.ok ? "text-success" : "text-destructive"}>
                    [{step.ok ? "OK" : "FAIL"}]
                  </span>
                  <span className="min-w-0 break-all">
                    {step.target}:{step.action} — {step.message}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void save(false)}>
              {busyMode === "save" ? t("common.saving") : t("bridge.transport.saveOnly")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busyMode === "apply" ? t("bridge.transport.applying") : t("bridge.transport.saveAndApply")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
