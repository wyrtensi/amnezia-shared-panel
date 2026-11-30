"use client";

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { OptionCards, type CardOption } from "@/components/option-cards";
import { Hint, FieldHint } from "@/components/ui/hint";
import {
  composeKeyDisplayName,
  defaultKeyNameDisplay,
  DEVICE_TYPE_ORDER,
  MIN_AWG3_CLIENT_VERSION,
  type AwgGeneratorSettings,
  type Bridge,
  type DeviceType,
  type KeyBridgeMode,
  type KeyNameDisplay,
} from "@amnezia/contracts";
import { AwgNewKeySettings, type AwgClientSettingsValue } from "@/components/admin/awg-client-settings";
import { KeyBridgeSelect } from "@/components/admin/key-bridge-select";
import { apiRequest } from "@/lib/api";
import { listBridges } from "@/lib/bridge-api";
import { routeProfileChoice } from "@/lib/route-profile-choice";
import { isNodeFull, isPoolExhausted } from "@/lib/key-quota";
import { useT } from "@/lib/i18n/provider";
import { DEVICE_ICON } from "@/components/device-icon";
import { suggestKeyName } from "@/lib/suggest-key-name";
import type {
  Me,
  NodeView,
  ProtocolKind,
  RouteProfile,
  RouteProfileAvailability,
  UserNodeReachability,
} from "@/lib/types";

export type FlatServerOption = {
  key: string;
  nodeId: string;
  endpointId: string | null;
  name: string;
  recommended: boolean;
  reachability?: UserNodeReachability;
  selectableProtocols?: ProtocolKind[];
};

/**
 * Flatten node endpoints into top-level selectable server items so users see
 * each location variant as a standalone server without nested dropdowns.
 */
export const buildFlatServerOptions = (
  nodes: readonly NodeView[],
): FlatServerOption[] =>
  nodes.flatMap<FlatServerOption>((node) => {
    const endpoints = node.publicEndpoints ?? [];
    if (endpoints.length > 0) {
      return endpoints.map((endpoint) => ({
        key: `ep:${endpoint.id}`,
        nodeId: node.id,
        endpointId: endpoint.id,
        name: endpoint.name,
        recommended: endpoint.recommended ?? Boolean(node.recommended),
        reachability: endpoint.reachability ?? node.reachability,
        selectableProtocols: endpoint.selectableProtocols ?? node.selectableProtocols,
      }));
    }
    return [
      {
        key: `node:${node.id}`,
        nodeId: node.id,
        endpointId: null,
        name: node.name,
        recommended: Boolean(node.recommended),
        reachability: node.reachability,
        selectableProtocols: node.selectableProtocols,
      },
    ];
  });

// The first card is preselected, so the default follows the operator's order
// rather than being a second thing to keep in step with it.
const DEFAULT_DEVICE_TYPE: DeviceType = DEVICE_TYPE_ORDER[0];

// AWG 3.1 is the project's primary protocol; prefer it whenever a node offers it.
const preferredProtocol = (protocols: ProtocolKind[]): ProtocolKind =>
  protocols.includes("awg3") ? "awg3" : (protocols[0] ?? "awg3");

// Show the recommended protocol first in the card grid.
const orderProtocols = (protocols: ProtocolKind[]): ProtocolKind[] =>
  [...protocols].sort((a, b) => (a === "awg3" ? -1 : b === "awg3" ? 1 : 0));

// Protocols a user may pick on a node: the server-computed selectable set
// (node-enabled ∩ policy-allowed), falling back gracefully for older payloads.
const nodeSelectableProtocols = (
  node: NodeView | undefined,
): ProtocolKind[] => {
  if (node?.selectableProtocols?.length) return node.selectableProtocols;
  if (node?.supportedProtocols?.length) return node.supportedProtocols;
  return node ? [node.protocol] : ["awg3"];
};

// Order of the toggles in the "name shown in the client" row; also the order
// composeKeyDisplayName joins the parts in.
const NAME_DISPLAY_PARTS = ["server", "label", "number"] as const;

