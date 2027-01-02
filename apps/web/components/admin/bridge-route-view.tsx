import {
  normalizeWytunnelTransportConfig,
  wypieAltTlsCarrierEnabled,
  wypieCdnWsCarrierEnabled,
  wypieQuicCarrierEnabled,
  wypieSrtpCarrierEnabled,
  wypieSshCarrierEnabled,
  wypieTlsCarrierEnabled,
  wypieTurnCarrierEnabled,
  type BridgeRouteVerification,
  type NodeBridgeRoute,
} from "@amnezia/contracts";
import { Badge } from "@/components/ui/badge";
import { BridgeRouteTransportStrip } from "@/components/admin/bridge-transport-dialog";
import { formatDateTime } from "@/lib/format";
import type { Lang } from "@/lib/i18n/messages";
import {
  bridgeEntry,
  DEFAULT_LOCAL_TARGET,
  registrationTone,
  verificationLabelKey,
  verificationTime,
  verificationTone,
} from "@/lib/bridge-ui";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const STATE_VARIANT = {
  active: "success",
  draft: "outline",
  retiring: "warning",
} as const;

export function BridgeDownloadBadge({
  verification,
  t,
}: {
  verification: BridgeRouteVerification;
  t: Translate;
}) {
  if (verification.kind !== "awg_path" || verification.downloadOk === undefined) return null;
  return (
    <Badge variant={verification.downloadOk ? "success" : "warning"}>
      {t("reachability.download")}: {t(verification.downloadOk ? "reachability.level.ok" : "reachability.level.fail")}
    </Badge>
  );
}

/**
 * The facts about one route the operator needs while preparing it: public
 * entry, local target, what the bridge last reported and the verification.
 * Presentational so it renders with any translator.
 */
