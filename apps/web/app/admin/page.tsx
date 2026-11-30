"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Check,
  Cpu,
  Globe,
  KeyRound,
  Moon,
  Server,
  ShieldCheck,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { adoptNodeEgressMode, formatEntryExit } from "@/lib/egress-api";
import { formatDate } from "@/lib/format";
import {
  INACTIVE_DAYS,
  formatLastSeen,
  summarizeStaleKeys,
  type StaleKeySummary,
} from "@/lib/activity";
import { cn } from "@/lib/utils";
import { TrafficSummary } from "@/components/traffic-summary";
import {
  InlineTraffic,
  TrafficBytes,
  TrafficSplit,
} from "@/components/inline-traffic";
import { useAdminData, type AdminNode } from "@/components/admin/admin-data";
import { effectiveKeyLimitMode } from "@/lib/key-quota";
import { nodesHealthyValue } from "@/lib/overview-nodes";
import { PanelUpdateCard } from "@/components/admin/panel-update-card";
import { NodeCardSection } from "@/components/admin/node-card-section";
import {
  NodeCheckChips,
  type NodeCheckResult,
} from "@/components/admin/node-check-chips";
import {
  METRIC_WARNINGS,
  cpuCell,
  metricBytes,
} from "@/components/admin/node-metrics";
import { OverviewBridgesBlock } from "@/components/admin/overview-bridges";
import { BridgeDetailDialog } from "@/components/admin/bridges-tab";
import { FleetTopologyMap } from "@/components/admin/fleet-topology-map";
import { NodeDetailDialog } from "@/components/admin/node-detail-dialog";
import {
  NodeTopologyDialog,
  type NodeTopologyFocus,
} from "@/components/admin/node-topology-dialog";
import {
  OverviewAttentionShelf,
  OverviewStatusStrip,
  summarizeFleetHealth,
} from "@/components/admin/overview-status-strip";
import { NodePublicAddress } from "@/components/admin/node-public-address";
import { useBridgeInfra, type NodeRouteLabel } from "@/components/admin/use-bridge-infra";
import { useReachability } from "@/components/admin/use-reachability";
import { useServiceChecks } from "@/components/admin/use-service-checks";
import { useT } from "@/lib/i18n/provider";
import type { AdminReachabilityNode } from "@/lib/types";
import type { NodeEgressIp } from "@amnezia/contracts";

const METRIC_TONE: Record<string, string> = {
  "chart-1": "bg-chart-1/12 text-chart-1",
  "chart-2": "bg-chart-2/15 text-chart-2",
  "chart-3": "bg-chart-3/15 text-chart-3",
  "chart-4": "bg-chart-4/15 text-chart-4",
  "chart-5": "bg-chart-5/12 text-chart-5",
};

const BAR_TONE = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
];

const PROTOCOL_LABEL: Record<string, string> = {
  awg2: "protocol.awg2",
  awg3: "protocol.awg3",
};
const PROFILE_LABEL: Record<string, string> = {
  full_tunnel: "route.full_tunnel",
  ru_blacklist: "route.ru_blacklist",
};
const STATE_LABEL: Record<string, string> = {
  active: "ov.stateActive",
  disabled: "ov.stateDisabled",
  provisioning: "ov.stateProvisioning",
  revoking: "ov.stateRevoking",
  revoked: "ov.stateRevoked",
  failed: "ov.stateFailed",
};

