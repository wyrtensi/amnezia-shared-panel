"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowDownUp,
  Cable,
  Cpu,
  Download,
  Gauge,
  Pencil,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  BRIDGE_DEFAULT_CONTROL_TCP_PORT,
  BRIDGE_DEFAULT_UDP_PORT_END,
  BRIDGE_DEFAULT_UDP_PORT_START,
  BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT,
  type Bridge,
  type BridgeFrpsTlsStatus,
  type BridgePanelDoorMode,
  type BridgeRouteTransport,
} from "@amnezia/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Callout } from "@/components/ui/hint";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CommandBlock } from "@/components/admin/command-block";
import { NodeCardSection } from "@/components/admin/node-card-section";
import {
  barFraction,
  METRIC_BAR_SCALES,
  MetricGrid,
  MetricMeter,
  metricBar,
  metricBytes,
  type MetricRow,
} from "@/components/admin/node-metrics";
import { BridgeAgentUpdateFacts, UpdateAgentDialog } from "@/components/admin/bridge-agent-update";
import { BridgeDownloadBadge } from "@/components/admin/bridge-route-view";
import {
  BridgeRouteTransportStrip,
  BridgeTransportDialog,
  type EditableRouteTransportTarget,
} from "@/components/admin/bridge-transport-dialog";
import { useAdminData } from "@/components/admin/admin-data";
import type { BridgeInfra } from "@/components/admin/use-bridge-infra";
import {
  applyBridgeFrps,
  applyRouteTransport,
  createBridge,
  deleteBridge,
  renameBridge,
  type Requester,
} from "@/lib/bridge-api";
import {
  BRIDGES_ANCHOR,
  bridgeCardAnchor,
  bridgeSectionHref,
  describeBridgeError,
  nodeCardAnchor,
  nodeRouteEditorHref,
  poolCapacity,
  registrationTone,
  verificationLabelKey,
  verificationTime,
  verificationTone,
} from "@/lib/bridge-ui";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/provider";
import type { Lang } from "@/lib/i18n/messages";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const STATUS_VARIANT = {
  ok: "success",
  pending_enrollment: "outline",
  down: "destructive",
  stale: "warning",
  identity_mismatch: "destructive",
  unsupported: "warning",
} as const;

const ROUTE_STATE_VARIANT = {
  active: "success",
  draft: "outline",
  retiring: "warning",
} as const;

const PANEL_DNS_VARIANT = {
  active: "success",
  https_unreachable: "destructive",
  dns_mismatch: "warning",
  unconfigured: "outline",
} as const;

/**
 * One bridge. Presentational: the container owns requests, so the card can be
 * rendered with any translator and any data.
 */
