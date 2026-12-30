"use client";

import * as React from "react";
import {
  Cable,
  ChevronDown,
  Download,
  Play,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Square,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import {
  BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE,
  endpointBridgeModeSchema,
} from "@amnezia/contracts";
import type {
  Bridge,
  BridgeEligibility,
  BridgeRouteSummary,
  BridgeRouteTransport,
  InfrastructureBridgeItem,
  InfrastructureVpnItem,
  NodeBridgeRoute,
  NodeBridgeRoutes,
} from "@amnezia/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Callout, Hint } from "@/components/ui/hint";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BridgeRouteFacts } from "@/components/admin/bridge-route-view";
import {
  BridgeRouteTransportStrip,
  BridgeTransportDialog,
  type EditableRouteTransportTarget,
} from "@/components/admin/bridge-transport-dialog";
import { CommandBlock } from "@/components/admin/command-block";
import { useAdminData } from "@/components/admin/admin-data";
import {
  applyRouteTransport,
  fetchTestConfig,
  getEligibility,
  getNodeRoutes,
  listInfrastructure,
  prepareRoute,
  releaseRoute,
  setAddressBridgeMode,
  setNodeEndpoint,
  verifyRouteByOperator,
  verifyRouteByProbe,
  type Requester,
} from "@/lib/bridge-api";
import {
  bridgeEntry,
  bridgeNeedsHostSetup,
  describeBridgeError,
  registrationTone,
  verificationLabelKey,
  verificationTone,
} from "@/lib/bridge-ui";
import { ApiClientError } from "@/lib/api";
import { formatEntryExit } from "@/lib/egress-api";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/provider";
import type { KeyView } from "@/lib/types";

const DIRECT_VALUE = "direct";

async function executeApplyRouteTransport(
  request: Requester,
  routeId: string,
  mode: "apply" | "stop",
  t: (key: string, vars?: Record<string, string | number>) => string,
): Promise<string> {
  const res = await applyRouteTransport(request, routeId, { mode });
  if (!res.ok) {
    const failed = res.steps.find((s) => !s.ok);
    throw new Error(
      res.rolledBack
        ? `${t("bridge.transport.applyFailed")}: ${t("bridge.transport.rolledBack")}`
        : failed
          ? `${failed.target}:${failed.action} — ${failed.message}`
          : t("bridge.transport.applyFailed"),
    );
  }
  if (res.connected === false) toast.warning(t("bridge.transport.notConnected"));
  return mode === "stop"
    ? t("bridge.transport.stopped")
    : t("bridge.transport.applied", {
        transport: t(`bridge.transport.${res.transport}`),
        ip: res.nodeTargetIp,
      });
}
const bridgeOptionValue = (bridgeId: string): string => `bridge:${bridgeId}`;

type ProbeUnavailableCode =
  | "BRIDGE_PROBE_UNAVAILABLE"
  | "BRIDGE_PROBE_CAPABILITY_MISSING"
  | "BRIDGE_JOBS_DISABLED";

type Notice = { tone: "danger" | "success" | "warning" | "info"; text: string };

export async function saveRouteAssignment(
  request: Requester,
  nodeId: string,
  routeId: string | null,
  revision: number,
  registrationMarker?: string,
  options?: { force?: boolean },
) {
  if (routeId !== null && registrationMarker !== undefined) {
    await verifyRouteByOperator(request, routeId, registrationMarker);
  }
  return setNodeEndpoint(request, nodeId, routeId, revision, options);
}

/**
 * Sorts VPN servers in the admin's `nodeOrder` (mirroring `NodeOrderList`),
 * with unordered servers trailing alphabetically by name.
 */
function orderVpnItems(
  items: readonly InfrastructureVpnItem[],
  nodeOrder: readonly string[],
): InfrastructureVpnItem[] {
  const rank = new Map(nodeOrder.map((id, idx) => [id, idx]));
  return [...items].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Per-node route editor: lists every VPN server with a bridge dropdown right
 * across from it (modeled after `NodeOrderList` / `NodeSelect`), plus an inline
 * expandable panel per server for route preparation, verification, eligibility
 * and retiring-route cleanup.
 */
export function NodeRoutesEditor({ initialNodeId }: { initialNodeId: string | null }) {
  const { t } = useT();
  const { nodes, policy, request, reload: reloadAdmin } = useAdminData();
  const [expandedNodeId, setExpandedNodeId] = React.useState<string | null>(initialNodeId);
  const expandedNodeIdRef = React.useRef<string | null>(initialNodeId);
  const detailRequestSeqRef = React.useRef(0);
  const [vpnItems, setVpnItems] = React.useState<InfrastructureVpnItem[]>([]);
  const [bridges, setBridges] = React.useState<InfrastructureBridgeItem[]>([]);
  const [infraLoading, setInfraLoading] = React.useState(false);

  const [routes, setRoutes] = React.useState<NodeBridgeRoutes | null>(null);
  const [eligibility, setEligibility] = React.useState<BridgeEligibility | null>(null);
  const [testKeys, setTestKeys] = React.useState<KeyView[]>([]);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [editingTransport, setEditingTransport] =
    React.useState<EditableRouteTransportTarget | null>(null);

  const selectExpandedNode = React.useCallback((nextId: string | null) => {
    expandedNodeIdRef.current = nextId;
    setExpandedNodeId(nextId);
  }, []);

  // Follow `?node=<id>` when arriving from `/admin/nodes`.
  React.useEffect(() => {
    if (initialNodeId) selectExpandedNode(initialNodeId);
  }, [initialNodeId, selectExpandedNode]);

  const loadOverview = React.useCallback(async () => {
    setInfraLoading(true);
    try {
      const items = await listInfrastructure(request);
      setVpnItems(
        items.filter((item): item is InfrastructureVpnItem => item.kind === "vpn"),
      );
      setBridges(
        items.filter(
          (item): item is InfrastructureBridgeItem => item.kind === "bridge",
        ),
      );
    } catch (cause) {
      setNotice({ tone: "danger", text: describeBridgeError(cause, t).message });
    } finally {
      setInfraLoading(false);
    }
  }, [request, t]);

  React.useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadDetails = React.useCallback(
    async (id: string) => {
      const seq = ++detailRequestSeqRef.current;
      setDetailLoading(true);
      try {
        const [nextRoutes, nextEligibility, keys] = await Promise.all([
          getNodeRoutes(request, id),
          getEligibility(request, id),
          request<KeyView[]>("/api/keys"),
        ]);
        if (seq !== detailRequestSeqRef.current) return;
        setRoutes(nextRoutes);
        setEligibility(nextEligibility);
        setTestKeys(
          keys.filter(
            (key) => key.nodeId === id && key.protocol === "awg3" && key.state === "active",
          ),
        );
      } catch (cause) {
        if (seq !== detailRequestSeqRef.current) return;
        setNotice({ tone: "danger", text: describeBridgeError(cause, t).message });
      } finally {
        if (seq === detailRequestSeqRef.current) setDetailLoading(false);
      }
    },
    [request, t],
  );

  React.useEffect(() => {
    detailRequestSeqRef.current += 1;
    setRoutes(null);
    setEligibility(null);
    if (expandedNodeId) void loadDetails(expandedNodeId);
  }, [expandedNodeId, loadDetails]);

  const refreshAll = React.useCallback(
    async (detailNodeId: string | null = expandedNodeIdRef.current) => {
      await Promise.all([
        loadOverview(),
        detailNodeId ? loadDetails(detailNodeId) : Promise.resolve(),
      ]);
    },
    [loadOverview, loadDetails],
  );

  const runForNode = async (
    targetNodeId: string,
    name: string,
    action: () => Promise<string | Notice | void>,
    refetchOnError = false,
    expandOnError = false,
  ) => {
    setBusy(name);
    setNotice(null);
    try {
      const done = await action();
      if (done) {
        const nextNotice: Notice =
          typeof done === "string" ? { tone: "success", text: done } : done;
        setNotice(nextNotice);
        if (nextNotice.tone === "warning") toast.warning(nextNotice.text);
        else if (nextNotice.tone === "info") toast.info(nextNotice.text);
        else if (nextNotice.tone === "danger") toast.error(nextNotice.text);
        else toast.success(nextNotice.text);
      }
      await refreshAll(expandedNodeIdRef.current ?? targetNodeId);
    } catch (cause) {
      const described = describeBridgeError(cause, t);
      setNotice({ tone: "danger", text: described.message });
      toast.error(described.message);
      if (expandOnError) {
        selectExpandedNode(targetNodeId);
      }
      if (described.refetch || refetchOnError) {
        await refreshAll(expandOnError ? targetNodeId : expandedNodeIdRef.current);
      }
    } finally {
      setBusy(null);
    }
  };

  const activate = (
    targetNodeId: string,
    routeId: string | null,
    targetRevision: number,
    options?: { registrationMarker?: string; unverified?: boolean; force?: boolean },
  ) =>
    runForNode(
      targetNodeId,
      `${targetNodeId}-${routeId ?? "direct"}`,
      async () => {
        const result = await saveRouteAssignment(
          request,
          targetNodeId,
          routeId,
          targetRevision,
          options?.registrationMarker,
          options?.force ? { force: true } : undefined,
        );
        await reloadAdmin();
        if (!result.vpnEndpoint.changed) {
          return { tone: "info", text: t("bridge.unchanged") };
        }
        if (routeId === null) {
          return t("bridge.switchedDirect");
        }
        if (options?.force) {
          return { tone: "warning", text: t("bridge.activatedOffline") };
        }
        if (options?.unverified) {
          return { tone: "warning", text: t("bridge.activatedUnverified") };
        }
        return t("bridge.activated");
      },
      // Always refetch & expand on failed switch so the selector snaps back
      // to real server state and shows why activation/switch failed.
      true,
      true,
    );

  const runApplyTransport = (targetNodeId: string, routeId: string, mode: "apply" | "stop") =>
    runForNode(
      targetNodeId,
      `apply-${routeId}`,
      () => executeApplyRouteTransport(request, routeId, mode, t),
      true,
    );

  // Merge infrastructure VPN items with admin node list so servers show even
  // while infrastructure loads for the first time.
  const orderedServers = React.useMemo(() => {
    if (vpnItems.length > 0) {
      return orderVpnItems(vpnItems, policy.nodeOrder ?? []);
    }
    return orderVpnItems(
      nodes.map((node) => ({
        kind: "vpn" as const,
        id: node.id,
        name: node.name,
        publicName: node.publicName ?? null,
        enabled: node.enabled,
        activeRoute: null,
        vpnEndpointRevision: 0,
      })),
      policy.nodeOrder ?? [],
    );
  }, [vpnItems, nodes, policy.nodeOrder]);

  const routeByNodeAndBridge = React.useMemo(() => {
    const map = new Map<string, { bridge: InfrastructureBridgeItem; route: BridgeRouteSummary }>();
    for (const bridge of bridges) {
      for (const route of bridge.routes) {
        map.set(`${route.nodeId}:${bridge.id}`, { bridge, route });
      }
    }
    return map;
  }, [bridges]);

  const nonActiveCountsByNode = React.useMemo(() => {
    const map = new Map<string, { drafts: number; retiring: number }>();
    for (const bridge of bridges) {
      for (const route of bridge.routes) {
        if (route.state === "active") continue;
        const entry = map.get(route.nodeId) ?? { drafts: 0, retiring: 0 };
        if (route.state === "draft") entry.drafts += 1;
        else entry.retiring += 1;
        map.set(route.nodeId, entry);
      }
    }
    return map;
  }, [bridges]);

  const handleQuickSelect = (server: InfrastructureVpnItem, nextValue: string) => {
    if (nextValue === DIRECT_VALUE) {
      if (!server.activeRoute) return;
      void activate(server.id, null, server.vpnEndpointRevision);
      return;
    }
    if (!nextValue.startsWith("bridge:")) return;
    const bridgeId = nextValue.slice("bridge:".length);
    const existing = routeByNodeAndBridge.get(`${server.id}:${bridgeId}`);
    if (existing) {
      if (existing.route.state === "active") return;
      const isOnline =
        existing.route.registration.status === "online" &&
        Boolean(existing.route.registration.marker);
      if (isOnline) {
        const unverified = !(
          existing.route.verification.kind === "candidate" &&
          existing.route.verification.status === "valid"
        );
        void activate(server.id, existing.route.id, server.vpnEndpointRevision, { unverified });
        return;
      }
      // Route exists (draft or retiring) but is not online on the bridge yet:
      // expand the server's inline panel right beneath it and notify clearly.
      selectExpandedNode(server.id);
      const hint = t("bridge.needsVerifyHint");
      setNotice({ tone: "warning", text: hint });
      toast.warning(hint);
      return;
    }
    // No route exists yet for (server, bridge): prepare it automatically and
    // open the server's inline panel with setup commands & verification tools.
    selectExpandedNode(server.id);
    void runForNode(server.id, `prepare-${server.id}`, async () => {
      const result = await prepareRoute(request, server.id, bridgeId);
      return result.created ? t("bridge.prepared") : t("bridge.preparedExisting");
    });
  };

  const endpointsByNode = new Map(nodes.map((node) => [node.id, node.publicEndpoints ?? []]));

  const handleAddressMode = (nodeId: string, endpointId: string, value: string) => {
    const bridgeMode = endpointBridgeModeSchema.parse(value);
    void runForNode(nodeId, `address-${endpointId}`, async () => {
      await setAddressBridgeMode(request, nodeId, endpointId, bridgeMode);
      await reloadAdmin();
      return t("bridge.addressModeSaved");
    });
  };

  return (
    <Card id="node-routes">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Cable className="h-4 w-4 text-primary" />
            {t("bridge.routesTitle")}
            <Hint>{t("bridge.routesHint")}</Hint>
          </CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={infraLoading || detailLoading || busy !== null}
            onClick={() => void refreshAll(expandedNodeId)}
          >
            <RefreshCw className={cn("h-4 w-4", infraLoading && "animate-spin")} />
            {t("bridge.refresh")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {t("bridge.serverListHint")} {t("bridge.awg31Only")}
        </p>

        {notice ? (
          <Callout
            tone={notice.tone}
            icon={
              notice.tone === "danger" || notice.tone === "warning" ? (
                <TriangleAlert className="h-4 w-4" />
              ) : undefined
            }
          >
            {notice.text}
          </Callout>
        ) : null}

        {orderedServers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("bridge.noNodes")}</p>
        ) : (
          <ol className="space-y-1.5 rounded-lg border border-border/60 bg-well p-1.5 shadow-[var(--inset-shadow)]">
            {orderedServers.map((server) => {
              const endpoints = endpointsByNode.get(server.id) ?? [];
              const activeBridge = server.activeRoute
                ? bridges.find((bridge) => bridge.id === server.activeRoute?.bridgeId) ?? null
                : null;
              const currentSelectValue = server.activeRoute
                ? bridgeOptionValue(server.activeRoute.bridgeId)
                : DIRECT_VALUE;
              const expanded = expandedNodeId === server.id;
              const pending = nonActiveCountsByNode.get(server.id);
              const detailRoutes =
                expanded && routes?.nodeId === server.id ? routes : null;
              const detailEligibility =
                expanded && eligibility?.nodeId === server.id ? eligibility : null;

              return (
                <li
                  key={server.id}
                  className={cn(
                    "rounded-md border bg-card shadow-xs transition-colors",
                    expanded ? "border-primary/40" : "border-border/70",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-[image:var(--tile-gradient-soft)] text-primary/80 ring-1 ring-primary/10">
                        <Server className="size-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {server.name}
                          </span>
                          {server.publicName && server.publicName !== server.name ? (
                            <span className="truncate text-xs text-muted-foreground">
                              ({server.publicName})
                            </span>
                          ) : null}
                          {server.activeRoute && activeBridge ? (
                            <Badge variant="success" className="font-mono text-[11px]">
                              {bridgeEntry(
                                activeBridge.publicIpv4,
                                server.activeRoute.publicUdpPort,
                              )}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[11px]">
                              {t("bridge.direct")}
                            </Badge>
                          )}
                          {pending && pending.drafts > 0 ? (
                            <Badge variant="warning" className="text-[11px]">
                              {t("keyBridge.routeDraft")}
                            </Badge>
                          ) : null}
                          {pending && pending.retiring > 0 ? (
                            <Badge variant="outline" className="text-[11px]">
                              {t("keyBridge.routeRetiring")}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex w-full items-center gap-1.5 sm:w-auto">
                      <Select
                        value={currentSelectValue}
                        disabled={busy !== null || infraLoading}
                        onValueChange={(value) => handleQuickSelect(server, value)}
                      >
                        <SelectTrigger
                          aria-label={`${server.name} — ${t("bridge.routesTitle")}`}
                          className="h-8 min-w-0 flex-1 overflow-hidden [&>span]:min-w-0 [&>span]:truncate sm:w-64"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={DIRECT_VALUE}>
                            {t("bridge.dropdownDirect")}
                          </SelectItem>
                          {bridges.map((bridge) => {
                            const existing = routeByNodeAndBridge.get(
                              `${server.id}:${bridge.id}`,
                            )?.route;
                            const label = !existing
                              ? t("bridge.dropdownBridgePrepare", {
                                  name: bridge.name,
                                  free: Math.max(0, bridge.capacity - bridge.heldPorts),
                                })
                              : existing.state === "active"
                                ? t("bridge.dropdownBridgeActive", {
                                    name: bridge.name,
                                    port: existing.publicUdpPort,
                                  })
                                : existing.registration.status === "online" &&
                                    Boolean(existing.registration.marker)
                                  ? t("bridge.dropdownBridgeReady", {
                                      name: bridge.name,
                                      port: existing.publicUdpPort,
                                    })
                                  : existing.state === "draft"
                                    ? t("bridge.dropdownBridgeDraft", {
                                        name: bridge.name,
                                        port: existing.publicUdpPort,
                                      })
                                    : t("bridge.dropdownBridgeRetiring", {
                                        name: bridge.name,
                                        port: existing.publicUdpPort,
                                      });
                            return (
                              <SelectItem
                                key={bridge.id}
                                value={bridgeOptionValue(bridge.id)}
                              >
                                {label}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? t("bridge.collapseDetails")
                            : t("bridge.expandDetails")
                        }
                        title={
                          expanded
                            ? t("bridge.collapseDetails")
                            : t("bridge.expandDetails")
                        }
                        onClick={() =>
                          selectExpandedNode(expanded ? null : server.id)
                        }
                      >
                        <ChevronDown
                          className={cn(
                            "h-4 w-4 text-muted-foreground transition-transform",
                            expanded && "rotate-180 text-foreground",
                          )}
                        />
                      </Button>
                    </div>
                  </div>

                  {endpoints.length > 0 ? (
                    <ul aria-label={t("bridge.addressMode")} className="space-y-1 border-t border-border/60 px-3 py-2">
                      {endpoints.map((endpoint) => {
                        const mode = endpoint.bridgeMode ?? "inherit";
                        return (
                          <li key={endpoint.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-well/50 px-2 py-1.5">
                            <div className="min-w-0 flex-1">
                              <span className="break-words text-sm">{endpoint.name}</span>
                              <code className="ml-1.5 break-all text-xs text-muted-foreground">
                                {formatEntryExit(endpoint.publicAddress, endpoint.effectiveEgressIp) ?? endpoint.publicAddress}
                              </code>
                              {mode === "bridge" && !server.activeRoute && !infraLoading && vpnItems.length > 0 ? (
                                <p className="text-xs text-muted-foreground">{t("bridge.addressNoActiveRoute")}</p>
                              ) : null}
                            </div>
                            <Select
                              value={mode}
                              disabled={busy !== null}
                              onValueChange={(value) => handleAddressMode(server.id, endpoint.id, value)}
                            >
                              <SelectTrigger
                                aria-label={`${endpoint.name} — ${t("bridge.addressMode")}`}
                                className="h-8 w-full sm:w-44"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="inherit">{t("bridge.addressInherit")}</SelectItem>
                                <SelectItem value="direct">{t("bridge.addressDirect")}</SelectItem>
                                <SelectItem value="bridge">{t("bridge.addressViaBridge")}</SelectItem>
                              </SelectContent>
                            </Select>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}

                  {expanded ? (
                    <div className="space-y-3 border-t border-border/60 bg-well/40 p-3">
                      {!detailRoutes ? (
                        <p className="text-sm text-muted-foreground">
                          {detailLoading ? t("bridge.loading") : t("bridge.loadFailed")}
                        </p>
                      ) : (
                        <>
                          <CurrentAssignment
                            routes={detailRoutes}
                            busy={busy}
                            loading={detailLoading}
                            onDirect={() =>
                              void activate(
                                server.id,
                                null,
                                detailRoutes.vpnEndpointRevision,
                              )
                            }
                            onRefresh={() => void refreshAll(server.id)}
                            onEditTransport={setEditingTransport}
                            onApplyTransport={
                              detailRoutes.activeRoute
                                ? (mode) =>
                                    void runApplyTransport(
                                      server.id,
                                      detailRoutes.activeRoute!.id,
                                      mode,
                                    )
                                : undefined
                            }
                          />

                          {detailRoutes.drafts.map((route) => (
                            <CandidateRoute
                              key={route.id}
                              route={route}
                              bridge={
                                bridges.find((bridge) => bridge.id === route.bridgeId) ??
                                null
                              }
                              testKeys={testKeys}
                              busy={busy}
                              loading={detailLoading}
                              onRefresh={() => void refreshAll(server.id)}
                              onEditTransport={setEditingTransport}
                              request={request}
                              onRun={(name, action, refetchOnError) =>
                                runForNode(server.id, name, action, refetchOnError)
                              }
                              onActivate={(marker, options) =>
                                void activate(
                                  server.id,
                                  route.id,
                                  detailRoutes.vpnEndpointRevision,
                                  {
                                    registrationMarker: marker,
                                    force: options?.force,
                                    unverified: !(
                                      route.verification.kind === "candidate" &&
                                      route.verification.status === "valid"
                                    ),
                                  },
                                )
                              }
                            />
                          ))}

                          {detailEligibility ? (
                            <EligibilityView eligibility={detailEligibility} />
                          ) : null}

                          <PrepareForm
                            bridges={bridges}
                            busy={busy === `prepare-${server.id}`}
                            onPrepare={(bridgeId, port, transport, poolSize) =>
                              void runForNode(
                                server.id,
                                `prepare-${server.id}`,
                                async () => {
                                  const result = await prepareRoute(
                                    request,
                                    server.id,
                                    bridgeId,
                                    port,
                                    transport
                                      ? {
                                          transport,
                                          ...(transport === "wytunnel" && poolSize !== undefined
                                            ? { transportConfig: { poolSize } }
                                            : {}),
                                        }
                                      : undefined,
                                  );
                                  return result.created
                                    ? t("bridge.prepared")
                                    : t("bridge.preparedExisting");
                                },
                              )
                            }
                          />

                          {detailRoutes.retiring.map((route) => (
                            <CandidateRoute
                              key={route.id}
                              route={route}
                              bridge={
                                bridges.find((bridge) => bridge.id === route.bridgeId) ??
                                null
                              }
                              testKeys={testKeys}
                              busy={busy}
                              loading={detailLoading}
                              onRefresh={() => void refreshAll(server.id)}
                              onEditTransport={setEditingTransport}
                              request={request}
                              onRun={(name, action, refetchOnError) =>
                                runForNode(server.id, name, action, refetchOnError)
                              }
                              onActivate={(marker, options) =>
                                void activate(
                                  server.id,
                                  route.id,
                                  detailRoutes.vpnEndpointRevision,
                                  {
                                    registrationMarker: marker,
                                    force: options?.force,
                                    unverified: !(
                                      route.verification.kind === "candidate" &&
                                      route.verification.status === "valid"
                                    ),
                                  },
                                )
                              }
                            />
                          ))}
                        </>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
      <BridgeTransportDialog
        route={editingTransport}
        onClose={() => setEditingTransport(null)}
        onDone={() => refreshAll(expandedNodeIdRef.current)}
        request={request}
      />
    </Card>
  );
}

function CurrentAssignment({
  routes,
  busy,
  loading,
  onDirect,
  onRefresh,
  onEditTransport,
  onApplyTransport,
}: {
  routes: NodeBridgeRoutes;
  busy: string | null;
  loading: boolean;
  onDirect: () => void;
  onRefresh: () => void;
  onEditTransport?: (target: EditableRouteTransportTarget) => void;
  onApplyTransport?: (mode: "apply" | "stop") => void;
}) {
  const { t, lang } = useT();
  const active = routes.activeRoute;
  return (
    <section className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">{t("bridge.current")}</h4>
        <Badge variant={active ? "success" : "outline"}>
          {active
            ? bridgeEntry(active.bridgePublicIpv4, active.publicUdpPort)
            : t("bridge.direct")}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {t("bridge.revision", { revision: routes.vpnEndpointRevision })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshCw className="h-4 w-4" /> {t("bridge.refresh")}
        </Button>
      </div>
      {active ? (
        <>
          {active.registration.status !== "online" ? (
            <Callout tone="warning" icon={<TriangleAlert className="h-4 w-4" />}>
              {t("bridge.activeOfflineWarning")}
            </Callout>
          ) : null}
          <BridgeRouteFacts route={active} t={t} lang={lang} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={onDirect}
            >
              {t("bridge.useDirect")}
            </Button>
            {onEditTransport ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  onEditTransport({
                    id: active.id,
                    publicUdpPort: active.publicUdpPort,
                    transport: active.transport,
                    transportPort: active.transportPort,
                    transportConfig: active.transportConfig,
                    wypieConfig: active.wypieConfig,
                    label: `${active.bridgeName} :${active.publicUdpPort}`,
                  })
                }
              >
                <SlidersHorizontal className="h-4 w-4" />
                {t("bridge.transport.configure")}
              </Button>
            ) : null}
            {onApplyTransport ? (
              <>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => onApplyTransport("apply")}
                >
                  <Play className="h-4 w-4" />
                  {busy === `apply-${active.id}`
                    ? t("bridge.transport.applying")
                    : t("bridge.transport.applyNow")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy !== null}
                  onClick={() => {
                    if (window.confirm(t("bridge.transport.stopConfirm"))) {
                      onApplyTransport("stop");
                    }
                  }}
                >
                  <Square className="h-3.5 w-3.5" />
                  {t("bridge.transport.stopNow")}
                </Button>
              </>
            ) : null}
          </div>
          {active.setupCommands &&
          (active.transport === "wytunnel" || active.transport === "wypie") ? (
            <details className="rounded-md border px-2 py-1.5">
              <summary className="cursor-pointer text-xs font-medium">
                {t("bridge.manualCommandsFallback")}
              </summary>
              <div className="mt-2 space-y-2">
                <CommandBlock
                  label={
                    active.transport === "wypie"
                      ? t("bridge.transport.wypie")
                      : t("bridge.wytunnel.nodeSetup")
                  }
                  command={active.setupCommands.install}
                />
                {active.setupCommands.bridgeInstall ? (
                  <CommandBlock
                    label={
                      active.transport === "wypie"
                        ? `${t("bridge.transport.wypie")} (bridge)`
                        : t("bridge.wytunnel.bridgeSetup")
                    }
                    command={active.setupCommands.bridgeInstall}
                  />
                ) : null}
                {active.setupCommands.disableFrpc ? (
                  <CommandBlock
                    label={t("bridge.wytunnel.disableFrpcCmd")}
                    command={active.setupCommands.disableFrpc}
                  />
                ) : null}
                {active.setupCommands.disableFrps ? (
                  <CommandBlock
                    label={t("bridge.wytunnel.disableFrpsCmd")}
                    command={active.setupCommands.disableFrps}
                  />
                ) : null}
              </div>
            </details>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("bridge.directHint")}</p>
      )}
    </section>
  );
}

function EligibilityView({ eligibility }: { eligibility: BridgeEligibility }) {
  const { t } = useT();
  return (
    <details className="rounded-lg border bg-card px-3 py-2" open={eligibility.unsupported > 0}>
      <summary className="cursor-pointer text-sm font-medium">{t("bridge.eligibility")}</summary>
      <p className="mt-2 text-xs text-muted-foreground">{t("bridge.eligibilityHint")}</p>
      <ul className="mt-1.5 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
        <li>{t("bridge.elig.awg31", { count: eligibility.awg31Eligible })}</li>
        <li>{t("bridge.elig.awg20", { count: eligibility.awg20Direct })}</li>
        <li>{t("bridge.elig.awg2", { count: eligibility.awg2NativeDirect })}</li>
        <li className={eligibility.unsupported > 0 ? "font-medium text-destructive" : undefined}>
          {t("bridge.elig.unsupported", { count: eligibility.unsupported })}
        </li>
      </ul>
      {eligibility.unsupported > 0 ? (
        <p className="text-xs text-destructive">{t("bridge.elig.blocked")}</p>
      ) : null}
      {eligibility.unsupportedKeyIds.length > 0 ? (
        <p className="break-all font-mono text-xs text-muted-foreground">
          {t("bridge.elig.unsupportedIds", { ids: eligibility.unsupportedKeyIds.join(", ") })}
        </p>
      ) : null}
    </details>
  );
}

function PrepareForm({
  bridges,
  busy,
  onPrepare,
}: {
  bridges: Bridge[];
  busy: boolean;
  onPrepare: (
    bridgeId: string,
    port: number | undefined,
    transport?: BridgeRouteTransport,
    poolSize?: number,
  ) => void;
}) {
  const { t } = useT();
  const [bridgeId, setBridgeId] = React.useState("");
  const [port, setPort] = React.useState("");
  const [transport, setTransport] = React.useState<BridgeRouteTransport>("wytunnel");
  const [poolSize, setPoolSize] = React.useState(BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE);

  const handleBridgeChange = (nextBridgeId: string) => {
    setBridgeId(nextBridgeId);
    const chosen = bridges.find((b) => b.id === nextBridgeId);
    if (chosen?.defaultTransport) {
      setTransport(chosen.defaultTransport);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!bridgeId) return;
    onPrepare(
      bridgeId,
      port.trim() === "" ? undefined : Number(port),
      transport,
      transport === "wytunnel" ? poolSize : undefined,
    );
    setPort("");
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-2 rounded-lg border bg-card p-3"
      aria-label={t("bridge.prepareTitle")}
    >
      <h4 className="text-sm font-semibold">{t("bridge.prepareTitle")}</h4>
      {bridges.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("bridge.noBridgesYet")}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="route-bridge">{t("bridge.chooseBridge")}</Label>
              <Select value={bridgeId} onValueChange={handleBridgeChange} required>
                <SelectTrigger id="route-bridge">
                  <SelectValue placeholder={t("bridge.chooseBridgePlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {bridges.map((bridge) => (
                    <SelectItem key={bridge.id} value={bridge.id}>
                      {bridge.name} · {bridge.publicIpv4} ·{" "}
                      {t("bridge.freePorts", {
                        free: Math.max(0, bridge.capacity - bridge.heldPorts),
                      })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={busy || !bridgeId}>
              {t("bridge.prepare")}
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer text-xs font-medium">{t("bridge.prepareOptions")}</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{t("bridge.transport.label")}</Label>
                <Select
                  value={transport}
                  onValueChange={(v) => setTransport(v as BridgeRouteTransport)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="wypie">{t("bridge.transport.wypie")}</SelectItem>
                    <SelectItem value="wytunnel">{t("bridge.transport.wytunnel")}</SelectItem>
                    <SelectItem value="frp_tcp">{t("bridge.transport.frp_tcp")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {transport === "wytunnel" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="route-pool-size">{t("bridge.wytunnel.poolSize")}</Label>
                  <Input
                    id="route-pool-size"
                    type="number"
                    min={0}
                    max={64}
                    value={poolSize}
                    onChange={(event) =>
                      setPoolSize(Math.max(0, Math.min(64, Number(event.target.value) || 0)))
                    }
                  />
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="route-port">{t("bridge.portOverride")}</Label>
                <Input
                  id="route-port"
                  type="number"
                  min={1}
                  max={65535}
                  placeholder={t("bridge.portAuto")}
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                  onInvalid={(event) => {
                    const options = event.currentTarget.closest("details");
                    if (options) options.open = true;
                  }}
                />
              </div>
            </div>
          </details>
        </>
      )}
    </form>
  );
}

export function operatorRegistration(
  registration: NodeBridgeRoute["registration"],
  downloadedMarker: string | null | undefined,
  markerInput: string | null,
) {
  const registered = registration.status === "online" && Boolean(registration.marker);
  const defaultMarker = downloadedMarker === undefined ? registration.marker : downloadedMarker;
  const marker = markerInput ?? defaultMarker ?? "";
  return {
    registered,
    marker,
    markerMatches: registered && marker.trim() === registration.marker,
    testNeedsRefresh: downloadedMarker !== undefined && downloadedMarker !== registration.marker,
  };
}

export function CandidateRoute({
  route,
  bridge,
  testKeys,
  busy,
  loading,
  request,
  onRun,
  onActivate,
  onRefresh,
  onEditTransport,
}: {
  route: NodeBridgeRoute;
  bridge: Bridge | null;
  testKeys: KeyView[];
  busy: string | null;
  loading: boolean;
  request: Requester;
  onRun: (
    name: string,
    action: () => Promise<string | void>,
    refetchOnError?: boolean,
  ) => Promise<void>;
  onActivate: (registrationMarker?: string, options?: { force?: boolean }) => void;
  onRefresh: () => void;
  onEditTransport?: (target: EditableRouteTransportTarget) => void;
}) {
  const { t, lang } = useT();
  const [selectedKeyId, setSelectedKeyId] = React.useState("");
  const [releasing, setReleasing] = React.useState(false);
  const [probeUnavailable, setProbeUnavailable] = React.useState<ProbeUnavailableCode | null>(null);
  const disabled = busy !== null || loading;
  const retiring = route.state === "retiring";
  const { registration, verification } = route;
  const registered = registration.status === "online" && Boolean(registration.marker);
  const keyId = testKeys.find((key) => key.id === selectedKeyId)?.id ?? testKeys[0]?.id ?? "";

  const downloadTest = () =>
    onRun(`test-${route.id}`, async () => {
      const config = await fetchTestConfig(route.id, keyId);
      const url = URL.createObjectURL(config.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = config.filename;
      link.click();
      URL.revokeObjectURL(url);
      return config.marker ? t("bridge.testDownloaded") : t("bridge.testDownloadedNoMarker");
    });

  const verifyWithProbe = () =>
    onRun(`probe-${route.id}`, async () => {
      setProbeUnavailable(null);
      try {
        const result = await verifyRouteByProbe(request, route.id);
        if (result.method === "probe") return t(`bridge.probe.${result.status}`);
      } catch (cause) {
        if (
          cause instanceof ApiClientError &&
          (cause.code === "BRIDGE_PROBE_UNAVAILABLE" ||
            cause.code === "BRIDGE_PROBE_CAPABILITY_MISSING" ||
            cause.code === "BRIDGE_JOBS_DISABLED")
        ) {
          setProbeUnavailable(cause.code);
          return;
        }
        throw cause;
      }
    });

  const setupNeeded = !retiring && !registered;
  const nodeSetup = route.setupCommands ? (
    route.transport === "wytunnel" || route.transport === "wypie" ? (
      <div className="space-y-2">
        <p className="text-xs font-medium">
          {route.transport === "wypie"
            ? t("bridge.transport.wypie")
            : t("bridge.wytunnel.nodeSetup")}
        </p>
        <CommandBlock label={t("bridge.dryRunCommand")} command={route.setupCommands.dryRun} />
        <CommandBlock label={t("bridge.installCommand")} command={route.setupCommands.install} />
        {route.setupCommands.bridgeInstall ? (
          <>
            <p className="pt-1 text-xs font-medium">
              {route.transport === "wypie"
                ? `${t("bridge.transport.wypie")} (bridge)`
                : t("bridge.wytunnel.bridgeSetup")}
            </p>
            {route.setupCommands.bridgeDryRun ? (
              <CommandBlock
                label={t("bridge.dryRunCommand")}
                command={route.setupCommands.bridgeDryRun}
              />
            ) : null}
            <CommandBlock
              label={t("bridge.installCommand")}
              command={route.setupCommands.bridgeInstall}
            />
          </>
        ) : null}
        {route.setupCommands.disableFrpc ? (
          <CommandBlock
            label={t("bridge.wytunnel.disableFrpcCmd")}
            command={route.setupCommands.disableFrpc}
          />
        ) : null}
      </div>
    ) : (
      <div className="space-y-2">
        <p className="text-xs font-medium">{t("bridge.nodeSetup")}</p>
        <p className="text-xs text-muted-foreground">
          {t("bridge.nodeSetupCredentials")}{" "}
          <code className="break-all">/etc/amnezia-node/frp/{route.bridgeId}/</code>.
        </p>
        <CommandBlock label={t("bridge.dryRunCommand")} command={route.setupCommands.dryRun} />
        <CommandBlock label={t("bridge.installCommand")} command={route.setupCommands.install} />
        {route.setupCommands.checkTls ? (
          <CommandBlock label={t("bridge.checkTlsCommand")} command={route.setupCommands.checkTls} />
        ) : null}
      </div>
    )
  ) : null;
  const bridgeSetup = bridge && bridgeNeedsHostSetup(bridge) ? bridge.setupCommands : null;

  const verificationTools = (
    <details className="rounded-md border px-2 py-1.5">
      <summary className="cursor-pointer text-xs font-medium">{t("bridge.verificationTools")}</summary>
      <div className="mt-2 space-y-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void verifyWithProbe()}
        >
          {t("bridge.verifyProbe")}
        </Button>
        {probeUnavailable ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t(`bridge.err.${probeUnavailable}`)}
          </p>
        ) : null}
        {testKeys.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("bridge.testConfigNoKey")}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={keyId} onValueChange={setSelectedKeyId} disabled={disabled}>
              <SelectTrigger aria-label={t("bridge.testKey")} className="min-w-0 sm:w-auto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {testKeys.map((key) => (
                  <SelectItem key={key.id} value={key.id}>
                    {key.deviceLabel || key.deviceType} · {key.id.slice(0, 8)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || !keyId}
              onClick={() => void downloadTest()}
            >
              <Download className="h-4 w-4" /> {t("bridge.testDownload")}
            </Button>
            <p className="basis-full text-xs text-muted-foreground">{t("bridge.testKeyIsolationHint")}</p>
          </div>
        )}
      </div>
    </details>
  );

  const registrationRequiredKey =
    route.transport === "wytunnel" || route.transport === "wypie"
      ? retiring
        ? "bridge.retiringRegistrationRequiredWytunnel"
        : "bridge.draftRegistrationRequiredWytunnel"
      : retiring
        ? "bridge.retiringRegistrationRequired"
        : "bridge.draftRegistrationRequired";

  return (
    <section className="space-y-3 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold">
          {retiring ? t("bridge.retiringRoute") : t("bridge.candidateRoute")}
        </h4>
        <span className="text-xs text-muted-foreground">{route.bridgeName}</span>
        <span className="break-all font-mono text-xs">
          {bridgeEntry(route.bridgePublicIpv4, route.publicUdpPort)}/udp
        </span>
        <BridgeRouteTransportStrip
          transport={route.transport}
          transportPort={route.transportPort}
          transportConfig={route.transportConfig}
          wypieConfig={route.wypieConfig}
          telemetry={route.telemetry}
          t={t}
        />
        <Badge variant={registrationTone(registration.status)}>
          {t(`bridge.obs.${registration.status}`)}
        </Badge>
        {registered ? (
          <Badge variant={verificationTone(verification)}>{t(verificationLabelKey(verification))}</Badge>
        ) : null}
        {onEditTransport ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-7 gap-1 px-2 text-xs"
            disabled={disabled}
            onClick={() =>
              onEditTransport({
                id: route.id,
                publicUdpPort: route.publicUdpPort,
                transport: route.transport,
                transportPort: route.transportPort,
                transportConfig: route.transportConfig,
                wypieConfig: route.wypieConfig,
                label: `${route.bridgeName} :${route.publicUdpPort}`,
              })
            }
          >
            <SlidersHorizontal className="size-3.5" />
            {t("bridge.transport.configure")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={registered ? "ghost" : "secondary"}
          size="sm"
          className={cn("h-7 gap-1 px-2 text-xs", !onEditTransport && "ml-auto")}
          disabled={disabled}
          onClick={() =>
            void onRun(
              `apply-${route.id}`,
              () => executeApplyRouteTransport(request, route.id, "apply", t),
              true,
            )
          }
        >
          <Play className="size-3.5" />
          {busy === `apply-${route.id}`
            ? t("bridge.transport.applying")
            : t("bridge.transport.applyNow")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
          disabled={disabled}
          onClick={() => {
            if (!window.confirm(t("bridge.transport.stopConfirm"))) return;
            void onRun(
              `apply-${route.id}`,
              () => executeApplyRouteTransport(request, route.id, "stop", t),
              true,
            );
          }}
        >
          <Square className="size-3" />
          {t("bridge.transport.stopNow")}
        </Button>
      </div>

      {!registered ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t(registrationRequiredKey)}
          </p>
          {setupNeeded && bridgeSetup ? (
            <div className="space-y-2">
              <p className="text-xs font-medium">{t("bridge.hostSetupFirst")}</p>
              <CommandBlock label={t("bridge.dryRunCommand")} command={bridgeSetup.dryRun} />
              <CommandBlock label={t("bridge.installCommand")} command={bridgeSetup.install} />
            </div>
          ) : null}
          {setupNeeded ? nodeSetup : null}
          <Callout tone="warning" icon={<TriangleAlert className="h-4 w-4" />}>
            {t("bridge.activateOfflineWarning")}
          </Callout>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={() => onActivate(undefined, { force: true })}
            >
              {t("bridge.activateWithoutChecks")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onRefresh}>
              <RefreshCw className="h-4 w-4" /> {t("bridge.refreshRegistration")}
            </Button>
          </div>
          {verificationTools}
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled) return;
            onActivate();
          }}
        >
          {verification.kind === "candidate" && verification.status !== "valid" ? (
            <Callout tone="warning" icon={<TriangleAlert className="h-4 w-4" />}>
              {t("bridge.activateUnverifiedWarning")}
            </Callout>
          ) : null}
          <Button type="submit" disabled={disabled}>
            {t("bridge.activate")}
          </Button>

          {verificationTools}
        </form>
      )}

      <details className="rounded-md border px-2 py-1.5">
        <summary className="cursor-pointer text-xs font-medium">{t("bridge.routeDetails")}</summary>
        <div className="mt-2 space-y-2">
          <BridgeRouteFacts route={route} t={t} lang={lang} />
          {!setupNeeded ? nodeSetup : null}
          {!retiring ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => setReleasing(true)}
            >
              {t("bridge.cancelDraft")}
            </Button>
          ) : null}
        </div>
      </details>

      {retiring ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => setReleasing(true)}
        >
          {t("bridge.releaseRetiring")}
        </Button>
      ) : null}

      <Dialog open={releasing} onOpenChange={setReleasing}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("bridge.releaseTitle")}</DialogTitle>
            <DialogDescription>
              {t("bridge.releaseDesc", {
                entry: bridgeEntry(route.bridgePublicIpv4, route.publicUdpPort),
              })}
            </DialogDescription>
          </DialogHeader>
          {route.setupCommands ? (
            <div className="space-y-2">
              <CommandBlock
                label={t("bridge.removeCommand")}
                command={route.setupCommands.remove}
              />
              {route.setupCommands.bridgeRemove ? (
                <CommandBlock
                  label={t("bridge.wytunnel.bridgeRemove")}
                  command={route.setupCommands.bridgeRemove}
                />
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReleasing(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={disabled}
              onClick={() => {
                setReleasing(false);
                void onRun(`release-${route.id}`, async () => {
                  await releaseRoute(request, route.id);
                  return t("bridge.released");
                });
              }}
            >
              {t("bridge.releaseConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