export function BridgeRouteFacts({
  route,
  t,
  lang,
}: {
  route: NodeBridgeRoute;
  t: Translate;
  lang: Lang;
}) {
  // Registration and verification are computed by the API (one definition for
  // every screen); this view only labels them.
  const observation = route.registration;
  const verification = route.verification;
  const evidenceAt = verificationTime(verification);
  const when = (iso: string | null) =>
    iso ? formatDateTime(iso, lang) : t("bridge.unknown");

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{route.bridgeName}</span>
        <Badge variant={STATE_VARIANT[route.state]}>{t(`bridge.state.${route.state}`)}</Badge>
        <BridgeRouteTransportStrip
          transport={route.transport}
          transportPort={route.transportPort}
          transportConfig={route.transportConfig}
          wypieConfig={route.wypieConfig}
          telemetry={route.telemetry}
          t={t}
        />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">{t("bridge.publicEntry")}</dt>
        <dd className="break-all font-mono">
          {bridgeEntry(route.bridgePublicIpv4, route.publicUdpPort)}/udp
        </dd>
        <dt className="text-muted-foreground">{t("bridge.localTarget")}</dt>
        <dd className="break-all font-mono">{DEFAULT_LOCAL_TARGET}</dd>
        {route.transport === "wypie" ? (
          <>
            <dt className="text-muted-foreground">{t("bridge.transport.label")}</dt>
            <dd className="font-mono">
              {(() => {
                const cfg = route.wypieConfig;
                const hasAnyIp = Boolean(
                  cfg?.bridgeIpv6AnyipPrefix ||
                    cfg?.nodeIpv6AnyipPrefix ||
                    cfg?.bridgeIpv6AnyipAddr ||
                    cfg?.nodeIpv6AnyipAddr,
                );
                const carriers = [
                  "UDP",
                  cfg?.enableEsp ? "ESP" : null,
                  cfg?.enableTcp2
                    ? `TCP2${cfg.tcp2Mode && cfg.tcp2Mode !== "stateful" ? `(${cfg.tcp2Mode})` : ""} ${cfg.tcp2PortStart ?? 41100}-${cfg.tcp2PortEnd ?? 41131}`
                    : null,
                  cfg?.enableSynapse ? "Synapse" : null,
                  cfg?.l35Protos && cfg.l35Protos.length > 0
                    ? `L3.5(${cfg.l35Protos.join(",")})`
                    : null,
                  cfg?.enableIcmpReply ? "ICMP" : null,
                  cfg?.enableStunMorph ? "STUN" : null,
                  cfg && wypieTlsCarrierEnabled(cfg) ? "TLS" : null,
                  cfg && wypieAltTlsCarrierEnabled(cfg) ? "AltTLS" : null,
                  cfg && wypieQuicCarrierEnabled(cfg) ? "QUIC" : null,
                  cfg && wypieSrtpCarrierEnabled(cfg) ? "SRTP" : null,
                  cfg && wypieSshCarrierEnabled(cfg) ? "SSH" : null,
                  cfg && wypieCdnWsCarrierEnabled(cfg) ? "WSS" : null,
                  cfg && wypieTurnCarrierEnabled(cfg) ? "TURN" : null,
                  cfg?.pqHybrid || cfg?.tlsPqClientHello ? "PQ" : null,
                  hasAnyIp ? "AnyIP" : null,
                  cfg?.mirageMode && cfg.mirageMode !== "off"
                    ? `Mirage(${cfg.mirageMode})`
                    : null,
                ]
                  .filter(Boolean)
                  .join("+");
                const slots = `C${cfg?.citadelSlots ?? 4}/W${cfg?.workhorseSlots ?? 16}`;
                const modeTag =
                  cfg?.connectMode && cfg.connectMode !== "forward"
                    ? ` · ${cfg.connectMode}${cfg.reverseTransportPort ? ` :${cfg.reverseTransportPort}` : ""}`
                    : "";
                const listenerTag =
                  cfg?.carrierListenerSide && cfg.carrierListenerSide !== "auto"
                    ? ` · listener=${cfg.carrierListenerSide}`
                    : "";
                return `WyPie :${route.transportPort ?? "auto"}${modeTag}${listenerTag} · ${carriers} · ${slots}`;
              })()}
            </dd>
            {route.telemetry ? (
              <>
                <dt className="text-muted-foreground">{t("bridge.wytunnel.tunnels")}</dt>
                <dd className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                  {route.telemetry.citadelAlive !== undefined ||
                  route.telemetry.workhorseAlive !== undefined ? (
                    <span>
                      C{route.telemetry.citadelAlive ?? 0}/W{route.telemetry.workhorseAlive ?? 0}
                    </span>
                  ) : null}
                  {route.telemetry.weatherMode ? <span>{route.telemetry.weatherMode}</span> : null}
                  {route.telemetry.activeDirection ? (
                    <span>
                      {t("bridge.wypie.activeDirection")}:{" "}
                      {route.telemetry.activeDirection === "forward"
                        ? t("bridge.wypie.direction.forward")
                        : route.telemetry.activeDirection === "reverse"
                          ? t("bridge.wypie.direction.reverse")
                          : t("bridge.wypie.direction.none")}
                    </span>
                  ) : null}
                  {(() => {
                    const up = route.telemetry.activeUplinkCarrier ?? null;
                    const down = route.telemetry.activeDownlinkCarrier ?? null;
                    const showCarriers =
                      (up != null || down != null) &&
                      (up !== down ||
                        (up != null && up !== "direct_udp") ||
                        (down != null && down !== "direct_udp"));
                    if (!showCarriers) return null;
                    const summary =
                      up && down && up === down ? up : `${up ?? "-"}→/${down ?? "-"}←`;
                    return (
                      <span>
                        {t("bridge.wypie.activeCarriers")}: {summary}
                      </span>
                    );
                  })()}
                  {route.telemetry.activeMorphProfile ? (
                    <span>
                      {t("bridge.wypie.activeMorphProfile")}: {route.telemetry.activeMorphProfile}
                    </span>
                  ) : null}
                  {route.telemetry.effectiveInnerMtu != null ? (
                    <span>
                      {t("bridge.wypie.effectiveInnerMtu")}: {route.telemetry.effectiveInnerMtu}
                    </span>
                  ) : null}
                  {route.telemetry.activeEpoch !== undefined ? (
                    <span>E{route.telemetry.activeEpoch}</span>
                  ) : null}
                  {route.telemetry.ratchetCount !== undefined ? (
                    <span>ratchets={route.telemetry.ratchetCount}</span>
                  ) : null}
                  {route.telemetry.gf256Recoveries !== undefined ? (
                    <span>gf256={route.telemetry.gf256Recoveries}</span>
                  ) : null}
                  {route.telemetry.synapsePhase ? (
                    <span>
                      {t("bridge.wypie.synapsePhase")}: {route.telemetry.synapsePhase}
                    </span>
                  ) : null}
                  {route.telemetry.localRxCarrierMask != null ||
                  route.telemetry.peerRxCarrierMask != null ? (
                    <span>
                      {t("bridge.wypie.carrierMask")}:{" "}
                      {route.telemetry.localRxCarrierMask ?? "-"}/
                      {route.telemetry.peerRxCarrierMask ?? "-"}
                    </span>
                  ) : null}
                  {route.telemetry.pathDecision ? (
                    <span>
                      {t("bridge.wypie.pathDecision")}: {route.telemetry.pathDecision}
                    </span>
                  ) : null}
                  {route.telemetry.bidirectionalDirect != null ? (
                    <span>
                      {t("bridge.wypie.bidirectionalDirect")}:{" "}
                      {route.telemetry.bidirectionalDirect ? "yes" : "no"}
                    </span>
                  ) : null}
                  {route.telemetry.halfOpenHandshakes != null &&
                  route.telemetry.halfOpenHandshakes > 0 ? (
                    <span>
                      {t("bridge.wypie.halfOpen")}: {route.telemetry.halfOpenHandshakes}
                    </span>
                  ) : null}
                  {route.telemetry.tlsStreamRotations != null &&
                  route.telemetry.tlsStreamRotations > 0 ? (
                    <span>
                      {t("bridge.wypie.tlsRotations")}: {route.telemetry.tlsStreamRotations}
                    </span>
                  ) : null}
                  {route.telemetry.quarantineTransitionsTotal != null &&
                  route.telemetry.quarantineTransitionsTotal > 0 ? (
                    <span>
                      {t("bridge.wypie.quarantineTransitions")}:{" "}
                      {route.telemetry.quarantineTransitionsTotal}
                    </span>
                  ) : null}
                  {route.telemetry.spoofedSrcDrops != null &&
                  route.telemetry.spoofedSrcDrops > 0 ? (
                    <span className="text-warning">
                      {t("bridge.wypie.spoofedSrcDrops")}: {route.telemetry.spoofedSrcDrops}
                    </span>
                  ) : null}
                  {route.telemetry.wsRxFrames != null && route.telemetry.wsRxFrames > 0 ? (
                    <span>
                      {t("bridge.wypie.wsRxFrames")}: {route.telemetry.wsRxFrames}
                    </span>
                  ) : null}
                  {route.telemetry.turnRxFrames != null && route.telemetry.turnRxFrames > 0 ? (
                    <span>
                      {t("bridge.wypie.turnRxFrames")}: {route.telemetry.turnRxFrames}
                    </span>
                  ) : null}
                  {route.telemetry.failoversTotal !== undefined &&
                  route.telemetry.failoversTotal > 0 ? (
                    <span>
                      {t("bridge.wytunnel.failovers")}: {route.telemetry.failoversTotal}
                    </span>
                  ) : null}
                  {route.telemetry.failbacksTotal !== undefined &&
                  route.telemetry.failbacksTotal > 0 ? (
                    <span>
                      {t("bridge.wytunnel.failbacks")}: {route.telemetry.failbacksTotal}
                    </span>
                  ) : null}
                </dd>
              </>
            ) : null}
          </>
        ) : route.transport === "wytunnel" ? (
          <>
            <dt className="text-muted-foreground">{t("bridge.transport.label")}</dt>
            <dd className="font-mono">
              {(() => {
                const cfg = normalizeWytunnelTransportConfig(route.transportConfig);
                const modeTag =
                  cfg.connectMode !== "forward" ? ` · ${cfg.connectMode}` : "";
                const rot =
                  cfg.poolSize > 0 && cfg.poolRotateIntervalSec > 0
                    ? ` · rot ${Math.round(cfg.poolRotateIntervalSec / 60)}m`
                    : "";
                const fec = cfg.fec ? ` · FEC ${cfg.fec.k}:${cfg.fec.m}` : "";
                return `WyTunnel :${route.transportPort ?? "auto"}${modeTag} · ${
                  cfg.poolSize > 0 ? `pool ${cfg.poolSize}` : "direct"
                }${rot}${fec}`;
              })()}
            </dd>
            {route.telemetry ? (
              <>
                <dt className="text-muted-foreground">{t("bridge.wytunnel.tunnels")}</dt>
                <dd className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                  {route.telemetry.targetStreams !== undefined ? (
                    <span>
                      {route.telemetry.healthyStreams ?? 0}/{route.telemetry.targetStreams}
                    </span>
                  ) : null}
                  {route.telemetry.poolRttMs != null ? (
                    <span>
                      {t("bridge.wytunnel.rtt")}: {Math.round(route.telemetry.poolRttMs)} ms
                    </span>
                  ) : null}
                  {route.telemetry.activeSessions !== undefined ? (
                    <span>
                      {t("bridge.wytunnel.sessions")}: {route.telemetry.activeSessions}
                    </span>
                  ) : null}
                  {route.telemetry.rotationsTotal !== undefined ? (
                    <span>
                      {t("bridge.wytunnel.rotations")}: {route.telemetry.rotationsTotal}
                    </span>
                  ) : null}
                  {route.telemetry.failoversTotal !== undefined ? (
                    <span>
                      {t("bridge.wytunnel.failovers")}: {route.telemetry.failoversTotal}
                    </span>
                  ) : null}
                  {route.telemetry.failbacksTotal !== undefined &&
                  route.telemetry.failbacksTotal > 0 ? (
                    <span>
                      {t("bridge.wytunnel.failbacks")}: {route.telemetry.failbacksTotal}
                    </span>
                  ) : null}
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt className="text-muted-foreground">{t("bridge.registration")}</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          <Badge variant={registrationTone(observation.status)}>
            {t(`bridge.obs.${observation.status}`)}
          </Badge>
        </dd>
        <dt className="text-muted-foreground">{t("bridge.marker")}</dt>
        <dd className="break-all font-mono">
          {observation.marker ?? t("bridge.unknown")}
        </dd>
        <dt className="text-muted-foreground">{t("bridge.observedAt")}</dt>
        <dd>{when(observation.observedAt)}</dd>
        <dt className="text-muted-foreground">{t("bridge.verification")}</dt>
        <dd className="space-y-0.5">
          <Badge variant={verificationTone(verification)}>
            {t(verificationLabelKey(verification))}
          </Badge>
          <BridgeDownloadBadge verification={verification} t={t} />
          {evidenceAt ? (
            <span className="ml-1.5 text-muted-foreground">
              {when(evidenceAt)}
              {verification.kind === "candidate" && verification.method
                ? ` · ${t(`bridge.method.${verification.method}`)}`
                : ""}
            </span>
          ) : null}
          {verification.kind === "candidate" &&
          verification.status === "failed" &&
          verification.error ? (
            <span className="block font-mono text-destructive">{verification.error}</span>
          ) : null}
        </dd>
      </dl>
    </div>
  );
}