export type CreateKeyPayload = {
  nodeId: string;
  endpointId?: string;
  deviceType: DeviceType;
  deviceLabel: string;
  protocol: ProtocolKind;
  routeProfile: RouteProfile;
  nameDisplay: KeyNameDisplay;
  bridgeMode?: KeyBridgeMode;
  vpnBridgeRouteId?: string | null;
  /** Administrators only, like the bridge fields. */
  awgGenerator?: AwgGeneratorSettings;
  awgMtu?: number;
};

/**
 * The address a new key asks for. The control API refuses any address while
 * the policy turns server selection off, so none is sent then.
 */
export const requestedEndpointId = (
  allowNodeSelection: boolean | undefined,
  protocol: ProtocolKind,
  option: { endpointId: string | null } | undefined,
): string | null =>
  allowNodeSelection && protocol === "awg3" ? (option?.endpointId ?? null) : null;

export function CreateKeyWizard({
  open,
  onOpenChange,
  me,
  nodes,
  routeProfiles,
  existingNames,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: Me;
  nodes: NodeView[];
  routeProfiles: RouteProfileAvailability[];
  existingNames: string[];
  onCreate: (payload: CreateKeyPayload) => Promise<void>;
}) {
  const { t } = useT();
  const [deviceType, setDeviceType] = React.useState<DeviceType>(
    DEFAULT_DEVICE_TYPE,
  );
  const [deviceLabel, setDeviceLabel] = React.useState("");
  const [labelEdited, setLabelEdited] = React.useState(false);
  const [selectedServerKey, setSelectedServerKey] = React.useState("");
  const [protocol, setProtocol] = React.useState<ProtocolKind>("awg3");
  const [routeProfile, setRouteProfile] =
    React.useState<RouteProfile>("full_tunnel");
  const [nameDisplay, setNameDisplay] = React.useState<KeyNameDisplay>(() => ({
    ...defaultKeyNameDisplay,
  }));
  const [bridges, setBridges] = React.useState<Bridge[]>([]);
  const [bridgeMode, setBridgeMode] = React.useState<KeyBridgeMode>("inherit");
  const [bridgeRouteId, setBridgeRouteId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  // Admin-only: load available bridges when the wizard opens so admins can
  // pick Direct or a specific bridge route. Regular users never call this.
  const isAdmin = me.role === "admin";
  const [clientSettings, setClientSettings] = React.useState<AwgClientSettingsValue>({
    awgGenerator: null,
    awgMtu: null,
  });
  React.useEffect(() => {
    if (!open || !isAdmin) return;
    let active = true;
    listBridges(apiRequest)
      .then((list) => {
        if (active) setBridges(list);
      })
      .catch(() => {
        if (active) setBridges([]);
      });
    return () => {
      active = false;
    };
  }, [open, isAdmin]);

  const flatOptions = React.useMemo(() => buildFlatServerOptions(nodes), [nodes]);

  // Reset the form only when the wizard OPENS (open false→true) — not on every
  // `nodes`/`existingNames` change, or a background refresh (e.g. the
  // provisioning poll) would wipe the user's input mid-fill every few seconds.
  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true;
      setDeviceType(DEFAULT_DEVICE_TYPE);
      setLabelEdited(false);
      setDeviceLabel(suggestKeyName(DEFAULT_DEVICE_TYPE, existingNames, t));
      setSelectedServerKey(flatOptions[0]?.key ?? "");
      setProtocol(preferredProtocol(nodeSelectableProtocols(nodes[0])));
      setRouteProfile("full_tunnel");
      setNameDisplay({ ...defaultKeyNameDisplay });
      setBridgeMode("inherit");
      setClientSettings({ awgGenerator: null, awgMtu: null });
      setBridgeRouteId("");
      setError("");
    } else if (!open) {
      wasOpen.current = false;
    }
  }, [open, nodes, flatOptions, existingNames, t]);

  // Per-node quota. In per-node mode the key limit is per server and may differ
  // per server, so a full server never blocks the others; in global mode one
  // exhausted pool makes every server full at once. `me.perNode` only lists
  // servers the user holds keys on or that carry an explicit limit; anything
  // else falls back to the flat `me.keyLimit`.
  const keyLimitMode = me.keyLimitMode ?? "per_node";
  const totals = { used: me.keyCount, limit: me.keyLimit };
  const quotaByNode = React.useMemo(() => {
    const entries = new Map(
      (me.perNode ?? []).map((entry) => [entry.nodeId, entry]),
    );
    // `totals` is a fresh object every render but derives only from `me`, which
    // is in the dependency list — so it can never go stale here.
    return new Map(
      nodes.map((node) => {
        const entry = entries.get(node.id);
        const used = entry?.used ?? 0;
        const limit = entry?.limit ?? me.keyLimit;
        return [
          node.id,
          {
            used,
            limit,
            full: isNodeFull(
              keyLimitMode,
              { nodeId: node.id, used, limit },
              totals,
            ),
          },
        ];
      }),
    );
  }, [me, nodes, keyLimitMode]);

  // The server picker is only offered when the policy allows it; otherwise the
  // control API picks a node with room itself and the choice below is ignored.
  const canPickNode = me.policy.allowNodeSelection && flatOptions.length > 1;
  const selectedOption =
    flatOptions.find((option) => option.key === selectedServerKey) ?? flatOptions[0];
  const nodeId = selectedOption?.nodeId ?? "";

  // Never leave the form on a server with no room left: hop to the first one
  // that still has some (a no-op while the selected server is not full).
  React.useEffect(() => {
    if (!open || !canPickNode || !quotaByNode.get(nodeId)?.full) return;
    const free = flatOptions.find((option) => !quotaByNode.get(option.nodeId)?.full);
    if (free) setSelectedServerKey(free.key);
  }, [open, canPickNode, nodeId, flatOptions, quotaByNode]);

  const selectedNode = nodes.find((node) => node.id === nodeId) ?? nodes[0];
  const endpointId = requestedEndpointId(me.policy.allowNodeSelection, protocol, selectedOption);
  const selectedFull =
    canPickNode && selectedNode
      ? (quotaByNode.get(selectedNode.id)?.full ?? false)
      : false;
  const nodeProtocols: ProtocolKind[] =
    selectedOption?.selectableProtocols !== undefined
      ? selectedOption.selectableProtocols
      : nodeSelectableProtocols(selectedNode);

  // Keep the selected protocol valid for the chosen node.
  React.useEffect(() => {
    if (!nodeProtocols.includes(protocol)) {
      setProtocol(preferredProtocol(nodeProtocols));
    }
  }, [nodeId, nodeProtocols, protocol]);

  const chooseDevice = (next: DeviceType) => {
    setDeviceType(next);
    if (!labelEdited) setDeviceLabel(suggestKeyName(next, existingNames, t));
  };

  // Preview of the connection title the AmneziaVPN client will show, built with
  // the same composer the control API uses. The number is an estimate — the real
  // one is assigned when the key is provisioned.
  const previewName = composeKeyDisplayName({
    serverName: selectedOption?.name ?? selectedNode?.name ?? "",
    label: deviceLabel.trim(),
    keyNumber: existingNames.length + 1,
    display: nameDisplay,
  });

  const deviceOptions: Array<CardOption<DeviceType>> = DEVICE_TYPE_ORDER.map(
    (type) => {
      const Icon = DEVICE_ICON[type];
      return { value: type, label: t(`device.${type}`), icon: <Icon /> };
    },
  );

  const protocolOptions: Array<CardOption<ProtocolKind>> = orderProtocols(
    nodeProtocols,
  ).map((kind) => ({
    value: kind,
    label: t(`wizard.proto.${kind}.label`),
    description: t(`wizard.proto.${kind}.desc`),
    badge:
      kind === "awg3" ? (
        <Badge variant="success">{t("wizard.recommended")}</Badge>
      ) : undefined,
    hint:
      kind === "awg3"
        ? t("wizard.awg3Hint", { version: MIN_AWG3_CLIENT_VERSION })
        : undefined,
  }));

  const policyLocked = !me.policy.allowRouteProfileSelection;
  const routeOptions: Array<CardOption<RouteProfile>> = (
    ["full_tunnel", "ru_blacklist"] as RouteProfile[]
  ).map((profile) => {
    const availability = routeProfiles.find((item) => item.profile === profile);
    // Which reasons apply, and which explanation to show, is decided in one
    // testable place — see lib/route-profile-choice.ts and the plan's D9.
    const { disabled, hintKey } = routeProfileChoice({
      profile,
      rulesReady: Boolean(availability?.available),
      policyLocked,
    });
    return {
      value: profile,
      label: t(`route.${profile}`),
      description: t(`wizard.route.${profile}.desc`),
      badge:
        profile === "full_tunnel" ? (
          <Badge variant="success">{t("wizard.route.easySetup")}</Badge>
        ) : (
          <Badge variant="warning">{t("wizard.route.noQr")}</Badge>
        ),
      disabled,
      // OptionCards renders this as the native title on hover AND as visible
      // text inside the greyed card, so the reason is readable on a phone too.
      hint: hintKey ? t(hintKey) : undefined,
    };
  });

  const handleBridgeChange = React.useCallback(
    (next: { bridgeMode: KeyBridgeMode; routeId: string }) => {
      setBridgeMode(next.bridgeMode);
      setBridgeRouteId(next.routeId);
    },
    [],
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedNode) return;
    setBusy(true);
    setError("");
    try {
      const bridgePayload: Partial<CreateKeyPayload> =
        isAdmin && protocol === "awg3" && bridgeMode !== "inherit"
          ? bridgeMode === "route"
            ? { bridgeMode: "route", vpnBridgeRouteId: bridgeRouteId }
            : { bridgeMode: "direct" }
          : {};
      await onCreate({
        nodeId: selectedNode.id,
        ...(endpointId ? { endpointId } : {}),
        deviceType,
        deviceLabel: deviceLabel.trim(),
        protocol,
        routeProfile,
        nameDisplay,
        ...bridgePayload,
        ...(isAdmin && protocol === "awg3" && clientSettings.awgGenerator !== null
          ? { awgGenerator: clientSettings.awgGenerator } : {}),
        ...(isAdmin && protocol === "awg3" && clientSettings.awgMtu !== null
          ? { awgMtu: clientSettings.awgMtu } : {}),
      });
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("wizard.createFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("wizard.title")}</DialogTitle>
          <DialogDescription>
            {t("wizard.desc")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-5">
          <div className="space-y-2">
            <Label>{t("wizard.deviceType")}</Label>
            <OptionCards
              options={deviceOptions}
              value={deviceType}
              onChange={chooseDevice}
              columns={3}
              ariaLabel={t("wizard.deviceType")}
            />
          </div>

          {canPickNode ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Label>{t("wizard.server")}</Label>
                <Hint>
                  {keyLimitMode === "global"
                    ? t("wizard.serverQuotaHintGlobal", totals)
                    : t("wizard.serverQuotaHint")}
                </Hint>
              </div>
              <Select
                value={selectedOption?.key ?? ""}
                onValueChange={setSelectedServerKey}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("wizard.serverPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {flatOptions.map((option) => {
                    const quota = quotaByNode.get(option.nodeId);
                    return (
                      <SelectItem
                        key={option.key}
                        value={option.key}
                        disabled={quota?.full}
                        // An accent down the left edge, on top of the badge:
                        // the badge is the accessible signal (colour alone is
                        // not), the edge is what makes the row findable in a
                        // long list. `border-primary` resolves per theme, so
                        // it survives dark mode; the transparent border on the
                        // other rows keeps every name on the same baseline.
                        // `rounded-l-none`: the item's own rounding would clip
                        // a 2px edge on a row this short into an arc.
                        className={
                          option.recommended
                            ? "rounded-l-none border-l-2 border-l-success"
                            : "border-l-2 border-l-transparent"
                        }
                      >
                        <span className="flex w-full items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate">{option.name}</span>
                            {option.recommended ? (
                              <Badge variant="success" className="shrink-0">
                                {t("wizard.recommended")}
                              </Badge>
                            ) : null}
                            {option.reachability?.state === "blocked" ? (
                              <Badge variant="destructive" className="shrink-0">
                                {t("emp.serverBlocked")}
                              </Badge>
                            ) : null}
                          </span>
                          {quota ? (
                            <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                              {/* Global mode: the per-server denominator is
                                  meaningless, only the count is real. */}
                              {keyLimitMode === "global"
                                ? t("wizard.serverKeys", { used: quota.used })
                                : t("wizard.serverQuota", {
                                    used: quota.used,
                                    limit: quota.limit,
                                  })}
                            </span>
                          ) : null}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              {selectedFull ? (
                <FieldHint className="text-destructive">
                  {isPoolExhausted(keyLimitMode, totals)
                    ? t("wizard.poolFull")
                    : t("wizard.serverFull")}
                </FieldHint>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="device-label">{t("common.name")}</Label>
            <Input
              id="device-label"
              maxLength={80}
              placeholder={t("wizard.namePlaceholder")}
              value={deviceLabel}
              onChange={(event) => {
                setLabelEdited(true);
                setDeviceLabel(event.target.value);
              }}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label>{t("wizard.nameDisplay")}</Label>
              <Hint>{t("wizard.nameDisplayHint")}</Hint>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {NAME_DISPLAY_PARTS.map((part) => (
                <div key={part} className="flex items-center gap-2">
                  <Checkbox
                    id={`key-name-${part}`}
                    checked={nameDisplay[part]}
                    onChange={(event) =>
                      setNameDisplay((prev) => ({
                        ...prev,
                        [part]: event.target.checked,
                      }))
                    }
                  />
                  <Label
                    htmlFor={`key-name-${part}`}
                    className="cursor-pointer font-normal"
                  >
                    {t(`wizard.nameDisplay.${part}`)}
                  </Label>
                </div>
              ))}
            </div>
            <FieldHint>
              {t("wizard.nameDisplayPreview", { value: previewName })}
            </FieldHint>
          </div>

          {protocolOptions.length > 1 ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Label>{t("wizard.protocol")}</Label>
                <Hint>{t("wizard.protocolHint")}</Hint>
              </div>
              <OptionCards
                options={protocolOptions}
                value={protocol}
                onChange={setProtocol}
                ariaLabel={t("wizard.protocol")}
              />
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label>{t("wizard.routing")}</Label>
              <Hint>{t("wizard.routingHint")}</Hint>
            </div>
            {/* Two columns, not three: the third was `ru_whitelist`, and with it
                gone a 3-up grid left each card a third of the dialog wide —
                narrow enough that the Russian label broke mid-word and a third
                of the row sat empty. */}
            <OptionCards
              options={routeOptions}
              value={routeProfile}
              onChange={setRouteProfile}
              columns={2}
              ariaLabel={t("wizard.routing")}
            />
            {policyLocked ? (
              <FieldHint>{t("wizard.routingLocked")}</FieldHint>
            ) : null}
          </div>

          {isAdmin ? (
            <KeyBridgeSelect
              nodeId={selectedNode?.id ?? ""}
              protocol={protocol}
              bridges={bridges}
              bridgeMode={bridgeMode}
              routeId={bridgeRouteId}
              onChange={handleBridgeChange}
              idPrefix="wizard-bridge"
            />
          ) : null}

          {/* The panel's user API does not carry server settings, so the
              wizard names the levels a key inherits without their values. */}
          {isAdmin && protocol === "awg3" ? (
            <AwgNewKeySettings
              idPrefix="wizard-config"
              value={clientSettings}
              onChange={setClientSettings}
              inherited={null}
              pending={busy}
            />
          ) : null}

          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                busy ||
                !selectedNode ||
                selectedFull ||
                (isAdmin && protocol === "awg3" && bridgeMode === "route" && !bridgeRouteId)
              }
            >
              {busy ? t("wizard.creating") : t("wizard.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