export default function AdminOverviewPage() {
  const { overview, users, requests, nodes, keys, policy, loading, action, request, reload } =
    useAdminData();
  // The same fetch the nodes page uses, so the two surfaces cannot disagree
  // about what a server last answered.
  const serviceChecks = useServiceChecks();
  const reachability = useReachability();
  const infra = useBridgeInfra();
  const [adoptingNodeId, setAdoptingNodeId] = React.useState<string | null>(null);
  const [activeBridgeId, setActiveBridgeId] = React.useState<string | null>(null);
  const [activeNodeId, setActiveNodeId] = React.useState<string | null>(null);
  const [activeTopology, setActiveTopology] = React.useState<{
    nodeId: string;
    focus: NodeTopologyFocus | null;
  } | null>(null);
  const [bridgeReachabilityBusy, setBridgeReachabilityBusy] = React.useState(false);
  const { t, lang } = useT();

  const activeBridge = React.useMemo(
    () => (activeBridgeId ? infra.bridges.find((b) => b.id === activeBridgeId) ?? null : null),
    [infra.bridges, activeBridgeId],
  );
  const activeNode = React.useMemo(
    () => (activeNodeId ? nodes.find((n) => n.id === activeNodeId) ?? null : null),
    [nodes, activeNodeId],
  );
  const topologyNode = React.useMemo(
    () => (activeTopology ? nodes.find((n) => n.id === activeTopology.nodeId) ?? null : null),
    [nodes, activeTopology],
  );

  const setBridgeReachability = React.useCallback(
    async (bridgeId: string, enabled: boolean) => {
      setBridgeReachabilityBusy(true);
      try {
        await request(`/api/admin/vpn-bridges/${encodeURIComponent(bridgeId)}`, {
          method: "PATCH",
          body: JSON.stringify({ reachabilityEnabled: enabled }),
        });
        await Promise.all([infra.reload(), reachability.reload()]);
      } catch {
        toast.error(t("reachability.actionFailed"));
      } finally {
        setBridgeReachabilityBusy(false);
      }
    },
    [request, infra, reachability, t],
  );

  const onlinePeersByNode = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const key of keys) {
      if (typeof key.online !== "boolean") continue;
      const prev = map.get(key.nodeId) ?? 0;
      map.set(key.nodeId, prev + (key.online ? 1 : 0));
    }
    return map;
  }, [keys]);

  const egressFailuresByNode = React.useMemo(() => {
    const byNode = new Map<
      string,
      Map<string, Array<{ id: string; name: string; status: "failed" | "error" }>>
    >();
    for (const check of serviceChecks.checks) {
      if (!check.enabled) continue;
      for (const er of check.egressResults ?? []) {
        if (er.status === "ok") continue;
        let byExit = byNode.get(er.nodeId);
        if (!byExit) {
          byExit = new Map();
          byNode.set(er.nodeId, byExit);
        }
        const byId = byExit.get(er.egressIpId) ?? [];
        byId.push({ id: check.id, name: check.name, status: er.status });
        byExit.set(er.egressIpId, byId);
        const ipKey = `ip:${er.egressIpv4}`;
        const byIp = byExit.get(ipKey) ?? [];
        byIp.push({ id: check.id, name: check.name, status: er.status });
        byExit.set(ipKey, byIp);
      }
    }
    return byNode;
  }, [serviceChecks.checks]);

  /**
   * The verdicts worth showing on a summary card for one node.
   *
   * Empty unless a check exists at all AND this node takes part in checking:
   * a node with checking switched off has only stale verdicts, and a stale red
   * chip on the overview is worse than no chip. Individually disabled checks
   * drop out for the same reason — the nodes page keeps them, dimmed, because
   * that is where "this one is turned off here" is a fact you act on.
   */
  const visibleChecks = (node: AdminNode) => {
    if (node.checksEnabled === false) return [];
    const skipped = new Set(node.disabledCheckIds ?? []);
    return (serviceChecks.byNode.get(node.id) ?? []).filter(
      (result) => !skipped.has(result.id),
    );
  };

  const pending = requests.filter((request) => request.status === "pending");
  // A feature that is turned off still loads (as empty), so it is not unknown.
  const monitoringUnknown =
    reachability.loading || reachability.failed || serviceChecks.loading || serviceChecks.failed;
  const fleetHealth = React.useMemo(
    () =>
      summarizeFleetHealth({
        overview,
        nodes,
        reachability: reachability.view,
        serviceChecks: serviceChecks.checks,
        pendingQuotaCount: pending.length,
        monitoringUnknown,
      }),
    [overview, nodes, reachability.view, serviceChecks.checks, pending.length, monitoringUnknown],
  );
  const adoptHostMode = React.useCallback(
    async (nodeId: string) => {
      setAdoptingNodeId(nodeId);
      try {
        await adoptNodeEgressMode(request, nodeId);
        toast.success(t("egress.modeAdopted"));
        await reload();
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : t("adminData.actionFailed"));
      } finally {
        setAdoptingNodeId(null);
      }
    },
    [request, reload, t],
  );
  const userEmail = (id: string) =>
    users.find((user) => user.id === id)?.email ?? id;
  // The mode the API will approve under: the user's override, else the global.
  const modeFor = (userId: string) =>
    effectiveKeyLimitMode(
      policy.keyLimitMode,
      users.find((entry) => entry.id === userId)?.policyOverride?.keyLimitMode,
    );
  // The limit the request builds on, resolved the way the backend resolves it.
  // Per-node mode: the per-node entry for a per-server request, then the flat
  // override, then the global default. Global mode: the pool, whatever the
  // request targeted. So the admin sees "have now → requested".
  const currentLimit = (userId: string, nodeId: string | null) => {
    const user = users.find((entry) => entry.id === userId);
    const perNode =
      nodeId && modeFor(userId) === "per_node"
        ? user?.nodeKeyLimits?.[nodeId]
        : undefined;
    return perNode ?? user?.keyLimitOverride ?? policy.defaultKeyLimit;
  };

  // An every-server grant in per-node mode clears the user's per-node limits,
  // so the admin has to see that before approving. Global mode keeps them.
  const perNodeLimitCount = (userId: string) =>
    modeFor(userId) === "global"
      ? 0
      : Object.keys(
          users.find((entry) => entry.id === userId)?.nodeKeyLimits ?? {},
        ).length;

  const [now] = React.useState(() => Date.now());
  /**
   * Dead weight on the fleet, judged one key at a time.
   *
   * This block used to collapse each user to their single most recent key and
   * ask whether the PERSON had disappeared, which made a user with one live
   * phone and five abandoned laptop keys read as fully active — the five dead
   * peers never appeared anywhere. The criterion is now the key's own last
   * handshake (see `classifyKeyActivity`), and the headline number counts keys,
   * because a key is what holds a peer slot on a node and a key is what the
   * cleanup removes. The list under it is still per user, because that is the
   * surface the cleanup is performed on.
   *
   * Disabled accounts are included on purpose: their keys still hold peers.
   */
  const stale = React.useMemo(() => {
    const keysByOwner = new Map<string, typeof keys>();
    for (const key of keys) {
      const list = keysByOwner.get(key.ownerId);
      if (list) list.push(key);
      else keysByOwner.set(key.ownerId, [key]);
    }
    const owners: Array<{ user: (typeof users)[number]; summary: StaleKeySummary }> =
      [];
    let staleKeys = 0;
    let neverUsed = 0;
    let freshKeys = 0;
    for (const user of users) {
      const summary = summarizeStaleKeys(keysByOwner.get(user.id) ?? [], now);
      freshKeys += summary.fresh;
      if (summary.stale === 0) continue;
      staleKeys += summary.stale;
      neverUsed += summary.never;
      owners.push({ user, summary });
    }
    owners.sort(
      (a, b) =>
        b.summary.stale - a.summary.stale ||
        (a.summary.oldestStaleSince ?? 0) - (b.summary.oldestStaleSince ?? 0),
    );
    return { owners, staleKeys, neverUsed, freshKeys };
  }, [users, keys, now]);

  const metrics: Array<{
    label: string;
    value: React.ReactNode;
    sub?: React.ReactNode;
    icon: React.ComponentType<{ className?: string }>;
    tone: string;
    attention: boolean;
  }> = [
    {
      label: t("ov.activeKeys"),
      value: overview?.activeKeys ?? keys.length,
      icon: KeyRound,
      tone: "chart-1",
      attention: false,
    },
    {
      label: t("ov.onlineNow"),
      value: overview?.onlineDevices ?? 0,
      icon: Wifi,
      tone: "chart-2",
      attention: false,
    },
    {
      label: t("ov.totalTraffic"),
      value: overview ? (
        <TrafficBytes bytes={overview.totalTrafficBytes ?? "0"} strong />
      ) : (
        "—"
      ),
      sub: overview ? (
        <TrafficSplit
          pair={{
            receivedBytes: overview.totalReceivedBytes ?? "0",
            sentBytes: overview.totalSentBytes ?? "0",
          }}
        />
      ) : null,
      icon: ArrowUpDown,
      tone: "chart-5",
      attention: false,
    },
    {
      label: t("ov.users"),
      value: overview?.totalUsers ?? users.length,
      sub: overview
        ? t("ov.usersSub", {
            active: overview.activeUsers ?? 0,
            disabled: overview.disabledUsers ?? 0,
          })
        : null,
      icon: Users,
      tone: "chart-3",
      attention: false,
    },
    {
      label: t("ov.nodesHealthy"),
      value: nodesHealthyValue(overview, nodes.length),
      icon: Server,
      tone: "chart-4",
      attention: false,
    },
    {
      label: t("ov.quotaRequests"),
      value: overview?.pendingQuotaRequests ?? pending.length,
      icon: AlertTriangle,
      tone: "chart-1",
      attention: (overview?.pendingQuotaRequests ?? pending.length) > 0,
    },
  ];

  return (
    <div className="space-y-5">
      {!loading ? (
        <div className="space-y-2.5">
          <OverviewStatusStrip summary={fleetHealth} t={t} />
          <OverviewAttentionShelf
            items={fleetHealth.attention}
            adoptingId={adoptingNodeId}
            onAdoptDrift={(nodeId) => void adoptHostMode(nodeId)}
            t={t}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map((metric) => (
          <Card
            key={metric.label}
            className="transition-shadow hover:shadow-md"
          >
            <CardContent className="flex items-center justify-between gap-2.5 p-3">
              <div className="min-w-0">
                <p className="truncate text-[11px] text-muted-foreground">{metric.label}</p>
                <p className="tabular truncate font-display text-xl font-semibold">
                  {loading ? "—" : metric.value}
                </p>
                {!loading && metric.sub ? (
                  <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                    {metric.sub}
                  </p>
                ) : null}
              </div>
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                  metric.attention
                    ? "bg-warning/20 text-warning"
                    : METRIC_TONE[metric.tone],
                )}
              >
                <metric.icon className="h-4 w-4" />
              </span>
            </CardContent>
          </Card>
        ))}
      </div>

      {loading && nodes.length === 0 ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : (
        <FleetTopologyMap
          nodes={nodes}
          bridges={infra.bridges}
          routeByNode={infra.routeByNode}
          serviceChecks={serviceChecks.checks}
          reachability={reachability.view}
          activeKeysCount={overview?.activeKeys ?? keys.length}
          onlineDevicesCount={overview?.onlineDevices ?? 0}
          onOpenBridge={(bridgeId) => setActiveBridgeId(bridgeId)}
          onOpenNode={(nodeId) => setActiveNodeId(nodeId)}
          onOpenVariant={(nodeId, endpointId) =>
            setActiveTopology({ nodeId, focus: { kind: "variant", id: endpointId } })
          }
          onOpenExit={(nodeId, exitId) =>
            setActiveTopology({ nodeId, focus: { kind: "exit", id: exitId } })
          }
        />
      )}

      <div className="grid gap-3 lg:grid-cols-3">
        <DistributionCard
          title={t("ov.byProtocol")}
          data={overview?.keysByProtocol}
          labels={PROTOCOL_LABEL}
        />
        <DistributionCard
          title={t("ov.byRouting")}
          data={overview?.keysByProfile}
          labels={PROFILE_LABEL}
        />
        <DistributionCard
          title={t("ov.byStatus")}
          data={overview?.keysByState}
          labels={STATE_LABEL}
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold">
            <Server className="h-4 w-4 text-chart-1" />
            {t("ov.serversTitle")}
            <span className="tabular text-sm font-normal text-muted-foreground">
              {nodes.length}
            </span>
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin/nodes" prefetch={false}>
              {t("ov.showAll")} <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
          </div>
        ) : nodes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("ov.noServers")}</p>
        ) : (
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {nodes.map((node) => (
              <OverviewNodeCard
                key={node.id}
                node={node}
                checkResults={visibleChecks(node)}
                route={infra.routeByNode.get(node.id)}
                onlinePeers={onlinePeersByNode.get(node.id)}
                reachabilityNode={reachability.byNode.get(node.id)}
                probeFailThreshold={reachability.view?.probe?.failThreshold ?? 2}
                egressFailures={egressFailuresByNode.get(node.id)}
                onOpenDetail={() => setActiveNodeId(node.id)}
              />
            ))}
          </div>
        )}
      </div>

      <OverviewBridgesBlock bridges={overview?.bridges} t={t} />

      <TrafficSummary
        endpoint="/api/admin/traffic"
        title={t("ov.trafficSummary")}
      />

      <Card>
        <CardContent className="p-0">
          <div className="flex items-start justify-between gap-2 px-5 py-4">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 font-semibold">
                <Moon className="h-4 w-4 text-chart-3" />
                {t("ov.staleKeysTitle", { days: INACTIVE_DAYS })}
                <span className="tabular text-sm font-normal text-muted-foreground">
                  {stale.staleKeys}
                </span>
              </h2>
              {stale.staleKeys > 0 ? (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("ov.staleKeysSub", { users: stale.owners.length })}
                  {/* Only when there are any: "0 never connected" is noise, and
                      the two kinds of stale are worth separating exactly when
                      one of them is present. */}
                  {stale.neverUsed > 0
                    ? t("ov.staleKeysNever", { count: stale.neverUsed })
                    : null}
                </p>
              ) : null}
            </div>
            {stale.staleKeys > 0 ? (
              <Button asChild variant="ghost" size="sm">
                <Link
                  href="/admin/users?filter=stalekeys&sort=stale"
                  prefetch={false}
                >
                  {t("ov.showAll")} <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            ) : null}
          </div>
          {loading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : stale.staleKeys === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">
              {t("ov.staleKeysNone", { days: INACTIVE_DAYS })}
            </p>
          ) : (
            <ul className="divide-y">
              {stale.owners.slice(0, 6).map(({ user, summary }) => (
                <li
                  key={user.id}
                  className="flex items-center justify-between gap-3 px-5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {user.displayName || user.email}
                    </div>
                    {user.displayName ? (
                      <div className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </div>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="tabular rounded-full bg-chart-3/15 px-2 py-0.5 text-xs font-medium text-chart-3">
                      {t("ov.staleKeysOf", {
                        stale: summary.stale,
                        held: summary.held,
                      })}
                    </span>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {t("ov.staleOldest", {
                        age: formatLastSeen(summary.oldestStaleSince, now, lang),
                      })}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {/* A key issued this week has no handshake for the same reason an
              abandoned one does. It is deliberately not counted above, and
              saying so here is what keeps the number believable. */}
          {!loading && stale.freshKeys > 0 ? (
            <p className="border-t px-5 py-3 text-xs text-muted-foreground">
              {t("ov.staleKeysFreshNote", {
                count: stale.freshKeys,
                days: INACTIVE_DAYS,
              })}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="flex items-center justify-between px-5 py-4">
            <h2 className="flex items-center gap-2 font-semibold">
              <Activity className="h-4 w-4 text-muted-foreground" />
              {t("ov.quotaReqTitle")}
            </h2>
            <span className="text-sm text-muted-foreground">
              {pending.length}
            </span>
          </div>
          {loading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("ov.colEmployee")}</TableHead>
                  <TableHead>{t("ov.colTarget")}</TableHead>
                  <TableHead>{t("ov.colLimitChange")}</TableHead>
                  <TableHead>{t("ov.colReason")}</TableHead>
                  <TableHead>{t("ov.colDate")}</TableHead>
                  <TableHead className="text-right">{t("common.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((request) => {
                  const nodeId = request.nodeId ?? null;
                  const limitNow = currentLimit(request.userId, nodeId);
                  const replacedPerNode =
                    nodeId === null ? perNodeLimitCount(request.userId) : 0;
                  return (
                    <TableRow key={request.id}>
                      <TableCell className="font-medium">
                        {userEmail(request.userId)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {nodeId && modeFor(request.userId) === "per_node" ? (
                          request.nodeName ?? nodeId
                        ) : (
                          <span>{t("ov.quotaTargetAll")}</span>
                        )}
                        {nodeId && modeFor(request.userId) === "global" ? (
                          <p className="text-xs leading-snug text-muted-foreground">
                            {t("ov.quotaTargetCoerced", {
                              node: request.nodeName ?? nodeId,
                            })}
                          </p>
                        ) : null}
                        {replacedPerNode > 0 ? (
                          <p className="text-xs leading-snug text-muted-foreground">
                            {t("ov.quotaReplacesPerNode", {
                              count: replacedPerNode,
                            })}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        <span className="text-muted-foreground">{limitNow}</span>
                        <span className="mx-1 text-muted-foreground">→</span>
                        <span className="font-semibold">
                          {request.requestedLimit}
                        </span>
                        <span className="ml-1 text-xs text-success">
                          (+{request.requestedLimit - limitNow})
                        </span>
                      </TableCell>
                      <TableCell className="max-w-xs text-sm text-muted-foreground">
                        {request.reason || "—"}
                      </TableCell>
                      <TableCell>{formatDate(request.createdAt, lang)}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void action(
                                "quota-requests",
                                request.id,
                                "approve",
                              )
                            }
                          >
                            <Check className="h-4 w-4" /> {t("ov.approve")}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={t("ov.reject")}
                            onClick={() =>
                              void action("quota-requests", request.id, "reject")
                            }
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {pending.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-muted-foreground"
                    >
                      {t("ov.noRequests")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <PanelUpdateCard />

      <BridgeDetailDialog
        bridge={activeBridge}
        onClose={() => setActiveBridgeId(null)}
        onDone={async () => {
          await Promise.all([infra.reload(), reload(), reachability.reload()]);
        }}
        request={request}
        reachabilityBusy={bridgeReachabilityBusy}
        onSetReachability={setBridgeReachability}
        onOpenNode={(nodeId) => {
          setActiveBridgeId(null);
          setActiveNodeId(nodeId);
        }}
      />
      <NodeDetailDialog
        node={activeNode}
        onClose={() => setActiveNodeId(null)}
        keys={keys}
        infra={infra}
        serviceChecks={serviceChecks}
        reachability={reachability}
        action={action}
        request={request}
        reload={reload}
        onOpenTopology={(nodeId, focus) => {
          setActiveNodeId(null);
          setActiveTopology({ nodeId, focus: focus ?? null });
        }}
        onOpenBridge={(bridgeId) => {
          setActiveNodeId(null);
          setActiveBridgeId(bridgeId);
        }}
      />
      <NodeTopologyDialog
        node={topologyNode}
        initialFocus={activeTopology?.focus ?? null}
        onClose={() => setActiveTopology(null)}
        request={request}
        reload={reload}
        onSavePublicEndpoint={async (nodeId, publicEndpoint) => {
          await request(`/api/admin/nodes/${nodeId}`, {
            method: "PATCH",
            body: JSON.stringify({ publicEndpoint }),
          });
          await Promise.all([reload(), reachability.reload()]);
        }}
      />
    </div>
  );
}

/**
 * One server, summarised.
 *
 * Deliberately a reading surface: the same header, the same metrics renderer
 * and the same public-address cell as the nodes page, so the two read as one
 * product — but none of the controls. Everything that changes a node (the
 * enable switch, reconcile, agent update, capacity, edit, delete, the per-check
 * switches) lives one click away behind "show all", and everything an operator
 * only needs while acting on a node (the agent's API URL, protocol and
 * capability chips, health/sync timestamps, the agent-update banner, the full
 * text of a failing check) went with it. What is left is the question this page
 * exists to answer: is this server healthy, reachable and carrying traffic.
 */
function OverviewNodeCard({
  node,
  checkResults,
  route,
  onlinePeers,
  reachabilityNode,
  probeFailThreshold,
  egressFailures,
  onOpenDetail,
}: {
  node: AdminNode;
  checkResults: NodeCheckResult[];
  route?: NodeRouteLabel;
  onlinePeers?: number;
  reachabilityNode?: AdminReachabilityNode;
  probeFailThreshold: number;
  egressFailures?: Map<string, Array<{ id: string; name: string; status: "failed" | "error" }>>;
  onOpenDetail?: () => void;
}) {
  const { t, lang } = useT();
  const peers = node.peerCount ?? 0;
  const fill = Math.min(100, (peers / Math.max(1, node.maxPeers)) * 100);
  const failing = checkResults.filter((result) => result.status !== "ok").length;
  const endpoints = node.publicEndpoints ?? [];
  const visibleEndpoints = endpoints.slice(0, 3);
  const hiddenCount = Math.max(0, endpoints.length - visibleEndpoints.length);

  const exitById = new Map<string, NodeEgressIp>(
    (node.egressIps ?? []).map((ip) => [ip.id, ip]),
  );
  const exitByIp = new Map<string, NodeEgressIp>(
    (node.egressIps ?? []).map((ip) => [ip.ipv4, ip]),
  );
  const reachabilityEndpointById = new Map(
    (reachabilityNode?.publicEndpoints ?? []).map((ep) => [ep.id, ep]),
  );
  const unhealthyExitCount = (node.egressIps ?? []).filter(
    (ip) =>
      ip.enabled &&
      (ip.hostState === "missing_ip" ||
        ip.hostState === "gateway_error" ||
        ip.hostState === "daemon_offline"),
  ).length;
  const nonHealthyDaemon =
    node.egressDaemonState === "conflict" ||
    node.egressDaemonState === "degraded" ||
    node.egressDaemonState === "unavailable";

  const metrics = node.metrics;
  const memLow =
    metrics?.memAvailableBytes != null &&
    Number(metrics.memAvailableBytes) < METRIC_WARNINGS.memAvailableBytes;
  const diskHigh =
    metrics?.diskUsedPercent != null &&
    metrics.diskUsedPercent >= METRIC_WARNINGS.diskUsedPercent;
  const pidsHigh =
    metrics?.agentPidsCurrent != null &&
    metrics.agentPidsMax != null &&
    metrics.agentPidsMax > 0 &&
    metrics.agentPidsCurrent / metrics.agentPidsMax >= METRIC_WARNINGS.pidsFraction;
  const cpu = metrics ? cpuCell(metrics, t) : null;

  return (
    <Card
      className={cn(
        "transition-shadow hover:shadow-md",
        !node.enabled && "opacity-80",
      )}
    >
      <CardContent className="flex flex-col gap-2.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg",
                node.lastError || node.modeDrift || node.egressDaemonState === "conflict"
                  ? "bg-destructive/12 text-destructive"
                  : node.enabled
                    ? "bg-success/15 text-success"
                    : "bg-muted text-muted-foreground",
              )}
            >
              <Server className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {onOpenDetail ? (
                  <button
                    type="button"
                    onClick={onOpenDetail}
                    className="cursor-pointer truncate text-left text-sm font-medium leading-tight hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
                  >
                    {node.publicName || node.name}
                  </button>
                ) : (
                  <p className="truncate text-sm font-medium leading-tight">
                    {node.publicName || node.name}
                  </p>
                )}
                {node.modeDrift ? (
                  <Badge variant="destructive" className="h-4 shrink-0 px-1 text-[10px]">
                    {t("egress.driftBadge")}
                  </Badge>
                ) : node.egressMode === "routed" ? (
                  <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px]">
                    Routed
                  </Badge>
                ) : null}
                {nonHealthyDaemon && !node.modeDrift && node.egressDaemonState ? (
                  <Badge
                    variant={node.egressDaemonState === "conflict" ? "destructive" : "warning"}
                    className="h-4 shrink-0 px-1 text-[10px]"
                  >
                    {t(`egress.daemon.${node.egressDaemonState}`)}
                  </Badge>
                ) : null}
                {unhealthyExitCount > 0 ? (
                  <Badge variant="destructive" className="h-4 shrink-0 px-1 text-[10px]">
                    {t("ov.nodeCard.exitIssueBadge", { count: unhealthyExitCount })}
                  </Badge>
                ) : null}
                {route ? (
                  <Badge variant="default" className="h-4 shrink-0 px-1.5 text-[10px]">
                    {t("ov.nodeCard.bridgeBadge", { name: route.bridgeName })}
                  </Badge>
                ) : null}
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {node.lastError ? (
                  <span className="text-destructive">{t("nodes.commError")}</span>
                ) : node.enabled ? (
                  t("nodes.working")
                ) : (
                  t("nodes.stopped")
                )}
                {node.publicName ? ` · ${node.name}` : null}
                {node.agentVersion ? ` · v${node.agentVersion}` : null}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span
              className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground"
              title={t("nodes.capacity")}
            >
              {peers}/{node.maxPeers}
            </span>
            {onlinePeers !== undefined ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums",
                  onlinePeers > 0
                    ? "bg-success/15 text-success"
                    : "bg-muted/70 text-muted-foreground",
                )}
              >
                {t("ov.nodeCard.onlinePeers", { count: onlinePeers })}
              </span>
            ) : null}
          </div>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-well shadow-[var(--inset-shadow)]">
          <div
            className={cn(
              "h-full rounded-full transition-all",
              fill > 0 && "min-w-[0.5rem]",
              fill >= 90 ? "bg-destructive" : fill >= 70 ? "bg-warning" : "bg-success",
            )}
            style={{ width: `${fill}%` }}
          />
        </div>

        {visibleEndpoints.length > 0 ? (
          <ul className="space-y-1 text-xs">
            {visibleEndpoints.map((ep) => {
              const pair = formatEntryExit(ep.publicAddress, ep.effectiveEgressIp);
              const rEp = reachabilityEndpointById.get(ep.id);
              const fails = rEp?.probeConsecutiveFailures ?? ep.probeConsecutiveFailures ?? 0;
              const incidentOpen = rEp?.incidentOpen ?? ep.incidentOpen ?? false;
              const egressMismatch = (rEp?.probeEgressMatch ?? ep.probeEgressMatch) === false;
              const reachState = rEp?.reachability?.state ?? ep.reachability?.state;
              const probeStatus = rEp?.probeStatus ?? ep.probeStatus;
              const exitObj =
                (ep.egressIpId ? exitById.get(ep.egressIpId) : undefined) ??
                (ep.effectiveEgressIp ? exitByIp.get(ep.effectiveEgressIp) : undefined) ??
                (node.egressDefaultIpId ? exitById.get(node.egressDefaultIpId) : undefined);
              const exitDotTone =
                !exitObj
                  ? null
                  : exitObj.hostState === "active"
                    ? "bg-success"
                    : exitObj.hostState === "pending" || exitObj.hostState === "daemon_offline"
                      ? "bg-warning"
                      : exitObj.hostState === "disabled"
                        ? "bg-muted-foreground/40"
                        : "bg-destructive";
              const failingExitChecks =
                (exitObj ? egressFailures?.get(exitObj.id) : undefined) ??
                (ep.egressIpId ? egressFailures?.get(ep.egressIpId) : undefined) ??
                (ep.effectiveEgressIp ? egressFailures?.get(`ip:${ep.effectiveEgressIp}`) : undefined) ??
                [];

              return (
                <li
                  key={ep.id}
                  className="space-y-1 rounded-md border border-border/50 bg-well px-2.5 py-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          egressMismatch || reachState === "blocked" || probeStatus === "failed" || incidentOpen
                            ? "bg-destructive"
                            : fails > 0 && !incidentOpen
                              ? "bg-warning"
                              : reachState === "ok" || probeStatus === "ok"
                                ? "bg-success"
                                : "bg-muted-foreground/40",
                        )}
                      />
                      <span className="break-words font-medium text-foreground">
                        {ep.name}
                      </span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {!incidentOpen && fails > 0 ? (
                        <Badge
                          variant="warning"
                          className="h-4 px-1.5 text-[10px] tabular-nums"
                        >
                          {t("ov.nodeCard.preAlertBadge", {
                            fails,
                            threshold: probeFailThreshold,
                          })}
                        </Badge>
                      ) : null}
                      {failingExitChecks.slice(0, 2).map((chk) => (
                        <Badge
                          key={chk.id}
                          variant={chk.status === "failed" ? "destructive" : "warning"}
                          className="h-4 px-1.5 text-[10px]"
                        >
                          {t("ov.nodeCard.serviceFailBadge", { name: chk.name })}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  {pair ? (
                    <div className="flex items-center gap-1.5 pl-3">
                      {exitDotTone ? (
                        <span
                          className={cn("size-1.5 shrink-0 rounded-full", exitDotTone)}
                          title={exitObj ? t(`egress.hostState.${exitObj.hostState}`) : undefined}
                        />
                      ) : null}
                      <code className="font-mono text-[11px] text-muted-foreground">
                        {pair}
                      </code>
                    </div>
                  ) : null}
                </li>
              );
            })}
            {hiddenCount > 0 ? (
              <li className="text-right text-[11px] text-muted-foreground">
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  {t("ov.nodeCard.moreVariants", { count: hiddenCount })}
                </Badge>
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="flex items-baseline justify-between gap-2 rounded-md border border-border/50 bg-well px-2 py-1 text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <Globe className="size-3 shrink-0" />
              {t("nodes.publicAddress")}
            </span>
            <span className="min-w-0 text-right text-foreground">
              <NodePublicAddress
                host={node.publicHost}
                ip={node.publicIp}
                resolvedAt={node.publicIpResolvedAt}
              />
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-border/50 bg-well px-2 py-1 text-[11px] tabular-nums">
          <span className="flex items-center gap-1 text-muted-foreground">
            <Cpu className="size-3" />
            {cpu ? cpu.value : "—"}
          </span>
          <span className={cn(memLow ? "font-medium text-destructive" : "text-muted-foreground")}>
            RAM {metrics ? `${metricBytes(metrics.memAvailableBytes, lang)} ${t("nodes.metrics.free")}` : "—"}
          </span>
          <span className={cn(diskHigh ? "font-medium text-destructive" : "text-muted-foreground")}>
            Disk {metrics?.diskUsedPercent != null ? `${metrics.diskUsedPercent}%` : "—"}
          </span>
          <span
            className={cn(
              metrics?.awg3Up === false
                ? "font-medium text-destructive"
                : "text-muted-foreground",
            )}
          >
            AWG3 {metrics?.awg3Up === null || !metrics ? "—" : metrics.awg3Up ? t("nodes.metrics.up") : t("nodes.metrics.down")}
          </span>
          {pidsHigh && metrics ? (
            <span className="font-medium text-destructive">
              PID {metrics.agentPidsCurrent}/{metrics.agentPidsMax}
            </span>
          ) : null}
        </div>

        {checkResults.length > 0 ? (
          <div className="space-y-1">
            <NodeCardSection
              icon={ShieldCheck}
              action={
                failing > 0 ? (
                  <span className="text-[11px] font-medium text-destructive">
                    {t("ov.checksFailing", { count: failing })}
                  </span>
                ) : null
              }
            >
              {t("nodes.checks.title")}
            </NodeCardSection>
            <NodeCheckChips results={checkResults} />
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs">
          <InlineTraffic
            today={node.traffic?.today}
            week={node.traffic?.week}
            month={node.traffic?.month}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function DistributionCard({
  title,
  data,
  labels,
}: {
  title: string;
  data?: Record<string, number>;
  labels: Record<string, string>;
}) {
  const { t } = useT();
  const entries = Object.entries(data ?? {}).filter(([, value]) => value > 0);
  const total = entries.reduce((acc, [, value]) => acc + value, 0);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <p className="text-sm font-semibold">{title}</p>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("common.noData")}</p>
        ) : (
          <div className="space-y-2">
            {entries
              .sort((a, b) => b[1] - a[1])
              .map(([key, value], index) => (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      {t(labels[key] ?? key)}
                    </span>
                    <span className="tabular font-medium">{value}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-well shadow-[var(--inset-shadow)]">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        // Anything above zero keeps a visible sliver.
                        value > 0 && "min-w-[0.5rem]",
                        BAR_TONE[index % BAR_TONE.length],
                      )}
                      style={{
                        width: `${total > 0 ? (value / total) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