export function BridgeCardView({
  bridge,
  t,
  lang,
  onRename,
  onDelete,
  onUpdateAgent,
  onToggleReachability,
  reachabilityBusy,
  onOpenNode,
  onEditRouteTransport,
  applyingRouteId,
  onApplyRouteTransport,
  latestWytunnelVersion,
  latestWypieVersion,
  embedded,
}: {
  bridge: Bridge;
  t: Translate;
  lang: Lang;
  onRename: () => void;
  onDelete: () => void;
  onUpdateAgent?: () => void;
  onToggleReachability?: (enabled: boolean) => void;
  reachabilityBusy?: boolean;
  onOpenNode?: (nodeId: string) => void;
  onEditRouteTransport?: (target: EditableRouteTransportTarget) => void;
  applyingRouteId?: string | null;
  onApplyRouteTransport?: (routeId: string, mode: "apply" | "stop") => void;
  latestWytunnelVersion?: string | null;
  latestWypieVersion?: string | null;
  /** Render card body directly without outer Card wrapper (for dialogs). */
  embedded?: boolean;
}) {
  const free = Math.max(0, bridge.capacity - bridge.heldPorts);
  const content = (
    <TooltipProvider>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-lg",
              bridge.managementStatus === "ok" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
            )}>
              <Cable aria-hidden className="size-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <p className="break-words font-medium leading-tight">{bridge.name}</p>
              <div className="flex flex-wrap items-center gap-1">
                <Badge variant={STATUS_VARIANT[bridge.managementStatus]}>
                  {t(`bridge.status.${bridge.managementStatus}`)}
                </Badge>
                {bridge.defaultTransport === "wypie" ? (
                  <Badge variant="secondary">{t("bridge.transport.wypie")}</Badge>
                ) : bridge.defaultTransport === "wytunnel" ? (
                  <Badge variant="secondary">{t("bridge.transport.wytunnel")}</Badge>
                ) : null}
                {bridge.frpsEnabled === false ? (
                  <Badge variant="outline">{t("bridge.frps.disabledBadge")}</Badge>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
            {bridge.lastObservedAt
              ? t("bridge.lastObserved", {
                  at: formatDateTime(bridge.lastObservedAt, lang),
                })
              : t("bridge.neverObserved")}
        </p>

        {bridge.reachabilityEnabled !== undefined ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span>{t("reachability.bridgeAlerts")}</span>
              {bridge.alertState?.incidentOpen ? <Badge variant="destructive">{t("reachability.incident")}</Badge> : null}
            </div>
            <Switch
              checked={bridge.reachabilityEnabled}
              disabled={reachabilityBusy || !onToggleReachability}
              aria-label={t("reachability.bridgeSwitchAria", { name: bridge.name })}
              onCheckedChange={onToggleReachability}
            />
          </div>
        ) : null}
        <BridgeManagementView bridge={bridge} t={t} lang={lang} />
        <BridgeAgentUpdateFacts bridge={bridge} t={t} lang={lang} />

        <dl className="space-y-1.5 text-xs text-muted-foreground">
          <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
            <dt>{t("bridge.controlPort")}</dt>
            <dd className="truncate text-right font-mono text-foreground">{bridge.controlTcpPort}/tcp</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
            <dt>{t("bridge.udpRange")}</dt>
            <dd className="truncate text-right font-mono text-foreground">
              {bridge.udpPortStart}–{bridge.udpPortEnd}/udp
            </dd>
          </div>
        </dl>
        <div className="space-y-1.5">
          <NodeCardSection
            icon={Gauge}
            action={
              <span className="tabular text-xs font-medium">
                {t("bridge.portsUsed", { used: bridge.heldPorts, total: bridge.capacity, free })}
              </span>
            }
          >
            {t("bridge.ports")}
          </NodeCardSection>
          <MetricMeter meter={metricBar(barFraction(bridge.heldPorts, bridge.capacity))} />
        </div>
        <BridgeMetricsView bridge={bridge} t={t} lang={lang} />

        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {t("bridge.routes")}
          </p>
          {bridge.routes.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("bridge.noRoutes")}</p>
          ) : (
            <ul className="space-y-1">
              {bridge.routes.map((route) => (
                <li
                  key={route.id}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-muted/50 px-2 py-1 text-xs"
                >
                  {onOpenNode ? (
                    <button
                      type="button"
                      onClick={() => onOpenNode(route.nodeId)}
                      className="min-w-0 cursor-pointer break-words text-left font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {route.nodeName}
                    </button>
                  ) : (
                    <a
                      href={`#${nodeCardAnchor(route.nodeId)}`}
                      className="min-w-0 break-words font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {route.nodeName}
                    </a>
                  )}
                  <span className="font-mono">:{route.publicUdpPort}</span>
                  <Badge variant={ROUTE_STATE_VARIANT[route.state]}>
                    {t(`bridge.state.${route.state}`)}
                  </Badge>
                  <BridgeRouteTransportStrip
                    transport={route.transport}
                    transportPort={route.transportPort}
                    transportConfig={route.transportConfig}
                    wypieConfig={route.wypieConfig}
                    telemetry={route.telemetry}
                    latestWytunnelVersion={latestWytunnelVersion}
                    latestWypieVersion={latestWypieVersion}
                    t={t}
                  />
                  {/* Registration (frps, wytunnel, or wypie) and the end-to-end AWG path are
                      separate evidence from management reachability above. */}
                  <Badge
                    variant={registrationTone(route.registration.status)}
                    title={
                      route.transport === "wypie"
                        ? t("bridge.route.wypie")
                        : route.transport === "wytunnel"
                          ? t("bridge.route.wytunnel")
                          : t("bridge.route.frpc")
                    }
                  >
                    {route.transport === "wypie"
                      ? t("bridge.route.wypie")
                      : route.transport === "wytunnel"
                        ? t("bridge.route.wytunnel")
                        : t("bridge.route.frpc")}
                    : {t(`bridge.obs.${route.registration.status}`)}
                  </Badge>
                  <Badge variant={verificationTone(route.verification)}>
                    {t("bridge.route.awg")}: {t(verificationLabelKey(route.verification))}
                  </Badge>
                  <BridgeDownloadBadge verification={route.verification} t={t} />
                  <EvidenceTime at={verificationTime(route.verification)} lang={lang} />
                  {onEditRouteTransport ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 gap-1 px-1.5 text-[11px]"
                          onClick={() =>
                            onEditRouteTransport({
                              id: route.id,
                              publicUdpPort: route.publicUdpPort,
                              transport: route.transport,
                              transportPort: route.transportPort,
                              transportConfig: route.transportConfig,
                              wypieConfig: route.wypieConfig,
                              label: `${route.nodeName} :${route.publicUdpPort}`,
                            })
                          }
                        >
                          <SlidersHorizontal className="size-3" />
                          {t("bridge.transport.configure")}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("bridge.transport.configureTip")}</TooltipContent>
                    </Tooltip>
                  ) : null}
                  {onApplyRouteTransport ? (
                    <>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            <Button
                              type="button"
                              variant={route.registration.status !== "online" ? "secondary" : "ghost"}
                              size="sm"
                              className="h-6 gap-1 px-1.5 text-[11px]"
                              disabled={applyingRouteId === route.id}
                              onClick={() => onApplyRouteTransport(route.id, "apply")}
                            >
                              <Play className="size-3" />
                              {applyingRouteId === route.id
                                ? t("bridge.transport.applying")
                                : t("bridge.transport.applyNow")}
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t("bridge.transport.applyNowTip")}</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
                              disabled={applyingRouteId === route.id}
                              onClick={() => {
                                if (window.confirm(t("bridge.transport.stopConfirm"))) {
                                  onApplyRouteTransport(route.id, "stop");
                                }
                              }}
                            >
                              <Square className="size-3" />
                              {t("bridge.transport.stopNow")}
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t("bridge.transport.stopNowTip")}</TooltipContent>
                      </Tooltip>
                    </>
                  ) : null}
                  <Link
                    href={nodeRouteEditorHref(route.nodeId)}
                    prefetch={false}
                    className="ml-auto text-primary underline-offset-2 hover:underline"
                  >
                    {t("bridge.routePolicy")}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <BridgePanelDnsDetails bridge={bridge} t={t} />

        {bridge.setupCommands ? (
          <details className="rounded-md border px-2 py-1.5">
            <summary className="cursor-pointer text-xs font-medium">
              {t("bridge.hostSetup")}
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-xs text-muted-foreground">
                {bridge.setupCommands.agentImage
                  ? t("bridge.hostSetupHintImage", { image: bridge.setupCommands.agentImage })
                  : t("bridge.hostSetupHint")}
              </p>
              <CommandBlock
                label={t("bridge.dryRunCommand")}
                command={bridge.setupCommands.dryRun}
              />
              <CommandBlock
                label={t("bridge.installCommand")}
                command={bridge.setupCommands.install}
              />
            </div>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
          {bridge.management?.enrolled && onUpdateAgent ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!bridge.agentUpdate?.offered}
                    onClick={onUpdateAgent}
                  >
                    <Download className="h-4 w-4" /> {t("bridge.upd.button")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {bridge.agentUpdate?.offered
                  ? t("nodes.agentUpdateTip", {
                      version: bridge.agentUpdate.offered.version,
                    })
                  : t("bridge.upd.noOffer")}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Button type="button" variant="secondary" size="sm" onClick={onRename}>
            <Pencil className="h-4 w-4" /> {t("nodes.edit")}
          </Button>
          <div className="ml-auto">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={t("bridge.delete")}
                  onClick={onDelete}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("bridge.delete")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
    </TooltipProvider>
  );

  if (embedded) {
    return <div className="space-y-3">{content}</div>;
  }

  return (
    <Card id={bridgeCardAnchor(bridge.id)} tabIndex={-1} className="scroll-mt-4">
      <CardContent className="space-y-3 p-4">{content}</CardContent>
    </Card>
  );
}

function BridgePanelDnsDetails({ bridge, t }: { bridge: Bridge; t: Translate }) {
  const panelDns = bridge.panelDns;
  const state = panelDns?.state ?? "unconfigured";
  const hostname = panelDns?.hostname ?? bridge.panelDnsHostname ?? null;
  const doorMode = bridge.panelDoorMode ?? bridge.panelDoorSetup?.mode ?? "direct";
  const doorSetup = bridge.panelDoorSetup;
  return (
    <details
      className="rounded-md border px-2 py-1.5"
      open={
        state === "https_unreachable" ||
        state === "dns_mismatch" ||
        (doorSetup !== undefined && doorSetup.mode !== "direct")
      }
    >
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-xs font-medium">
        <span>{t("bridge.panelDnsIpv4")}</span>
        <span className="flex items-center gap-1.5">
          {hostname ? (
            <span className="font-mono text-muted-foreground">{hostname}</span>
          ) : null}
          {doorMode !== "direct" ? (
            <Badge variant="secondary" className="font-mono text-[10px]">
              {doorMode} :{bridge.panelDoorLocalPort ?? BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT}
            </Badge>
          ) : null}
          <Badge variant={PANEL_DNS_VARIANT[state]}>
            {t(`bridge.panelDns.state.${state}`)}
          </Badge>
        </span>
      </summary>
      <div className="mt-2 space-y-1.5">
        {hostname && state === "active" ? (
          <p className="text-xs text-success">
            {t("bridge.panelDns.activeHint", { hostname })}
          </p>
        ) : null}
        {hostname && state === "https_unreachable" ? (
          <Callout tone="danger" className="text-xs">
            {t("bridge.panelDns.unreachableHint", { hostname })}
          </Callout>
        ) : null}
        {hostname && state === "dns_mismatch" ? (
          <Callout tone="warning" className="text-xs">
            {t("bridge.panelDns.mismatchHint", { hostname })}
          </Callout>
        ) : null}
        <CommandBlock label={t("bridge.panelDnsIpv4")} command={bridge.publicIpv4} hideLabel />
        <p className="text-xs text-muted-foreground">{t("bridge.panelDnsIpv4Hint")}</p>
        {doorSetup && doorSetup.mode !== "direct" ? (
          <div className="space-y-2 rounded-md border bg-well/60 p-2">
            <p className="text-xs font-medium">{t("bridge.panelDoor.setupTitle")}</p>
            <p className="text-[11px] text-muted-foreground">{t("bridge.panelDoor.setupHint")}</p>
            {doorSetup.tunnelCommand ? (
              <CommandBlock
                label={t("bridge.panelDoor.tunnelCmdLabel")}
                command={doorSetup.tunnelCommand}
              />
            ) : null}
            <CommandBlock
              label={t("bridge.panelDoor.haproxySnippetLabel")}
              command={doorSetup.haproxyBackendSnippet}
            />
          </div>
        ) : null}
      </div>
    </details>
  );
}

/**
 * The bridge-agent's side of the card: version, frps and the last poll.
 * Presentational and free of secrets: the enrollment credential is never part
 * of the bridge payload.
 */
function BridgeMetricsView({ bridge, t, lang }: { bridge: Bridge; t: Translate; lang: Lang }) {
  const metrics = bridge.managementStatus === "ok" ? bridge.metrics : undefined;
  const host = metrics?.host;
  const traffic = metrics?.trafficToday;
  const latency = metrics?.agentLatencyMs;
  const rows: MetricRow[] = [];
  if (host) {
    const memUsed = Math.max(0, host.memoryTotalBytes - host.memoryFreeBytes);
    rows.push(
      [
        t("nodes.metrics.cpu"),
        host.cpuUsedPercent === null ? "—" : `${host.cpuUsedPercent}%`,
        undefined,
        metricBar(barFraction(host.cpuUsedPercent, 100)),
      ],
      [
        t("bridge.metrics.freeMemory"),
        `${metricBytes(host.memoryFreeBytes, lang)} / ${metricBytes(host.memoryTotalBytes, lang)}`,
        undefined,
        metricBar(barFraction(memUsed, host.memoryTotalBytes)),
      ],
      [
        t("nodes.metrics.disk"),
        host.diskUsedPercent == null
          ? "—"
          : `${host.diskUsedPercent}% (${metricBytes(host.diskAvailableBytes, lang)} ${t("nodes.metrics.free")})`,
        undefined,
        metricBar(barFraction(host.diskUsedPercent, 100)),
      ],
    );
  }
  if (latency !== undefined) {
    rows.push([
      t("nodes.metrics.agentLatency"),
      `${latency} ms`,
      undefined,
      metricBar(barFraction(latency, METRIC_BAR_SCALES.agentLatencyMs)),
    ]);
  }
  return (
    <div className="space-y-2 border-t pt-2">
      {metrics?.frpsTls ? <BridgeTlsView status={metrics.frpsTls} t={t} lang={lang} /> : null}
      <NodeCardSection icon={Cpu}>{t("nodes.metrics.title")}</NodeCardSection>
      {rows.length > 0 ? <MetricGrid rows={rows} /> : null}
      {!host ? <p className="text-xs text-muted-foreground">{t("bridge.metrics.unavailable")}</p> : null}
      {traffic ? (
        <>
          <NodeCardSection icon={ArrowDownUp}>{t("bridge.metrics.trafficToday")}</NodeCardSection>
          <MetricGrid rows={[
            [t("bridge.metrics.trafficIn"), metricBytes(traffic.inBytes, lang), undefined, null],
            [t("bridge.metrics.trafficOut"), metricBytes(traffic.outBytes, lang), undefined, null],
          ]} />
        </>
      ) : null}
    </div>
  );
}

function BridgeTlsView({ status, t, lang }: {
  status: BridgeFrpsTlsStatus;
  t: Translate;
  lang: Lang;
}) {
  if (status.state === "unconfigured") {
    return <p className="text-xs text-muted-foreground">{t("bridge.tls.unconfigured")}</p>;
  }
  if (status.state === "failed") {
    return <Callout tone="danger" className="text-xs">{t(`bridge.tls.${status.reason}`)}</Callout>;
  }
  return (
    <div className="space-y-1 text-xs">
      <p>{t("bridge.tls.expiresAt", { date: formatDateTime(status.expiresAt, lang) })}</p>
      {status.expiresSoon || status.matchesDeployed === false ? (
        <Callout tone="warning" className="text-xs">
          {status.expiresSoon ? <p>{t("bridge.tls.expiresSoon")}</p> : null}
          {status.matchesDeployed === false ? <p>{t("bridge.tls.mismatch")}</p> : null}
        </Callout>
      ) : null}
    </div>
  );
}

export function BridgeManagementView({
  bridge,
  t,
  lang,
}: {
  bridge: Bridge;
  t: Translate;
  lang: Lang;
}) {
  const management = bridge.management;
  if (!management || !management.enrolled) {
    return <p className="text-xs text-muted-foreground">{t("bridge.mgmt.notEnrolled")}</p>;
  }
  const when = (iso: string | null) =>
    iso ? formatDateTime(iso, lang) : t("bridge.mgmt.never");
  const frps =
    bridge.frpsEnabled === false
      ? t("bridge.frps.disabledBadge")
      : management.frpsReachable === null
        ? t("bridge.mgmt.frpsUnknown")
        : management.frpsReachable
          ? t("bridge.mgmt.frpsReachable", { version: management.frpsVersion ?? "frps" })
          : t("bridge.mgmt.frpsUnreachable");
  const wtVersions = Array.from(
    new Set(
      bridge.routes
        .filter((r) => r.transport === "wytunnel" && r.telemetry?.version)
        .map((r) => r.telemetry!.version!),
    ),
  );
  const hasWytunnel =
    bridge.defaultTransport === "wytunnel" ||
    bridge.routes.some((r) => r.transport === "wytunnel");
  const wypieVersions = Array.from(
    new Set(
      bridge.routes
        .filter((r) => r.transport === "wypie" && r.telemetry?.version)
        .map((r) => r.telemetry!.version!),
    ),
  );
  const hasWypie =
    bridge.defaultTransport === "wypie" ||
    bridge.routes.some((r) => r.transport === "wypie");
  return (
    <dl className="space-y-1.5 text-xs text-muted-foreground">
      <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
        <dt>{t("bridge.mgmt.agent")}</dt>
        <dd className="truncate text-right font-mono text-foreground">{management.agentVersion ?? t("bridge.unknown")}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
        <dt>{t("bridge.mgmt.frps")}</dt>
        <dd className="truncate text-right text-foreground">{frps}</dd>
      </div>
      {hasWypie ? (
        <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
          <dt>{t("bridge.transport.wypie")}</dt>
          <dd className="truncate text-right font-mono text-foreground">
            {wypieVersions.length > 0
              ? wypieVersions.map((v) => (v.startsWith("v") ? v : `v${v}`)).join(", ")
              : t("bridge.unknown")}
          </dd>
        </div>
      ) : null}
      {hasWytunnel ? (
        <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
          <dt>{t("bridge.mgmt.wytunnel")}</dt>
          <dd className="truncate text-right font-mono text-foreground">
            {wtVersions.length > 0
              ? wtVersions.map((v) => (v.startsWith("v") ? v : `v${v}`)).join(", ")
              : t("bridge.unknown")}
          </dd>
        </div>
      ) : null}
      <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
        <dt>{t("bridge.mgmt.lastOk")}</dt>
        <dd className="truncate text-right text-foreground">{when(bridge.lastObservedAt)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
        <dt>{t("bridge.mgmt.lastPoll")}</dt>
        <dd className="truncate text-right text-foreground">{when(management.lastPollAttemptAt)}</dd>
      </div>
      {management.lastErrorCode ? (
        <div className="flex items-baseline justify-between gap-3 rounded-md border border-border/60 bg-well px-2 py-1 shadow-[var(--inset-shadow)]">
          <dt>{t("bridge.mgmt.problem")}</dt>
          <dd className="break-all text-right font-mono text-destructive">{management.lastErrorCode}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function EvidenceTime({ at, lang }: { at: string | null; lang: Lang }) {
  return at ? (
    <span className="text-muted-foreground">{formatDateTime(at, lang)}</span>
  ) : null;
}

async function runApplyRouteTransport(
  request: Requester,
  routeId: string,
  mode: "apply" | "stop",
  t: Translate,
  setBusyId: (id: string | null) => void,
  reload: () => Promise<void>,
): Promise<void> {
  setBusyId(routeId);
  try {
    const res = await applyRouteTransport(request, routeId, { mode });
    await reload();
    if (res.ok) {
      toast.success(
        mode === "stop"
          ? t("bridge.transport.stopped")
          : t("bridge.transport.applied", {
              transport: t(`bridge.transport.${res.transport}`),
              ip: res.nodeTargetIp,
            }),
      );
      if (res.connected === false) toast.warning(t("bridge.transport.notConnected"));
    } else {
      const failed = res.steps.find((s) => !s.ok);
      const detail = res.rolledBack
        ? t("bridge.transport.rolledBack")
        : failed
          ? `${failed.target}:${failed.action} — ${failed.message}`
          : t("bridge.transport.applyFailed");
      toast.error(detail);
    }
  } catch (cause) {
    toast.error(describeBridgeError(cause, t).message);
  } finally {
    setBusyId(null);
  }
}

export function BridgesSection({ infra, reachabilityBusy, onSetReachability }: {
  infra: BridgeInfra;
  reachabilityBusy: boolean;
  onSetReachability: (bridgeId: string, enabled: boolean) => Promise<void>;
}) {
  const { t, lang } = useT();
  const { request } = useAdminData();
  const [showAdd, setShowAdd] = React.useState(false);
  const [renaming, setRenaming] = React.useState<Bridge | null>(null);
  const [deleting, setDeleting] = React.useState<Bridge | null>(null);
  const [updating, setUpdating] = React.useState<Bridge | null>(null);
  const [editingRouteTransport, setEditingRouteTransport] =
    React.useState<EditableRouteTransportTarget | null>(null);
  const [applyingRouteId, setApplyingRouteId] = React.useState<string | null>(null);

  return (
    <section id={BRIDGES_ANCHOR} aria-labelledby="bridges-title" tabIndex={-1} className="min-w-0 scroll-mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="bridges-title" className="mr-auto text-base font-semibold">{t("bridge.title")}</h3>
        <Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus /> {t("bridge.add")}
        </Button>
      </div>

      {infra.failed ? (
        <Callout tone="danger">{t("bridge.loadFailed")}</Callout>
      ) : null}

      {infra.loading && infra.bridges.length === 0 ? (
        <Skeleton className="h-56 rounded-xl" />
      ) : infra.bridges.length === 0 ? (
        !infra.failed && <Card className="border-dashed">
          <CardContent className="space-y-1 p-4 text-sm">
            <p className="font-medium">{t("bridge.empty")}</p>
            <p className="text-muted-foreground">{t("bridge.emptyHint")}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {infra.bridges.map((bridge) => (
            <BridgeCardView
              key={bridge.id}
              bridge={bridge}
              t={t}
              lang={lang}
              latestWytunnelVersion={infra.wytunnelRelease?.version}
              latestWypieVersion={infra.wypieRelease?.version}
              onRename={() => setRenaming(bridge)}
              onDelete={() => setDeleting(bridge)}
              onUpdateAgent={() => setUpdating(bridge)}
              onEditRouteTransport={setEditingRouteTransport}
              applyingRouteId={applyingRouteId}
              onApplyRouteTransport={(routeId, mode) =>
                void runApplyRouteTransport(
                  request,
                  routeId,
                  mode,
                  t,
                  setApplyingRouteId,
                  infra.reload,
                )
              }
              reachabilityBusy={reachabilityBusy}
              onToggleReachability={(enabled) => void onSetReachability(bridge.id, enabled)}
            />
          ))}
        </div>
      )}

      <AddBridgeDialog
        open={showAdd}
        onClose={() => setShowAdd(false)}
        onDone={infra.reload}
        request={request}
      />
      <RenameBridgeDialog
        bridge={renaming}
        onClose={() => setRenaming(null)}
        onDone={infra.reload}
        request={request}
      />
      <BridgeTransportDialog
        route={editingRouteTransport}
        onClose={() => setEditingRouteTransport(null)}
        onDone={infra.reload}
        request={request}
      />
      <UpdateAgentDialog
        bridge={updating}
        onClose={() => setUpdating(null)}
        onDone={infra.reload}
        request={request}
      />
      <DeleteBridgeDialog
        bridge={deleting}
        onClose={() => setDeleting(null)}
        onDone={infra.reload}
        request={request}
      />
    </section>
  );
}

export type BridgeDetailDialogProps = {
  bridge: Bridge | null;
  onClose: () => void;
  onDone: () => Promise<void>;
  request: Requester;
  reachabilityBusy?: boolean;
  onSetReachability?: (bridgeId: string, enabled: boolean) => Promise<void>;
  onOpenNode?: (nodeId: string) => void;
};

/**
 * Contextual bridge detail modal for the Overview topology map.
 * Embeds `BridgeCardView` and wires rename, agent update, and delete dialogs.
 */
export function BridgeDetailDialog({
  bridge,
  onClose,
  onDone,
  request,
  reachabilityBusy,
  onSetReachability,
  onOpenNode,
}: BridgeDetailDialogProps) {
  const { t, lang } = useT();
  const [renaming, setRenaming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [updating, setUpdating] = React.useState(false);
  const [editingRouteTransport, setEditingRouteTransport] =
    React.useState<EditableRouteTransportTarget | null>(null);
  const [applyingRouteId, setApplyingRouteId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!bridge) {
      setRenaming(false);
      setDeleting(false);
      setUpdating(false);
      setEditingRouteTransport(null);
      setApplyingRouteId(null);
    }
  }, [bridge]);

  if (!bridge) return null;

  const hasSubDialog = renaming || deleting || updating || Boolean(editingRouteTransport);

  const handleDeleteDone = async () => {
    await onDone();
    onClose();
  };

  return (
    <>
      <Dialog
        open={Boolean(bridge)}
        onOpenChange={(next) => {
          if (!next && !hasSubDialog) onClose();
        }}
      >
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
          onInteractOutside={(e) => {
            if (hasSubDialog) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (hasSubDialog) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2 pr-6">
              <Cable aria-hidden className="size-4 shrink-0 text-primary" />
              <span className="truncate">{bridge.name}</span>
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono">{bridge.publicIpv4}</span>
              <Link
                href={bridgeSectionHref}
                prefetch={false}
                className="inline-flex shrink-0 items-center gap-1 text-primary underline-offset-2 hover:underline"
              >
                {t("ov.map.openBridges")}
              </Link>
            </DialogDescription>
          </DialogHeader>

          <BridgeCardView
            embedded
            bridge={bridge}
            t={t}
            lang={lang}
            onRename={() => setRenaming(true)}
            onDelete={() => setDeleting(true)}
            onUpdateAgent={() => setUpdating(true)}
            onEditRouteTransport={setEditingRouteTransport}
            applyingRouteId={applyingRouteId}
            onApplyRouteTransport={(routeId, mode) =>
              void runApplyRouteTransport(request, routeId, mode, t, setApplyingRouteId, onDone)
            }
            onOpenNode={onOpenNode}
            reachabilityBusy={reachabilityBusy}
            onToggleReachability={
              onSetReachability
                ? (enabled) => void onSetReachability(bridge.id, enabled)
                : undefined
            }
          />
        </DialogContent>
      </Dialog>

      <RenameBridgeDialog
        bridge={renaming ? bridge : null}
        onClose={() => setRenaming(false)}
        onDone={onDone}
        request={request}
      />
      <BridgeTransportDialog
        route={editingRouteTransport}
        onClose={() => setEditingRouteTransport(null)}
        onDone={onDone}
        request={request}
      />
      <UpdateAgentDialog
        bridge={updating ? bridge : null}
        onClose={() => setUpdating(false)}
        onDone={onDone}
        request={request}
      />
      <DeleteBridgeDialog
        bridge={deleting ? bridge : null}
        onClose={() => setDeleting(false)}
        onDone={handleDeleteDone}
        request={request}
      />
    </>
  );
}

type DialogDeps = {
  onClose: () => void;
  onDone: () => Promise<void>;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
};

function AddBridgeDialog({
  open,
  onClose,
  onDone,
  request,
}: DialogDeps & { open: boolean }) {
  const { t } = useT();
  const [name, setName] = React.useState("");
  const [ip, setIp] = React.useState("");
  const [panelDomain, setPanelDomain] = React.useState("");
  const [defaultTransport, setDefaultTransport] =
    React.useState<BridgeRouteTransport>("wytunnel");
  const [frpsEnabled, setFrpsEnabled] = React.useState(true);
  const [controlPort, setControlPort] = React.useState(
    String(BRIDGE_DEFAULT_CONTROL_TCP_PORT),
  );
  const [udpStart, setUdpStart] = React.useState(String(BRIDGE_DEFAULT_UDP_PORT_START));
  const [udpEnd, setUdpEnd] = React.useState(String(BRIDGE_DEFAULT_UDP_PORT_END));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName("");
    setIp("");
    setPanelDomain("");
    setDefaultTransport("wytunnel");
    setFrpsEnabled(true);
    setControlPort(String(BRIDGE_DEFAULT_CONTROL_TCP_PORT));
    setUdpStart(String(BRIDGE_DEFAULT_UDP_PORT_START));
    setUdpEnd(String(BRIDGE_DEFAULT_UDP_PORT_END));
    setError(null);
  }, [open]);

  const fits = poolCapacity(Number(udpStart), Number(udpEnd));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const trimmedDomain = panelDomain.trim();
      await createBridge(request, {
        name: name.trim(),
        publicIpv4: ip.trim(),
        controlTcpPort: Number(controlPort),
        udpPortStart: Number(udpStart),
        udpPortEnd: Number(udpEnd),
        defaultTransport,
        frpsEnabled,
        ...(trimmedDomain ? { panelDnsHostname: trimmedDomain } : {}),
      });
      toast.success(t("bridge.added"));
      onClose();
      await onDone();
    } catch (cause) {
      setError(describeBridgeError(cause, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("bridge.add")}</DialogTitle>
          <DialogDescription>{t("bridge.addDesc")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="bridge-name">{t("common.name")}</Label>
            <Input
              id="bridge-name"
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bridge-ip">{t("bridge.publicIpv4")}</Label>
            <Input
              id="bridge-ip"
              required
              inputMode="decimal"
              autoComplete="off"
              placeholder="198.51.100.10"
              value={ip}
              onChange={(event) => setIp(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bridge-panel-domain">{t("bridge.panelDnsHostname")}</Label>
            <Input
              id="bridge-panel-domain"
              maxLength={253}
              autoComplete="off"
              placeholder={t("bridge.panelDnsHostnamePlaceholder")}
              value={panelDomain}
              onChange={(event) => setPanelDomain(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t("bridge.transport.defaultLabel")}</Label>
            <Select
              value={defaultTransport}
              onValueChange={(value) => {
                const next = value as BridgeRouteTransport;
                setDefaultTransport(next);
                if (next === "frp_tcp") setFrpsEnabled(true);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wypie">{t("bridge.transport.wypie")}</SelectItem>
                <SelectItem value="wytunnel">{t("bridge.transport.wytunnel")}</SelectItem>
                <SelectItem value="frp_tcp" disabled={!frpsEnabled}>
                  {t("bridge.transport.frp_tcp")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-start justify-between gap-2 rounded-md border bg-well px-2.5 py-2 text-xs">
            <div className="space-y-0.5">
              <p className="font-medium">{t("bridge.frps.enabledLabel")}</p>
              <p className="text-muted-foreground">{t("bridge.frps.enabledHint")}</p>
            </div>
            <Switch
              checked={frpsEnabled}
              onCheckedChange={(checked) => {
                setFrpsEnabled(checked);
                if (!checked && defaultTransport === "frp_tcp") {
                  setDefaultTransport("wytunnel");
                }
              }}
            />
          </div>
          <details className="rounded-md border px-2 py-1.5">
            <summary className="cursor-pointer text-sm font-medium">
              {t("bridge.advanced")}
            </summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="bridge-control">{t("bridge.controlPort")}</Label>
                <Input
                  id="bridge-control"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={controlPort}
                  onChange={(event) => setControlPort(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bridge-udp-start">{t("bridge.udpStart")}</Label>
                <Input
                  id="bridge-udp-start"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={udpStart}
                  onChange={(event) => setUdpStart(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bridge-udp-end">{t("bridge.udpEnd")}</Label>
                <Input
                  id="bridge-udp-end"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={udpEnd}
                  onChange={(event) => setUdpEnd(event.target.value)}
                />
              </div>
            </div>
          </details>
          <p className="text-xs text-muted-foreground">
            {t("bridge.routesFit", { count: fits })}
          </p>
          {error ? (
            <Callout tone="danger" className="text-xs">
              {error}
            </Callout>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t("common.adding") : t("common.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameBridgeDialog({
  bridge,
  onClose,
  onDone,
  request,
}: DialogDeps & { bridge: Bridge | null }) {
  const { t } = useT();
  const [name, setName] = React.useState("");
  const [panelDomain, setPanelDomain] = React.useState("");
  const [panelDoorMode, setPanelDoorMode] = React.useState<BridgePanelDoorMode>("direct");
  const [panelDoorLocalPort, setPanelDoorLocalPort] = React.useState(
    BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT,
  );
  const [defaultTransport, setDefaultTransport] =
    React.useState<BridgeRouteTransport>("frp_tcp");
  const [frpsEnabled, setFrpsEnabled] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [applyingFrps, setApplyingFrps] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setName(bridge?.name ?? "");
    setPanelDomain(bridge?.panelDnsHostname ?? bridge?.panelDns?.hostname ?? "");
    setPanelDoorMode(bridge?.panelDoorMode ?? "direct");
    setPanelDoorLocalPort(bridge?.panelDoorLocalPort ?? BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT);
    setDefaultTransport(bridge?.defaultTransport ?? "frp_tcp");
    setFrpsEnabled(bridge?.frpsEnabled ?? true);
    setApplyingFrps(false);
    setError(null);
  }, [bridge?.id]);

  const applyFrpsHost = async () => {
    if (!bridge) return;
    if (!frpsEnabled && !window.confirm(t("bridge.frps.disableConfirm", { name: bridge.name }))) {
      return;
    }
    setApplyingFrps(true);
    setError(null);
    try {
      const res = await applyBridgeFrps(request, bridge.id, frpsEnabled);
      if (res.ok) {
        toast.success(t("bridge.frps.applySuccess"));
        await onDone();
      } else {
        setError(res.message);
      }
    } catch (cause) {
      setError(describeBridgeError(cause, t).message);
    } finally {
      setApplyingFrps(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bridge) return;
    setBusy(true);
    setError(null);
    try {
      const trimmedDomain = panelDomain.trim();
      await renameBridge(
        request,
        bridge.id,
        name.trim(),
        trimmedDomain ? trimmedDomain : null,
        { defaultTransport, frpsEnabled, panelDoorMode, panelDoorLocalPort },
      );
      toast.success(t("bridge.renamed"));
      onClose();
      await onDone();
    } catch (cause) {
      setError(describeBridgeError(cause, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(bridge)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("bridge.rename")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="bridge-edit-name">{t("common.name")}</Label>
            <Input
              id="bridge-edit-name"
              aria-label={t("common.name")}
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bridge-edit-domain">{t("bridge.panelDnsHostname")}</Label>
            <Input
              id="bridge-edit-domain"
              maxLength={253}
              autoComplete="off"
              placeholder={t("bridge.panelDnsHostnamePlaceholder")}
              value={panelDomain}
              onChange={(event) => setPanelDomain(event.target.value)}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("bridge.panelDoor.modeLabel")}</Label>
              <Select
                value={panelDoorMode}
                onValueChange={(value) => setPanelDoorMode(value as BridgePanelDoorMode)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="direct">{t("bridge.panelDoor.mode.direct")}</SelectItem>
                  <SelectItem value="auto">{t("bridge.panelDoor.mode.auto")}</SelectItem>
                  <SelectItem value="tunnel">{t("bridge.panelDoor.mode.tunnel")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {panelDoorMode !== "direct" ? (
              <div className="space-y-1.5">
                <Label htmlFor="bridge-edit-door-port">{t("bridge.panelDoor.localPort")}</Label>
                <Input
                  id="bridge-edit-door-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={panelDoorLocalPort}
                  onChange={(event) =>
                    setPanelDoorLocalPort(
                      Math.max(1024, Math.min(65535, Number(event.target.value) || 14443)),
                    )
                  }
                />
              </div>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label>{t("bridge.transport.defaultLabel")}</Label>
            <Select
              value={defaultTransport}
              onValueChange={(value) => {
                const next = value as BridgeRouteTransport;
                setDefaultTransport(next);
                if (next === "frp_tcp") setFrpsEnabled(true);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wypie">{t("bridge.transport.wypie")}</SelectItem>
                <SelectItem value="wytunnel">{t("bridge.transport.wytunnel")}</SelectItem>
                <SelectItem value="frp_tcp" disabled={!frpsEnabled}>
                  {t("bridge.transport.frp_tcp")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 rounded-md border bg-well px-2.5 py-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-medium">{t("bridge.frps.enabledLabel")}</p>
                <p className="text-muted-foreground">{t("bridge.frps.enabledHint")}</p>
              </div>
              <Switch
                checked={frpsEnabled}
                onCheckedChange={(checked) => {
                  setFrpsEnabled(checked);
                  if (!checked && defaultTransport === "frp_tcp") {
                    setDefaultTransport("wytunnel");
                  }
                }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={busy || applyingFrps}
                onClick={() => void applyFrpsHost()}
              >
                <Play className="size-3" />
                {applyingFrps ? t("bridge.transport.applying") : t("bridge.frps.applyHost")}
              </Button>
            </div>
            <details className="rounded border border-border/60 bg-card/60 px-2 py-1">
              <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground">
                {t("bridge.manualCommandsFallback")}
              </summary>
              <div className="mt-1.5 space-y-1">
                <p className="text-muted-foreground">
                  {frpsEnabled ? t("bridge.frps.enableCmdHint") : t("bridge.frps.disabledHint")}
                </p>
                <CommandBlock
                  label={frpsEnabled ? t("bridge.frps.enabledLabel") : t("bridge.wytunnel.disableFrpsCmd")}
                  command={
                    frpsEnabled
                      ? "sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --enable"
                      : "sudo bash /opt/amnezia-bridge/scripts/toggle-frps.sh --disable"
                  }
                  hideLabel
                />
              </div>
            </details>
          </div>
          {error ? (
            <Callout tone="danger" className="text-xs">
              {error}
            </Callout>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteBridgeDialog({
  bridge,
  onClose,
  onDone,
  request,
}: DialogDeps & { bridge: Bridge | null }) {
  const { t } = useT();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setError(null), [bridge]);

  const submit = async () => {
    if (!bridge) return;
    setBusy(true);
    setError(null);
    try {
      await deleteBridge(request, bridge.id);
      toast.success(t("bridge.deleted"));
      onClose();
      await onDone();
    } catch (cause) {
      // BRIDGE_HAS_ROUTES arrives here as its readable message; the list is
      // reloaded because a stale route list is the usual reason for it.
      const described = describeBridgeError(cause, t);
      setError(described.message);
      if (described.code === "BRIDGE_HAS_ROUTES") await onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(bridge)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("bridge.deleteTitle", { name: bridge?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("bridge.deleteDesc")}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Callout tone="danger" className="text-xs">
            {error}
          </Callout>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => void submit()}
          >
            {t("bridge.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
