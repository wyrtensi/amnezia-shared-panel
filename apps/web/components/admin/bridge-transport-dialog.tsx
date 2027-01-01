"use client";

import * as React from "react";
import { SlidersHorizontal, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  BRIDGE_WYPIE_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  BRIDGE_WYPIE_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  BRIDGE_WYPIE_DEFAULT_CANARY_INTERVAL_MS,
  BRIDGE_WYPIE_DEFAULT_CITADEL_SLOTS,
  BRIDGE_WYPIE_DEFAULT_DUTY_QUANTUM_BYTES,
  BRIDGE_WYPIE_DEFAULT_GRANT_PPS,
  BRIDGE_WYPIE_DEFAULT_RATCHET_INTERVAL_SEC,
  BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END,
  BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START,
  BRIDGE_WYPIE_DEFAULT_WORKHORSE_SLOTS,
  BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_DELAY_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_PROBE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_KEEPALIVE_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE,
  BRIDGE_WYTUNNEL_DEFAULT_ROTATE_DRAIN_SEC,
  BRIDGE_WYTUNNEL_DEFAULT_ROTATE_INTERVAL_SEC,
  WYTUNNEL_WIRE_TRANSPORTS,
  isSymmetricFaketcpConfig,
  isWypieVersionOutdated,
  isWytunnelVersionOutdated,
  normalizeWypieTransportConfig,
  normalizeWytunnelTransportConfig,
  wytunnelConfigNeedsReversePort,
  wytunnelConfigRequiresRawTransports,
  type ApplyBridgeRouteTransportResult,
  type BridgeRouteTelemetry,
  type BridgeRouteTransport,
  type WypieAutoDirection,
  type WypieConnectMode,
  type WypieL35Proto,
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
          <Badge variant="outline" className="font-mono text-[10px]">
            TCP2
          </Badge>
        ) : null}
        {outdated && telemetry?.version && latestWypieVersion ? (
          <Badge variant="warning" className="font-mono text-[10px]">
            v{telemetry.version} → v{latestWypieVersion}
          </Badge>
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
  const [transport, setTransport] = React.useState<BridgeRouteTransport>("wytunnel");
  const [transportPort, setTransportPort] = React.useState("");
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
  const [nodeTargetIp, setNodeTargetIp] = React.useState("");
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
  const [wpEnableEsp, setWpEnableEsp] = React.useState(false);
  const [wpEnableTcp2, setWpEnableTcp2] = React.useState(false);
  const [wpTcp2PortStart, setWpTcp2PortStart] = React.useState(
    String(BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START),
  );
  const [wpTcp2PortEnd, setWpTcp2PortEnd] = React.useState(
    String(BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END),
  );
  const [wpCitadelSlots, setWpCitadelSlots] = React.useState(
    String(BRIDGE_WYPIE_DEFAULT_CITADEL_SLOTS),
  );
  const [wpWorkhorseSlots, setWpWorkhorseSlots] = React.useState(
    String(BRIDGE_WYPIE_DEFAULT_WORKHORSE_SLOTS),
  );
  const [wpRatchetIntervalSecs, setWpRatchetIntervalSecs] = React.useState(
    String(BRIDGE_WYPIE_DEFAULT_RATCHET_INTERVAL_SEC),
  );
  const [wpEnableCanary, setWpEnableCanary] = React.useState(true);
  const [wpEnableSynapse, setWpEnableSynapse] = React.useState(false);
  const [wpL35Protos, setWpL35Protos] = React.useState("");
  const [wpEnableIcmpReply, setWpEnableIcmpReply] = React.useState(false);
  const [wpEnableStunMorph, setWpEnableStunMorph] = React.useState(false);
  const [wpTlsListen, setWpTlsListen] = React.useState("");
  const [wpTlsRemote, setWpTlsRemote] = React.useState("");
  const [wpTlsDecoy, setWpTlsDecoy] = React.useState("");
  const [wpTlsSni, setWpTlsSni] = React.useState("");
  const [wpQuicBind, setWpQuicBind] = React.useState("");
  const [wpQuicRemote, setWpQuicRemote] = React.useState("");
  const [wpQuicDecoy, setWpQuicDecoy] = React.useState("");
  const [wpCanaryIntervalMs, setWpCanaryIntervalMs] = React.useState(
    BRIDGE_WYPIE_DEFAULT_CANARY_INTERVAL_MS,
  );
  const [wpDutyQuantumBytes, setWpDutyQuantumBytes] = React.useState(
    BRIDGE_WYPIE_DEFAULT_DUTY_QUANTUM_BYTES,
  );
  const [wpGrantPps, setWpGrantPps] = React.useState(BRIDGE_WYPIE_DEFAULT_GRANT_PPS);
  const [wpConnectMode, setWpConnectMode] = React.useState<WypieConnectMode>("forward");
  const [wpAutoPreferredDirection, setWpAutoPreferredDirection] =
    React.useState<WypieAutoDirection>("forward");
  const [wpAutoFailoverDelaySec, setWpAutoFailoverDelaySec] = React.useState(
    BRIDGE_WYPIE_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  );
  const [wpAutoFailback, setWpAutoFailback] = React.useState(true);
  const [wpAutoFailbackProbeSec, setWpAutoFailbackProbeSec] = React.useState(
    BRIDGE_WYPIE_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  );
  const [wpReverseTransportPort, setWpReverseTransportPort] = React.useState("");
  const [busyMode, setBusyMode] = React.useState<"save" | "apply" | null>(null);
  const [applyResult, setApplyResult] = React.useState<ApplyBridgeRouteTransportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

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
    setWpEnableEsp(wpCfg.enableEsp);
    setWpEnableTcp2(wpCfg.enableTcp2);
    setWpTcp2PortStart(String(wpCfg.tcp2PortStart));
    setWpTcp2PortEnd(String(wpCfg.tcp2PortEnd));
    setWpCitadelSlots(String(wpCfg.citadelSlots));
    setWpWorkhorseSlots(String(wpCfg.workhorseSlots));
    setWpRatchetIntervalSecs(String(wpCfg.ratchetIntervalSecs));
    setWpEnableCanary(wpCfg.enableCanary);
    setWpEnableSynapse(wpCfg.enableSynapse);
    setWpL35Protos(wpCfg.l35Protos.join(","));
    setWpEnableIcmpReply(wpCfg.enableIcmpReply);
    setWpEnableStunMorph(wpCfg.enableStunMorph);
    setWpTlsListen(wpCfg.tlsListen ?? "");
    setWpTlsRemote(wpCfg.tlsRemote ?? "");
    setWpTlsDecoy(wpCfg.tlsDecoy ?? "");
    setWpTlsSni(wpCfg.tlsSni ?? "");
    setWpQuicBind(wpCfg.quicBind ?? "");
    setWpQuicRemote(wpCfg.quicRemote ?? "");
    setWpQuicDecoy(wpCfg.quicDecoy ?? "");
    setWpCanaryIntervalMs(wpCfg.canaryIntervalMs);
    setWpDutyQuantumBytes(wpCfg.dutyQuantumBytes);
    setWpGrantPps(wpCfg.grantPps);
    setWpConnectMode(wpCfg.connectMode);
    setWpAutoPreferredDirection(wpCfg.autoPreferredDirection);
    setWpAutoFailoverDelaySec(wpCfg.autoFailoverDelaySec);
    setWpAutoFailback(wpCfg.autoFailback);
    setWpAutoFailbackProbeSec(wpCfg.autoFailbackProbeSec);
    setWpReverseTransportPort(
      wpCfg.reverseTransportPort ? String(wpCfg.reverseTransportPort) : "",
    );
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
    const parsedWpTcp2Start = Number(wpTcp2PortStart);
    const parsedWpTcp2End = Number(wpTcp2PortEnd);
    const parsedWpCitadel = Number(wpCitadelSlots);
    const parsedWpWorkhorse = Number(wpWorkhorseSlots);
    const parsedWpRatchet = Number(wpRatchetIntervalSecs);
    if (transport === "wypie") {
      if (
        !Number.isInteger(parsedWpCitadel) ||
        parsedWpCitadel < 1 ||
        parsedWpCitadel > 8 ||
        !Number.isInteger(parsedWpWorkhorse) ||
        parsedWpWorkhorse < 1 ||
        parsedWpWorkhorse > 24 ||
        parsedWpCitadel + parsedWpWorkhorse > 20
      ) {
        setError("Citadel slots (1-8) + Workhorse slots (1-24) must be <= 20.");
        return;
      }
      if (
        wpEnableTcp2 &&
        (!Number.isInteger(parsedWpTcp2Start) ||
          parsedWpTcp2Start < 1 ||
          parsedWpTcp2Start > 65500 ||
          !Number.isInteger(parsedWpTcp2End) ||
          parsedWpTcp2End < parsedWpTcp2Start ||
          parsedWpTcp2End > 65535)
      ) {
        setError("TCP2 port range must satisfy 1 <= start <= 65500 and start <= end <= 65535.");
        return;
      }
      if (!Number.isInteger(parsedWpRatchet) || parsedWpRatchet < 0 || parsedWpRatchet > 86400) {
        setError("Ratchet interval must be 0..86400 seconds.");
        return;
      }
      if (wpConnectMode !== "forward" && wpReverseTransportPort.trim() !== "") {
        const revPort = Number(wpReverseTransportPort);
        if (!Number.isInteger(revPort) || revPort < 1 || revPort > 65535) {
          setError("Reverse UDP port must be 1..65535.");
          return;
        }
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
      const parsedPort = transportPort.trim() === "" ? null : Number(transportPort);
      const parsedReversePort =
        reverseTransportPort.trim() === "" ? null : Number(reverseTransportPort);
      const parsedWpReversePort =
        wpReverseTransportPort.trim() === "" ? null : Number(wpReverseTransportPort);
      const effectivePoolSize = symmetricFaketcp
        ? hasFallbacks && poolSize === 0
          ? BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE
          : normalizePoolSizeForConnectMode(connectMode, poolSize)
        : poolSize;
      const trimmedTargetIp = nodeTargetIp.trim();
      await updateRouteTransport(request, route.id, {
        transport,
        ...(transport === "wypie"
          ? {
              transportPort: parsedPort,
              wypieConfig: {
                enableEsp: wpEnableEsp,
                enableTcp2: wpEnableTcp2,
                tcp2PortStart: parsedWpTcp2Start,
                tcp2PortEnd: parsedWpTcp2End,
                citadelSlots: parsedWpCitadel,
                workhorseSlots: parsedWpWorkhorse,
                dutyQuantumBytes: wpDutyQuantumBytes,
                ratchetIntervalSecs: parsedWpRatchet,
                enableCanary: wpEnableCanary,
                enableSynapse: wpEnableSynapse,
                l35Protos: Array.from(
                  new Set(
                    wpL35Protos
                      .split(",")
                      .map((s) => s.trim().toLowerCase())
                      .filter(Boolean),
                  ),
                ) as WypieL35Proto[],
                enableIcmpReply: wpEnableIcmpReply,
                enableStunMorph: wpEnableStunMorph,
                tlsListen: wpTlsListen.trim() || null,
                tlsRemote: wpTlsRemote.trim() || null,
                tlsDecoy: wpTlsDecoy.trim() || null,
                tlsSni: wpTlsSni.trim() || null,
                quicBind: wpQuicBind.trim() || null,
                quicRemote: wpQuicRemote.trim() || null,
                quicDecoy: wpQuicDecoy.trim() || null,
                canaryIntervalMs: wpCanaryIntervalMs,
                grantPps: wpGrantPps,
                nodeTargetIp: trimmedTargetIp || null,
                connectMode: wpConnectMode,
                autoPreferredDirection: wpAutoPreferredDirection,
                autoFailoverDelaySec: wpAutoFailoverDelaySec,
                autoFailback: wpAutoFailback,
                autoFailbackProbeSec: wpAutoFailbackProbeSec,
                reverseTransportPort: wpConnectMode !== "forward" ? parsedWpReversePort : null,
              },
            }
          : transport === "wytunnel"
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
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                  <span>{t("bridge.wypie.enableEsp")}</span>
                  <Switch checked={wpEnableEsp} onCheckedChange={setWpEnableEsp} />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                  <span>{t("bridge.wypie.enableTcp2")}</span>
                  <Switch checked={wpEnableTcp2} onCheckedChange={setWpEnableTcp2} />
                </label>
              </div>
              {wpEnableTcp2 ? (
                <div className="grid gap-3 sm:grid-cols-2">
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
                      value={wpTcp2PortStart}
                      onChange={(e) => setWpTcp2PortStart(e.target.value)}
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
                      value={wpTcp2PortEnd}
                      onChange={(e) => setWpTcp2PortEnd(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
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
                    value={wpCitadelSlots}
                    onChange={(e) => setWpCitadelSlots(e.target.value)}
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
                    value={wpWorkhorseSlots}
                    onChange={(e) => setWpWorkhorseSlots(e.target.value)}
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
                    value={wpRatchetIntervalSecs}
                    onChange={(e) => setWpRatchetIntervalSecs(e.target.value)}
                  />
                </div>
              </div>
              <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                <span>{t("bridge.wypie.enableCanary")}</span>
                <Switch checked={wpEnableCanary} onCheckedChange={setWpEnableCanary} />
              </label>

              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                  <span>{t("bridge.wypie.enableSynapse")}</span>
                  <Switch checked={wpEnableSynapse} onCheckedChange={setWpEnableSynapse} />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                  <span>{t("bridge.wypie.enableIcmpReply")}</span>
                  <Switch checked={wpEnableIcmpReply} onCheckedChange={setWpEnableIcmpReply} />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs">
                  <span>{t("bridge.wypie.enableStunMorph")}</span>
                  <Switch checked={wpEnableStunMorph} onCheckedChange={setWpEnableStunMorph} />
                </label>
              </div>
              <div className="space-y-1">
                <Label htmlFor="wp-l35-protos" className="text-xs">
                  {t("bridge.wypie.l35Protos")}
                </Label>
                <Input
                  id="wp-l35-protos"
                  className="h-8 font-mono text-xs"
                  placeholder="esp,gre,l2tpv3,mpls,sit,ipip,udplite,sctp"
                  value={wpL35Protos}
                  onChange={(e) => setWpL35Protos(e.target.value)}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="wp-tls-listen" className="text-xs">
                    {t("bridge.wypie.tlsListen")}
                  </Label>
                  <Input
                    id="wp-tls-listen"
                    className="h-8 font-mono text-xs"
                    placeholder="0.0.0.0:443"
                    value={wpTlsListen}
                    onChange={(e) => setWpTlsListen(e.target.value)}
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
                    value={wpTlsRemote}
                    onChange={(e) => setWpTlsRemote(e.target.value)}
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
                    value={wpTlsDecoy}
                    onChange={(e) => setWpTlsDecoy(e.target.value)}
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
                    value={wpTlsSni}
                    onChange={(e) => setWpTlsSni(e.target.value)}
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
                    value={wpQuicBind}
                    onChange={(e) => setWpQuicBind(e.target.value)}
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
                    value={wpQuicRemote}
                    onChange={(e) => setWpQuicRemote(e.target.value)}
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
                    value={wpQuicDecoy}
                    onChange={(e) => setWpQuicDecoy(e.target.value)}
                  />
                </div>
              </div>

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
                        wpConnectMode === modeOption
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

              {wpConnectMode === "auto" ? (
                <div className="space-y-3 rounded-md border bg-card p-2.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("bridge.wytunnel.autoPreferred")}</Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["forward", "reverse"] as const).map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => setWpAutoPreferredDirection(dir)}
                          className={cn(
                            "rounded border px-2 py-1 text-xs transition-colors",
                            wpAutoPreferredDirection === dir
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
                        value={wpAutoFailoverDelaySec}
                        onChange={(e) =>
                          setWpAutoFailoverDelaySec(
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
                        value={wpAutoFailbackProbeSec}
                        onChange={(e) =>
                          setWpAutoFailbackProbeSec(
                            Math.max(30, Math.min(3600, Number(e.target.value) || 120)),
                          )
                        }
                      />
                    </div>
                  </div>
                  <label className="flex items-start justify-between gap-2 text-xs">
                    <span className="space-y-0.5">
                      <span className="block font-medium">{t("bridge.wytunnel.autoFailback")}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {t("bridge.wypie.autoFailbackHint")}
                      </span>
                    </span>
                    <Switch checked={wpAutoFailback} onCheckedChange={setWpAutoFailback} />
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
                {wpConnectMode !== "forward" ? (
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
                      value={wpReverseTransportPort}
                      onChange={(e) => setWpReverseTransportPort(e.target.value)}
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
