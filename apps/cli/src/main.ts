#!/usr/bin/env node
/**
 * amnezia-panel — admin CLI for the control plane.
 *
 * A thin client over the control-api's admin endpoints, so the
 * panel can be driven from a shell / cron / another host in addition to the web
 * UI. Auth mirrors how the API resolves identity:
 *   - dev:  PANEL_ADMIN_EMAIL          -> x-dev-user-email header
 *   - prod: CF_ACCESS_CLIENT_ID +
 *           CF_ACCESS_CLIENT_SECRET    -> Cloudflare Access service-token headers
 *
 * Config:
 *   CONTROL_API_URL (default http://127.0.0.1:3001)
 */

import { readFile, writeFile } from "node:fs/promises";
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { runBridgeTlsGate } from "./bridgeTlsGate.js";

import {
  AUDIT_CATEGORIES,
  auditEventMatches,
} from "./auditFilter.js";
import {
  keyNeedsRouteProfileWarning,
  routeDeliveryNotice,
  routeProfileWarning,
} from "./deviceProfiles.js";
import {
  cliInstallVideoEmbed,
  describeVideoTarget,
} from "./installVideo.js";
import { buildRequestHeaders, ControlApiResponseError } from "./http.js";
import { authHeaders } from "./identity.js";
import {
  KEY_LIMIT_MODES,
  WORKER_PERIOD_FIELDS,
  WORKER_PERIOD_FIELD_NAMES,
  DEVICE_TYPE_ORDER,
  annotateNodeOrder,
  checkRecommendedPrefix,
  deviceTypeUsage,
  effectiveKeyLimitMode,
  flagOf,
  formatAccessSyncStatus,
  formatDeviceType,
  formatPeriod,
  formatPolicyValue,
  formatUpdateStatus,
  matchesDomainFilter,
  matchesNodeFilter,
  normalizeDomain,
  parseBoolFlag,
  parseDeviceType,
  parseEnumFlag,
  parseKeyLimitMode,
  positionals,
  csvList,
  parseNodeLimits,
  parseNodeSpec,
  parsePolicyNodeList,
  parseWorkerPeriodFlag,
  quotaCurrentLimit,
  quotaTargetLabel,
  ruleSources,
  validateFlags,
} from "./args.js";
import type {
  AccessSyncStatusView,
  UpdateStatusView,
  WorkerPeriodField,
} from "./args.js";
import {
  STALE_DAYS,
  classifyKeyActivity,
  formatDaysAgo,
  parseStaleDays,
  staleKeys,
  staleSince,
  summarizeStaleKeys,
} from "./staleKeys.js";
import { classifyNodeHost, formatNodeAddress } from "./nodeAddress.js";
import { classifyNodeHostIps, type ClassifiedHostIp } from "./hostIps.js";
import {
  awgCell,
  cpuCell,
  handshakeCell,
  metricPair,
  metricWarnings,
  type NodeMetricsView,
} from "./nodeMetrics.js";
import {
  assertionUsageLines,
  describeAssertions,
  parseAssertions,
  parseProbe,
  resultLabel,
} from "./serviceChecks.js";
import {
  CLI_CONFIG_FORMATS,
  configFrameName,
  configOutputName,
  confirmedFromArgs,
  configRequestPath,
  filenameFromContentDisposition,
  formatQrParams,
  type CliConfigFormat,
} from "./configPath.js";
import {
  CLIENT_RELEASE_COLUMNS,
  clientReleaseRows,
  clientReleaseSummary,
  formatVersionLine,
  type CliClientRelease,
  type CliVersionInfo,
} from "./clientReleases.js";
import { resolveApiKey, resolveSecret } from "./apiKey.js";
import {
  BRIDGE_COMMANDS,
  BRIDGE_USAGE_LINES,
  bridgeErrorHint,
} from "./bridges.js";
import {
  adminClientParametersSchema,
  pinClientConfigRequestSchema,
  type AdminNodeEndpoint,
  type AdminReachabilityView,
  type AwgConfigLevel,
  type ConfigRefreshResult,
  type ConfigRefreshStatus,
  type HostNetworkReport,
  type KeyBridgeInfo,
  type KeyEgressInfo,
  type NodeEgressDaemonState,
  type NodeEgressIp,
  type NodeEgressMode,
  type NodeEgressModeState,
  type PinClientConfigRequest,
  type ResolvedAwgClientSettings,
  type RulesRefreshStatus,
  type VerifyNodeEgressIpResult,
} from "@amnezia/contracts";
import {
  buildConfigFields,
  CONFIG_LEVELS,
  configSetRequest,
  formatConfigShow,
  keyCreationSettings,
  parameterTable,
  parseConfigChange,
  parseSettingsFile,
  presetRows,
  type ConfigLevel,
  type ConfigView,
} from "./clientConfig.js";
import {
  bridgeReachabilityLines,
  buildProbeUpsert,
  endpointReachabilityLines,
  probeSummaryLines,
  REACHABILITY_COLUMNS,
  reachabilityLabel,
  reachabilityRows,
} from "./reachability.js";

const API = (process.env.CONTROL_API_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  "",
);

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: buildRequestHeaders(
      init as { body?: BodyInit | null; headers?: Record<string, string> },
      authHeaders(),
    ),
  });
  const body = await res.text();
  if (!res.ok) {
    throw responseError(res.status, res.statusText, body);
  }
  return (body ? JSON.parse(body) : undefined) as T;
}

/**
 * Turn a failed response body into a line an operator can act on. The API
 * answers most errors as `{ error, message }`, and the one this command hits
 * most is `422 QR_TOO_LARGE` — a routine, expected answer for a split-tunnel
 * key, not a malfunction. Printing the raw JSON envelope for it would read
 * like a crash.
 *
 * A raw Zod validation failure (e.g. a rejected Access domain) has no
 * top-level `message` at all — only `issues`, one per failed field. The
 * first issue's own message is the readable reason ("not a domain name"), so
 * it stands in for `message` here, the same fallback the web admin's own
 * apiRequest uses for the same response shape.
 */
function responseError(status: number, statusText: string, body: string): ControlApiResponseError {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return new ControlApiResponseError(`HTTP ${status} ${statusText} — ${body.slice(0, 400)}`, status);
  }
  const { error, message, issues } = (parsed ?? {}) as {
    error?: unknown;
    message?: unknown;
    issues?: Array<{ message?: unknown }>;
  };
  const code = typeof error === "string" ? error : undefined;
  const firstIssue = Array.isArray(issues) ? issues[0]?.message : undefined;
  const detail =
    typeof message === "string"
      ? message
      : typeof firstIssue === "string"
        ? firstIssue
        : undefined;
  if (!code && !detail) {
    return new ControlApiResponseError(`HTTP ${status} ${statusText} — ${body.slice(0, 400)}`, status);
  }
  const head = `${code ?? `HTTP ${status}`}: ${detail ?? statusText}`;
  const hint = bridgeErrorHint(code);
  const detailWithHint = hint ? `${head}\n${hint}` : code === "QR_TOO_LARGE"
    ? `${head}\nThis key's route profile carries too many routes to fit a scannable code. Use --format=conf.`
    : head;
  return new ControlApiResponseError(detailWithHint, status, code);
}

/**
 * Fetch a non-JSON response body. `api()` parses JSON, which would corrupt a
 * PNG; this is the raw-bytes path used by `key-config`. The headers come back
 * with the body because the QR formats carry the chosen render parameters there.
 */
async function apiRaw(
  path: string,
): Promise<{ body: Buffer; headers: Headers }> {
  const res = await fetch(`${API}${path}`, {
    headers: buildRequestHeaders(undefined, authHeaders()),
  });
  const body = Buffer.from(await res.arrayBuffer());
  if (!res.ok) {
    throw responseError(res.status, res.statusText, body.toString("utf8"));
  }
  return { body, headers: res.headers };
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];
function bytes(raw: string | number | null | undefined): string {
  const value = Number(raw ?? 0);
  if (!Number.isFinite(value)) return "—";
  let amount = value;
  let unit = 0;
  while (amount >= 1024 && unit < BYTE_UNITS.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount.toFixed(unit > 1 ? 1 : 0)} ${BYTE_UNITS[unit]}`;
}

function table(rows: Array<Record<string, string>>, columns: string[]): string {
  if (rows.length === 0) return "(none)";
  const widths = columns.map((col) =>
    Math.max(col.length, ...rows.map((row) => (row[col] ?? "").length)),
  );
  const pad = (text: string, i: number) =>
    text.padEnd(widths[i] ?? text.length);
  const header = columns.map((col, i) => pad(col, i)).join("  ");
  const sep = widths.map((width) => "-".repeat(width)).join("  ");
  const lines = rows.map((row) =>
    columns.map((col, i) => pad(row[col] ?? "", i)).join("  "),
  );
  return [header, sep, ...lines].join("\n");
}

type AdminUser = ConfigView & {
  id: string;
  email: string;
  displayName: string | null;
  role: string;
  status: string;
  keyLimitOverride: number | null;
  // Per-node limits ({ nodeId: limit }) and the per-user policy override that
  // carries node availability. Both are null when nothing is overridden.
  nodeKeyLimits?: Record<string, number> | null;
  policyOverride?: {
    allowedNodeIds?: string[] | null;
    // Absent = this user inherits the panel-wide key-limit mode.
    keyLimitMode?: string | null;
    // Absent = this user inherits the panel-wide `useBridge` setting.
    useBridge?: boolean;
    [key: string]: unknown;
  } | null;
};
type AdminKey = AwgConfigLevel & {
  id: string;
  ownerId: string;
  nodeId: string;
  endpointId?: string | null;
  endpointName?: string | null;
  tunnelIpv4?: string | null;
  config?: ResolvedAwgClientSettings | null;
  state: string;
  protocol: string;
  deviceLabel: string;
  /** Operator-only note; served on /api/admin/keys and nowhere else. */
  internalName?: string | null;
  bridge?: KeyBridgeInfo;
  egress?: KeyEgressInfo;
  deviceType?: string;
  routeProfile: string;
  online?: boolean;
  /** Last handshake, mirrored by the worker from peer_current. Null = never. */
  lastUsedAt?: string | null;
  createdAt?: string | null;
  traffic?: { receivedBytes: string; sentBytes: string } | null;
};
type AdminNode = AwgConfigLevel & {
  id: string;
  name: string;
  publicEndpoints?: AdminNodeEndpoint[];
  egressMode?: NodeEgressMode;
  egressModeState?: NodeEgressModeState;
  modeDrift?: boolean;
  egressDaemonVersion?: string | null;
  egressDaemonState?: NodeEgressDaemonState;
  egressDaemonDetail?: string | null;
  egressBlockSmtp?: boolean;
  egressIsolatePrivate?: boolean;
  egressDefaultIpId?: string | null;
  hostNetworkReport?: HostNetworkReport | null;
  egressObservedAt?: string | null;
  egressIps?: NodeEgressIp[];
  /** Whether this node takes part in service checks at all. */
  checksEnabled?: boolean;
  /** Checks this node skips, by id. */
  disabledCheckIds?: string[];
  /** Host metrics from the last poll; null until this node has been polled. */
  metrics?: NodeMetricsView | null;
  /** Derived from the newest peer handshake, never probed. */
  endpoint?: { status: string; lastHandshakeAt: string | null } | null;
  // How the PANEL reaches the agent, as opposed to publicHost below, which is
  // how CLIENTS reach the node. Optional for the same reason as publicHost.
  apiBaseUrl?: string;
  enabled: boolean;
  protocol: string;
  enabledProtocols?: string[] | null;
  supportedProtocols?: string[];
  peerCount?: number;
  maxPeers: number;
  // Where clients reach the node: the agent's own SERVER_PUBLIC_HOST and what
  // the panel resolved it to, plus when. Optional so a CLI newer than the API
  // it talks to still lists nodes instead of printing "undefined".
  publicHost?: string | null;
  publicIp?: string | null;
  publicIpResolvedAt?: string | null;
  // What the node reported its agent version to be, cached by the telemetry
  // poll. Optional and nullable for two different reasons: optional because an
  // older API does not send the field at all, nullable because a node whose
  // agent predates 1.1.14 never reports one.
  agentVersion?: string | null;
  lastError: string | null;
  // The node's own view of its last agent update, mirrored by the telemetry
  // poll, plus the release the panel currently offers. All optional so a CLI
  // newer than the API it talks to still lists nodes.
  agentUpdateState?: string;
  agentUpdateImage?: string | null;
  agentUpdateMessage?: string | null;
  agentUpdateLog?: string;
  agentUpdateAt?: string | null;
  capacityState?: string;
  capacityRequestedPeers?: number | null;
  capacityMessage?: string | null;
  capacityLog?: string;
  capacityAt?: string | null;
  ipv6RejectStub?: {
    enabled: boolean;
    prefix: string;
    state: string;
    reason: string | null;
    observedAt: string | null;
  };
  availableAgent?: {
    repository: string;
    version: string;
    image: string;
    resolvedAt: string;
  } | null;
};
type AuditEvent = {
  id: string;
  actorType: string;
  action: string;
  targetType: string;
  createdAt: string;
};
type QuotaRequest = {
  id: string;
  userId: string;
  requestedLimit: number;
  // Target server: null = every server. `nodeName` is resolved by the API.
  nodeId: string | null;
  nodeName: string | null;
  reason: string | null;
  status: string;
  createdAt: string;
};

const json = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const wantsJson = (args: string[]) => args.includes("--json");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept a user UUID or an email (resolved to its id via the admin list). */
async function resolveUserId(ref: string | undefined, usage: string): Promise<string> {
  if (!ref) throw new Error(usage);
  if (UUID_RE.test(ref)) return ref;
  const users = await api<AdminUser[]>("/api/admin/users");
  const match = users.find((u) => u.email.toLowerCase() === ref.toLowerCase());
  if (!match) throw new Error(`No user with email "${ref}"`);
  return match.id;
}

const userAction = (id: string, action: string, body: unknown): Promise<unknown> =>
  api(`/api/admin/users/${id}/${action}`, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });

type Overview = {
  activeKeys?: number;
  onlineDevices?: number;
  totalTrafficBytes?: string;
  totalUsers?: number;
  pendingQuotaRequests?: number;
  nodes?: { healthy: number; total: number };
};

async function cmdOverview(args: string[]): Promise<void> {
  const overview = await api<Overview>("/api/admin/overview");
  if (wantsJson(args)) return json(overview);
  console.log(`Active keys:   ${overview.activeKeys ?? 0}`);
  console.log(`Online now:    ${overview.onlineDevices ?? 0}`);
  console.log(`Total traffic: ${bytes(overview.totalTrafficBytes)}`);
  console.log(`Users:         ${overview.totalUsers ?? 0}`);
  const nodes = overview.nodes;
  console.log(
    `Nodes healthy: ${nodes ? `${nodes.healthy}/${nodes.total}` : "—"}`,
  );
  console.log(`Quota requests pending: ${overview.pendingQuotaRequests ?? 0}`);
}

/**
 * Compact "which servers, how many custom limits" cell for the users table:
 * "all" / "3 of N" node availability plus the number of per-node limits.
 */
function describeUserNodes(user: AdminUser): string {
  const allowed = user.policyOverride?.allowedNodeIds ?? null;
  const availability =
    allowed === null ? "all" : allowed.length ? `${allowed.length} allowed` : "none";
  const perNode = Object.keys(user.nodeKeyLimits ?? {}).length;
  return perNode > 0 ? `${availability}, ${perNode} custom` : availability;
}

/**
 * The two portal-policy fields the users / quota tables need to state a limit
 * correctly. Read out of the untyped policy row and narrowed here because the
 * CLI carries no contract dependency: a panel older than the key-limit modes
 * returns neither field, and both call sites have to survive that.
 */
function policyLimitContext(rows: Array<Record<string, unknown>>): {
  globalMode: string | undefined;
  defaultKeyLimit: number | undefined;
} {
  const policy = rows[0] ?? {};
  const mode = policy.keyLimitMode;
  const fallback = policy.defaultKeyLimit;
  return {
    globalMode: typeof mode === "string" ? mode : undefined,
    defaultKeyLimit: typeof fallback === "number" ? fallback : undefined,
  };
}

/**
 * The key-limit mode cell: the mode that actually applies to this user, with
 * `*` marking one set on the user rather than inherited from the panel. The
 * effective value is what matters — it decides whether the `limit` column next
 * to it reads as a per-server number or as one shared total.
 */
function describeUserMode(
  user: AdminUser,
  globalMode: string | undefined,
): string {
  const own = user.policyOverride?.keyLimitMode ?? null;
  return `${effectiveKeyLimitMode(globalMode, own)}${own ? "*" : ""}`;
}

/**
 * Effective bridge-routing cell for a user (`on`/`off`), with `*` marking an
 * explicit per-user `useBridge` override rather than the panel-wide default.
 */
function describeUserBridge(user: AdminUser, globalUseBridge: boolean): string {
  const own = user.policyOverride?.useBridge;
  if (typeof own === "boolean") {
    return `${own ? "on" : "off"}*`;
  }
  return globalUseBridge ? "on" : "off";
}

async function cmdUsers(args: string[]): Promise<void> {
  const [users, policyRows] = await Promise.all([
    api<AdminUser[]>("/api/admin/users"),
    api<Array<Record<string, unknown>>>("/api/admin/portal-policy"),
  ]);
  // Filter before rendering AND before --json, the same way `keys` does, so
  // `users --domain=company.tld --json` is a scriptable census of one company
  // rather than a list an operator has to narrow again with jq. `@company.tld`
  // and `company.tld` are the same filter: the Cloudflare dashboard shows a
  // domain rule as "emails ending in @company.tld" and that is what gets
  // pasted, here as much as into `cf-domains`.
  const domainFilter = flagOf(args, "domain");
  const shown = users.filter((user) =>
    matchesDomainFilter(user.email, domainFilter),
  );
  if (wantsJson(args)) return json(shown);
  const { globalMode } = policyLimitContext(policyRows);
  const globalUseBridge = Boolean(policyRows[0]?.useBridge);
  console.log(
    table(
      shown.map((user) => ({
        email: user.email,
        role: user.role,
        status: user.status,
        limit: user.keyLimitOverride?.toString() ?? "default",
        mode: describeUserMode(user, globalMode),
        bridge: describeUserBridge(user, globalUseBridge),
        // Counts only; `user-limit --node-limits=` shows and sets the detail.
        nodes: describeUserNodes(user),
      })),
      ["email", "role", "status", "limit", "mode", "bridge", "nodes"],
    ),
  );
}

async function cmdKeys(args: string[]): Promise<void> {
  const [keys, users] = await Promise.all([
    api<AdminKey[]>("/api/admin/keys"),
    api<AdminUser[]>("/api/admin/users"),
  ]);
  // Filter before rendering AND before --json, so `keys --device-type=unspecified
  // --json` is a scriptable census of the rows that still need re-classifying.
  const deviceFilter = flagOf(args, "device-type");
  const nodeFilter = flagOf(args, "node");
  const byDevice = keys
    .filter((key) => matchesNodeFilter(key.nodeId, nodeFilter))
    .filter((key) =>
      deviceFilter ? (key.deviceType ?? "unspecified") === deviceFilter : true,
    );
  // Which existing keys pair a platform whose client ignores route profiles
  // with a split tunnel. Since #67 the wizard offers every profile on every
  // platform and the key card warns about nothing, so anyone can create the
  // pair themselves and nothing tells them: this filter and the warning
  // `user-create-key` prints are the only two places it is still visible.
  const needsWarning = args.includes("--needs-profile-warning");
  const byWarning = needsWarning
    ? byDevice.filter((key) => keyNeedsRouteProfileWarning(key))
    : byDevice;
  // `--stale` is the key-level reading of "nobody uses this": no handshake in
  // the window, or none ever on a key already older than it. See staleKeys.ts
  // for why those two are one filter and a key issued this week is neither.
  const onlyStale = args.includes("--stale");
  const staleDays = parseStaleDays(flagOf(args, "stale-days"));
  const now = Date.now();
  const shown = onlyStale ? staleKeys(byWarning, now, staleDays) : byWarning;
  if (wantsJson(args)) {
    return json(
      onlyStale
        ? shown.map((key) => ({
            ...key,
            staleFor: formatDaysAgo(staleSince(key, now, staleDays), now),
            activity: classifyKeyActivity(key, now, staleDays),
          }))
        : shown,
    );
  }
  const emailById = new Map(users.map((user) => [user.id, user.email]));
  console.log(
    table(
      shown.map((key) => ({
        device: key.deviceLabel || "—",
        // The operator's own note, so `keys` answers "whose key is this really"
        // without a second lookup. Empty for the keys that have none.
        internal: key.internalName || "—",
        // The label is free text the user typed and D3 deliberately preserves
        // it across the migration, so "Laptop" can sit on an `unspecified` row.
        // The platform is the stored value; showing both is the only way an
        // operator can see which rows still need re-classifying.
        platform: formatDeviceType(key.deviceType),
        // The value the filter's predicate read, so a listed row shows why it
        // is listed. Only under --needs-profile-warning: the default table is
        // already wide.
        route: key.routeProfile,
        // Under --stale only, the two values the predicate read: which kind of
        // stale ("idle" = used, long ago; "never" = never used) and for how
        // long. A listed row must show why it is listed.
        why: classifyKeyActivity(key, now, staleDays),
        stale: formatDaysAgo(staleSince(key, now, staleDays), now),
        owner: emailById.get(key.ownerId) ?? key.ownerId.slice(0, 8),
        state: key.state,
        proto: key.protocol,
        address: key.endpointName ?? "—",
        exit: key.egress?.effectiveExitIp
          ? key.egress.exitLabel
            ? `${key.egress.effectiveExitIp} (${key.egress.exitLabel})`
            : key.egress.effectiveExitIp
          : "—",
        bridge: key.bridge?.effective
          ? `${key.bridge.effective.bridgeName} (${key.bridge.effective.publicIpv4}:${key.bridge.effective.publicUdpPort})`
          : key.bridge?.mode === "direct"
            ? "direct (pinned)"
            : "—",
        online: key.online ? "yes" : "no",
        traffic: key.traffic
          ? bytes(
              (
                BigInt(key.traffic.receivedBytes) +
                BigInt(key.traffic.sentBytes)
              ).toString(),
            )
          : "—",
      })),
      [
        "device",
        "internal",
        "platform",
        ...(needsWarning ? ["route"] : []),
        ...(onlyStale ? ["why", "stale"] : []),
        "owner",
        "state",
        "proto",
        ...(shown.some((key) => key.endpointName) ? ["address"] : []),
        ...(shown.some((key) => key.egress?.effectiveExitIp) ? ["exit"] : []),
        "bridge",
        "online",
        "traffic",
      ],
    ),
  );
  if (onlyStale) {
    console.log("");
    console.log(
      `${shown.length} keys with no handshake for more than ${staleDays} days.`,
    );
    console.log(
      `  why=idle  the key has been used, last time that long ago`,
    );
    console.log(
      `  why=never nobody has ever connected with it, and it is itself older` +
        ` than ${staleDays} days`,
    );
    console.log(
      `A key younger than ${staleDays} days that has not connected yet is NOT` +
        ` listed. Add --json for the ids.`,
    );
  }
}

/**
 * `stale-keys` — who is holding keys nobody connects with, and how many each.
 *
 * The shell half of the panel's overview block. Counted per key rather than per
 * user for the same reason: a user with one live phone and five abandoned
 * laptop keys is active by every owner-level reading, and those five peers are
 * exactly what an operator is looking for. Only users with at least one stale
 * key are listed; `--all` keeps everyone, which is how the census reads as a
 * denominator rather than a finding.
 */
async function cmdStaleKeys(args: string[]): Promise<void> {
  const [keys, users] = await Promise.all([
    api<AdminKey[]>("/api/admin/keys"),
    api<AdminUser[]>("/api/admin/users"),
  ]);
  const days = parseStaleDays(flagOf(args, "days"));
  const now = Date.now();
  const byOwner = new Map<string, AdminKey[]>();
  for (const key of keys) {
    const list = byOwner.get(key.ownerId);
    if (list) list.push(key);
    else byOwner.set(key.ownerId, [key]);
  }
  const rows = users
    .map((user) => ({
      user,
      summary: summarizeStaleKeys(byOwner.get(user.id) ?? [], now, days),
    }))
    .filter((row) => args.includes("--all") || row.summary.stale > 0)
    .sort(
      (a, b) =>
        b.summary.stale - a.summary.stale ||
        (a.summary.oldestStaleSince ?? 0) - (b.summary.oldestStaleSince ?? 0),
    );
  if (wantsJson(args)) {
    return json(
      rows.map(({ user, summary }) => ({
        userId: user.id,
        email: user.email,
        status: user.status,
        days,
        ...summary,
      })),
    );
  }
  console.log(
    table(
      rows.map(({ user, summary }) => ({
        email: user.email,
        status: user.status,
        stale: String(summary.stale),
        idle: String(summary.idle),
        never: String(summary.never),
        // The denominator: keys that hold a peer on a node right now.
        keys: String(summary.held),
        // Keys too young to have connected yet - never part of `stale`, but
        // shown so the numbers beside them add up on the page.
        fresh: String(summary.fresh),
        oldest: formatDaysAgo(summary.oldestStaleSince, now),
      })),
      ["email", "status", "stale", "idle", "never", "keys", "fresh", "oldest"],
    ),
  );
  const totalStale = rows.reduce((sum, row) => sum + row.summary.stale, 0);
  console.log("");
  console.log(
    `${totalStale} stale keys across ${rows.filter((row) => row.summary.stale > 0).length}` +
      ` users, at ${days} days. Clean one user up with:` +
      `\n  amnezia-panel stale-keys-revoke <id|email> --days=${days}`,
  );
}

/**
 * `stale-keys-revoke` — the shell half of the panel's per-user cleanup.
 *
 * Revokes, never purges: the peer goes from the node, the row and its traffic
 * history stay, and the user can issue a new key (docs/KEY-STATES.md).
 * `key-purge` is the irreversible one and it is not reachable from here.
 *
 * Without `--confirm` it lists exactly what it would revoke and changes
 * nothing — the same shape as `key-purge`, `node-remove --with-keys` and
 * `node-agent-update`. Each key is revoked with its own call to the existing
 * per-key route, in order, so every one is validated and audited separately
 * and a key whose state moved under the operator is refused rather than forced.
 */
/**
 * Structural copy of `PURGEABLE_KEY_STATES` from @amnezia/contracts, pinned
 * by a cross-check in `auditFilter.test.ts`.
 */
const CLI_PURGEABLE_KEY_STATES = ["revoked"];

export const cliIsPurgeableKeyState = (state: string): boolean =>
  CLI_PURGEABLE_KEY_STATES.includes(state);

/**
 * Structural copy of `NOTICE_KINDS` from @amnezia/contracts, same trade-off and
 * same cross-check in `auditFilter.test.ts`.
 */
export const CLI_NOTICE_KINDS = ["install", "update"];

/**
 * The bulk half of `key-purge`: delete the panel's rows for keys whose peers
 * are already gone, for one user or for everybody.
 *
 * Revoking removes the peer from its node and deliberately keeps the row —
 * reconcile finds an orphaned peer by the label that row holds. The rows
 * therefore accumulate, and this is what clears them. Irreversible, so it
 * prints the whole list and changes nothing without `--confirm`, exactly like
 * `key-purge` and `stale-keys-revoke`.
 *
 * One call per key, in order, against the existing per-key route: each purge
 * is validated and audited separately, and the audit event it writes is the
 * only record the key ever existed.
 */
async function cmdKeysPurgeRevoked(args: string[]): Promise<void> {
  const usage =
    "Usage: keys-purge-revoked [<id|email>] [--confirm]   (no user = every user)";
  const who = positionals(args)[0];
  const userId = who ? await resolveUserId(who, usage) : null;
  const keys = await api<AdminKey[]>("/api/admin/keys");
  const doomed = keys.filter(
    (key) =>
      cliIsPurgeableKeyState(key.state) &&
      (userId === null || key.ownerId === userId),
  );

  const scope = userId ? `user ${who}` : "the panel";
  if (doomed.length === 0) {
    console.log(`${scope}: no revoked keys to delete`);
    return;
  }

  console.log(
    table(
      doomed.map((key) => ({
        id: key.id,
        owner: key.ownerId,
        device: key.deviceLabel || "—",
        internal: key.internalName || "—",
        node: key.nodeId,
      })),
      ["id", "owner", "device", "internal", "node"],
    ),
  );
  console.log("");
  if (!args.includes("--confirm")) {
    console.log(`Would delete ${doomed.length} revoked keys from ${scope}.`);
    console.log(
      "This removes the row, its traffic history and any pending jobs. The peer",
    );
    console.log(
      "is already gone from its node - that is what being revoked means - so",
    );
    console.log(
      "nothing stops working. It cannot be undone: afterwards only the audit",
    );
    console.log("log remembers these keys existed.");
    console.log("Re-run with --confirm to delete them.");
    return;
  }
  let ok = 0;
  const failures: string[] = [];
  for (const key of doomed) {
    try {
      await api(`/api/admin/keys/${key.id}/purge`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      ok += 1;
    } catch (cause) {
      failures.push(
        `${key.id}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }
  console.log(`purged ${ok} of ${doomed.length} keys`);
  for (const failure of failures) console.log(`  failed ${failure}`);
  if (failures.length > 0) {
    throw new Error(`${failures.length} keys could not be purged`);
  }
}

async function cmdStaleKeysRevoke(args: string[]): Promise<void> {
  const usage =
    "Usage: stale-keys-revoke <id|email> [--days=N] [--confirm]";
  const userId = await resolveUserId(positionals(args)[0], usage);
  const days = parseStaleDays(flagOf(args, "days"));
  const now = Date.now();
  const keys = await api<AdminKey[]>("/api/admin/keys");
  const mine = keys.filter((key) => key.ownerId === userId);
  const doomed = staleKeys(mine, now, days);
  const summary = summarizeStaleKeys(mine, now, days);

  if (doomed.length === 0) {
    console.log(
      `user ${userId}: no keys stale at ${days} days ` +
        `(${summary.held} holding a peer, ${summary.fresh} not used yet)`,
    );
    return;
  }

  console.log(
    table(
      doomed.map((key) => ({
        id: key.id,
        device: key.deviceLabel || "—",
        internal: key.internalName || "—",
        node: key.nodeId,
        state: key.state,
        why: classifyKeyActivity(key, now, days),
        stale: formatDaysAgo(staleSince(key, now, days), now),
      })),
      ["id", "device", "internal", "node", "state", "why", "stale"],
    ),
  );
  console.log("");
  if (!args.includes("--confirm")) {
    console.log(
      `Would revoke ${doomed.length} of this user's ${summary.held} keys, leaving` +
        ` ${summary.live} used in the last ${days} days and ${summary.fresh} not used yet.`,
    );
    console.log(
      "Revoking deletes the peer from its node: the configuration stops working",
    );
    console.log(
      "and the slot is freed. The key row, its traffic history and the audit",
    );
    console.log(
      "trail stay - this is NOT key-purge, and the user can issue a new key.",
    );
    console.log("Re-run with --confirm to revoke them.");
    return;
  }
  let ok = 0;
  const failures: string[] = [];
  for (const key of doomed) {
    try {
      await api(`/api/admin/keys/${key.id}/revoke`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      ok += 1;
    } catch (cause) {
      failures.push(
        `${key.id}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }
  console.log(`revoked ${ok} of ${doomed.length} keys`);
  for (const failure of failures) console.log(`  failed ${failure}`);
  if (failures.length > 0) {
    throw new Error(`${failures.length} keys could not be revoked`);
  }
}

async function cmdNodes(args: string[]): Promise<void> {
  const [nodes, policyRows] = await Promise.all([
    api<AdminNode[]>("/api/admin/nodes"),
    api<Array<{ nodeOrder?: string[]; recommendedNodeIds?: string[] }>>(
      "/api/admin/portal-policy",
    ),
  ]);
  if (wantsJson(args)) return json(nodes);
  // The panel->node half of the IP-vs-DNS audit, as one command rather than a
  // script pasted out of a runbook. Its own table: the default one is about
  // capacity and health, this one about how the panel dials each agent.
  if (args.includes("--hosts")) {
    console.log(
      table(
        nodes.map((node) => ({
          name: node.name,
          id: node.id,
          "api host": node.apiBaseUrl ?? "—",
          kind: classifyNodeHost(node.apiBaseUrl ?? ""),
        })),
        ["name", "id", "api host", "kind"],
      ),
    );
    return;
  }
  if (args.includes("--endpoints")) {
    console.log(table(nodes.flatMap((node) =>
      (node.publicEndpoints ?? []).map((address) => ({
        node: node.name,
        name: address.name,
        address: address.publicAddress,
        exit: address.effectiveEgressIp ?? "—",
        variant: address.variantOrdinal ? `v${address.variantOrdinal}` : "—",
        id: address.id,
        status: address.enabled ? (address.reachability?.state ?? "unknown") : "disabled",
        probe: address.reachabilityEnabled === false
          ? "off"
          : `${address.probeStatus ?? "—"}${address.incidentOpen ? " (incident)" : ""}`,
      })),
    ), ["node", "name", "address", "exit", "variant", "id", "status", "probe"]));
    return;
  }
  // The list users actually see: the admin's stored order first, then the
  // nodes nobody has placed, by name. `#` is the position a user sees and `-`
  // marks a node that has never been placed - which is worth noticing, since
  // an unplaced node sorts last and cannot be recommended.
  const policy = policyRows[0] ?? {};
  const ordered = annotateNodeOrder(
    nodes,
    policy.nodeOrder ?? [],
    policy.recommendedNodeIds ?? [],
  );
  console.log(
    table(
      ordered.map((node) => ({
        "#": node.rank,
        rec: node.rec,
        id: node.id,
        name: node.name,
        enabled: node.enabled ? "yes" : "no",
        protocols: (node.enabledProtocols?.length
          ? node.enabledProtocols
          : (node.supportedProtocols ?? [node.protocol])
        ).join(","),
        peers: `${node.peerCount ?? 0}/${node.maxPeers}`,
        // The address clients reach this node at, including whether a DNS name
        // has actually resolved — the same distinction the node card draws.
        address: formatNodeAddress(node.publicHost ?? null, node.publicIp ?? null),
        egress: node.egressMode
          ? node.modeDrift
            ? `${node.egressMode} (DRIFT)`
            : `${node.egressMode}${node.egressIps?.length ? ` (${node.egressIps.length})` : ""}`
          : "—",
        // What each node says its agent is. This is the column that answers
        // "which nodes are still behind" without an SSH session per host; a
        // dash is an agent too old to report it, which is itself the answer.
        agent: node.agentVersion ?? "—",
        "ipv6-stub": node.ipv6RejectStub?.state ?? "—",
        health: node.lastError ? "ERROR" : "ok",
      })),
      [
        "#",
        "rec",
        "id",
        "name",
        "enabled",
        "protocols",
        "peers",
        "address",
        "egress",
        "agent",
        "ipv6-stub",
        "health",
      ],
    ),
  );
}

async function cmdAudit(args: string[]): Promise<void> {
  const actor = flagOf(args, "actor");
  if (actor !== undefined && actor !== "people" && actor !== "system") {
    throw new Error("audit: --actor takes people or system");
  }
  const category = flagOf(args, "category");
  if (category !== undefined && !AUDIT_CATEGORIES.includes(category)) {
    throw new Error(
      `audit: --category takes one of ${AUDIT_CATEGORIES.join(", ")}`,
    );
  }
  const events = (await api<AuditEvent[]>("/api/admin/audit")).filter((event) =>
    auditEventMatches(event, { actor, category }),
  );
  // Filtered before --json as well as before the table: a script asking for one
  // category should not have to re-implement the fold between the two spellings
  // of a target type.
  if (wantsJson(args)) return json(events);
  const limitArg = args.find((arg) => arg.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : 20;
  if (events.length === 0) {
    console.log("(none)");
    return;
  }
  console.log(
    table(
      events.slice(0, limit).map((event) => ({
        time: new Date(event.createdAt).toISOString().replace("T", " ").slice(0, 19),
        actor: event.actorType,
        action: event.action,
        target: event.targetType,
      })),
      ["time", "actor", "action", "target"],
    ),
  );
}

async function cmdUserCreate(args: string[]): Promise<void> {
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const email = positional[0];
  if (!email) throw new Error("Usage: user-create <email> [displayName] [--admin]");
  const displayName = positional[1];
  const role = args.includes("--admin") ? "admin" : "user";
  const created = await api<{ id: string }>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, displayName, role }),
  });
  console.log(`Created user ${email} (${role}) — id ${created.id}`);
}

async function cmdUserRole(args: string[]): Promise<void> {
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const usage = "Usage: user-role <id|email> <admin|user>";
  const id = await resolveUserId(positional[0], usage);
  const role = positional[1];
  if (role !== "admin" && role !== "user") throw new Error(usage);
  await userAction(id, "set-role", { role });
  console.log(`user ${positional[0]}: role → ${role}`);
}

async function cmdUserLimit(args: string[]): Promise<void> {
  const positional = positionals(args);
  const usage =
    "Usage: user-limit <id|email> <n|default> [--node-limits=<uuid>:<n>,…|none] [--allowed-nodes=all|none|uuid,…] [--mode=per_node|global|inherit]";
  const id = await resolveUserId(positional[0], usage);
  const raw = positional[1];
  if (raw === undefined) throw new Error(usage);
  const keyLimitOverride = raw === "default" || raw === "null" ? null : Number(raw);
  if (
    keyLimitOverride !== null &&
    (!Number.isInteger(keyLimitOverride) ||
      keyLimitOverride < 0 ||
      keyLimitOverride > 1000)
  ) {
    throw new Error("limit must be an integer 0..1000, or 'default'");
  }
  // Both extras are optional: an omitted flag leaves that part untouched, so
  // this command stays a plain "set the flat limit" when neither is given.
  const body: Record<string, unknown> = { keyLimitOverride };
  const nodeLimitsFlag = flagOf(args, "node-limits");
  if (nodeLimitsFlag !== undefined) {
    body.nodeKeyLimits = parseNodeLimits(nodeLimitsFlag);
  }
  const allowedNodesFlag = flagOf(args, "allowed-nodes");
  if (allowedNodesFlag !== undefined) {
    body.allowedNodeIds = parseNodeSpec(allowedNodesFlag);
  }
  const allowedEndpointsFlag = flagOf(args, "allowed-endpoints");
  if (allowedEndpointsFlag !== undefined) {
    body.allowedEndpointIds = parseNodeSpec(allowedEndpointsFlag);
  }
  // How this user's number is counted. Null is meaningful here (it clears the
  // per-user override), so the flag's presence — not its value — decides
  // whether the field is sent at all.
  const modeFlag = flagOf(args, "mode");
  if (modeFlag !== undefined) body.keyLimitMode = parseKeyLimitMode(modeFlag);
  await userAction(id, "set-limit", body);
  console.log(`user ${positional[0]}: key limit → ${keyLimitOverride ?? "default"}`);
  if (nodeLimitsFlag !== undefined) {
    const limits = body.nodeKeyLimits as Record<string, number> | null;
    const shown = limits
      ? Object.entries(limits)
          .map(([nodeId, limit]) => `${nodeId}:${limit}`)
          .join(",") || "none"
      : "none";
    console.log(`  per-node limits → ${shown}`);
  }
  if (allowedNodesFlag !== undefined) {
    const allowed = body.allowedNodeIds as string[] | null;
    const shown =
      allowed === null ? "all" : allowed.length ? allowed.join(",") : "none";
    console.log(`  node availability → ${shown}`);
  }
  if (allowedEndpointsFlag !== undefined) {
    const allowed = body.allowedEndpointIds as string[] | null;
    const shown =
      allowed === null ? "all" : allowed.length ? allowed.join(",") : "none";
    console.log(`  endpoint availability → ${shown}`);
  }
  if (modeFlag !== undefined) {
    console.log(`  key limit mode → ${modeFlag}`);
    if (modeFlag === "global" && nodeLimitsFlag !== undefined) {
      // The per-node write is kept, but it does not bite until the mode goes
      // back to per_node. Saying so is the difference between a stored value
      // and a silently ignored one.
      console.log("  (per-node limits are stored but dormant in global mode)");
    }
  }
}

async function cmdUserDisable(args: string[]): Promise<void> {
  const id = await resolveUserId(
    args.find((arg) => !arg.startsWith("--")),
    "Usage: user-disable <id|email>",
  );
  await userAction(id, "offboard", {});
  console.log("user disabled — their keys are queued for revoke");
}

async function cmdUserEnable(args: string[]): Promise<void> {
  const id = await resolveUserId(
    args.find((arg) => !arg.startsWith("--")),
    "Usage: user-enable <id|email>",
  );
  await userAction(id, "reinstate", {});
  console.log("user reinstated — status active");
}

/**
 * Put one user back in front of the notices they have already answered.
 *
 * Support's command, and the reason the counters are on the user row at all:
 * "walk me through it again" is a question an operator answers, and before
 * these columns existed the only way to make the install step reappear was to
 * delete the person's key rows, which is not an answer.
 *
 * `--notice=` narrows it to one; the default resets both, which is what
 * "show it to them again" means when nobody said which.
 */
async function cmdUserNoticesReset(args: string[]): Promise<void> {
  const usage =
    "Usage: user-notices-reset <id|email> [--notice=install|update]";
  const id = await resolveUserId(
    args.find((arg) => !arg.startsWith("--")),
    usage,
  );
  const chosen = flagOf(args, "notice");
  if (chosen !== undefined && !CLI_NOTICE_KINDS.includes(chosen)) {
    throw new Error(
      `user-notices-reset: --notice takes one of ${CLI_NOTICE_KINDS.join(", ")}`,
    );
  }
  const notices = chosen ? [chosen] : [...CLI_NOTICE_KINDS];
  const result = (await userAction(id, "reset-notices", { notices })) as {
    notices?: { install?: number; update?: number };
  };
  console.log(
    `notices reset: ${notices.join(", ")}` +
      (result?.notices
        ? `  (now install=${result.notices.install ?? 0} update=${result.notices.update ?? 0})`
        : ""),
  );
}

/**
 * Rung two of the Delete-button ladder (user-disable is rung one):
 * permanently removes an already-disabled account. Refused server-side
 * unless the account is disabled and holds no live key -- see the "delete"
 * admin action in apps/control-api for both refusals. Irreversible, and
 * never the default, the same shape as key-purge and offboarded-purge.
 */
async function cmdUserDelete(args: string[]): Promise<void> {
  const id = await resolveUserId(
    args.find((arg) => !arg.startsWith("--")),
    "Usage: user-delete <id|email> --confirm",
  );
  if (!args.includes("--confirm")) {
    console.log(`user ${id}`);
    console.log(
      "This permanently deletes the user row and its key rows from the panel.",
    );
    console.log(
      "Refused unless the account is already disabled (user-disable) and holds",
    );
    console.log("no live key. Only the audit log will remember it afterwards.");
    console.log("Re-run with --confirm to delete it.");
    return;
  }
  await userAction(id, "delete", {});
  console.log(`user ${id}: deleted from the panel`);
}

async function cmdQuota(args: string[]): Promise<void> {
  const [requests, users, policyRows] = await Promise.all([
    api<QuotaRequest[]>("/api/admin/quota-requests"),
    api<AdminUser[]>("/api/admin/users"),
    api<Array<Record<string, unknown>>>("/api/admin/portal-policy"),
  ]);
  if (wantsJson(args)) return json(requests);
  const emailById = new Map(users.map((user) => [user.id, user.email]));
  const userById = new Map(users.map((user) => [user.id, user]));
  const { globalMode, defaultKeyLimit } = policyLimitContext(policyRows);
  // Both cells below are read in that requester's own mode: what a click on
  // quota-approve changes depends on it, and the per-node numbers it would
  // otherwise quote are dormant under a shared pool.
  const modeFor = (userId: string) =>
    effectiveKeyLimitMode(
      globalMode,
      userById.get(userId)?.policyOverride?.keyLimitMode ?? null,
    );
  // Default to the actionable set (pending); `--all` shows every request.
  const showAll = args.includes("--all");
  const rows = requests
    .filter((req) => showAll || req.status === "pending")
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  if (rows.length === 0) {
    console.log(showAll ? "(no quota requests)" : "(no pending requests)");
    return;
  }
  console.log(
    table(
      rows.map((req) => {
        const mode = modeFor(req.userId);
        const current = quotaCurrentLimit(
          mode,
          userById.get(req.userId) ?? {},
          req.nodeId,
          defaultKeyLimit,
        );
        return {
          id: req.id,
          user: emailById.get(req.userId) ?? req.userId.slice(0, 8),
          // A request names one server or every server; in per_node mode
          // approving it grants the limit exactly there, in global mode it
          // always raises the shared total, whatever the request named.
          target: quotaTargetLabel(
            mode,
            req.nodeId ? (req.nodeName ?? req.nodeId.slice(0, 8)) : null,
          ),
          change: `${current} → ${req.requestedLimit}`,
          status: req.status,
          created: (req.createdAt ?? "").replace("T", " ").slice(0, 16),
          reason: (req.reason ?? "").replace(/\s+/g, " ").slice(0, 36) || "—",
        };
      }),
      ["id", "user", "target", "change", "status", "created", "reason"],
    ),
  );
}

async function cmdQuotaReview(
  action: "approve" | "reject",
  args: string[],
): Promise<void> {
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const id = positional[0];
  if (!id) throw new Error(`Usage: quota-${action} <request-id> [note]`);
  const note = positional.slice(1).join(" ") || undefined;
  await api(`/api/admin/quota-requests/${id}/${action}`, {
    method: "POST",
    body: JSON.stringify(note ? { note } : {}),
  });
  console.log(
    `quota request ${id}: ${action === "approve" ? "approved" : "rejected"}`,
  );
}

async function cmdCfToken(args: string[]): Promise<void> {
  // Prefer --token-file=<path|->: a token passed as an argument is visible in
  // `ps` and in shell history for as long as the process lives. The positional
  // form stays supported so existing scripts keep working.
  const token =
    resolveSecret(args, "token") ?? args.find((arg) => !arg.startsWith("--"));
  if (!token) {
    throw new Error(
      "Usage: cf-token --token-file=<path|-> (or cf-token <cloudflare-api-token>)",
    );
  }
  await api("/api/admin/portal-policy/global/update", {
    method: "POST",
    body: JSON.stringify({ cfApiToken: token }),
  });
  console.log("Cloudflare API token stored (encrypted, write-only).");
}

async function cmdCfConfig(args: string[]): Promise<void> {
  const flag = (name: string) => {
    const found = args.find((arg) => arg.startsWith(`--${name}=`));
    return found ? found.split("=").slice(1).join("=") : undefined;
  };
  const body: Record<string, string> = {};
  const account = flag("account");
  const app = flag("app");
  const policy = flag("policy");
  if (account) body.cfAccessAccountId = account;
  if (app) body.cfAccessAppId = app;
  if (policy) body.cfAccessPolicyId = policy;
  if (Object.keys(body).length === 0) {
    throw new Error("Usage: cf-config --account=… --app=… --policy=…");
  }
  await api("/api/admin/portal-policy/global/update", {
    method: "POST",
    body: JSON.stringify(body),
  });
  console.log(`Updated Cloudflare config: ${Object.keys(body).join(", ")}`);
}

/**
 * Cloudflare is configured once every id is set and a token has been stored.
 * `/api/admin/portal-policy` returns a one-row list, as everywhere else in
 * this file (see `cmdPolicy`, `cmdCfConfig`'s siblings).
 */
function cfAccessConfigured(rows: Array<Record<string, unknown>>): boolean {
  const row = rows[0] ?? {};
  // Truthiness, not `typeof === "string"`: the worker's own
  // `getCloudflareConfig` treats a cleared id (stored as "") as unconfigured,
  // and this check must agree — otherwise cf-sync would queue a run the
  // worker then fails.
  return (
    Boolean(row.cfAccessAccountId) &&
    Boolean(row.cfAccessAppId) &&
    Boolean(row.cfAccessPolicyId) &&
    row.cfApiTokenSet === true
  );
}

/**
 * Ask the outbox to reconcile the Cloudflare Access allowlist now, instead of
 * waiting for the hourly timer or the next panel-side user change. Refuses
 * up front when Cloudflare is not configured: the worker would fail the run
 * anyway, and an operator who explicitly asked for this deserves an
 * immediate answer instead of a queued run that dies later.
 *
 * `--status` reads the same job the worker executes and prints its last
 * outcome. A run that refused to act (unconfigured, or the blast-radius cap
 * tripped) finishes as "failed" with the reason, which shows up here too.
 */
async function cmdCfSync(args: string[]): Promise<void> {
  if (args.includes("--status")) {
    const status = await api<AccessSyncStatusView>("/api/admin/access-sync");
    if (wantsJson(args)) return json(status);
    console.log(formatAccessSyncStatus(status));
    return;
  }
  const policy = await api<Array<Record<string, unknown>>>(
    "/api/admin/portal-policy",
  );
  if (!cfAccessConfigured(policy)) {
    throw new Error(
      "Cloudflare Access is not configured — set the account/app/policy ids " +
        "with cf-config and the API token with cf-token, then run cf-sync again.",
    );
  }
  const result = await api<AccessSyncStatusView>(
    "/api/admin/access-sync/global/run",
    { method: "POST" },
  );
  // The run endpoint arms the outbox row and hands back its resulting state.
  // A row already mid-flight (locked by the worker's poller) stays
  // "processing" through the arm, which is the one case that is genuinely a
  // coalesce into a run already on its way rather than a fresh queue.
  const alreadyRunning = result.status === "processing";
  console.log(
    alreadyRunning
      ? "cf-sync: coalesced into a run already on its way"
      : "cf-sync: queued a reconcile",
  );
}

/**
 * What removing an Access domain rule actually costs, printed before the
 * change goes out. The Users dialog states this before its own confirm
 * button; a shell session is the half most likely to read "cf-domains: now …"
 * as housekeeping, because the reassuring half is true and visible while this
 * half is neither.
 *
 * Both claims are read off `apps/worker/src/accessReconcile.ts`: the one `PUT`
 * that drops the domain rule re-emits every active user's own address rule
 * from the same computed `include` list, and an identity Cloudflare no longer
 * admits never reaches the panel's login page, so it is never auto-provisioned
 * an account either.
 *
 * The list gates the direct Google door too (`resolveIdentity` reads it), so a
 * removal closes both — which is why that is now said outright rather than
 * left to be discovered on a host that has a direct door configured.
 */
function accessDomainRemovalCost(domains: string[]): string[] {
  const which = domains.length === 1 ? domains[0] : "one of them";
  // Kept to roughly 80 columns a line: this is the last thing read before a
  // change to a security-relevant allowlist, and a wrapped wall of text is
  // read as noise.
  return [
    `  Nobody with an active panel account loses access: the same request`,
    `  re-emits every active user's own address rule, and no keys are revoked.`,
    `  Who does lose their way in: anyone with an address on ${which} and no`,
    `  active panel account. That rule was their only route through Cloudflare`,
    `  — they are stopped before the login page, and no account is created for`,
    `  them on first sign-in any more. The same is true of a direct (non-`,
    `  Cloudflare) login, if this panel has one: the domain admitted them there`,
    `  as well, and after this it does not.`,
    `  To undo it, add the domain back or add those people as users by address.`,
    `  "users --domain=<domain>" lists who on a domain is already in the panel,`,
    `  i.e. exactly the people a removal does NOT touch.`,
  ];
}

/**
 * List, or edit, the domains the panel keeps as `email_domain` rules in the
 * Cloudflare Access policy. Reads the current list, computes the new one
 * locally, and posts only `cfAccessAllowedDomains` — never the rest of the
 * policy row — so a stale copy of unrelated fields can never overwrite a
 * concurrent edit made from the Users page.
 *
 * `--add`, `--remove` and `--set` all touch the same list in incompatible
 * ways (grow it, shrink it, replace it outright), so combining more than one
 * in a single call is refused rather than silently picking a winner.
 *
 * A bare `--set=` (nothing after the `=`) is refused rather than treated as
 * "replace with an empty list": that is exactly what an unset shell variable
 * produces by accident (`--set=$DOMAINS` with `$DOMAINS` empty), and silently
 * posting `[]` would wipe every domain rule the panel owns on the next sync.
 * `--set=none` is the explicit, unambiguous way to ask for that.
 *
 * Any call that drops a domain names it, and says what dropping it costs,
 * before the request goes out — the same two halves the Users dialog states
 * before its own confirm button, and for the same reason: the reassuring half
 * ("nobody is disabled") is the one an operator already assumes.
 */
async function cmdCfDomains(args: string[]): Promise<void> {
  const add = flagOf(args, "add");
  const remove = flagOf(args, "remove");
  const set = flagOf(args, "set");
  if ([add, remove, set].filter((value) => value !== undefined).length > 1) {
    throw new Error(
      "Usage: cf-domains [--add=<domain> | --remove=<domain> | --set=<a,b,...>] — one at a time",
    );
  }
  if (set !== undefined && set.trim() === "") {
    throw new Error(
      'cf-domains: --set needs a value — use --set=none to clear the list explicitly, or --set=<a,b,...> to replace it',
    );
  }

  const policy = await api<Array<Record<string, unknown>>>(
    "/api/admin/portal-policy",
  );
  const current =
    (policy[0]?.cfAccessAllowedDomains as string[] | undefined) ?? [];

  if (add === undefined && remove === undefined && set === undefined) {
    console.log(
      `Access domains (${current.length}): ${current.join(", ") || "(none)"}`,
    );
    return;
  }

  let next: string[];
  if (set !== undefined && set.trim().toLowerCase() === "none") {
    if (current.length === 0) {
      console.log("cf-domains: list is already empty — nothing to clear");
      return;
    }
    next = [];
  } else if (set !== undefined) {
    next = [...new Set(csvList(set).map(normalizeDomain))];
  } else if (add !== undefined) {
    const domain = normalizeDomain(add);
    if (current.some((existing) => normalizeDomain(existing) === domain)) {
      console.log(
        `cf-domains: "${domain}" is already in the list — nothing to add`,
      );
      return;
    }
    next = [...current, domain];
  } else {
    const domain = normalizeDomain(remove as string);
    if (!current.some((existing) => normalizeDomain(existing) === domain)) {
      console.log(
        `cf-domains: "${domain}" is not in the list — nothing to remove`,
      );
      return;
    }
    next = current.filter((existing) => normalizeDomain(existing) !== domain);
  }

  // Everything about to leave the list, whichever flag asked for it: --remove,
  // --set=none, or a --set that simply stops naming a domain. All three cost
  // the same thing, so the announcement is computed from the difference rather
  // than written out once per branch — and printed BEFORE the request goes
  // out, because this is a security-relevant allowlist and its blast radius
  // should not first be discovered from the next sync.
  const nextDomains = new Set(next.map(normalizeDomain));
  const removed = current.filter(
    (existing) => !nextDomains.has(normalizeDomain(existing)),
  );
  if (removed.length > 0) {
    console.log(
      `cf-domains: ${next.length === 0 ? "clearing" : "removing"} ${removed.join(", ")}`,
    );
    for (const line of accessDomainRemovalCost(removed)) console.log(line);
  }

  await api("/api/admin/portal-policy/global/update", {
    method: "POST",
    body: JSON.stringify({ cfAccessAllowedDomains: next }),
  });
  console.log(`cf-domains: now ${next.join(", ") || "(none)"}`);
}

// Every settable portal-policy field, grouped by how the flag value is coerced.
const POLICY_BOOL_FIELDS = [
  "allowKeyCreation",
  "allowNodeSelection",
  "useBridge",
  "allowRouteProfileSelection",
  "allowCustomRoutes",
  "allowConfigRedownload",
  "allowQrDownload",
  "allowConfDownload",
  "allowSelfRevoke",
  // Off by default: deleting an offboarded account is irreversible, so the
  // automatic maintenance sweep must not do it on its own until an operator
  // turns this on. `offboarded-purge` removes one deliberately at any time,
  // whatever this is set to.
  "autoPurgeOffboardedUsers",
  "showPublicKey",
  "showLastUsed",
  "showTraffic",
  // Off by default: a node's address is operational information about the
  // fleet, so showing it to ordinary users is an operator's decision rather
  // than something an upgrade makes on their behalf. Admins always see it.
  "showNodeAddress",
  // On by default: a user seeing which services work from a server is the whole
  // point of collecting the checks. What it gates is the check chips, never a
  // node state word.
  "showNodeStatus",
  // On by default, and NOT an `allow*`: it grants a user nothing, it interrupts
  // them. Off means a regular user is no longer told, after each of their first
  // three keys, that the AmneziaVPN client has to be installed or updated
  // before the key they were just handed can work at all.
  "showInstallReminder",
  // On by default, and the same shape as the flag above at a different moment:
  // off means a regular user is no longer stopped on their first couple of
  // reaches for a finished key and asked to sign that the client is current.
  "showUpdateNotice",
] as const;
const POLICY_INT_FIELDS = ["defaultKeyLimit"] as const;
const POLICY_INT_NULL_FIELDS = ["dailyRetentionDays"] as const;
const POLICY_STR_NULL_FIELDS = [
  "cfAccessAccountId",
  "cfAccessAppId",
  "cfAccessPolicyId",
] as const;
const POLICY_STR_FIELDS = ["cfApiToken"] as const;
/**
 * Policy fields whose value is one of a fixed word list. Unlike `user-limit
 * --mode`, the panel-wide switch has no `inherit`: it is the value everything
 * else inherits from.
 */
const POLICY_ENUM_FIELDS: Record<string, readonly string[]> = {
  keyLimitMode: KEY_LIMIT_MODES,
};
/** Audiences the connection guide is split into; mirrors the contract. */
const GUIDE_AUDIENCE_VALUES = ["desktop", "android", "ios"] as const;

async function cmdPolicy(args: string[]): Promise<void> {
  const rows = await api<Array<Record<string, unknown>>>(
    "/api/admin/portal-policy",
  );
  const policy = rows[0] ?? {};
  if (wantsJson(args)) return json(policy);
  for (const [key, value] of Object.entries(policy)) {
    console.log(`${key.padEnd(28)} ${formatPolicyValue(key, value)}`);
  }
  // The API validates the recommended-must-be-a-prefix rule when it accepts a
  // write and never re-checks it afterwards, so a row edited in SQL can
  // violate it with nothing to say so. This is the only read-side guard.
  const verdict = checkRecommendedPrefix(
    (policy.recommendedNodeIds as string[] | undefined) ?? [],
    (policy.nodeOrder as string[] | undefined) ?? [],
  );
  console.log(
    verdict.ok
      ? "order check                  ok"
      : `order check                  FAIL - ${verdict.nodeId} is recommended but is ${
          verdict.reason === "behind"
            ? "not in the top of the server order"
            : "not in the server order at all"
        }`,
  );
}

/**
 * Every background period the panel runs on: what is set, what applies when it
 * is not, and the caveats an operator needs before changing one.
 *
 * A separate command rather than more rows in `policy` because the interesting
 * column is the one `policy` cannot show -- a period that is unset does not run
 * on nothing, it runs on the worker's default, and that is the number an
 * operator is actually asking about.
 */
async function cmdPeriods(args: string[]): Promise<void> {
  const rows = await api<Array<Record<string, unknown>>>(
    "/api/admin/portal-policy",
  );
  const policy = rows[0] ?? {};
  const stored = Object.fromEntries(
    WORKER_PERIOD_FIELD_NAMES.map((field) => [
      field,
      typeof policy[field] === "number" ? policy[field] : null,
    ]),
  ) as Record<WorkerPeriodField, number | null>;
  if (wantsJson(args)) {
    return json(
      Object.fromEntries(
        WORKER_PERIOD_FIELD_NAMES.map((field) => [
          field,
          {
            set: stored[field],
            default: WORKER_PERIOD_FIELDS[field].fallback,
            min: WORKER_PERIOD_FIELDS[field].min,
            max: WORKER_PERIOD_FIELDS[field].max,
            unit: WORKER_PERIOD_FIELDS[field].unit,
          },
        ]),
      ),
    );
  }
  console.log(
    table(
      WORKER_PERIOD_FIELD_NAMES.map((field) => {
        const spec = WORKER_PERIOD_FIELDS[field];
        return {
          period: field,
          set:
            stored[field] === null ? "—" : formatPeriod(field, stored[field]),
          default: formatPeriod(field, spec.fallback),
          range: `${spec.min}..${spec.max}`,
        };
      }),
      ["period", "set", "default", "range"],
    ),
  );
  console.log(
    "\nA period left unset (—) runs on the worker's default. For the four that\n" +
      "still read an environment variable — TELEMETRY_POLL_SEC,\n" +
      "NODE_METRICS_SAMPLE_SEC, NODE_METRICS_RETENTION_DAYS and\n" +
      "ACCESS_RECONCILE_INTERVAL_MS — that environment is the default, so the\n" +
      "column above is the BUILT-IN value and a worker configured otherwise uses\n" +
      "its own. Setting a period here wins over both.\n" +
      "A change needs no restart, and is not instant either: the loop finishes\n" +
      "the wait it had already started, so a new period applies from the next\n" +
      "cycle — up to one OLD period away.\n" +
      "Change one with: policy-set --<period>=<value>  (or =default to clear it)",
  );
}

async function cmdPolicySet(args: string[]): Promise<void> {
  const flag = (name: string): string | undefined => {
    const found = args.find((arg) => arg.startsWith(`--${name}=`));
    return found ? found.split("=").slice(1).join("=") : undefined;
  };
  const body: Record<string, unknown> = {};
  for (const field of POLICY_BOOL_FIELDS) {
    const value = flag(field);
    if (value !== undefined) body[field] = parseBoolFlag(field, value);
  }
  for (const field of POLICY_INT_FIELDS) {
    const value = flag(field);
    if (value !== undefined) body[field] = Number(value);
  }
  for (const field of POLICY_INT_NULL_FIELDS) {
    const value = flag(field);
    if (value !== undefined) body[field] = value === "null" ? null : Number(value);
  }
  for (const field of POLICY_STR_NULL_FIELDS) {
    const value = flag(field);
    if (value !== undefined) body[field] = value === "null" ? null : value;
  }
  for (const field of POLICY_STR_FIELDS) {
    const value = flag(field);
    if (value !== undefined) body[field] = value;
  }
  for (const [field, allowed] of Object.entries(POLICY_ENUM_FIELDS)) {
    const value = flag(field);
    if (value !== undefined) body[field] = parseEnumFlag(field, value, allowed);
  }
  // Worker periods. `default` clears one, handing it back to the worker's own
  // default; anything else is bounds-checked here so an out-of-range number is
  // named locally rather than coming back as a schema error.
  for (const field of WORKER_PERIOD_FIELD_NAMES) {
    const value = flag(field);
    if (value !== undefined) body[field] = parseWorkerPeriodFlag(field, value);
  }
  // The hand-made server order and the recommended servers. Both take a
  // comma-separated id list; "none" clears one. Passing both in one call is
  // how you reorder past a recommended set that would no longer be the top of
  // the list - the API validates them together.
  for (const field of [
    "nodeOrder",
    "recommendedNodeIds",
    "endpointOrder",
    "recommendedEndpointIds",
  ] as const) {
    const value = flag(field);
    if (value !== undefined) body[field] = parsePolicyNodeList(value);
  }
  // Walkthrough videos are a nested map, one entry per guide audience, so they
  // cannot ride the flat --field=value loops above. Setting one audience must
  // not clear the others, so the current map is read first and merged into --
  // the update replaces the whole object.
  const videoFlags = GUIDE_AUDIENCE_VALUES.map(
    (audience) => [audience, flag(`video-${audience}`)] as const,
  ).filter(([, value]) => value !== undefined);
  if (videoFlags.length > 0) {
    const rows = await api<Array<Record<string, unknown>>>(
      "/api/admin/portal-policy",
    );
    const current = (rows[0]?.installGuideVideos ?? {}) as Record<
      string,
      string | null
    >;
    const videos: Record<string, string | null> = { ...current };
    const summary: string[] = [];
    for (const [audience, value] of videoFlags) {
      const cleared = value === "none" || value === "null";
      const next = cleared ? null : value!;
      // Refuse a URL the panel cannot play now, rather than storing it and
      // leaving the guide showing its placeholder with no explanation.
      if (next !== null && !cliInstallVideoEmbed(next)) {
        throw new Error(
          `--video-${audience}: not a playable video link. Use a Google Drive ` +
            "share link (https://drive.google.com/file/d/<id>/view), a direct " +
            "http(s) video file, or 'none' to clear it.",
        );
      }
      videos[audience] = next;
      summary.push(describeVideoTarget(audience, next));
    }
    body.installGuideVideos = videos;
    for (const line of summary) console.log(line);
  }

  const protocols = flag("allowedProtocols");
  if (protocols !== undefined) {
    body.allowedProtocols = protocols
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  const nodeIds = flag("allowedNodeIds");
  if (nodeIds !== undefined) {
    body.allowedNodeIds =
      nodeIds === "null"
        ? null
        : nodeIds
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
  }
  const endpointIds = flag("allowedEndpointIds");
  if (endpointIds !== undefined) {
    body.allowedEndpointIds =
      endpointIds === "null"
        ? null
        : endpointIds
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
  }
  if (Object.keys(body).length === 0) {
    throw new Error(
      "Usage: policy-set --<field>=<value> …  (run `help` for the field list)",
    );
  }
  await api("/api/admin/portal-policy/global/update", {
    method: "POST",
    body: JSON.stringify(body),
  });
  console.log(`Updated policy: ${Object.keys(body).join(", ")}`);
}

async function cmdAction(
  resource: string,
  action: string,
  args: string[],
): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error(`Usage: ${resource}-${action} <id>`);
  await api(`/api/admin/${resource}/${id}/${action}`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  console.log(`${resource} ${id}: ${action} done`);
}

/**
 * Queue a node's reconciliation. This only enqueues the job -- the worker
 * runs it on its own schedule, comparing the node's live peers against the
 * keys the panel manages -- so there is nothing to print here yet beyond
 * confirmation. The actual summary (managed/observed/matched/missing/orphan
 * counts, plus how many `revoking` keys still have a live peer) lands in the
 * audit log as a `node.reconcile` event once the worker gets to it, not in
 * this response.
 */
async function cmdNodeReconcile(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-reconcile <id>");
  await api(`/api/admin/nodes/${id}/reconcile`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  console.log(`node ${id}: reconcile queued`);
  console.log(
    "The worker compares this node's live peers against the keys the panel " +
      "manages and records the result in the audit log ('audit') as a " +
      "node.reconcile event, usually within a few seconds.",
  );
  console.log(
    "A non-zero strandedRevokingPeerCount there means a key stuck in " +
      "'revoking' (a delete that never completed) still has its peer on " +
      "the node -- retry the delete on that key.",
  );
}

/**
 * Set (or clear) a key's operator-only note.
 *
 * `--name=` with nothing after it clears the note, which is why the flag is
 * read rather than taken as a positional: an empty positional is indistinguishable
 * from a missing one, and "clear it" must not be spelt the same way as a typo.
 *
 * The note is withheld from a regular user by the API's own projection, not by
 * whoever writes it, so a note set from here is as safe as one set in the
 * panel. An administrator does see it on their OWN keys, in the ordinary panel
 * as well as under Users.
 */
async function cmdKeyInternalName(args: string[]): Promise<void> {
  const usage = 'Usage: key-internal-name <id> --name="<text>"';
  const id = positionals(args)[0];
  const name = flagOf(args, "name");
  if (!id || name === undefined) throw new Error(usage);
  if (name.length > 80) {
    throw new Error("An internal name is at most 80 characters");
  }
  await api(`/api/admin/keys/${id}/set-internal-name`, {
    method: "POST",
    body: JSON.stringify({ internalName: name }),
  });
  console.log(
    name === ""
      ? `key ${id}: internal name cleared`
      : `key ${id}: internal name set to ${name}`,
  );
}

/** The one node `id` names, by id or by exact name. */
async function findAdminNode(id: string): Promise<AdminNode> {
  const nodes = await api<AdminNode[]>("/api/admin/nodes");
  const node = nodes.find((row) => row.id === id || row.name === id);
  if (!node) throw new Error(`No node with id or name ${id}`);
  return node;
}

async function cmdNodeAgentUpdate(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) {
    throw new Error(
      "Usage: node-agent-update <id> [--image=<repo@sha256:...>] [--confirm]",
    );
  }
  const node = await findAdminNode(id);
  const image = flagOf(args, "image") ?? node.availableAgent?.image;
  if (!image) {
    throw new Error(
      "The panel has not resolved a published node-agent image yet, so there is " +
        "nothing to install. Check NODE_AGENT_UPDATE_REPO on the worker.",
    );
  }
  // Same shape as the panel's confirm dialog: see the digest, then say yes. The
  // update replaces software on a live host, so it is never the default.
  if (!args.includes("--confirm")) {
    console.log(`node ${node.name} (${node.id})`);
    console.log(`  running:  ${node.agentUpdateImage ?? "unknown"}`);
    console.log(`  install:  ${image}`);
    if (node.availableAgent) {
      console.log(
        `  version:  ${node.availableAgent.version} (resolved ${node.availableAgent.resolvedAt})`,
      );
    }
    console.log("Re-run with --confirm to install it.");
    return;
  }
  const result = await api<{ image: string }>(
    `/api/admin/nodes/${node.id}/agent-update`,
    { method: "POST", body: JSON.stringify({ image }) },
  );
  console.log(`node ${node.name}: update to ${result.image} requested`);
  console.log("Follow it with: node-agent-log " + node.id);
}

async function cmdNodeAgentLog(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-agent-log <id>");
  const node = await findAdminNode(id);
  if (wantsJson(args)) {
    return json({
      state: node.agentUpdateState ?? "idle",
      image: node.agentUpdateImage ?? null,
      message: node.agentUpdateMessage ?? null,
      updatedAt: node.agentUpdateAt ?? null,
      log: node.agentUpdateLog ?? "",
    });
  }
  console.log(`node ${node.name} (${node.id})`);
  console.log(`  state:    ${node.agentUpdateState ?? "idle"}`);
  console.log(`  image:    ${node.agentUpdateImage ?? "—"}`);
  console.log(`  finished: ${node.agentUpdateAt ?? "—"}`);
  if (node.agentUpdateMessage) console.log(`  message:  ${node.agentUpdateMessage}`);
  const log = node.agentUpdateLog ?? "";
  if (log.trim()) {
    console.log("");
    console.log(log.trimEnd());
  }
}

async function cmdKeyPurge(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: key-purge <id> --confirm");
  // Irreversible and silent: the row and its traffic history stop existing, and
  // there is no state left to notice afterwards. Never the default.
  if (!args.includes("--confirm")) {
    console.log(`key ${id}`);
    console.log(
      "This deletes the key from the panel: the row, its traffic history and any",
    );
    console.log(
      "pending jobs. The peer is already gone from the node - that is what being",
    );
    console.log("revoked means. Only the audit log will remember it.");
    console.log("Re-run with --confirm to delete it.");
    return;
  }
  await api(`/api/admin/keys/${id}/purge`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  console.log(`key ${id}: deleted from the panel`);
}

type OffboardedPurgeResult = {
  confirmed: boolean;
  retentionDays: number;
  eligible: Array<{
    id: string;
    email: string;
    disabledAt: string;
    revokedKeyCount: number;
  }>;
  deleted: string[];
};

/**
 * The deliberate, manual counterpart to the automatic sweep: prints the
 * offboarded accounts currently eligible for deletion and deletes nothing
 * unless `--confirm` is given. Works whether `autoPurgeOffboardedUsers` is on
 * or off -- that toggle only decides whether the panel does this on a timer
 * by itself, never whether an admin can do it deliberately.
 */
async function cmdOffboardedPurge(args: string[]): Promise<void> {
  const confirm = args.includes("--confirm");
  const result = await api<OffboardedPurgeResult>(
    "/api/admin/users/offboarded/purge",
    { method: "POST", body: JSON.stringify({ confirm }) },
  );
  if (wantsJson(args)) return json(result);
  if (result.eligible.length === 0) {
    console.log(
      `no offboarded accounts are eligible (retention ${result.retentionDays} days)`,
    );
    return;
  }
  console.log(
    table(
      result.eligible.map((user) => ({
        email: user.email,
        "disabled at": user.disabledAt,
        "revoked keys": String(user.revokedKeyCount),
      })),
      ["email", "disabled at", "revoked keys"],
    ),
  );
  if (!confirm) {
    console.log("");
    console.log(
      `Would permanently delete ${result.eligible.length} account(s) above: the`,
    );
    console.log(
      "user row and its revoked keys. Irreversible, and unrelated to whether the",
    );
    console.log(
      "automatic sweep (policy-set --autoPurgeOffboardedUsers=) is on -- this is",
    );
    console.log("the only other way an offboarded account is ever removed.");
    console.log("Re-run with --confirm to delete them.");
    return;
  }
  console.log(`deleted ${result.deleted.length} account(s)`);
}

async function cmdNodeCapacity(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-capacity <id> [--set=<peers>] [--confirm]");
  const node = await findAdminNode(id);
  const requested = flagOf(args, "set");

  if (requested === undefined) {
    if (wantsJson(args)) {
      return json({
        maxPeers: node.maxPeers,
        state: node.capacityState ?? "idle",
        requestedMaxPeers: node.capacityRequestedPeers ?? null,
        message: node.capacityMessage ?? null,
        updatedAt: node.capacityAt ?? null,
        log: node.capacityLog ?? "",
      });
    }
    console.log(`node ${node.name} (${node.id})`);
    console.log(`  panel limit: ${node.maxPeers}`);
    console.log(`  state:       ${node.capacityState ?? "idle"}`);
    console.log(`  requested:   ${node.capacityRequestedPeers ?? "—"}`);
    console.log(`  finished:    ${node.capacityAt ?? "—"}`);
    if (node.capacityMessage) console.log(`  message:     ${node.capacityMessage}`);
    const log = node.capacityLog ?? "";
    if (log.trim()) {
      console.log("");
      console.log(log.trimEnd());
    }
    return;
  }

  const maxPeers = Number(requested);
  if (!Number.isInteger(maxPeers) || maxPeers < 1 || maxPeers > 500) {
    throw new Error("--set must be a whole number between 1 and 500");
  }
  // Same shape as the panel's dialog: see what changes, then say yes. This
  // recreates a container on a live host, so it is never the default.
  if (!args.includes("--confirm")) {
    console.log(`node ${node.name} (${node.id})`);
    console.log(`  panel limit now: ${node.maxPeers}`);
    console.log(`  change to:       ${maxPeers}`);
    console.log(
      "The node-agent is recreated to pick this up; tunnels stay up and no peer is lost.",
    );
    console.log("Re-run with --confirm to apply it.");
    return;
  }
  const result = await api<{ maxPeers: number }>(
    `/api/admin/nodes/${node.id}/set-capacity`,
    { method: "POST", body: JSON.stringify({ maxPeers }) },
  );
  console.log(`node ${node.name}: capacity change to ${result.maxPeers} requested`);
  console.log("Follow it with: node-capacity " + node.id);
}

async function cmdNodeIpv6Stub(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) {
    throw new Error(
      "Usage: node-ipv6-stub <id> [--enabled=true|false] [--prefix=<ula/64>]",
    );
  }
  const node = await findAdminNode(id);
  const enabledRaw = flagOf(args, "enabled");
  const prefix = flagOf(args, "prefix");

  if (enabledRaw === undefined && prefix === undefined) {
    const stub = node.ipv6RejectStub ?? {
      enabled: false,
      prefix: "fd6b:7c2e:4a91:9f::/64",
      state: "off",
      reason: null,
      observedAt: null,
    };
    if (wantsJson(args)) {
      return json(stub);
    }
    console.log(`node ${node.name} (${node.id})`);
    console.log(`  enabled:  ${stub.enabled ? "yes" : "no"}`);
    console.log(`  state:    ${stub.state}`);
    console.log(`  prefix:   ${stub.prefix}`);
    if (stub.reason) console.log(`  reason:   ${stub.reason}`);
    console.log(`  observed: ${stub.observedAt ?? "—"}`);
    return;
  }

  if (
    enabledRaw !== undefined &&
    enabledRaw !== "true" &&
    enabledRaw !== "false"
  ) {
    throw new Error("--enabled must be true or false");
  }
  const enabled =
    enabledRaw !== undefined
      ? enabledRaw === "true"
      : Boolean(node.ipv6RejectStub?.enabled);
  const body = prefix ? { enabled, prefix } : { enabled };
  const result = await api<{
    id: string;
    enabled: boolean;
    prefix: string;
    state: string;
    queued: boolean;
  }>(`/api/admin/nodes/${node.id}/ipv6-reject-stub`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
  if (wantsJson(args)) {
    return json(result);
  }
  console.log(
    `node ${node.name}: IPv6 active-reject stub ${result.enabled ? "enabling" : "disabling"} (${result.prefix}) queued`,
  );
  console.log("Follow it with: node-ipv6-stub " + node.id);
}

async function cmdNodeEgress(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-egress <node-id|name> [--json]");
  const node = await findAdminNode(id);
  const ips = node.egressIps ?? (await api<NodeEgressIp[]>(`/api/admin/nodes/${node.id}/egress-ips`));
  if (wantsJson(args)) {
    return json({
      nodeId: node.id,
      name: node.name,
      egressMode: node.egressMode ?? "masquerade",
      egressModeState: node.egressModeState ?? "idle",
      modeDrift: node.modeDrift ?? false,
      egressDaemonState: node.egressDaemonState ?? "unavailable",
      egressDaemonVersion: node.egressDaemonVersion ?? null,
      egressDaemonDetail: node.egressDaemonDetail ?? null,
      egressBlockSmtp: node.egressBlockSmtp ?? true,
      egressIsolatePrivate: node.egressIsolatePrivate ?? true,
      egressDefaultIpId: node.egressDefaultIpId ?? null,
      hostNetworkReport: node.hostNetworkReport ?? null,
      egressIps: ips,
      ...(node.publicEndpoints
        ? {
            publicEndpoints: node.publicEndpoints.map((ep) => ({
              id: ep.id,
              name: ep.name,
              publicAddress: ep.publicAddress,
              egressIpId: ep.egressIpId ?? null,
              egressAutoRotateEnabled: ep.egressAutoRotateEnabled ?? false,
              egressAutoRotatePoolIds: ep.egressAutoRotatePoolIds ?? [],
              egressAutoRotatedAt: ep.egressAutoRotatedAt ?? null,
            })),
          }
        : {}),
    });
  }
  console.log(`node ${node.name} (${node.id})`);
  console.log(
    `  mode:       ${node.egressMode ?? "masquerade"} (${node.egressModeState ?? "idle"})${node.modeDrift ? " [DRIFT DETECTED]" : ""}`,
  );
  console.log(
    `  daemon:     ${node.egressDaemonState ?? "unavailable"}${node.egressDaemonVersion ? ` v${node.egressDaemonVersion}` : ""}${node.egressDaemonDetail ? ` — ${node.egressDaemonDetail}` : ""}`,
  );
  console.log(
    `  safety:     block-smtp=${node.egressBlockSmtp === false ? "no" : "yes"} isolate-private=${node.egressIsolatePrivate === false ? "no" : "yes"}`,
  );
  if (node.hostNetworkReport) {
    console.log(
      `  observed:   mode=${node.hostNetworkReport.observedMode} bridge=${node.hostNetworkReport.bridgeName} conflict=${node.hostNetworkReport.tunnelSubnetConflict ? "YES" : "no"}`,
    );
    if (node.hostNetworkReport.ipv4Addresses.length > 0) {
      console.log(
        `  host ips:   ${node.hostNetworkReport.ipv4Addresses.map((a) => `${a.cidr}@${a.interfaceName}${a.detectedGatewayIpv4 ? ` gw ${a.detectedGatewayIpv4}` : ""}`).join(", ")}`,
      );
    }
  }
  if (ips.length === 0) {
    console.log("  exit ips:   (none configured)");
    return;
  }
  console.log("");
  console.log(
    table(
      ips.map((ip) => ({
        id: ip.id,
        ipv4: ip.ipv4,
        label: ip.label ?? "—",
        iface: ip.interfaceName ?? "auto",
        gw: ip.gatewayIpv4 ?? ip.detectedGatewayIpv4 ?? "auto",
        table: ip.routingTableId !== null ? String(ip.routingTableId) : "—",
        dns: ip.dnsSecondary ? `${ip.dnsPrimary},${ip.dnsSecondary}` : ip.dnsPrimary,
        dnat: ip.enforceDnsDnat ? "enforce" : ip.amneziaDnsDnat ? "amnezia" : "off",
        state: ip.hostState,
        eps: String(ip.assignedEndpointCount ?? 0),
        warn: ip.subnetWarning ? "SUBNET" : "—",
      })),
      ["id", "ipv4", "label", "iface", "gw", "table", "dns", "dnat", "state", "eps", "warn"],
    ),
  );
  const autoRotateEps = (node.publicEndpoints ?? []).filter((ep) => ep.egressAutoRotateEnabled);
  if (autoRotateEps.length > 0) {
    const exitIpById = new Map(ips.map((ip) => [ip.id, ip.ipv4]));
    console.log("");
    for (const ep of autoRotateEps) {
      const poolIps = (ep.egressAutoRotatePoolIds ?? []).map((eid) => exitIpById.get(eid) ?? eid);
      console.log(
        `  auto-rotate: ${ep.name} (${ep.publicAddress}) -> [${poolIps.join(", ")}]${ep.egressAutoRotatedAt ? ` (last: ${ep.egressAutoRotatedAt})` : ""}`,
      );
    }
  }
}

async function cmdNodeEgressMode(args: string[]): Promise<void> {
  const pos = positionals(args);
  const [nodeRef, modeRaw] = pos;
  if (!nodeRef || (modeRaw !== "masquerade" && modeRaw !== "routed")) {
    throw new Error(
      "Usage: node-egress-mode <node-id|name> <masquerade|routed> [--block-smtp=true|false] [--isolate-private=true|false] [--json]",
    );
  }
  const node = await findAdminNode(nodeRef);
  const blockSmtpRaw = flagOf(args, "block-smtp");
  const isolateRaw = flagOf(args, "isolate-private");
  const result = await api<{
    nodeId: string;
    mode: NodeEgressMode;
    state: NodeEgressModeState;
    queued: boolean;
  }>(`/api/admin/nodes/${node.id}/egress-mode`, {
    method: "PUT",
    body: JSON.stringify({
      mode: modeRaw,
      ...(blockSmtpRaw !== undefined
        ? { blockSmtp: parseBoolFlag("block-smtp", blockSmtpRaw) }
        : {}),
      ...(isolateRaw !== undefined
        ? { isolatePrivate: parseBoolFlag("isolate-private", isolateRaw) }
        : {}),
    }),
  });
  if (wantsJson(args)) return json(result);
  console.log(
    `node ${node.name}: egress mode switch to '${result.mode}' queued (state: ${result.state})`,
  );
}

async function cmdNodeEgressAdopt(args: string[]): Promise<void> {
  const nodeRef = args.find((arg) => !arg.startsWith("--"));
  if (!nodeRef) throw new Error("Usage: node-egress-adopt <node-id|name> [--json]");
  const node = await findAdminNode(nodeRef);
  const result = await api<{
    nodeId: string;
    mode: NodeEgressMode;
    state: NodeEgressModeState;
  }>(`/api/admin/nodes/${node.id}/egress-mode/adopt`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (wantsJson(args)) return json(result);
  console.log(`node ${node.name}: adopted host egress mode '${result.mode}'`);
}

function parseStrictIntFlag(flagName: string, raw: string): number {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid --${flagName}=${raw}: expected an integer`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Invalid --${flagName}=${raw}: integer out of range`);
  }
  return value;
}

async function cmdNodeExitAdd(args: string[]): Promise<void> {
  const nodeRef = args.find((arg) => !arg.startsWith("--"));
  const ipv4 = flagOf(args, "ip");
  if (!nodeRef || !ipv4) {
    throw new Error(
      "Usage: node-exit-add <node> --ip=<ipv4> [--label=] [--interface=] [--gateway=] [--table=200..219] [--dns1=1.1.1.1] [--dns2=] [--amnezia-dns-dnat=true|false] [--enforce-dns-dnat=true|false] [--allow-as-entry=true|false] [--disabled]",
    );
  }
  const node = await findAdminNode(nodeRef);
  const tableRaw = flagOf(args, "table");
  const dns2Raw = flagOf(args, "dns2");
  const dnatRaw = flagOf(args, "amnezia-dns-dnat");
  const enforceDnatRaw = flagOf(args, "enforce-dns-dnat");
  const allowEntryRaw = flagOf(args, "allow-as-entry");
  const created = await api<NodeEgressIp>(`/api/admin/nodes/${node.id}/egress-ips`, {
    method: "POST",
    body: JSON.stringify({
      ipv4,
      ...(flagOf(args, "label") !== undefined ? { label: flagOf(args, "label") } : {}),
      ...(flagOf(args, "interface") !== undefined ? { interfaceName: flagOf(args, "interface") } : {}),
      ...(flagOf(args, "gateway") !== undefined ? { gatewayIpv4: flagOf(args, "gateway") } : {}),
      ...(tableRaw !== undefined ? { routingTableId: parseStrictIntFlag("table", tableRaw) } : {}),
      ...(flagOf(args, "dns1") !== undefined ? { dnsPrimary: flagOf(args, "dns1") } : {}),
      ...(dns2Raw !== undefined ? { dnsSecondary: dns2Raw === "null" ? null : dns2Raw } : {}),
      ...(dnatRaw !== undefined ? { amneziaDnsDnat: parseBoolFlag("amnezia-dns-dnat", dnatRaw) } : {}),
      ...(enforceDnatRaw !== undefined ? { enforceDnsDnat: parseBoolFlag("enforce-dns-dnat", enforceDnatRaw) } : {}),
      ...(allowEntryRaw !== undefined ? { allowAsEntry: parseBoolFlag("allow-as-entry", allowEntryRaw) } : {}),
      ...(args.includes("--disabled") ? { enabled: false } : {}),
    }),
  });
  if (wantsJson(args)) return json(created);
  console.log(
    `exit ip added on ${node.name}: ${created.ipv4} (id ${created.id}, table ${created.routingTableId ?? "auto"})`,
  );
  if (created.subnetWarning) console.log(`warning: ${created.subnetWarning}`);
}

async function cmdNodeExitUpdate(args: string[]): Promise<void> {
  const [nodeRef, ipId] = positionals(args);
  if (!nodeRef || !ipId) {
    throw new Error(
      "Usage: node-exit-update <node> <ip-id> [--label=<text|null>] [--interface=<iface|null>] [--gateway=<ipv4|null>] [--table=<200-219|null>] [--dns1=<ipv4>] [--dns2=<ipv4|null>] [--amnezia-dns-dnat=true|false] [--enforce-dns-dnat=true|false] [--allow-as-entry=true|false] [--enabled=true|false]",
    );
  }
  const node = await findAdminNode(nodeRef);
  const nullableStr = (flagName: string) => {
    const val = flagOf(args, flagName);
    return val === undefined ? undefined : val === "null" ? null : val;
  };
  const body: Record<string, unknown> = {};
  const label = nullableStr("label");
  if (label !== undefined) body.label = label;
  const iface = nullableStr("interface");
  if (iface !== undefined) body.interfaceName = iface;
  const gateway = nullableStr("gateway");
  if (gateway !== undefined) body.gatewayIpv4 = gateway;
  const tableRaw = flagOf(args, "table");
  if (tableRaw !== undefined) {
    body.routingTableId =
      tableRaw === "null" ? null : parseStrictIntFlag("table", tableRaw);
  }
  const dns1 = flagOf(args, "dns1");
  if (dns1 !== undefined) body.dnsPrimary = dns1;
  const dns2 = nullableStr("dns2");
  if (dns2 !== undefined) body.dnsSecondary = dns2;
  const dnatRaw = flagOf(args, "amnezia-dns-dnat");
  if (dnatRaw !== undefined) body.amneziaDnsDnat = parseBoolFlag("amnezia-dns-dnat", dnatRaw);
  const enforceRaw = flagOf(args, "enforce-dns-dnat");
  if (enforceRaw !== undefined) body.enforceDnsDnat = parseBoolFlag("enforce-dns-dnat", enforceRaw);
  const allowRaw = flagOf(args, "allow-as-entry");
  if (allowRaw !== undefined) body.allowAsEntry = parseBoolFlag("allow-as-entry", allowRaw);
  const enabledRaw = flagOf(args, "enabled");
  if (enabledRaw !== undefined) body.enabled = parseBoolFlag("enabled", enabledRaw);
  if (Object.keys(body).length === 0) {
    throw new Error("node-exit-update requires at least one flag to change");
  }
  const updated = await api<NodeEgressIp>(
    `/api/admin/nodes/${node.id}/egress-ips/${ipId}`,
    { method: "PATCH", body: JSON.stringify(body) },
  );
  if (wantsJson(args)) return json(updated);
  console.log(`exit ip ${updated.ipv4} (${updated.id}) updated`);
}

async function cmdNodeExitRemove(args: string[]): Promise<void> {
  const [nodeRef, ipId] = positionals(args);
  if (!nodeRef || !ipId) {
    throw new Error("Usage: node-exit-remove <node> <ip-id> --confirm [--json]");
  }
  const node = await findAdminNode(nodeRef);
  if (!args.includes("--confirm")) {
    console.log(`exit ip ${ipId} on ${node.name} (${node.id})`);
    console.log(
      "Removing requires no server variants to reference this Exit IP (and on routed nodes, another enabled Exit IP must remain) before re-syncing host egress rules.",
    );
    console.log("Re-run with --confirm to delete.");
    return;
  }
  const result = await api<{ id: string; deleted: boolean; affectedEndpoints: number }>(
    `/api/admin/nodes/${node.id}/egress-ips/${ipId}`,
    { method: "DELETE" },
  );
  if (wantsJson(args)) return json(result);
  console.log(
    `exit ip ${result.id} removed from ${node.name} (${result.affectedEndpoints} endpoint(s) cleared)`,
  );
}

async function cmdNodeExitSwap(args: string[]): Promise<void> {
  const [nodeRef, ipId] = positionals(args);
  const ipv4 = flagOf(args, "ip");
  if (!nodeRef || !ipId || !ipv4) {
    throw new Error(
      "Usage: node-exit-swap <node> <ip-id> --ip=<new-ipv4> [--interface=<iface|null>] [--gateway=<ipv4|null>] [--label=<text|null>] [--json]",
    );
  }
  const node = await findAdminNode(nodeRef);
  const nullableStr = (flagName: string) => {
    const val = flagOf(args, flagName);
    return val === undefined ? undefined : val === "null" ? null : val;
  };
  const iface = nullableStr("interface");
  const gateway = nullableStr("gateway");
  const label = nullableStr("label");
  const result = await api<{
    ip: NodeEgressIp;
    replacedIpv4: string;
    affectedEndpoints: number;
  }>(`/api/admin/nodes/${node.id}/egress-ips/${ipId}/swap`, {
    method: "POST",
    body: JSON.stringify({
      ipv4,
      ...(iface !== undefined ? { interfaceName: iface } : {}),
      ...(gateway !== undefined ? { gatewayIpv4: gateway } : {}),
      ...(label !== undefined ? { label } : {}),
    }),
  });
  if (wantsJson(args)) return json(result);
  console.log(
    `exit ip swapped on ${node.name}: ${result.replacedIpv4} -> ${result.ip.ipv4} (${result.affectedEndpoints} endpoint(s) kept)`,
  );
}

async function cmdNodeExitVerify(args: string[]): Promise<void> {
  const [nodeRef, ipId] = positionals(args);
  if (!nodeRef || !ipId) {
    throw new Error(
      "Usage: node-exit-verify <node> <ip-id> [--probe-url=<url>] [--dns-domain=<domain>] [--timeout-ms=<ms>] [--json]",
    );
  }
  const node = await findAdminNode(nodeRef);
  const probeUrl = flagOf(args, "probe-url");
  const dnsDomain = flagOf(args, "dns-domain");
  const timeoutRaw = flagOf(args, "timeout-ms");
  const result = await api<VerifyNodeEgressIpResult>(
    `/api/admin/nodes/${node.id}/egress-ips/${ipId}/verify`,
    {
      method: "POST",
      body: JSON.stringify({
        ...(probeUrl !== undefined ? { probeUrl } : {}),
        ...(dnsDomain !== undefined ? { dnsDomain } : {}),
        ...(timeoutRaw !== undefined
          ? { timeoutMs: parseStrictIntFlag("timeout-ms", timeoutRaw) }
          : {}),
      }),
    },
  );
  if (wantsJson(args)) return json(result);
  console.log(`exit ip verify ${result.egressIpv4}: ${result.ok ? "PASS" : "FAIL"}`);
  console.log(
    `  http: observed=${result.observedIp ?? "—"} match=${result.ipMatch ? "yes" : "no"} latency=${result.httpLatencyMs}ms${result.httpError ? ` error=${result.httpError}` : ""}`,
  );
  console.log(
    `  dns:  ok=${result.dnsOk ? "yes" : "no"} server=${result.dnsServer ?? "—"} latency=${result.dnsLatencyMs}ms${result.dnsError ? ` error=${result.dnsError}` : ""}`,
  );
}

async function cmdKeyReassignEndpoint(args: string[]): Promise<void> {
  const keyId = args.find((arg) => !arg.startsWith("--"));
  const endpointId = flagOf(args, "endpoint-id");
  if (!keyId || !endpointId) {
    throw new Error("Usage: key-reassign-endpoint <key-id> --endpoint-id=<uuid> [--json]");
  }
  const result = await api<{
    id: string;
    nodeId: string;
    endpointId: string;
    previousEndpointId: string | null;
  }>(`/api/admin/keys/${keyId}/endpoint`, {
    method: "PATCH",
    body: JSON.stringify({ endpointId }),
  });
  if (wantsJson(args)) return json(result);
  console.log(
    `key ${result.id} reassigned to endpoint ${result.endpointId} (was ${result.previousEndpointId ?? "default"})`,
  );
}

/** On stderr, so `--json` output stays parseable. */
const warnIfHostIpsTruncated = (node: {
  hostNetworkReport?: { ipv4AddressesTruncated?: boolean } | null;
}): void => {
  if (node.hostNetworkReport?.ipv4AddressesTruncated) {
    console.error("warning: this host has more IPv4 addresses than its report holds; the list is incomplete");
  }
};

async function cmdNodeHostIps(args: string[]): Promise<void> {
  validateFlags(args, [], ["unassigned", "json"]);
  const pos = positionals(args);
  const nodeRef = pos[0];
  if (!nodeRef || pos.length > 1) {
    throw new Error("Usage: node-host-ips <node-id|name> [--unassigned] [--json]");
  }
  const node = await findAdminNode(nodeRef);
  warnIfHostIpsTruncated(node);
  const classified = classifyNodeHostIps(node);
  const onlyUnassigned = args.includes("--unassigned");
  const shown = onlyUnassigned
    ? classified.filter((item) => item.role === "unassigned")
    : classified;
  if (wantsJson(args)) return json(shown);
  if (!node.hostNetworkReport) {
    console.log(`node ${node.name} (${node.id}): no host network report available yet`);
    return;
  }
  console.log(
    `node ${node.name} (${node.id}) — ${node.hostNetworkReport.ipv4Addresses.length} discovered IPv4(s) (observed ${node.hostNetworkReport.observedAt})`,
  );
  if (shown.length === 0) {
    console.log(onlyUnassigned ? "(no unassigned host IPs)" : "(no host IPs reported)");
    return;
  }
  console.log(
    table(
      shown.map((item) => ({
        ipv4: item.ipv4,
        nic: item.interfaceName,
        cidr: item.cidr,
        gateway: item.detectedGatewayIpv4 ?? "—",
        table: item.detectedRuleTable !== null ? String(item.detectedRuleTable) : "—",
        role: item.role,
        entry: item.registeredAsEntry ? "yes" : "no",
        exit: item.registeredAsExit ? (item.existingExitId ?? "yes") : "no",
      })),
      ["ipv4", "nic", "cidr", "gateway", "table", "role", "entry", "exit"],
    ),
  );
}

type NodeIpAttachRole = "entry" | "exit" | "both";

type NodeIpAttachResultItem = {
  ipv4: string;
  interfaceName: string;
  detectedGatewayIpv4: string | null;
  exitAction: "create" | "created" | "skipped" | "none" | "failed";
  exitId: string | null;
  entryAction: "add" | "added" | "skipped" | "none" | "failed" | "not-attempted";
  endpointId: string | null;
  error?: string;
  /** Finishes this IP. A batch rerun skips it once either half exists. */
  retryCommand?: string;
  exitPayload?: Record<string, unknown>;
  endpointPayload?: Record<string, unknown>;
};

const shellQuote = (value: string): string =>
  /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

async function cmdNodeIpAttach(args: string[]): Promise<void> {
  const usageLine =
    "Usage: node-ip-attach <node-id|name> (--ip=<ipv4> | --all-unassigned) --role=<entry|exit|both> [--label=] [--entry-name=] [--custom-name=] [--dns1=1.1.1.1] [--dns2=1.0.0.1] [--allow-as-entry=true|false] [--dry-run] [--json]";
  validateFlags(
    args,
    ["ip", "role", "label", "entry-name", "custom-name", "dns1", "dns2", "allow-as-entry"],
    ["all-unassigned", "dry-run", "json"],
  );
  const pos = positionals(args);
  const nodeRef = pos[0];
  const ipFlag = flagOf(args, "ip");
  const allUnassigned = args.includes("--all-unassigned");
  const roleRaw = flagOf(args, "role");
  if (!nodeRef || pos.length > 1 || !roleRaw || (ipFlag !== undefined) === allUnassigned) {
    throw new Error(usageLine);
  }
  const role = parseEnumFlag("role", roleRaw, ["entry", "exit", "both"]) as NodeIpAttachRole;
  const allowAsEntryRaw = flagOf(args, "allow-as-entry");
  const allowAsEntryOverride =
    allowAsEntryRaw === undefined ? undefined : parseBoolFlag("allow-as-entry", allowAsEntryRaw);
  const label = flagOf(args, "label");
  const entryName = flagOf(args, "entry-name");
  if (allUnassigned && entryName !== undefined) {
    throw new Error(`--entry-name cannot be combined with --all-unassigned\n${usageLine}`);
  }
  const customName = flagOf(args, "custom-name");
  const dns1 = flagOf(args, "dns1");
  const dns2 = flagOf(args, "dns2");
  const dryRun = args.includes("--dry-run");

  const node = await findAdminNode(nodeRef);
  warnIfHostIpsTruncated(node);
  const classified = classifyNodeHostIps(node);
  let targets: ClassifiedHostIp[];
  if (ipFlag !== undefined) {
    const match = classified.find((item) => item.ipv4 === ipFlag);
    if (!match) {
      throw new Error(
        `Host IP ${ipFlag} was not discovered on node ${node.name} (check node-host-ips ${node.name})`,
      );
    }
    targets = [match];
  } else {
    targets = classified.filter((item) => item.role === "unassigned");
  }

  if (targets.length === 0) {
    if (wantsJson(args)) {
      return json({ nodeId: node.id, nodeName: node.name, role, dryRun, results: [] });
    }
    console.log(`node ${node.name}: no unassigned host IPs to attach`);
    return;
  }

  const wantExit = role === "exit" || role === "both";
  const wantEntry = role === "entry" || role === "both";
  const effectiveAllowAsEntry =
    allowAsEntryOverride !== undefined
      ? allowAsEntryOverride
      : role === "both"
        ? true
        : undefined;

  const results: NodeIpAttachResultItem[] = [];
  for (const target of targets) {
    const addExit = wantExit && !target.registeredAsExit;
    const addEntry = wantEntry && !target.registeredAsEntry;
    const exitPayload = addExit
      ? {
          ipv4: target.ipv4,
          ...(label !== undefined ? { label } : {}),
          ...(target.interfaceName ? { interfaceName: target.interfaceName } : {}),
          ...(target.detectedGatewayIpv4 ? { gatewayIpv4: target.detectedGatewayIpv4 } : {}),
          ...(dns1 !== undefined ? { dnsPrimary: dns1 } : {}),
          ...(dns2 !== undefined ? { dnsSecondary: dns2 === "null" ? null : dns2 } : {}),
          ...(effectiveAllowAsEntry !== undefined ? { allowAsEntry: effectiveAllowAsEntry } : {}),
        }
      : undefined;

    if (dryRun) {
      const plannedExitId =
        target.existingExitId ?? (addExit ? "<new-exit-ip-id>" : null);
      const endpointPayload = addEntry
        ? {
            publicEndpoint: {
              action: "add",
              address: target.ipv4,
              ...(entryName !== undefined ? { entryName } : {}),
              ...(customName !== undefined
                ? { customName: customName === "null" ? null : customName }
                : {}),
              ...(role === "both" && plannedExitId ? { egressIpId: plannedExitId } : {}),
            },
          }
        : undefined;
      results.push({
        ipv4: target.ipv4,
        interfaceName: target.interfaceName,
        detectedGatewayIpv4: target.detectedGatewayIpv4,
        exitAction: addExit ? "create" : wantExit ? "skipped" : "none",
        exitId: target.existingExitId,
        entryAction: addEntry ? "add" : wantEntry ? "skipped" : "none",
        endpointId: null,
        ...(exitPayload ? { exitPayload } : {}),
        ...(endpointPayload ? { endpointPayload } : {}),
      });
      continue;
    }

    let exitId = target.existingExitId;
    let endpointId: string | null = null;
    let exitAction: NodeIpAttachResultItem["exitAction"] = wantExit ? "skipped" : "none";
    let entryAction: NodeIpAttachResultItem["entryAction"] = wantEntry ? "skipped" : "none";
    let failure: { error: string; retryCommand: string } | undefined;
    try {
      if (exitPayload) {
        exitAction = "failed";
        if (addEntry) entryAction = "not-attempted";
        const createdExit = await api<NodeEgressIp>(`/api/admin/nodes/${node.id}/egress-ips`, {
          method: "POST",
          body: JSON.stringify(exitPayload),
        });
        exitId = createdExit.id;
        exitAction = "created";
      }
      if (addEntry) {
        entryAction = "failed";
        const patched = await api<{ publicEndpoint?: { id?: string } }>(`/api/admin/nodes/${node.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            publicEndpoint: {
              action: "add",
              address: target.ipv4,
              ...(entryName !== undefined ? { entryName } : {}),
              ...(customName !== undefined
                ? { customName: customName === "null" ? null : customName }
                : {}),
              ...(role === "both" && exitId ? { egressIpId: exitId } : {}),
            },
          }),
        });
        endpointId = patched?.publicEndpoint?.id ?? null;
        entryAction = "added";
      }
    } catch (error) {
      // The other IPs are independent, and what did succeed must be reported.
      const otherFlags = args.filter(
        (arg) => arg.startsWith("--") && !/^--(?:ip=|role=|all-unassigned$|json$)/.test(arg),
      );
      failure = {
        error: error instanceof Error ? error.message : String(error),
        retryCommand: ["node-ip-attach", nodeRef, `--ip=${target.ipv4}`, `--role=${role}`, ...otherFlags]
          .map(shellQuote)
          .join(" "),
      };
    }

    results.push({
      ipv4: target.ipv4,
      interfaceName: target.interfaceName,
      detectedGatewayIpv4: target.detectedGatewayIpv4,
      exitAction,
      exitId,
      entryAction,
      endpointId,
      ...failure,
    });
  }

  if (results.some((item) => item.error !== undefined)) process.exitCode = 1;
  if (wantsJson(args)) {
    return json({ nodeId: node.id, nodeName: node.name, role, dryRun, results });
  }

  console.log(`${dryRun ? "[dry-run] " : ""}node ${node.name} (${node.id}) — role=${role}:`);
  for (const item of results) {
    const parts: string[] = [];
    if (item.exitAction !== "none") {
      parts.push(
        `exit=${item.exitAction}${item.exitId ? `(${item.exitId})` : ""}`,
      );
    }
    if (item.entryAction !== "none") {
      parts.push(
        `entry=${item.entryAction}${item.endpointId ? `(${item.endpointId})` : ""}`,
      );
    }
    const gwInfo = item.detectedGatewayIpv4 ? ` gw=${item.detectedGatewayIpv4}` : "";
    console.log(`  ${item.ipv4} (${item.interfaceName}${gwInfo}): ${parts.join(", ")}`);
    if (item.error !== undefined) {
      console.log(`    error: ${item.error}`);
      console.log(`    finish with: ${item.retryCommand}`);
    }
  }
}

async function cmdNodeAdd(args: string[]): Promise<void> {
  const name = flagOf(args, "name");
  const apiBaseUrl = flagOf(args, "api-url");
  const apiKey = resolveApiKey(args);
  if (!name || !apiBaseUrl || !apiKey) {
    throw new Error(
      "Usage: node-add --name= --api-url= --api-key-file=<path|-> (or --api-key=) " +
        "[--public-name=] [--protocol=awg3] [--max-peers=500] [--enabled-protocols=awg3,awg2] [--disabled]",
    );
  }
  const body: Record<string, unknown> = { name, apiBaseUrl, apiKey };
  const publicName = flagOf(args, "public-name");
  if (publicName) body.publicName = publicName;
  const protocol = flagOf(args, "protocol");
  if (protocol) body.protocol = protocol;
  const maxPeers = flagOf(args, "max-peers");
  if (maxPeers) body.maxPeers = Number(maxPeers);
  const enabledProtocols = flagOf(args, "enabled-protocols");
  if (enabledProtocols) {
    body.enabledProtocols = enabledProtocols
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  if (args.includes("--disabled")) body.enabled = false;
  const node = await api<{ id: string; name: string }>("/api/admin/nodes", {
    method: "POST",
    body: JSON.stringify(body),
  });
  console.log(`node added: ${node.name} (${node.id})`);
}

async function cmdNodeUpdate(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-update <id> --<field>=<value> …");
  const body: Record<string, unknown> = {};
  const strFields: Array<[string, string]> = [
    ["name", "name"],
    ["public-name", "publicName"],
    ["api-url", "apiBaseUrl"],
    ["protocol", "protocol"],
  ];
  for (const [cli, field] of strFields) {
    const value = flagOf(args, cli);
    if (value !== undefined) body[field] = value;
  }
  const apiKey = resolveApiKey(args);
  if (apiKey !== undefined) body.apiKey = apiKey;
  const maxPeers = flagOf(args, "max-peers");
  if (maxPeers !== undefined) body.maxPeers = Number(maxPeers);
  const enabled = flagOf(args, "enabled");
  if (enabled !== undefined) body.enabled = enabled === "true";
  const enabledProtocols = flagOf(args, "enabled-protocols");
  if (enabledProtocols !== undefined) {
    body.enabledProtocols =
      enabledProtocols === "null"
        ? null
        : enabledProtocols
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
  }
  // A flag, not a value: the resolved address is something the panel observed,
  // never something an operator types. The panel looks a node's host up once
  // and keeps the answer -- correct, because a server's address does not change
  // under it. If one ever does while keeping the same DNS name, this is the
  // recovery: clear the stored IP and the next telemetry tick resolves again.
  if (args.includes("--clear-public-ip")) body.publicIp = null;
  const blockSmtp = flagOf(args, "egress-block-smtp");
  if (blockSmtp !== undefined) {
    body.egressBlockSmtp = parseBoolFlag("egress-block-smtp", blockSmtp);
  }
  const isolatePrivate = flagOf(args, "egress-isolate-private");
  if (isolatePrivate !== undefined) {
    body.egressIsolatePrivate = parseBoolFlag("egress-isolate-private", isolatePrivate);
  }
  const defaultEgressId = flagOf(args, "egress-default-ip-id");
  if (defaultEgressId !== undefined) {
    body.egressDefaultIpId = defaultEgressId === "null" ? null : defaultEgressId;
  }
  const endpointIp = flagOf(args, "endpoint-ip");
  const endpointId = flagOf(args, "endpoint-id");
  const endpointName = flagOf(args, "endpoint-name");
  const endpointEntryName = flagOf(args, "endpoint-entry-name");
  const endpointCustomName = flagOf(args, "endpoint-custom-name");
  const endpointEgressId = flagOf(args, "endpoint-egress-id");
  const endpointAutoRotate = flagOf(args, "endpoint-auto-rotate");
  const endpointAutoRotatePool = flagOf(args, "endpoint-auto-rotate-pool");
  const endpointProtocols = flagOf(args, "endpoint-protocols");
  const parseAutoRotatePool = (raw: string): string[] => {
    const norm = raw.trim().toLowerCase();
    if (norm === "clear" || norm === "none" || norm === "empty" || norm === "") return [];
    const list = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const item of list) {
      if (!uuidRe.test(item)) {
        throw new Error(`Invalid Exit IP UUID "${item}" in --endpoint-auto-rotate-pool`);
      }
    }
    return [...new Set(list)];
  };
  const endpointEnabled = flagOf(args, "endpoint-enabled");
  const endpointReachability = flagOf(args, "endpoint-reachability");
  const endpointBridgeMode = flagOf(args, "endpoint-bridge-mode");
  const parseEndpointProtocols = (raw: string): Array<"awg3" | "awg2"> | null => {
    const norm = raw.trim().toLowerCase();
    if (norm === "inherit" || norm === "null" || norm === "default") return null;
    const list = norm
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length === 0) {
      throw new Error("--endpoint-protocols expects a comma-separated list (e.g. awg3,awg2) or inherit");
    }
    const valid: Array<"awg3" | "awg2"> = [];
    for (const item of list) {
      if (item !== "awg3" && item !== "awg2") {
        throw new Error(`Unsupported protocol "${item}" in --endpoint-protocols (use awg3, awg2, or inherit)`);
      }
      if (!valid.includes(item)) valid.push(item);
    }
    return valid;
  };
  const endpointRemove = args.includes("--endpoint-remove");
  const reassignEndpointId = flagOf(args, "reassign-endpoint-id");
  if (endpointIp !== undefined && endpointId !== undefined) {
    throw new Error("Choose --endpoint-ip to add an address or --endpoint-id to edit one");
  }
  if (endpointRemove) {
    if (!endpointId) {
      throw new Error("--endpoint-remove requires --endpoint-id=<uuid>");
    }
    body.publicEndpoint = {
      action: "remove",
      id: endpointId,
      ...(reassignEndpointId !== undefined ? { reassignToEndpointId: reassignEndpointId } : {}),
    };
  } else if (endpointIp !== undefined) {
    if (endpointEnabled !== undefined || endpointReachability !== undefined || endpointBridgeMode !== undefined) {
      throw new Error("--endpoint-enabled, --endpoint-reachability and --endpoint-bridge-mode need --endpoint-id");
    }
    body.publicEndpoint = {
      action: "add",
      address: endpointIp,
      ...(endpointName !== undefined ? { name: endpointName } : {}),
      ...(endpointEntryName !== undefined ? { entryName: endpointEntryName } : {}),
      ...(endpointCustomName !== undefined
        ? { customName: endpointCustomName === "null" ? null : endpointCustomName }
        : {}),
      ...(endpointEgressId !== undefined
        ? { egressIpId: endpointEgressId === "null" ? null : endpointEgressId }
        : {}),
      ...(endpointAutoRotate !== undefined
        ? { egressAutoRotateEnabled: parseBoolFlag("endpoint-auto-rotate", endpointAutoRotate) }
        : {}),
      ...(endpointAutoRotatePool !== undefined
        ? { egressAutoRotatePoolIds: parseAutoRotatePool(endpointAutoRotatePool) }
        : {}),
      ...(endpointProtocols !== undefined
        ? { enabledProtocols: parseEndpointProtocols(endpointProtocols) }
        : {}),
    };
  } else if (endpointId !== undefined) {
    body.publicEndpoint = {
      action: "update",
      id: endpointId,
      name: endpointName,
      entryName: endpointEntryName,
      ...(endpointCustomName !== undefined
        ? { customName: endpointCustomName === "null" ? null : endpointCustomName }
        : {}),
      ...(endpointEgressId !== undefined
        ? { egressIpId: endpointEgressId === "null" ? null : endpointEgressId }
        : {}),
      ...(endpointAutoRotate !== undefined
        ? { egressAutoRotateEnabled: parseBoolFlag("endpoint-auto-rotate", endpointAutoRotate) }
        : {}),
      ...(endpointAutoRotatePool !== undefined
        ? { egressAutoRotatePoolIds: parseAutoRotatePool(endpointAutoRotatePool) }
        : {}),
      ...(endpointProtocols !== undefined
        ? { enabledProtocols: parseEndpointProtocols(endpointProtocols) }
        : {}),
      enabled: endpointEnabled === undefined ? undefined : parseBoolFlag("endpoint-enabled", endpointEnabled),
      reachabilityEnabled:
        endpointReachability === undefined
          ? undefined
          : parseBoolFlag("endpoint-reachability", endpointReachability),
      bridgeMode: endpointBridgeMode === undefined
        ? undefined
        : parseEnumFlag("endpoint-bridge-mode", endpointBridgeMode, ["inherit", "direct", "bridge"]),
    };
  } else if (
    endpointName !== undefined ||
    endpointEntryName !== undefined ||
    endpointCustomName !== undefined ||
    endpointEgressId !== undefined ||
    endpointAutoRotate !== undefined ||
    endpointAutoRotatePool !== undefined ||
    endpointProtocols !== undefined ||
    endpointEnabled !== undefined ||
    endpointReachability !== undefined ||
    endpointBridgeMode !== undefined
  ) {
    throw new Error("Address settings require --endpoint-id or --endpoint-ip");
  }
  if (Object.keys(body).length === 0) {
    throw new Error("Usage: node-update <id> --<field>=<value> …");
  }
  await api(`/api/admin/nodes/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  console.log(`node ${id} updated: ${Object.keys(body).join(", ")}`);
}

async function cmdNodeNotifyKeyUpdate(args: string[]): Promise<void> {
  const usageText =
    "Usage: node-notify-key-update <node-id|name> [--exit=<ip-id|ipv4>] [--endpoint=<endpoint-id>] [--note=<text>] [--clear] [--json]";
  // Without an exit or endpoint this notifies the whole node, so a mistyped
  // target must be refused instead of ignored.
  validateFlags(args, ["exit", "endpoint", "note"], ["clear", "json"]);
  const [nodeRef, ...extra] = positionals(args);
  if (!nodeRef || extra.length > 0) throw new Error(usageText);
  const exitRef = flagOf(args, "exit");
  const endpointRef = flagOf(args, "endpoint");
  if (exitRef && endpointRef) {
    throw new Error("Specify at most one of --exit or --endpoint\n" + usageText);
  }
  const clear = args.includes("--clear");
  const note = flagOf(args, "note");
  const node = await findAdminNode(nodeRef);
  let path = `/api/admin/nodes/${node.id}/notify-key-update`;
  let targetLabel = `node ${node.name}`;
  if (exitRef) {
    const ips = node.egressIps ?? (await api<NodeEgressIp[]>(`/api/admin/nodes/${node.id}/egress-ips`));
    const match = ips.find((ip) => ip.id === exitRef || ip.ipv4 === exitRef);
    if (!match) {
      throw new Error(`No Exit IP matching "${exitRef}" on node ${node.name}`);
    }
    path = `/api/admin/nodes/${node.id}/egress-ips/${match.id}/notify-key-update`;
    targetLabel = `exit IP ${match.ipv4} on ${node.name}`;
  } else if (endpointRef) {
    const match = (node.publicEndpoints ?? []).find(
      (ep) => ep.id === endpointRef || ep.name === endpointRef,
    );
    const epId = match?.id ?? endpointRef;
    path = `/api/admin/nodes/${node.id}/public-endpoints/${epId}/notify-key-update`;
    targetLabel = `endpoint ${match?.name ?? epId} on ${node.name}`;
  }
  const result = await api<{
    scope: string;
    notifiedAt: string | null;
    note: string | null;
    affectedActiveKeys: number;
  }>(path, clear ? { method: "DELETE" } : { method: "POST", body: JSON.stringify({ note: note ?? null }) });
  if (wantsJson(args)) return json(result);
  if (clear) {
    console.log(`Cleared key-update notice for ${targetLabel}.`);
  } else {
    console.log(
      `Notified ${result.affectedActiveKeys} active key(s) for ${targetLabel} (${result.notifiedAt ?? "—"}).`,
    );
    if (result.note) console.log(`  note: ${result.note}`);
  }
}

async function cmdNodeRemove(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  const usage =
    "Usage: node-remove <id> [--with-keys --confirm=<node name>]";
  if (!id) throw new Error(usage);
  const withKeys = args.includes("--with-keys");

  if (!withKeys) {
    // Plain delete. The API refuses with 409 NODE_HAS_KEYS when the node still
    // has keys, and its message already tells the operator what to do.
    await api(`/api/admin/nodes/${id}`, { method: "DELETE" });
    console.log(`node ${id} removed`);
    return;
  }

  // Deleting a node WITH its keys is destructive and irreversible, so it needs a
  // confirmation that cannot be produced by a stray flag: the operator has to
  // type the node's own name. A prompt is not an option — the CLI normally runs
  // through `docker exec` with no TTY.
  const nodes = await api<AdminNode[]>("/api/admin/nodes");
  const node = nodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`node ${id} not found`);
  const keys = await api<AdminKey[]>("/api/admin/keys");
  const affected = keys.filter((key) => key.nodeId === id);
  const owners = new Set(affected.map((key) => key.ownerId)).size;
  const confirm = flagOf(args, "confirm");
  if (confirm !== node.name) {
    throw new Error(
      [
        `About to DELETE node "${node.name}" and ${affected.length} key(s) of ${owners} user(s).`,
        "This cannot be undone, and peers already configured on that server keep",
        "working until the server itself is wiped — the panel cannot reach a node",
        "it is deleting.",
        "",
        `To proceed, repeat the command with: --confirm=${node.name}`,
      ].join("\n"),
    );
  }

  const result = await api<{
    deletedKeys: number;
    affectedOwners: number;
  }>(`/api/admin/nodes/${id}?deleteKeys=true`, { method: "DELETE" });
  console.log(
    `node ${node.name} removed with ${result.deletedKeys} key(s) of ${result.affectedOwners} user(s)`,
  );
}

const USER_POLICY_BOOL_FIELDS = POLICY_BOOL_FIELDS.filter(
  (field) => field !== "autoPurgeOffboardedUsers",
);

async function resolveAdminUser(
  ref: string | undefined,
  usage: string,
): Promise<AdminUser> {
  if (!ref) throw new Error(usage);
  const users = await api<AdminUser[]>("/api/admin/users");
  const match = UUID_RE.test(ref)
    ? users.find((user) => user.id === ref)
    : users.find((user) => user.email.toLowerCase() === ref.toLowerCase());
  if (!match) throw new Error(`No user matching "${ref}"`);
  return match;
}

async function cmdUserNodes(args: string[]): Promise<void> {
  const pos = positionals(args);
  const usage = "Usage: user-nodes <id|email> <all|none|uuid,uuid,…>";
  if (!pos[0] || pos[1] === undefined) throw new Error(usage);
  const match = await resolveAdminUser(pos[0], usage);
  const allowedNodeIds = parseNodeSpec(pos[1]);
  const merged: Record<string, unknown> = { ...(match.policyOverride ?? {}) };
  if (allowedNodeIds === null) {
    delete merged.allowedNodeIds;
  } else {
    merged.allowedNodeIds = allowedNodeIds;
  }
  await userAction(match.id, "set-policy", merged);
  const shown =
    allowedNodeIds === null
      ? "all"
      : allowedNodeIds.length
        ? allowedNodeIds.join(",")
        : "none";
  console.log(`user ${pos[0]}: node availability → ${shown}`);
}

async function cmdUserPolicy(args: string[]): Promise<void> {
  const usage = "Usage: user-policy <id|email> [--json]";
  const ref = positionals(args)[0];
  const [match, policyRows] = await Promise.all([
    resolveAdminUser(ref, usage),
    api<Array<Record<string, unknown>>>("/api/admin/portal-policy"),
  ]);
  const globalPolicy = policyRows[0] ?? {};
  const override = match.policyOverride ?? null;
  if (wantsJson(args)) {
    return json({ userId: match.id, email: match.email, policyOverride: override });
  }
  const entries = override ? Object.entries(override) : [];
  if (entries.length === 0) {
    console.log(`user ${match.email}: (inherits global policy)`);
    return;
  }
  console.log(`user ${match.email} (${match.id}) overrides:`);
  for (const [key, value] of entries) {
    const inherited =
      key in globalPolicy ? ` (global: ${formatPolicyValue(key, globalPolicy[key])})` : "";
    console.log(`  ${key.padEnd(28)} ${formatPolicyValue(key, value)}${inherited}`);
  }
}

const KNOWN_USER_POLICY_FLAGS = new Set<string>([
  ...USER_POLICY_BOOL_FIELDS,
  "allowedProtocols",
  "allowedNodeIds",
  "allowedEndpointIds",
  "keyLimitMode",
]);

function parseTriStateBool(name: string, raw: string): boolean | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "on") return true;
  if (normalized === "false" || normalized === "off") return false;
  if (normalized === "inherit" || normalized === "default") return null;
  throw new Error(`--${name} expects true, false, on, off, or inherit, got "${raw}"`);
}

function parseUserNodeSpecOverride(
  name: string,
  raw: string,
): { clear: true } | { clear: false; value: string[] | null } {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "inherit" || trimmed === "default") return { clear: true };
  if (trimmed === "all" || trimmed === "null") return { clear: false, value: null };
  return { clear: false, value: parseNodeSpec(raw) };
}

/**
 * Merge partial per-user policy overrides into `policyOverride` without
 * wiping unrelated keys (`allowedNodeIds`, `useBridge`, `keyLimitMode`, ...).
 */
async function cmdUserPolicySet(args: string[]): Promise<void> {
  const usage =
    "Usage: user-policy-set <id|email> --<field>=<value|inherit> …  (run `help` for fields)";
  const pos = positionals(args);
  const ref = pos[0];
  if (!ref || pos.length > 1) throw new Error(usage);
  const valueFlags: Array<[string, string]> = [];
  for (const arg of args) {
    if (!arg.startsWith("--")) continue;
    if (arg === "--json") continue;
    const eqIdx = arg.indexOf("=");
    if (eqIdx === -1) throw new Error(`Flag "${arg}" must be written as --<field>=<value>`);
    const name = arg.slice(2, eqIdx);
    if (!KNOWN_USER_POLICY_FLAGS.has(name)) {
      throw new Error(`Unknown user-policy-set field "--${name}"`);
    }
    valueFlags.push([name, arg.slice(eqIdx + 1)]);
  }
  if (valueFlags.length === 0) throw new Error(usage);

  const updates: Record<string, { clear: true } | { clear: false; value: unknown }> = {};
  const userBoolSet = new Set<string>(USER_POLICY_BOOL_FIELDS);
  for (const [name, raw] of valueFlags) {
    if (userBoolSet.has(name)) {
      const parsed = parseTriStateBool(name, raw);
      updates[name] = parsed === null ? { clear: true } : { clear: false, value: parsed };
    } else if (name === "allowedProtocols") {
      const norm = raw.trim().toLowerCase();
      if (norm === "inherit" || norm === "default") {
        updates.allowedProtocols = { clear: true };
      } else {
        const list = raw.split(",").map((v) => v.trim()).filter(Boolean);
        if (list.length === 0 || list.some((p) => p !== "awg2" && p !== "awg3")) {
          throw new Error(`--allowedProtocols expects awg3[,awg2] or inherit, got "${raw}"`);
        }
        updates.allowedProtocols = { clear: false, value: list };
      }
    } else if (name === "allowedNodeIds" || name === "allowedEndpointIds") {
      updates[name] = parseUserNodeSpecOverride(name, raw);
    } else if (name === "keyLimitMode") {
      const mode = parseKeyLimitMode(raw);
      updates.keyLimitMode = mode === null ? { clear: true } : { clear: false, value: mode };
    }
  }

  const match = await resolveAdminUser(ref, usage);
  const merged: Record<string, unknown> = { ...(match.policyOverride ?? {}) };
  const summary: string[] = [];
  for (const [field, change] of Object.entries(updates)) {
    if (change.clear) {
      delete merged[field];
      summary.push(`${field}→inherit`);
    } else {
      merged[field] = change.value;
      summary.push(`${field}→${formatPolicyValue(field, change.value)}`);
    }
  }
  await userAction(match.id, "set-policy", merged);
  if (wantsJson(args)) return json({ userId: match.id, policyOverride: merged });
  console.log(`user ${match.email}: policy updated (${summary.join(", ")})`);
}

/**
 * Set or clear a single user's `useBridge` policy override without disturbing
 * unrelated override keys (`allowedNodeIds`, `keyLimitMode`, notice flags, ...).
 */
async function cmdUserBridge(args: string[]): Promise<void> {
  const pos = positionals(args);
  const usage = "Usage: user-bridge <id|email> <true|false|inherit>";
  const ref = pos[0];
  const raw = pos[1];
  if (!ref || raw === undefined) throw new Error(usage);
  const normalized = raw.trim().toLowerCase();
  let nextValue: boolean | null;
  if (normalized === "true" || normalized === "on") {
    nextValue = true;
  } else if (normalized === "false" || normalized === "off") {
    nextValue = false;
  } else if (normalized === "inherit" || normalized === "default") {
    nextValue = null;
  } else {
    throw new Error(
      `user-bridge: expected true, false, on, off, or inherit, got "${raw}"`,
    );
  }
  const users = await api<AdminUser[]>("/api/admin/users");
  const match = UUID_RE.test(ref)
    ? users.find((user) => user.id === ref)
    : users.find((user) => user.email.toLowerCase() === ref.toLowerCase());
  if (!match) throw new Error(`No user matching "${ref}"`);
  const merged: Record<string, unknown> = { ...(match.policyOverride ?? {}) };
  if (nextValue === null) {
    delete merged.useBridge;
  } else {
    merged.useBridge = nextValue;
  }
  await userAction(match.id, "set-policy", merged);
  console.log(
    `user ${ref}: useBridge → ${nextValue === null ? "inherit" : nextValue ? "on" : "off"}`,
  );
}

/**
 * Why the domain flags are refused rather than dropped.
 *
 * A route profile becomes a WireGuard AllowedIPs list, and AllowedIPs takes
 * prefixes. A site name in a route rule was stored and then routed nowhere: the
 * panel resolves nothing, and the two fields the export carried it in are not
 * read by the AmneziaVPN client. Accepting the flag and writing an empty list
 * would leave a script that "succeeds" and changes nothing, so it stops here
 * and points at the one route that does work. The API refuses the same payload
 * for the same reason, this is only the earlier, clearer version of it.
 */
const ROUTE_DOMAIN_FLAGS_REFUSED = [
  "Route rules take addresses only.",
  "A site name in a route rule never reaches the client: a profile becomes a WireGuard",
  "AllowedIPs list, which takes prefixes, and the panel resolves nothing.",
  "For rules by site name, hand out a full_tunnel key and add the sites in the",
  "AmneziaVPN app itself: Settings -> Connection -> Site-based split tunnelling.",
].join("\n");

/** Refuses any of `flags` that were given, naming the ones that were. */
function assertNoDomainFlags(args: string[], flags: string[]): void {
  const given = flags.filter((flag) => flagOf(args, flag) !== undefined);
  if (given.length === 0) return;
  throw new Error(
    `${given.map((flag) => `--${flag}`).join(", ")}: no longer accepted.\n${ROUTE_DOMAIN_FLAGS_REFUSED}`,
  );
}

async function cmdUserRoutes(args: string[]): Promise<void> {
  const pos = positionals(args);
  const usage =
    "Usage: user-routes <id|email> [--bl-cidrs=…]  (replaces the user's custom routes; addresses only)";
  assertNoDomainFlags(args, ["bl-domains"]);
  const id = await resolveUserId(pos[0], usage);
  const body = {
    ru_blacklist: {
      cidrs: csvList(flagOf(args, "bl-cidrs") ?? ""),
      domains: [],
    },
  };
  await userAction(id, "set-custom-routes", body);
  console.log(`user ${pos[0]}: custom routes updated`);
}

async function cmdUserCreateKey(args: string[]): Promise<void> {
  const pos = positionals(args);
  const usage =
    `Usage: user-create-key <id|email> --node=<uuid> [--endpoint=<uuid>] [--device=<label>] [--protocol=awg3|awg2] [--route=full_tunnel|ru_blacklist] [--bridge=inherit|direct|route] [--bridge-route=<route-uuid>] [${deviceTypeUsage()}] [--name-server=true|false] [--name-label=true|false] [--name-number=true|false] [--preset=<id>] [--mtu=<1280-1420>]\n  --device-type=ios with a --route other than full_tunnel is warned about: route profiles do not filter on iPhone or iPad.\n  The panel shows no QR code for ru_blacklist (Outside Runet). Use key-config --format=vpn --save to export a file.`;
  const protocol = flagOf(args, "protocol");
  const clientSettings = keyCreationSettings(args, protocol);
  const id = await resolveUserId(pos[0], usage);
  const nodeId = flagOf(args, "node");
  if (!nodeId) throw new Error(usage);
  const body: Record<string, unknown> = { nodeId, ...clientSettings };
  const endpointId = flagOf(args, "endpoint");
  if (endpointId !== undefined) body.endpointId = endpointId;
  // Which parts the AmneziaVPN client shows as the connection name. Omitted
  // flags keep the API defaults (server + label, no number).
  const nameDisplay: Record<string, boolean> = {};
  for (const [flag, field] of [
    ["name-server", "server"],
    ["name-label", "label"],
    ["name-number", "number"],
  ] as const) {
    const value = flagOf(args, flag);
    if (value !== undefined) nameDisplay[field] = parseBoolFlag(flag, value);
  }
  if (Object.keys(nameDisplay).length > 0) body.nameDisplay = nameDisplay;
  if (protocol) body.protocol = protocol;
  const device = flagOf(args, "device");
  if (device) body.deviceLabel = device;
  const route = flagOf(args, "route");
  if (route) body.routeProfile = route;
  const bridgeRoute = flagOf(args, "bridge-route");
  const bridge = flagOf(args, "bridge") ?? (bridgeRoute ? "route" : undefined);
  if (bridge) body.bridgeMode = bridge;
  if (bridgeRoute) body.vpnBridgeRouteId = bridgeRoute;
  const deviceType = flagOf(args, "device-type");
  if (deviceType) body.deviceType = parseDeviceType(deviceType);
  // A warning, not a refusal — see the plan's D9. The create-key wizard used
  // to apply the same check (contracts: deviceSupportsRouteProfiles) and grey
  // the profile out; since #67 it gates nothing, so this line and
  // `keys --needs-profile-warning` are the only places the caveat survives.
  const warning = routeProfileWarning(deviceType, route);
  if (warning) console.error(warning);
  const result = (await userAction(id, "create-key", body)) as { id?: string };
  console.log(`key created for ${pos[0]}: ${result?.id ?? "(ok)"}`);
  // Printed after the id, not before: it names the command that turns this
  // key into a file, and that command needs the id the line above just gave.
  const delivery = routeDeliveryNotice(route);
  if (delivery) console.error(delivery);
}

const CONFIG_SHOW_USAGE = "config-show node|address|user|key <id|email>";
const CONFIG_SET_USAGE = `config-set node|address|user|key <id|email> [--preset=<id>|--profile=inherit|--settings-file=<path|->]
             [--randomize=true|false] [--mtu=<1280-1420>|inherit] [--device=<type>] [--clear]`;
const CONFIG_PARAMS_USAGE = "config-params key|node <id> [--endpoint=<uuid>] [--json]";
const CONFIG_PIN_USAGE = "config-pin <key-id> --to=user|device";

function configId(ref: string, label: string): string {
  if (!UUID_RE.test(ref)) throw new Error(`${label} must be a UUID`);
  return ref.toLowerCase();
}

function configTarget(args: string[], usage: string): [ConfigLevel, string] {
  const [rawLevel, ref, ...extra] = positionals(args);
  const level = CONFIG_LEVELS.find((candidate) => candidate === rawLevel);
  if (!level || !ref || extra.length > 0) throw new Error(`Usage: ${usage}`);
  const id = level === "user" && !UUID_RE.test(ref) ? ref : configId(ref, `${level} id`);
  return [level, id];
}

async function findConfigNode(id: string): Promise<AdminNode> {
  const nodes = await api<AdminNode[]>("/api/admin/nodes");
  const node = nodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`Node ${id} not found`);
  return node;
}

async function findConfigAddress(id: string): Promise<{ nodeId: string; address: AdminNodeEndpoint }> {
  const nodes = await api<AdminNode[]>("/api/admin/nodes");
  for (const node of nodes) {
    const address = node.publicEndpoints?.find((candidate) => candidate.id === id);
    if (address) return { nodeId: node.id, address };
  }
  throw new Error(`Address ${id} not found`);
}

async function findConfigKey(id: string): Promise<AdminKey> {
  const keys = await api<AdminKey[]>("/api/admin/keys");
  const key = keys.find((candidate) => candidate.id === id);
  if (!key) throw new Error(`Key ${id} not found`);
  return key;
}

function cmdConfigPresets(args: string[]): void {
  validateFlags(args, []);
  if (args.length > 0) throw new Error("Usage: config-presets");
  console.log(table(presetRows(), ["id", "label", "description"]));
}

async function cmdConfigShow(args: string[]): Promise<void> {
  validateFlags(args, []);
  const [level, ref] = configTarget(args, CONFIG_SHOW_USAGE);
  switch (level) {
    case "node":
      console.log(formatConfigShow(level, ref, await findConfigNode(ref)));
      return;
    case "address":
      console.log(formatConfigShow(level, ref, (await findConfigAddress(ref)).address));
      return;
    case "user": {
      const user = await resolveAdminUser(ref, CONFIG_SHOW_USAGE);
      console.log(formatConfigShow(level, user.id, user));
      return;
    }
    case "key": {
      const key = await findConfigKey(ref);
      console.log(formatConfigShow(level, ref, key, key.config));
      return;
    }
  }
}

async function cmdConfigSet(args: string[]): Promise<void> {
  const [level, ref] = configTarget(args, CONFIG_SET_USAGE);
  const change = parseConfigChange(level, args);
  if (change.settingsFile !== undefined) {
    const text = change.settingsFile === "-"
      ? readFileSync(0, "utf8")
      : await readFile(change.settingsFile, "utf8");
    change.fields.awgGenerator = parseSettingsFile(text);
  }

  const readProfile = change.randomize !== undefined && change.fields.awgGenerator === undefined;
  let id = ref;
  let nodeId: string | undefined;
  let current: ConfigView | undefined;
  if (level === "address") {
    const found = await findConfigAddress(ref);
    nodeId = found.nodeId;
    current = found.address;
  } else if (level === "user" && (change.device || readProfile || !UUID_RE.test(ref))) {
    const user = await resolveAdminUser(ref, CONFIG_SET_USAGE);
    id = user.id;
    current = user;
  } else if (level === "node" && readProfile) {
    current = await findConfigNode(ref);
  } else if (level === "key" && readProfile) {
    current = await findConfigKey(ref);
  }
  const request = configSetRequest(level, id, buildConfigFields(change, current), nodeId);
  await api(request.path, { method: request.method, body: JSON.stringify(request.body) });
  console.log(`${level} ${id} client settings updated`);
}

async function cmdConfigParams(args: string[]): Promise<void> {
  validateFlags(args, ["endpoint"], ["json"]);
  const [level, id] = configTarget(args, CONFIG_PARAMS_USAGE);
  if (level !== "key" && level !== "node") throw new Error(`Usage: ${CONFIG_PARAMS_USAGE}`);
  const endpoint = flagOf(args, "endpoint");
  if (level === "key" && endpoint) throw new Error("--endpoint is only valid for node parameters");
  const query = endpoint ? `?endpointId=${configId(endpoint, "--endpoint")}` : "";
  const result = await api<unknown>(`/api/admin/${level}s/${id}/client-parameters${query}`);
  const parameters = adminClientParametersSchema.parse(result);
  if (wantsJson(args)) return json(parameters);
  const { summary, rows } = parameterTable(parameters);
  console.log(`${summary}\n${table(rows, ["parameter", "scope", "exported", "issued"])}`);
}

async function cmdConfigPin(args: string[]): Promise<void> {
  validateFlags(args, ["to"]);
  const [ref, ...extra] = positionals(args);
  const payload = pinClientConfigRequestSchema.safeParse({ target: flagOf(args, "to") });
  if (!ref || extra.length > 0 || !payload.success) throw new Error(`Usage: ${CONFIG_PIN_USAGE}`);
  const id = configId(ref, "key id");
  const result = await api<AwgConfigLevel & {
    ownerId: string;
    target: PinClientConfigRequest["target"];
    deviceType?: string;
    changed: boolean;
  }>(`/api/admin/keys/${id}/pin-config`, {
    method: "POST",
    body: JSON.stringify(payload.data),
  });
  const target = result.target === "device" ? `${result.deviceType} devices for user ${result.ownerId}` : `user ${result.ownerId}`;
  console.log(`Key ${id} ${result.changed ? "pinned" : "already pinned"} to ${target}`);
}

/**
 * Download one key's config. `--format=qr` writes the exact PNG a user is shown
 * for download, `--format=qr-svg` the exact SVG the panel displays to a camera
 * app, `--format=qr-frames` the chunk-envelope series a VPN app's own in-app
 * scanner reads (confirmed for AmneziaVPN; see qrFrames.ts for what is and is
 * not confirmed about any other client) — and `--format=qr-conf` the SVG QR of
 * the plain WireGuard `.conf` text, for the AmneziaWG app — so any scanner's
 * half of a "the QR does not scan" report can be reproduced from a shell.
 *
 * `--save` writes the file under the name the panel serves it as, which is the
 * key's own connection name. That matters for `--format=vpn`: those bytes are
 * the only downloadable shape whose name survives an import into the client, and
 * the client's file picker only offers `*.vpn *.ovpn *.conf *.json`, so the file
 * has to reach the user's disk named the way the panel named it. Reproducing a
 * "my connection is called Server 1" report means producing that exact file.
 */
async function cmdKeyConfig(args: string[]): Promise<void> {
  const usageText =
    "Usage: key-config <key-id> [--format=vpn|conf|qr|qr-svg|qr-frames|qr-conf] [--out=<path>] [--save] [--confirm]";
  const [keyId] = positionals(args);
  if (!keyId) throw new Error(usageText);
  const rawFormat = flagOf(args, "format") ?? "vpn";
  const format = CLI_CONFIG_FORMATS.find(
    (candidate): candidate is CliConfigFormat => candidate === rawFormat,
  );
  if (!format) throw new Error(usageText);
  const { body, headers } = await apiRaw(
    configRequestPath(keyId, format, confirmedFromArgs(args)),
  );
  // stderr, so `key-config --format=qr-svg > key.svg` still pipes cleanly.
  const params = formatQrParams(headers);
  if (params) console.error(`qr params: ${params}`);

  if (format === "qr-frames") {
    const parsed = JSON.parse(body.toString("utf8")) as {
      total: number;
      frames: string[];
    };
    // Frames are only useful as separate images, so `--out` names the stem.
    const base = (flagOf(args, "out") ?? keyId).replace(/\.svg$/i, "");
    for (const [index, frame] of parsed.frames.entries()) {
      const name = configFrameName(base, index);
      await writeFile(name, frame, "utf8");
      console.log(`${name} (${Buffer.byteLength(frame)} bytes)`);
    }
    console.log(`${parsed.total} frame(s) — readable only by the AmneziaVPN app`);
    return;
  }

  // Only `qr` gets a default file name without being asked: its bytes are
  // binary and would be mangled by a terminal. The text formats print, so they
  // stay pipeable — unless `--save` asks for the panel's own name, which is the
  // connection name and therefore the whole point of the `vpn` file shape.
  // `--out` still wins: an explicit path is an explicit answer.
  const saved = args.includes("--save")
    ? (filenameFromContentDisposition(headers) ??
      configOutputName(keyId, format))
    : undefined;
  const out =
    flagOf(args, "out") ??
    saved ??
    (format === "qr" ? configOutputName(keyId, format) : undefined);
  if (out) {
    await writeFile(out, body);
    console.log(`${out} (${body.length} bytes)`);
    return;
  }
  console.log(body.toString("utf8"));
}

/**
 * Rename YOUR OWN key -- the identity this CLI authenticates as, whatever
 * `PANEL_ADMIN_EMAIL` (or the dev header) resolves to. There is no admin path
 * here at all: `/api/keys/:id/rename` checks `ownerId` against the caller with
 * no bypass, the same as `/api/keys/:id/rotate` and the `DELETE` a user's own
 * key hits, so this reaches only a key this identity itself holds.
 *
 * A re-issue is queued only when the new label actually changes the
 * connection name the client shows (server + label + number, per this key's
 * own `nameDisplay` flags) -- a label that plays no part in that name, or new
 * text that composes to the same name, is a plain update and the key's state
 * does not move.
 */
async function cmdKeyRename(args: string[]): Promise<void> {
  const usage = 'Usage: key-rename <id> --label="<text>"';
  const id = positionals(args)[0];
  const label = flagOf(args, "label");
  if (!id || !label) throw new Error(usage);
  const result = await api<{ state: string; reissued: boolean }>(
    `/api/keys/${id}/rename`,
    {
      method: "POST",
      body: JSON.stringify({ deviceLabel: label }),
    },
  );
  console.log(
    result.reissued
      ? `key ${id}: renamed and re-issuing (state: ${result.state}) -- the current config will stop working; download a new one once it is active again`
      : `key ${id}: renamed (state: ${result.state}) -- this label is not part of the connection name the client shows, so no re-issue was needed`,
  );
}

async function cmdKeyRotate(args: string[]): Promise<void> {
  const usage = "Usage: key-rotate <key-id> [--json]";
  const id = positionals(args)[0];
  if (!id) throw new Error(usage);
  const result = await api<{ id: string; state: string }>(`/api/keys/${id}/rotate`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (wantsJson(args)) return json(result);
  console.log(
    `key ${result.id}: rotation queued (state: ${result.state}) -- download the new config once active`,
  );
}

async function cmdKeyConfigRefresh(args: string[]): Promise<void> {
  const usage = "Usage: key-config-refresh <key-id> [--status] [--json]";
  const id = positionals(args)[0];
  if (!id) throw new Error(usage);
  const status = await api<ConfigRefreshStatus>(`/api/keys/${id}/config-refresh`);
  if (args.includes("--status")) {
    const safeStatus = status.eligible
      ? { eligible: true, revision: status.revision }
      : { eligible: false };
    if (wantsJson(args)) return json(safeStatus);
    console.log(
      safeStatus.eligible
        ? `key ${id}: eligible=yes (revision ${safeStatus.revision})`
        : `key ${id}: eligible=no`,
    );
    return;
  }
  if (!status.eligible) {
    throw new Error(`Key ${id} is not eligible for AWG 3.1 config refresh`);
  }
  const result = await api<ConfigRefreshResult>(`/api/keys/${id}/config-refresh`, {
    method: "POST",
    body: JSON.stringify({ refreshToken: status.refreshToken }),
  });
  if (wantsJson(args)) return json(result);
  console.log(`key ${id}: config refreshed (revision ${result.revision})`);
}

/** Parse a `--flag=true|false` value, rejecting anything else. */
type GlobalRouteList = { cidrs: string[]; domains: string[] };
type GlobalRouteProfile = { add: GlobalRouteList; exclude: GlobalRouteList };
type GlobalRoutes = Record<"ru_blacklist", GlobalRouteProfile>;

const emptyRouteList = (): GlobalRouteList => ({ cidrs: [], domains: [] });
const emptyRouteProfile = (): GlobalRouteProfile => ({
  add: emptyRouteList(),
  exclude: emptyRouteList(),
});

async function fetchGlobalRoutes(): Promise<GlobalRoutes> {
  const rows = await api<GlobalRoutes[]>("/api/admin/global-routes");
  const current = rows[0];
  return {
    ru_blacklist: current?.ru_blacklist ?? emptyRouteProfile(),
  };
}

async function cmdGlobalRoutes(args: string[]): Promise<void> {
  const routes = await fetchGlobalRoutes();
  if (wantsJson(args)) return json(routes);
  for (const profile of ["ru_blacklist"] as const) {
    const entry = routes[profile];
    console.log(profile);
    for (const bucket of ["add", "exclude"] as const) {
      const list = entry[bucket];
      console.log(
        `  ${bucket} cidrs   (${list.cidrs.length}): ${list.cidrs.join(", ") || "-"}`,
      );
      // Only printed when a stored payload still holds site names, and labelled
      // for what they are: kept, visible, and applying to nothing. The next
      // global-routes-set on that profile clears them.
      if (list.domains.length > 0) {
        console.log(
          `  ${bucket} domains (${list.domains.length}, INACTIVE — route rules take addresses only): ${list.domains.join(", ")}`,
        );
      }
    }
  }
}

async function cmdGlobalRoutesSet(args: string[]): Promise<void> {
  const usage =
    "Usage: global-routes-set --profile=ru_blacklist [--add-cidrs=a,b] [--exclude-cidrs=...]  (each list given REPLACES that list; addresses only)";
  assertNoDomainFlags(args, ["add-domains", "exclude-domains"]);
  const profile = flagOf(args, "profile");
  if (profile !== "ru_blacklist") {
    throw new Error(usage);
  }
  // The endpoint replaces the whole object, so read first and patch in place to
  // leave the other profile (and the lists no flag mentions) untouched.
  const routes = await fetchGlobalRoutes();
  const target = routes[profile];
  const changed: string[] = [];
  const apply = (bucket: "add" | "exclude", flag: string) => {
    const value = flagOf(args, flag);
    if (value === undefined) return;
    target[bucket].cidrs = csvList(value);
    changed.push(flag);
  };
  apply("add", "add-cidrs");
  apply("exclude", "exclude-cidrs");
  if (changed.length === 0) throw new Error(usage);
  // Whatever site names the stored payload still carries go no further: the API
  // refuses them on write, and they route nothing anyway. Writing a profile is
  // therefore also how an old deployment finally sheds them.
  for (const entry of Object.values(routes)) {
    entry.add.domains = [];
    entry.exclude.domains = [];
  }
  await api("/api/admin/global-routes/global/update", {
    method: "POST",
    body: JSON.stringify(routes),
  });
  console.log(`global routes ${profile}: updated ${changed.join(", ")}`);
}

type RuleVersionView = {
  id: string;
  profile: string;
  version: string;
  sourceUrl: string | null;
  status: string;
  cidrCount: number;
  domainCount: number;
  validationReport?: {
    ipv4Count?: number;
    ipv6Count?: number;
    compactionMode?: string;
    reason?: string;
  } | null;
  publishedAt: string | null;
  pinnedAt: string | null;
  notifiedAt?: string | null;
  notifyNote?: string | null;
  createdAt: string;
};

/**
 * Newest-first, exactly as `GET /api/admin/rules` returns them (ORDER BY
 * created_at DESC), grouped the way the admin page groups them.
 */
async function fetchRuleVersions(): Promise<RuleVersionView[]> {
  return api<RuleVersionView[]>("/api/admin/rules");
}

const RULE_PROFILE_ORDER = ["ru_blacklist", "full_tunnel"];

const ruleProfileRank = (profile: string): number => {
  const rank = RULE_PROFILE_ORDER.indexOf(profile);
  return rank < 0 ? RULE_PROFILE_ORDER.length : rank;
};

/**
 * "iplist · Re-filter-lists", or a dash when the column was never written.
 * Each name once: several files from one repository (the itdoginfo subnet
 * lists) all derive the same name, and repeating it says nothing.
 */
const ruleSourceCell = (sourceUrl: string | null): string => {
  const names = [...new Set(ruleSources(sourceUrl).map((source) => source.name))];
  return names.length > 0 ? names.join(" · ") : "-";
};

async function cmdRules(args: string[]): Promise<void> {
  const versions = await fetchRuleVersions();
  const wanted = flagOf(args, "profile");
  const shown = wanted
    ? versions.filter((version) => version.profile === wanted)
    : versions;
  if (wantsJson(args)) return json(shown);
  if (shown.length === 0) {
    console.log(
      wanted
        ? `No rule versions fetched for ${wanted}.`
        : "No rule versions fetched yet. Feeds come from RULE_FEEDS; see rules-activate.",
    );
    return;
  }
  const profiles = [...new Set(shown.map((version) => version.profile))].sort(
    (a, b) => ruleProfileRank(a) - ruleProfileRank(b) || a.localeCompare(b),
  );
  for (const profile of profiles) {
    const rows = shown.filter((version) => version.profile === profile);
    const pinned = rows.find((row) => row.pinnedAt);
    // The feeds behind these versions, newest version first, so what supplies
    // the profile today leads and a since-removed feed still shows up.
    const sources: string[] = [];
    for (const row of rows) {
      for (const { name } of ruleSources(row.sourceUrl)) {
        if (!sources.includes(name)) sources.push(name);
      }
    }
    console.log(`${profile}  (${rows.length} versions)`);
    console.log(`  sources: ${sources.join(" · ") || "-"}`);
    console.log(
      pinned
        ? `  pinned:  ${pinned.version.slice(0, 20)} — new versions are fetched but NOT published (rules-follow ${profile})`
        : "  pinned:  no — the worker publishes each new version",
    );
    for (const row of rows) {
      const marks = [
        row.status,
        row.pinnedAt ? "pinned" : null,
        row.notifiedAt ? "important" : null,
      ]
        .filter(Boolean)
        .join(", ");
      const reportParts = [
        typeof row.validationReport?.ipv4Count === "number"
          ? `${row.validationReport.ipv4Count} v4`
          : null,
        typeof row.validationReport?.ipv6Count === "number"
          ? `${row.validationReport.ipv6Count} v6`
          : null,
        row.validationReport?.compactionMode ?? null,
      ].filter(Boolean);
      const breakdown = reportParts.length > 0 ? ` (${reportParts.join(", ")})` : "";
      console.log(
        `  ${row.version.slice(0, 20)}  ${marks.padEnd(20)} cidr ${row.cidrCount}${breakdown}, domains ${row.domainCount}`,
      );
      console.log(
        `    id ${row.id}  from ${ruleSourceCell(row.sourceUrl)}  fetched ${row.createdAt}  published ${row.publishedAt ?? "-"}`,
      );
    }
  }
}

async function cmdRulesActivate(args: string[]): Promise<void> {
  const id = positionals(args)[0];
  if (!id) {
    throw new Error(
      "Usage: rules-activate <version-id>   (ids come from `rules`)",
    );
  }
  const target = (await fetchRuleVersions()).find(
    (version) => version.id === id,
  );
  if (!target) throw new Error(`No rule version with id ${id}`);
  await api(`/api/admin/rules/${id}/activate`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  console.log(`${target.profile}: ${target.version.slice(0, 20)} is now active`);
  console.log(
    "Pinned to this version: the worker keeps fetching and keeps recording new",
  );
  console.log(
    `versions, but publishes none until \`rules-follow ${target.profile}\`.`,
  );
}

async function cmdRulesFollow(args: string[]): Promise<void> {
  const target = positionals(args)[0];
  if (!target) {
    throw new Error(
      "Usage: rules-follow <profile|version-id>   (e.g. rules-follow ru_blacklist)",
    );
  }
  const versions = await fetchRuleVersions();
  // The API clears the pin by profile, but it identifies the profile from a
  // version id. Accept either, so the operator can type the profile they read
  // in `rules` instead of copying a uuid.
  const pinned =
    versions.find(
      (version) => version.profile === target && version.pinnedAt !== null,
    ) ?? versions.find((version) => version.id === target);
  if (!pinned) {
    const known = versions.some((version) => version.profile === target);
    throw new Error(
      known
        ? `${target} is not pinned — the worker already publishes each new version`
        : `No pinned version and no version with id ${target}`,
    );
  }
  await api(`/api/admin/rules/${pinned.id}/follow`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  console.log(
    `${pinned.profile}: pin released. The active version is unchanged; the next`,
  );
  console.log("version the worker fetches will be published.");
}

async function cmdRulesNotify(args: string[]): Promise<void> {
  const target = positionals(args)[0] ?? "ru_blacklist";
  const note = flagOf(args, "note") ?? null;
  const versions = await fetchRuleVersions();
  const active =
    versions.find(
      (version) => version.profile === target && version.status === "active",
    ) ?? versions.find((version) => version.id === target);
  if (!active) {
    throw new Error(
      `No active rule version for "${target}" (usage: rules-notify [profile|version-id] [--note=<text>])`,
    );
  }
  const result = await api<{
    id: string;
    profile: string;
    version: string;
    notifiedAt: string;
    notifyNote: string | null;
    affectedKeys: number;
  }>(`/api/admin/rules/${active.id}/notify`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
  if (wantsJson(args)) return json(result);
  console.log(
    `${result.profile}: marked ${result.version.slice(0, 20)} as an important update (${result.affectedKeys} active keys affected).`,
  );
  if (result.notifyNote) {
    console.log(`  note: ${result.notifyNote}`);
  }
}

async function cmdRulesRefresh(args: string[]): Promise<void> {
  const profile = flagOf(args, "profile") ?? "ru_blacklist";
  if (profile !== "ru_blacklist") {
    throw new Error(`Unknown rule profile "${profile}" (expected ru_blacklist)`);
  }
  const status = args.includes("--status")
    ? await api<RulesRefreshStatus>("/api/admin/rules/refresh")
    : await api<RulesRefreshStatus>(`/api/admin/rules/${encodeURIComponent(profile)}/refresh`, {
        method: "POST",
        body: JSON.stringify({}),
      });
  if (wantsJson(args)) return json(status);
  const parts = [`rules refresh (${profile}): ${status.status}`];
  if (status.queuedAt) parts.push(`queued=${status.queuedAt}`);
  if (status.completedAt) parts.push(`completed=${status.completedAt}`);
  console.log(parts.join("  "));
  if (status.lastError) console.log(`  last error: ${status.lastError}`);
}

type RuleVersionDetailView = RuleVersionView & {
  payload?: { cidrs?: string[]; domains?: string[] } | null;
};

async function cmdRulesShow(args: string[]): Promise<void> {
  const usage = "Usage: rules-show <version-id> [--json]";
  const id = positionals(args)[0];
  if (!id) throw new Error(usage);
  const rule = await api<RuleVersionDetailView>(`/api/admin/rules/${id}`);
  if (wantsJson(args)) return json(rule);
  console.log(`rule version ${rule.version} (${rule.id})`);
  console.log(`  profile:    ${rule.profile}`);
  console.log(`  status:     ${rule.status}${rule.pinnedAt ? ` (pinned ${rule.pinnedAt})` : ""}`);
  if (rule.notifiedAt) {
    console.log(`  important:  ${rule.notifiedAt}${rule.notifyNote ? ` — ${rule.notifyNote}` : ""}`);
  }
  console.log(`  published:  ${rule.publishedAt ?? "—"}`);
  console.log(`  sourceUrl:  ${rule.sourceUrl ?? "—"}`);
  console.log(`  counts:     ${rule.cidrCount} cidrs, ${rule.domainCount} domains`);
  if (rule.validationReport) {
    const r = rule.validationReport;
    console.log(
      `  report:     v4=${r.ipv4Count ?? "—"} v6=${r.ipv6Count ?? "—"} mode=${r.compactionMode ?? "—"}${r.reason ? ` (${r.reason})` : ""}`,
    );
  }
  const cidrs = rule.payload?.cidrs ?? [];
  const domains = rule.payload?.domains ?? [];
  if (cidrs.length > 0) {
    console.log(`  cidrs sample (${Math.min(20, cidrs.length)} of ${cidrs.length}): ${cidrs.slice(0, 20).join(", ")}`);
  }
  if (domains.length > 0) {
    console.log(`  domains sample (${Math.min(20, domains.length)} of ${domains.length}): ${domains.slice(0, 20).join(", ")}`);
  }
}

type RuleDiffView = {
  base: { id: string; version: string };
  next: { id: string; version: string };
  diff: {
    cidrs: { added: string[]; removed: string[]; addedCount: number; removedCount: number };
    domains: { added: string[]; removed: string[]; addedCount: number; removedCount: number };
  };
};

async function cmdRulesDiff(args: string[]): Promise<void> {
  const usage = "Usage: rules-diff <base-id> <next-id> [--json]";
  const [baseId, nextId] = positionals(args);
  if (!baseId || !nextId) throw new Error(usage);
  const result = await api<RuleDiffView>(`/api/admin/rules/${baseId}/diff/${nextId}`);
  if (wantsJson(args)) return json(result);
  console.log(`rules diff: ${result.base.version} (${result.base.id}) -> ${result.next.version} (${result.next.id})`);
  console.log(`  cidrs:   +${result.diff.cidrs.addedCount} / -${result.diff.cidrs.removedCount}`);
  for (const c of result.diff.cidrs.added) console.log(`    + ${c}`);
  for (const c of result.diff.cidrs.removed) console.log(`    - ${c}`);
  console.log(`  domains: +${result.diff.domains.addedCount} / -${result.diff.domains.removedCount}`);
  for (const d of result.diff.domains.added) console.log(`    + ${d}`);
  for (const d of result.diff.domains.removed) console.log(`    - ${d}`);
}

async function cmdRulesImport(args: string[]): Promise<void> {
  const usage =
    "Usage: rules-import --version=<name> [--profile=ru_blacklist] [--cidrs=<csv>] [--cidrs-file=<path>] [--domains=<csv>] [--source-url=<url>] [--activate=true|false] [--json]";
  const version = flagOf(args, "version")?.trim();
  if (!version) throw new Error(usage);
  const profile = flagOf(args, "profile") ?? "ru_blacklist";
  if (profile !== "ru_blacklist") {
    throw new Error(`Unknown rule profile "${profile}" (expected ru_blacklist)`);
  }
  const activateRaw = flagOf(args, "activate");
  const activate = activateRaw === undefined ? true : parseBoolFlag("activate", activateRaw);
  const sourceUrl = flagOf(args, "source-url");
  const cidrsFlag = flagOf(args, "cidrs");
  const cidrsFile = flagOf(args, "cidrs-file");
  const domainsFlag = flagOf(args, "domains");

  const cidrs: string[] = [];
  if (cidrsFlag !== undefined) cidrs.push(...csvList(cidrsFlag));
  if (cidrsFile !== undefined) {
    const raw = await readFile(cidrsFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const cleaned = line.split("#")[0]?.trim() ?? "";
      if (cleaned) cidrs.push(cleaned);
    }
  }
  const domains = domainsFlag !== undefined ? csvList(domainsFlag) : [];
  if (cidrs.length + domains.length === 0) {
    throw new Error(`An imported rule version must contain at least one CIDR or domain\n${usage}`);
  }
  const saved = await api<RuleVersionView>(
    `/api/admin/rules/${encodeURIComponent(profile)}/import`,
    {
      method: "POST",
      body: JSON.stringify({
        profile,
        version,
        cidrs,
        domains,
        activate,
        ...(sourceUrl ? { sourceUrl } : {}),
      }),
    },
  );
  if (wantsJson(args)) return json(saved);
  console.log(
    `imported ${saved.profile} version ${saved.version} (${saved.id}): status=${saved.status}, cidrs=${saved.cidrCount}, domains=${saved.domainCount}`,
  );
}

async function cmdVersion(args: string[]): Promise<void> {
  const info = await api<CliVersionInfo>("/api/admin/version");
  if (wantsJson(args)) return json(info);
  console.log(formatVersionLine(info));
}

async function cmdTraffic(args: string[]): Promise<void> {
  const days = Number(flagOf(args, "days")) || 30;
  const data = await api<unknown>(`/api/admin/traffic?days=${days}`);
  json(data);
}

async function cmdPanelUpdate(args: string[]): Promise<void> {
  if (args.includes("--status")) {
    const status = await api<UpdateStatusView>("/api/admin/update");
    // --json stays byte-identical to the previous behaviour; the default is a
    // line an operator can read, including the updater's refusal reason.
    if (wantsJson(args)) return json(status);
    console.log(formatUpdateStatus(status));
    return;
  }
  const result = await api<unknown>("/api/admin/update", { method: "POST" });
  console.log("panel update requested (host updater runs backup → pull → migrate → restart)");
  json(result);
}

/**
 * What the panel currently hands users for each platform, and (with --refresh)
 * a forced re-resolve. The read uses the same route the web dialog uses, so
 * what this prints is exactly what a user sees.
 */
async function cmdClientReleases(args: string[]): Promise<void> {
  const release = args.includes("--refresh")
    ? await api<CliClientRelease>("/api/admin/client-releases/refresh", {
        method: "POST",
      })
    : await api<CliClientRelease>("/api/client-releases");
  if (wantsJson(args)) return json(release);
  console.log(clientReleaseSummary(release));
  console.log("");
  console.log(table(clientReleaseRows(release), CLIENT_RELEASE_COLUMNS));
}

function usage(): void {
  console.log(`amnezia-panel — control-plane admin CLI

Usage: amnezia-panel <command> [args] [--json]

Read:
  overview                 Key metrics
  users [--domain=<d>]     List users (with each user's effective key-limit mode;
                          * marks a mode set on the user rather than inherited).
                          --domain= keeps only the addresses on one email domain
                          ("@company.tld" and "company.tld" are the same filter);
                          a domain nobody is on lists (none), which is the answer
                          to "is anyone still here" before a cf-domains --remove
  keys [--device-type=X]   List keys (with owner, platform + traffic); the flags filter
      [--node=<id>]       to one stored platform, "unspecified" included, and/or to
      [--needs-profile-warning]
      [--stale [--stale-days=N]]
                          one node — the non-destructive way to count what a
                          node-remove would take with it.
                          --needs-profile-warning lists only the keys whose platform
                          ignores route profiles yet carry a split tunnel, and adds
                          the route column.
                          --stale lists only the keys with no handshake for more than
                          N days (default ${STALE_DAYS}) and adds why / stale columns:
                          why=idle means used, last time that long ago; why=never
                          means never used AND itself older than N days. A younger
                          key that has not connected yet is not listed
  stale-keys [--days=N]    Who is holding stale keys and how many each: stale (idle +
             [--all]      never), the keys they hold, the ones too young to count, and
                          how long the oldest has been stale. Only users with at least
                          one by default; --all lists everyone
  nodes [--hosts|--endpoints]  List nodes and their default connection address:
                          "name (ip)" once the panel
                          has resolved a DNS name, "name (unresolved)" when it
                          never could, "—" when the node-agent does not report
                          one. --json also carries publicIpResolvedAt.
                          --hosts instead shows how the PANEL reaches each agent
                          --endpoints lists each public address, name and verdict
                          (apiBaseUrl) classified ip / docker-local / dns
  keys-purge-revoked [<id|email>] [--confirm]
                           Delete revoked keys' rows (all users, or one)
  audit [--limit=N] [--actor=people|system] [--category=keys|users|nodes|policy|rules|access|checks|quota|other]
                           Recent audit events
  quota [--all] [--json]   Key-limit requests (pending by default; --all = every state).
                          The target and "now → requested" cells are read in that
                          user's own key-limit mode: under a global (shared) limit a
                          request that named a server still reads "all servers"
  policy [--json]          Show all panel settings + Cloudflare config
  periods [--json]         Every background period the panel runs on: what is
                          set, the built-in default an unset one falls back to,
                          and the range each accepts. Change one with
                          policy-set --<period>=<value> (=default clears it)
  global-routes [--json]   Admin-wide route additions / exclusions (addresses).
                          A stored payload's leftover site names are listed as INACTIVE.
  rules [--profile=<p>]    Fetched route-rule versions, grouped by profile: which
        [--json]          feeds supply each one, which version is live, whether
                          the profile is pinned, and every version's id
  version [--json]         Panel version + commit + the AWG 3.1 client floor
  traffic [--days=N]       Aggregate traffic series (JSON)
  client-releases [--refresh]  What the panel hands users per platform (Windows,
                          macOS, Android + APK, iOS), which release it resolved and
                          whether it is serving the offline fallback.
                          --refresh forces a re-resolve now (admin) instead of
                          waiting out the 6 h cache.

Users (accept a user id OR email):
  user-create <email> [name] [--admin]   Add a user
  user-role <id|email> <admin|user>      Promote / demote (last admin is protected)
  user-limit <id|email> <n|default> [--node-limits=<uuid>:<n>,…|none] [--allowed-nodes=all|none|uuid,…]
             [--mode=per_node|global|inherit]
                                         Set the key limit (default = clear the override).
                                         --node-limits REPLACES the per-node limits (none = clear);
                                         --allowed-nodes sets node availability (all = every node);
                                         --mode overrides how the number is counted for this user
                                         (global = one total across every server, per-server limits
                                         kept but dormant; inherit = clear the override).
                                         Omitted flags leave that part unchanged.
  user-disable <id|email>                Offboard: disable + revoke their keys
  user-enable <id|email>                 Reinstate a disabled user
  user-notices-reset <id|email>          Show this user the panel's interruptions
      [--notice=install|update]          again: the install step after a new key and
                                         the update poster in front of an existing
                                         one. Both by default. Counted on the user
                                         row, so nothing else resets them
  user-delete <id|email> --confirm       Permanently delete an already-disabled
                                         user with no live key (offboard it first
                                         with user-disable). Irreversible; refused
                                         otherwise. Without --confirm, prints what
                                         it would do and deletes nothing
  user-policy <id|email> [--json]        Show one user's per-user policyOverride fields
  user-policy-set <id|email> --<field>=<value|inherit> …
                                         Merge partial per-user policy overrides without
                                         wiping unrelated overrides; supports all policy-set
                                         booleans (except autoPurgeOffboardedUsers),
                                         allowedProtocols, allowedNodeIds,
                                         allowedEndpointIds, and keyLimitMode
  user-nodes <id|email> <all|none|uuid,…>  Per-user node availability (all=every node; overrides
                                         global). Merges only allowedNodeIds into
                                         policyOverride so other overrides stay intact.
  user-bridge <id|email> <true|false|inherit>
                                         Override whether this user's AWG 3.1 keys inherit a
                                         node's active bridge route (on/off/inherit). Merges
                                         only useBridge into policyOverride so other overrides
                                         stay intact.
  user-routes <id|email> [--bl-cidrs=]  Replace a user's custom routes.
                                         Addresses only — --bl-domains is refused: a site
                                         name in a route rule never reaches the client. For
                                         rules by site name use a full_tunnel key and the
                                         AmneziaVPN app's own site-based split tunnelling
                                         (Settings -> Connection).
  user-create-key <id|email> --node=<uuid> [--endpoint=<uuid>] [--device=] [--protocol=awg3] [--route=full_tunnel]
                  [--bridge=inherit|direct|route] [--bridge-route=<route-uuid>]
                  [${deviceTypeUsage()}]
                  [--name-server=true|false] [--name-label=true|false] [--name-number=true|false]
                  [--preset=<id>] [--mtu=<1280-1420>]
                                         Create a key for a user. --bridge overrides AWG 3.1
                                         bridge routing for this key (inherit=policy, direct,
                                         or route pinned to --bridge-route=<uuid>). --device-type
                                         names the platform (ios covers iPhone and iPad). The
                                         --name-* flags pick which parts the VPN client shows as
                                         the connection name (default: server + label, no number).
                                         --preset and --mtu set this AWG 3.1 key's client settings
  quota-approve <request-id> [note]      Approve a quota request. In per_node mode the limit
                                        lands on the request's own target (one server, or all
                                        servers); in global mode it always raises the shared
                                        total and leaves per-server limits untouched
  quota-reject <request-id> [note]       Reject a quota request

AWG 3.1 client settings:
  config-presets                         List preset ids, labels and descriptions
  ${CONFIG_SHOW_USAGE}
                                         Show stored settings and a key's effective sources.
                                         The user level accepts an id or email
  ${CONFIG_SET_USAGE}
                                         Set only the fields supplied. --settings-file accepts
                                         Custom JSON from a file or stdin and excludes --randomize.
                                         --randomize alone edits an already set profile.
                                         --device selects an address or user rule for a device type
                                         (${DEVICE_TYPE_ORDER.join(", ")}).
                                         --clear removes the selected device rule
  ${CONFIG_PARAMS_USAGE}
                                         Show exported and node-issued parameters.
                                         --endpoint is for node parameters only
  ${CONFIG_PIN_USAGE}
                                         Copy a key's effective profile and MTU to its owner

Nodes:
  node-add --name= --api-url= --api-key-file=<path|->  Register a node (see flags below;
                                          --api-key=<key> still works but lands in ps/history)
  node-update <id> --<field>=<value> …    Edit a node (name, api-url, api-key-file|api-key,
                                          public-name, protocol, max-peers,
                                          enabled=true|false, enabled-protocols,
                                          egress-block-smtp=true|false [port 25, default on],
                                          egress-isolate-private=true|false [default on],
                                          egress-default-ip-id=<uuid|null>)
  node-update <id> --clear-public-ip      Forget the resolved public IP so the
                                          worker looks it up again next tick
  node-update <id> --endpoint-ip=<ipv4> [--endpoint-name=<name>]
  node-update <id> --endpoint-id=<uuid> [--endpoint-name=<name>] [--endpoint-enabled=true|false]
            [--endpoint-reachability=true|false] [--endpoint-bridge-mode=inherit|direct|bridge]
            [--endpoint-protocols=awg3,awg2|inherit]
            [--endpoint-auto-rotate=true|false] [--endpoint-auto-rotate-pool=<uuid,uuid|clear>]
  node-notify-key-update <node> [--exit=<id|ipv4>] [--endpoint=<id>] [--note=<text>] [--clear] [--json]
                                          Trigger or clear a manual "update your key" notice
  node-remove <id>                        Delete a node (refused while it has keys)
  node-remove <id> --with-keys            Delete a node AND every key ever issued
             --confirm=<node name>        on it. Irreversible; the name must match
  node-reconcile <id>                     Queue a node sync; the summary lands in
                                          'audit' once the worker runs it
  node-capacity <id> [--set=<peers>]     Show or change a node's peer capacity.
                       [--confirm]         Recreates only the node-agent, so no
                                           tunnel drops. Needs the host-side
                                           applier installed on that node.
  node-ipv6-stub <id>                     Show or toggle a node's AWG 3.1 IPv6
                 [--enabled=true|false]   active-reject stub (ULA + prohibit
                 [--prefix=<ula/64>]      2000::/3). Live switch; IPv4 stays up.
  node-egress <node> [--json]             Inspect multi-exit mode, daemon health,
                                          host IPs, and configured Exit IPs
  node-host-ips <node> [--unassigned] [--json]
                                          List discovered host IPv4s, NIC, CIDR,
                                          detected gateway/table, and role (both/entry/exit/unassigned)
  node-ip-attach <node> (--ip=<ipv4> | --all-unassigned) --role=<entry|exit|both> [flags]
                                          Attach discovered host IP(s) as Entry and/or Exit IP
                                          (--label=, --entry-name=, --custom-name=, --dns1=, --dns2=,
                                          --allow-as-entry=true|false, --dry-run, --json)
  node-egress-mode <node> <masquerade|routed> [--block-smtp=] [--isolate-private=]
                                          Switch node egress routing mode via worker
  node-egress-adopt <node> [--json]       Adopt observed host egress mode into DB
  node-exit-add <node> --ip=<ipv4> [flags]  Register a new Exit IP on a node
  node-exit-update <node> <ip-id> [flags] Update Exit IP settings or DNS
  node-exit-remove <node> <ip-id> --confirm Remove an Exit IP and clear references
  node-exit-swap <node> <ip-id> --ip=<ipv4> [--interface=] [--gateway=] [--label=]
                                          Replace a burned Exit IP in place (omitting interface/gateway resets overrides for auto-discovery)
  node-exit-verify <node> <ip-id> [flags] Live-verify HTTP egress IP and DNS
  key-reassign-endpoint <key-id> --endpoint-id=<uuid>
                                          Move an AWG 3.1 key to another variant on the same node without re-keying
  node-agent-update <id> [--image=<ref>]  Replace a node's agent with the published
                    [--confirm]           image. Without --confirm it prints what would
                                          be installed and changes nothing. One node at
                                          a time on purpose; there is no fleet variant
  node-agent-log <id>                     Show the node's last agent update and its log

${BRIDGE_USAGE_LINES}
  node-metrics [--json]                   Host metrics per node, with the panel's own warnings
  checks                                  List service checks and what each asserts
  check-results [<id>]                    Per-node verdicts (ok / failed / error)
  check-create --name= --url= <asserts>   Add a check; needs at least one assertion
  check-set <id> [flags] [<asserts>]      Change only the fields you name
  check-delete <id> [--confirm]           Delete a check and every node's result for it
  check-run <id>                          Mark it due on every node (result after the next poll)
  check-reset <id> | check-reset --all    Clear stored results; every node measures again next poll
  node-checks <node>                      What this node runs, and what it last answered
  node-checks <node> --all=on|off         Take one node in or out of checking entirely
  node-checks <node> --enable|--disable=<check>
                                          Turn one check on or off for this node only
  probe                                   External reachability probe: settings and health
  probe-set --label= --api-url= --api-key-file=<path|-> --control-url=
            [--egress-url=] [--interval-sec=3600] [--fail-threshold=2]
            [--stale-after-sec=10800] [--time-zone=UTC] [--enabled=on|off]
            [--probe-direct-when-bridged=on|off] [--stealth=on|off]
                                          Register the probe, or change only the fields you name
                                          (--time-zone: IANA zone for alert and widget times)
  probe-delete [--confirm]                Forget the probe and revoke its service keys
  probe-run                               Ask for a run now (results within a few minutes)
  bridge-tls-gate <bridge-id> <baseline|verify> [<since-UTC>]  Check route traffic around TLS rotation
  bridge-probe <bridge-id> [--on|--off]    Show or change bridge alerts
  probe-results [<node>] [--json]         Node tests and bridge observations (JSON: nodes)
  probe-results --bridges [--json]        Bridge tests and observations only
  probe-history <node> [--limit=50] [--json]
                                          Recent external reachability history for one node
  node-probe <node> [--on|--off]          Whether the probe tests this node
    Assertion flags (repeatable; all must hold):
${assertionUsageLines().join("\n")}
  node-add flags: [--public-name=] [--protocol=awg3] [--max-peers=500]
                  [--enabled-protocols=awg3,awg2] [--disabled]

Write:
  key-purge <id> --confirm  Delete a revoked key from the panel entirely.
                            Refused in any other state.
  stale-keys-revoke <id|email>            Revoke every key of one user that has had no
                    [--days=N]            handshake for more than N days (default
                    [--confirm]           ${STALE_DAYS}). Revokes, never purges: the peer
                                          goes from the node, the row, its traffic
                                          history and the audit trail stay, and the
                                          user can issue a new key. Without --confirm
                                          it prints the exact keys and changes nothing.
                                          Never touches a key used inside the window, a
                                          key too young to have connected yet, or one
                                          in any state but active / disabled
  offboarded-purge [--confirm]            Delete offboarded accounts past their
                                          retention window (disabled, no live keys) --
                                          the deliberate one-off counterpart to
                                          policy-set --autoPurgeOffboardedUsers=true.
                                          Works whether that toggle is on or off.
                                          Without --confirm it lists who is eligible
                                          (email, disabled-since, revoked key count)
                                          and deletes nothing; irreversible with it
  key-revoke <id>                         Revoke a key. Also retries a delete stuck in
                                          "revoking" because a node was unreachable
  key-disable <id> / key-enable <id>      Disable / enable a key
  key-internal-name <id> --name="<text>"  Set the operator-only note on a key; --name=
                                          with nothing after it clears it. Never sent to
                                          a regular user and never in a config; an admin
                                          sees it on their own keys
  key-config <id> [--format=vpn|conf|qr|qr-svg|qr-frames|qr-conf]
             [--out=<path>] [--save]
             [--confirm]                  Download a key's config. --format=qr writes a
                                          PNG (defaults to <id>.png unless --out is given);
                                          --format=qr-frames writes <id>.frame-N.svg, which
                                          only a VPN app's own in-app scanner can read;
                                          --format=qr-conf writes the SVG QR of the plain
                                          WireGuard .conf text, for the AmneziaWG app;
                                          --save writes the file under the panel's own
                                          name, which is the key's connection name — use
                                          it with --format=vpn, the only file shape whose
                                          name survives an import (a .conf always lands
                                          as "Server N"); --confirm is required to read
                                          another user's key
  key-rename <id> --label="<text>"        Rename YOUR OWN key's device label -- there is
                                          no admin path for someone else's, ever. Queues a
                                          re-issue (the key goes back to "provisioning")
                                          only when the new label actually changes the
                                          connection name the client shows; a label that
                                          is not part of that name, or text that composes
                                          to the same name, is a plain update with no
                                          re-issue
  key-rotate <id> [--json]                Queue a wireguard keypair rotation for your key
  key-config-refresh <id> [--status] [--json]
                                          Check eligibility (--status, no refreshToken
                                          printed) or refresh an eligible AWG 3.1 config
  rules-refresh [--profile=ru_blacklist] [--status] [--json]
                                          Trigger a rule feed fetch now, or inspect the
                                          last refresh status (--status)
  rules-show <version-id> [--json]        Inspect one rule version's metadata, validation
                                          report, and CIDR/domain sample
  rules-diff <base-id> <next-id> [--json] Diff CIDRs and domains between two rule versions
  rules-import --version=<name> [--profile=ru_blacklist] [--cidrs=<csv>] [--cidrs-file=<path>]
               [--domains=<csv>] [--source-url=<url>] [--activate=true|false] [--json]
                                          Import a custom rule version (activated by default)
  rules-activate <version-id>             Publish one fetched rule version, including
                                          rolling back to a superseded one. Also PINS
                                          the profile to it: the worker keeps fetching
                                          and keeps recording every new version, but
                                          publishes none until the pin is released, so
                                          the next fetch cannot silently undo this
  rules-follow <profile|version-id>       Release that pin. The active version is left
                                          exactly as it is; the next version the worker
                                          fetches is published again
  rules-notify [profile|version-id] [--note=<text>] [--json]
                                          Mark the profile's active rule version as a
                                          one-time important update for users
  cf-token --token-file=<path|->          Store the Cloudflare API token (encrypted).
                                          cf-token <token> still works but lands in
                                          ps/history
  cf-config --account= --app= --policy=   Set Cloudflare Access IDs
  cf-sync [--status] [--json]             Ask for a Cloudflare Access reconcile now instead of
                                          waiting for the hourly timer (refuses if Cloudflare
                                          isn't configured — see cf-config / cf-token).
                                          --status shows the last run as one line, including a
                                          refused run's reason ("failed: …"); --json = the raw
                                          status object
  cf-domains [--add=<d> | --remove=<d> | --set=<a,b,...>|none]
                                          List, or edit, the domains admitted by the Access
                                          policy (one flag at a time). A bare --set= is refused
                                          (an unset shell variable, not a deliberate wipe) —
                                          use --set=none to clear the list explicitly. Any call
                                          that drops a domain names it, and what dropping it
                                          costs, before the request goes out: nobody with an
                                          active panel account is disabled (the same request
                                          re-emits every one of their address rules), but
                                          everyone on that domain WITHOUT an active account
                                          loses their only route in and is no longer given an
                                          account on first sign-in. Check with
                                          users --domain=<d> first. A rejected domain shows
                                          the API's own reason.
  policy-set --<field>=<value> …          Set any panel setting(s), see below
  global-routes-set --profile=ru_blacklist [--add-cidrs=] [--exclude-cidrs=]
                                          Admin-wide route overrides for a split-tunnel profile.
                                          Each list given REPLACES that list; omitted lists stay.
                                          Exclusions drop feed entries; a user's own custom
                                          routes are applied last and can opt back in.
                                          Addresses only — --add-domains / --exclude-domains
                                          are refused, and a write clears any site names the
                                          stored payload still holds.
  panel-update [--status] [--json]        Trigger the in-panel update, or show its status
                                          as one line (--json = the raw status object)

policy-set fields:
  Booleans (true/false): allowKeyCreation, allowNodeSelection, useBridge,
    allowRouteProfileSelection, allowCustomRoutes, allowConfigRedownload,
    allowQrDownload, allowConfDownload, allowSelfRevoke,
    autoPurgeOffboardedUsers, showPublicKey, showLastUsed, showTraffic,
    showNodeAddress, showNodeStatus, showInstallReminder, showUpdateNotice
    showNodeStatus=false hides the service-check chips from ordinary users
    useBridge=true routes users' AWG 3.1 keys through a node's active bridge
    route by default (off by default; override per user with user-bridge or per
    key with user-create-key --bridge=).
    showNodeAddress=true also shows ordinary users the address of each node
    they may use (off by default; admins always see it on the node card).
    showInstallReminder=false stops the panel telling a regular user, after
    each of their first three keys, to install or update AmneziaVPN. On by
    default; admins never see that dialog either way.
    showUpdateNotice=false stops the poster the panel puts in front of a
    finished key -- the QR, the clipboard, either config file -- on a regular
    user's first two reaches, which asks them to sign that AmneziaVPN is up to
    date. On by default; admins never see it. Per user, the counter behind it
    is user-notices-reset.
    autoPurgeOffboardedUsers=true lets the maintenance sweep hard-delete a
    disabled account (and its revoked keys) once offboardedUserRetentionDays
    has passed. Off by default — deleting an account is irreversible, so an
    upgraded panel keeps NOT doing this until an admin turns it on. See
    offboarded-purge for a deliberate one-off deletion of the whole eligible
    set regardless of this setting, or user-delete for one account at a
    time — which, unlike both of those, does not wait out
    offboardedUserRetentionDays at all.
  defaultKeyLimit=<int 0..1000>
    Per server in per_node mode, the shared total in global mode — the number
    does not move, its meaning does.
  keyLimitMode=per_node|global            Panel-wide default for how every key
    limit is counted; a user can be moved off it with user-limit --mode=
  dailyRetentionDays=<int 1..36500 | null>
  allowedProtocols=awg3[,awg2]            allowedNodeIds=<uuid,…|null>
  allowedEndpointIds=<uuid,…|null>        (per-IP availability; null = all)
  nodeOrder=<uuid,…|none>                 (the order users see; the rest follow)
  recommendedNodeIds=<uuid,…|none>        (badge only; must be the top of nodeOrder)
  endpointOrder=<uuid,…|none>             (per-IP server order; the rest follow)
  recommendedEndpointIds=<uuid,…|none>    (per-IP badge; must be top of endpointOrder)
  cfAccessAccountId / cfAccessAppId / cfAccessPolicyId=<id|null>
  cfApiToken=<token>   (write-only, encrypted)
  video-desktop / video-android / video-ios=<url|none>
    Walkthrough video shown in the panel's connection guide, per audience.
    A Google Drive share link (the file must be readable by anyone with the
    link) is embedded as a Drive preview; any other http(s) URL is played as a
    direct video file. Merges with the ones already set, so naming one audience
    does not clear the other two. These URLs are deployment settings and belong
    on your panel, never in the repository.
  Polling periods (whole numbers; "default" gives one back to the worker):
    telemetryPollSec=<30..86400>          the server-status poll of every node
    nodeMetricsSampleSec=<30..86400>      host-metrics history row cadence
                                          (never below telemetryPollSec — only
                                          a poll can write a sample)
    nodeMetricsRetentionDays=<1..3650>    how long that history is kept
    peerSampleSec=<60..86400>             floor for an UNCHANGED peer's row
                                          (never below telemetryPollSec, for
                                          the same reason)
    maintenanceIntervalSec=<3600..604800> roll-ups + pruning
    agentReleaseRefreshSec=<300..604800>  re-resolve the node-agent release
    ruleFetchIntervalSec=<900..604800>    route-rule feed download
    accessReconcileSec=<300..604800>      Cloudflare Access reconcile timer
    offboardedUserRetentionDays=<1..3650> how long a disabled account is kept
                                          before it is purged (never a NULL
                                          disabled_at, regardless of window)
    completedJobRetentionDays=<1..3650>   how long a completed job_outbox row
                                          is kept (never a failed/pending/
                                          processing row, and never the
                                          rules.refresh / access.sync rows)
    Run "periods" to see what is set and what an unset one falls back to. A
    change needs no restart and is not instant: the loop finishes the wait it
    had already started, so a new period applies from the next cycle — up to
    one OLD period away.
  e.g.  amnezia-panel policy-set --allowQrDownload=false --defaultKeyLimit=10
        amnezia-panel policy-set --video-ios=https://example.com/ios.mp4
        amnezia-panel policy-set --telemetryPollSec=120 --nodeMetricsSampleSec=600
        amnezia-panel policy-set --ruleFetchIntervalSec=default

Env (auth, in priority order):
  CONTROL_API_URL          default http://127.0.0.1:3001
  PANEL_IDENTITY_SECRET    co-located admin: mint an x-panel-identity token
  CLI_ADMIN_EMAIL          identity to act as (default: first BOOTSTRAP_ADMIN_EMAILS)
  BOOTSTRAP_ADMIN_EMAILS   fallback identity source for the above
  CF_ACCESS_CLIENT_ID
  CF_ACCESS_CLIENT_SECRET  auth through Cloudflare Access (service token)
  PANEL_ADMIN_EMAIL        dev auth (x-dev-user-email; dev API only)
`);
}


type AdminServiceCheck = {
  id: string;
  name: string;
  probe: { kind: string; url?: string; method?: string };
  assertions: Array<Record<string, unknown>>;
  intervalSec: number;
  enabled: boolean;
  results?: Array<{
    nodeId: string;
    nodeName: string;
    status: string;
    httpStatus: number | null;
    latencyMs: number | null;
    detail: string | null;
    finalUrl: string | null;
    checkedAt: string;
    failingSince: string | null;
  }>;
  egressResults?: Array<{
    checkId: string;
    egressIpId: string;
    egressIpv4: string;
    egressLabel: string | null;
    nodeId: string;
    nodeName: string;
    status: string;
    httpStatus: number | null;
    latencyMs: number | null;
    detail: string | null;
    finalUrl: string | null;
    checkedAt: string;
    failingSince: string | null;
  }>;
};

async function findServiceCheck(id: string): Promise<AdminServiceCheck> {
  const checks = await api<AdminServiceCheck[]>("/api/admin/service-checks");
  const check = checks.find((row) => row.id === id || row.name === id);
  if (!check) throw new Error(`No service check with id or name ${id}`);
  return check;
}

async function cmdChecks(args: string[]): Promise<void> {
  const checks = await api<AdminServiceCheck[]>("/api/admin/service-checks");
  if (wantsJson(args)) return json(checks);
  if (checks.length === 0) {
    console.log("No service checks are defined.");
    return;
  }
  console.log(
    table(
      checks.map((check) => ({
        id: check.id,
        name: check.name,
        target: check.probe?.url ?? check.probe?.kind ?? "—",
        every: `${Math.round(check.intervalSec / 60)}m`,
        enabled: check.enabled ? "yes" : "no",
        asserts: describeAssertions(check.assertions ?? []),
      })),
      ["id", "name", "target", "every", "enabled", "asserts"],
    ),
  );
}

async function cmdCheckResults(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  const checks = await api<AdminServiceCheck[]>("/api/admin/service-checks");
  const selected = id
    ? checks.filter((check) => check.id === id || check.name === id)
    : checks;
  if (id && selected.length === 0) {
    throw new Error(`No service check with id or name ${id}`);
  }
  if (wantsJson(args)) {
    return json(
      selected.map((check) => ({
        name: check.name,
        results: check.results ?? [],
        ...(check.egressResults?.length ? { egressResults: check.egressResults } : {}),
      })),
    );
  }
  const rows = selected.flatMap((check) => [
    ...(check.results ?? []).map((result) => ({
      check: check.name,
      node: result.nodeName,
      // The three statuses stay distinct here for the same reason they do in
      // the UI: `error` means the node could not look, so nothing is known
      // about the service.
      result: resultLabel(result),
      when: result.checkedAt,
      "failing since": result.failingSince ?? "—",
      "final url": result.finalUrl ?? "—",
    })),
    ...(check.egressResults ?? []).map((result) => ({
      check: check.name,
      node: `${result.nodeName} [${result.egressLabel ? `${result.egressLabel} ` : ""}${result.egressIpv4}]`,
      result: resultLabel(result),
      when: result.checkedAt,
      "failing since": result.failingSince ?? "—",
      "final url": result.finalUrl ?? "—",
    })),
  ]);
  if (rows.length === 0) {
    console.log("No results yet. Run `check-run <id>` and wait for a poll.");
    return;
  }
  console.log(
    table(rows, ["check", "node", "result", "when", "failing since", "final url"]),
  );
}

async function cmdCheckCreate(args: string[]): Promise<void> {
  const name = flagOf(args, "name");
  if (!name) throw new Error("Usage: check-create --name=<name> --url=<url> <assertion flags>");
  const probe = parseProbe(
    flagOf(args, "url"),
    flagOf(args, "method"),
    flagOf(args, "timeout-ms"),
  );
  const assertions = parseAssertions(args);
  if (assertions.length === 0) {
    throw new Error(
      "A check needs at least one assertion, or it is always green. Try --status-in=200.",
    );
  }
  const interval = flagOf(args, "interval-sec");
  const created = await api<AdminServiceCheck>("/api/admin/service-checks", {
    method: "POST",
    body: JSON.stringify({
      name,
      probe,
      assertions,
      ...(interval === undefined ? {} : { intervalSec: Number(interval) }),
    }),
  });
  console.log(`check ${created.name} created (${created.id})`);
}

async function cmdCheckSet(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: check-set <id> [--name=] [--url=] [--interval-sec=] [--enabled=true|false] <assertion flags>");
  const check = await findServiceCheck(id);
  const url = flagOf(args, "url");
  const assertions = parseAssertions(args);
  const enabled = flagOf(args, "enabled");
  const interval = flagOf(args, "interval-sec");
  const name = flagOf(args, "name");
  // Only what was named. The API refuses an empty patch, and sending the whole
  // check back would silently overwrite fields this invocation never mentioned.
  const patch = {
    ...(name === undefined ? {} : { name }),
    ...(url === undefined
      ? {}
      : {
          probe: parseProbe(url, flagOf(args, "method"), flagOf(args, "timeout-ms")),
        }),
    ...(assertions.length === 0 ? {} : { assertions }),
    ...(interval === undefined ? {} : { intervalSec: Number(interval) }),
    ...(enabled === undefined ? {} : { enabled: enabled !== "false" }),
  };
  if (Object.keys(patch).length === 0) {
    throw new Error("Nothing to change. Give at least one of --name, --url, --interval-sec, --enabled or an assertion flag.");
  }
  await api(`/api/admin/service-checks/${check.id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  console.log(`check ${check.name}: ${Object.keys(patch).join(", ")} updated`);
}

async function cmdCheckDelete(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: check-delete <id> [--confirm]");
  const check = await findServiceCheck(id);
  if (!args.includes("--confirm")) {
    console.log(`check ${check.name} (${check.id})`);
    console.log("  every node's result for it is deleted with it.");
    console.log("Re-run with --confirm to delete it.");
    return;
  }
  await api(`/api/admin/service-checks/${check.id}`, { method: "DELETE" });
  console.log(`check ${check.name} deleted`);
}

async function cmdCheckRun(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: check-run <id>");
  const check = await findServiceCheck(id);
  await api(`/api/admin/service-checks/${check.id}/run`, { method: "POST" });
  // Deliberately not "done": this marks the check due. The reading appears
  // after the next telemetry poll, and saying otherwise would have an operator
  // reading a stale row and concluding the check is broken.
  console.log(
    `check ${check.name}: marked due on every node; results appear after the next poll`,
  );
}


async function cmdNodeMetrics(args: string[]): Promise<void> {
  const nodes = await api<AdminNode[]>("/api/admin/nodes");
  if (wantsJson(args)) {
    return json(
      nodes.map((node) => ({
        id: node.id,
        name: node.name,
        metrics: node.metrics ?? null,
        endpoint: node.endpoint ?? null,
      })),
    );
  }
  if (nodes.length === 0) {
    console.log("No nodes are registered.");
    return;
  }
  console.log(
    table(
      nodes.map((node) => {
        const metrics = node.metrics;
        return {
          node: node.name,
          // A dash, never a zero. A zero here reads as a measurement, and "this
          // agent does not report swap" is not "this host has no swap".
          ram: metricPair(metrics?.memAvailableBytes, metrics?.memTotalBytes),
          swap: metricPair(metrics?.swapUsedBytes, metrics?.swapTotalBytes),
          disk:
            metrics?.diskUsedPercent === null || metrics?.diskUsedPercent === undefined
              ? "—"
              : `${metrics.diskUsedPercent}%`,
          cpu: cpuCell(metrics),
          pids: `${metrics?.agentPidsCurrent ?? "—"}/${metrics?.agentPidsMax ?? "—"}`,
          awg3: awgCell(metrics?.awg3Up, metrics?.awg3Peers),
          // Reported only where AWG 2.0 is actually enabled - a dash means the
          // node does not serve it, not that the reading failed. It is in the
          // table rather than only in --json because hiding a protocol the panel
          // deliberately reports would undo that decision for anyone without a
          // browser.
          awg2: awgCell(metrics?.awg2Up, metrics?.awg2Peers),
          agent: metrics?.agentLatencyMs === null || metrics?.agentLatencyMs === undefined
            ? "—"
            : `${metrics.agentLatencyMs}ms`,
          handshake: handshakeCell(node.endpoint?.lastHandshakeAt ?? null),
        };
      }),
      ["node", "ram", "swap", "disk", "cpu", "pids", "awg3", "awg2", "agent", "handshake"],
    ),
  );
  const warnings = nodes.flatMap((node) => metricWarnings(node.name, node.metrics));
  if (warnings.length > 0) {
    // The same three numbers the admin card paints red. An operator over SSH
    // got the raw figures and no idea which one the panel considers a problem.
    console.log("");
    for (const warning of warnings) console.log(warning);
  }
}


async function cmdCheckReset(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id && !args.includes("--all")) {
    throw new Error("Usage: check-reset <id> | check-reset --all");
  }
  if (id) {
    const check = await findServiceCheck(id);
    const result = await api<{ cleared: number }>(
      `/api/admin/service-checks/${check.id}/results`,
      { method: "DELETE" },
    );
    console.log(`check ${check.name}: ${result.cleared} result(s) cleared`);
  } else {
    const result = await api<{ cleared: number }>(
      "/api/admin/service-checks/results",
      { method: "DELETE" },
    );
    console.log(`${result.cleared} result(s) cleared across every check`);
  }
  // Not "deleted": the stored result IS the schedule, so a cleared check is due
  // again and measures itself afresh. Saying "deleted" would read as data loss.
  console.log("Every node measures the check again on its next poll.");
}

async function loadReachability(): Promise<AdminReachabilityView> {
  return api<AdminReachabilityView>("/api/admin/reachability");
}

async function cmdProbe(args: string[]): Promise<void> {
  const view = await loadReachability();
  if (wantsJson(args)) return json(view.probe);
  if (!view.probe) {
    console.log(
      "No reachability probe is registered. Register one with probe-set (see docs/REACHABILITY-PROBE.md).",
    );
    return;
  }
  for (const line of probeSummaryLines(view.probe)) console.log(line);
}

async function cmdProbeSet(args: string[]): Promise<void> {
  const view = await loadReachability();
  const body = buildProbeUpsert(
    {
      label: flagOf(args, "label"),
      apiUrl: flagOf(args, "api-url"),
      apiKey: resolveApiKey(args),
      controlUrl: flagOf(args, "control-url"),
      egressUrl: flagOf(args, "egress-url"),
      intervalSec: flagOf(args, "interval-sec"),
      failThreshold: flagOf(args, "fail-threshold"),
      staleAfterSec: flagOf(args, "stale-after-sec"),
      timeZone: flagOf(args, "time-zone"),
      enabled: flagOf(args, "enabled"),
      probeDirectWhenBridged: flagOf(args, "probe-direct-when-bridged"),
      stealthMode: flagOf(args, "stealth"),
    },
    view.probe,
  );
  await api("/api/admin/reachability/probe", {
    method: "PUT",
    body: JSON.stringify(body),
  });
  console.log(
    view.probe
      ? "probe updated"
      : "probe registered; service keys are created on the next worker tick, the first run follows",
  );
}

async function cmdProbeDelete(args: string[]): Promise<void> {
  if (!args.includes("--confirm")) {
    console.log("This forgets the probe, stops every reachability check and revokes its keys.");
    console.log("Re-run with --confirm to delete it.");
    return;
  }
  await api("/api/admin/reachability/probe", { method: "DELETE" });
  console.log("probe deleted");
}

async function cmdProbeRun(): Promise<void> {
  await api("/api/admin/reachability/run", { method: "POST" });
  // Not "done": the worker starts the run on its next tick and the probe needs
  // a few seconds per node.
  console.log("run requested; results appear within a few minutes (probe-results)");
}

async function cmdProbeResults(args: string[]): Promise<void> {
  const [nodeFilter] = positionals(args);
  const bridgesOnly = args.includes("--bridges");
  if (nodeFilter && bridgesOnly) throw new Error("A node filter cannot be combined with --bridges");
  const view = await loadReachability();
  const nodes = nodeFilter
    ? view.nodes.filter((node) => node.nodeId === nodeFilter || node.nodeName === nodeFilter)
    : view.nodes;
  const bridges = view.bridges ?? [];
  if (nodeFilter && nodes.length === 0) {
    throw new Error(`No node with id or name ${nodeFilter}`);
  }
  if (wantsJson(args)) return json(bridgesOnly ? bridges : nodes);
  if (!bridgesOnly) {
    if (!view.probe) console.log("No reachability probe is registered.");
    console.log(table(reachabilityRows(view, nodeFilter), REACHABILITY_COLUMNS));
    for (const node of nodes) {
      for (const line of endpointReachabilityLines(node)) console.log(line);
      if (!node.directStatus) continue;
      const when = node.directCheckedAt ? ` at ${node.directCheckedAt}` : "";
      const detail = node.directDetail ? ` (${node.directDetail})` : "";
      console.log(`${node.nodeName} direct path: ${reachabilityLabel(node.directStatus)}${when}${detail}`);
    }
  }
  if (!nodeFilter) {
    if (bridgesOnly && bridges.length === 0) console.log("No bridge reachability data is available.");
    for (const bridge of bridges) for (const line of bridgeReachabilityLines(bridge)) console.log(line);
  }
}

async function cmdProbeHistory(args: string[]): Promise<void> {
  const usage = "Usage: probe-history <node-id|name> [--limit=50] [--json]";
  const nodeRef = positionals(args)[0];
  if (!nodeRef) throw new Error(usage);
  const limitRaw = flagOf(args, "limit");
  let limit = 50;
  if (limitRaw !== undefined) {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      throw new Error(`--limit must be an integer 1..200, got "${limitRaw}"`);
    }
    limit = parsed;
  }
  const node = await findAdminNode(nodeRef);
  const rows = await api<Array<{ runId: string; status: string; detail: string | null; checkedAt: string }>>(
    `/api/admin/reachability/history?nodeId=${encodeURIComponent(node.id)}&limit=${limit}`,
  );
  if (wantsJson(args)) return json(rows);
  if (rows.length === 0) {
    console.log(`node ${node.name}: no reachability history recorded`);
    return;
  }
  console.log(
    table(
      rows.map((entry) => ({
        checkedAt: entry.checkedAt,
        status: reachabilityLabel(entry.status),
        detail: entry.detail ?? "—",
        runId: entry.runId,
      })),
      ["checkedAt", "status", "detail", "runId"],
    ),
  );
}

async function cmdBridgeProbe(args: string[]): Promise<void> {
  const [id, extra] = positionals(args);
  if (!id || extra || args.some((arg) => arg.startsWith("--") && arg !== "--on" && arg !== "--off")) {
    throw new Error("Usage: bridge-probe <bridge-id> [--on|--off]");
  }
  if (!UUID_RE.test(id)) throw new Error("Bridge id must be a UUID");
  const on = args.includes("--on");
  const off = args.includes("--off");
  if (on && off) throw new Error("Use either --on or --off");
  if (!on && !off) {
    const view = await loadReachability();
    const bridge = (view.bridges ?? []).find((item) => item.bridgeId === id);
    if (!bridge) throw new Error(`No bridge with id ${id}`);
    console.log(`bridge ${bridge.bridgeName}: reachability alerts ${bridge.reachabilityEnabled ? "on" : "off"}`);
    return;
  }
  await api(`/api/admin/vpn-bridges/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ reachabilityEnabled: on }),
  });
  console.log(`bridge ${id}: reachability alerts ${on ? "on" : "off"}`);
}

async function cmdNodeProbe(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) throw new Error("Usage: node-probe <node> [--on|--off]");
  const node = await findAdminNode(id);
  const on = args.includes("--on");
  const off = args.includes("--off");
  if (on && off) throw new Error("Use either --on or --off");
  if (!on && !off) {
    const view = await loadReachability();
    const row = view.nodes.find((n) => n.nodeId === node.id);
    console.log(
      `node ${node.name}: reachability probe ${row?.reachabilityEnabled === false ? "OFF" : "on"}, ` +
        `last verdict ${reachabilityLabel(row?.status)}`,
    );
    return;
  }
  await api(`/api/admin/nodes/${node.id}`, {
    method: "PATCH",
    body: JSON.stringify({ reachabilityEnabled: on }),
  });
  console.log(`node ${node.name}: reachability probe ${on ? "on" : "off"}`);
}

async function cmdNodeChecks(args: string[]): Promise<void> {
  const id = args.find((arg) => !arg.startsWith("--"));
  if (!id) {
    throw new Error(
      "Usage: node-checks <node> [--all=on|off] [--enable=<check>] [--disable=<check>]",
    );
  }
  const node = await findAdminNode(id);
  const all = flagOf(args, "all");
  const enable = flagOf(args, "enable");
  const disable = flagOf(args, "disable");

  if (all === undefined && enable === undefined && disable === undefined) {
    // Report, not a no-op error: "what does this node run" is the question an
    // operator asks first, and it needs no flags.
    const checks = await api<AdminServiceCheck[]>("/api/admin/service-checks");
    const disabled = new Set(node.disabledCheckIds ?? []);
    console.log(
      `node ${node.name}: service checks ${node.checksEnabled === false ? "OFF" : "on"}`,
    );
    console.log(
      table(
        checks.map((check) => ({
          check: check.name,
          runs:
            node.checksEnabled === false
              ? "no (node off)"
              : disabled.has(check.id)
                ? "no"
                : "yes",
          result:
            check.results?.find((row) => row.nodeId === node.id)?.status ?? "—",
        })),
        ["check", "runs", "result"],
      ),
    );
    return;
  }

  const patch: { checksEnabled?: boolean; disabledCheckIds?: string[] } = {};
  if (all !== undefined) patch.checksEnabled = all !== "off" && all !== "false";
  if (enable !== undefined || disable !== undefined) {
    const check = await findServiceCheck((enable ?? disable) as string);
    const current = new Set(node.disabledCheckIds ?? []);
    if (enable !== undefined) current.delete(check.id);
    else current.add(check.id);
    patch.disabledCheckIds = [...current];
  }
  await api(`/api/admin/nodes/${node.id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  console.log(`node ${node.name}: ${Object.keys(patch).join(", ")} updated`);
}

/**
 * Parse a command line and run it. Exported so tests can drive the CLI
 * end-to-end (stubbing `fetch`) without spawning a subprocess; the bottom of
 * this file only calls it when the file is executed directly, so importing
 * main.ts for a test never runs a command against `process.argv`.
 */
export async function dispatch(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  const bridgeCommand = command ? BRIDGE_COMMANDS.get(command) : undefined;
  if (bridgeCommand) return bridgeCommand(api, args, apiRaw);
  switch (command) {
    case "overview":
      return cmdOverview(args);
    case "users":
      return cmdUsers(args);
    case "keys":
      return cmdKeys(args);
    case "stale-keys":
      return cmdStaleKeys(args);
    case "stale-keys-revoke":
      return cmdStaleKeysRevoke(args);
    case "offboarded-purge":
      return cmdOffboardedPurge(args);
    case "nodes":
      return cmdNodes(args);
    case "keys-purge-revoked":
      return cmdKeysPurgeRevoked(args);
    case "user-notices-reset":
      return cmdUserNoticesReset(args);
    case "audit":
      return cmdAudit(args);
    case "version":
      return cmdVersion(args);
    case "traffic":
      return cmdTraffic(args);
    case "panel-update":
      return cmdPanelUpdate(args);
    case "client-releases":
      return cmdClientReleases(args);
    case "user-create":
      return cmdUserCreate(args);
    case "user-role":
      return cmdUserRole(args);
    case "user-limit":
      return cmdUserLimit(args);
    case "user-disable":
      return cmdUserDisable(args);
    case "user-enable":
      return cmdUserEnable(args);
    case "user-delete":
      return cmdUserDelete(args);
    case "user-policy":
      return cmdUserPolicy(args);
    case "user-policy-set":
      return cmdUserPolicySet(args);
    case "user-nodes":
      return cmdUserNodes(args);
    case "user-bridge":
      return cmdUserBridge(args);
    case "user-routes":
      return cmdUserRoutes(args);
    case "user-create-key":
      return cmdUserCreateKey(args);
    case "config-presets":
      return cmdConfigPresets(args);
    case "config-show":
      return cmdConfigShow(args);
    case "config-set":
      return cmdConfigSet(args);
    case "config-params":
      return cmdConfigParams(args);
    case "config-pin":
      return cmdConfigPin(args);
    case "quota":
    case "quota-requests":
      return cmdQuota(args);
    case "quota-approve":
      return cmdQuotaReview("approve", args);
    case "quota-reject":
      return cmdQuotaReview("reject", args);
    case "node-add":
    case "node-register":
      return cmdNodeAdd(args);
    case "node-update":
      return cmdNodeUpdate(args);
    case "node-remove":
    case "node-delete":
      return cmdNodeRemove(args);
    case "node-reconcile":
      return cmdNodeReconcile(args);
    case "node-capacity":
      return cmdNodeCapacity(args);
    case "node-ipv6-stub":
      return cmdNodeIpv6Stub(args);
    case "node-egress":
      return cmdNodeEgress(args);
    case "node-host-ips":
      return cmdNodeHostIps(args);
    case "node-ip-attach":
      return cmdNodeIpAttach(args);
    case "node-egress-mode":
      return cmdNodeEgressMode(args);
    case "node-egress-adopt":
      return cmdNodeEgressAdopt(args);
    case "node-exit-add":
      return cmdNodeExitAdd(args);
    case "node-exit-update":
      return cmdNodeExitUpdate(args);
    case "node-exit-remove":
      return cmdNodeExitRemove(args);
    case "node-exit-swap":
      return cmdNodeExitSwap(args);
    case "node-exit-verify":
      return cmdNodeExitVerify(args);
    case "node-notify-key-update":
      return cmdNodeNotifyKeyUpdate(args);
    case "key-reassign-endpoint":
      return cmdKeyReassignEndpoint(args);
    case "node-agent-update":
      return cmdNodeAgentUpdate(args);
    case "node-agent-log":
      return cmdNodeAgentLog(args);
    case "key-purge":
      return cmdKeyPurge(args);
    case "key-revoke":
      return cmdAction("keys", "revoke", args);
    case "key-disable":
      return cmdAction("keys", "disable", args);
    case "key-enable":
      return cmdAction("keys", "enable", args);
    case "key-internal-name":
      return cmdKeyInternalName(args);
    case "key-config":
      return cmdKeyConfig(args);
    case "key-rename":
      return cmdKeyRename(args);
    case "key-rotate":
      return cmdKeyRotate(args);
    case "key-config-refresh":
      return cmdKeyConfigRefresh(args);
    case "cf-token":
      return cmdCfToken(args);
    case "cf-config":
      return cmdCfConfig(args);
    case "cf-sync":
      return cmdCfSync(args);
    case "cf-domains":
      return cmdCfDomains(args);
    case "policy":
      return cmdPolicy(args);
    case "periods":
      return cmdPeriods(args);
    case "policy-set":
      return cmdPolicySet(args);
    case "global-routes":
      return cmdGlobalRoutes(args);
    case "node-metrics":
      return cmdNodeMetrics(args);
    case "checks":
      return cmdChecks(args);
    case "check-results":
      return cmdCheckResults(args);
    case "check-create":
      return cmdCheckCreate(args);
    case "check-set":
      return cmdCheckSet(args);
    case "check-delete":
      return cmdCheckDelete(args);
    case "check-run":
      return cmdCheckRun(args);
    case "check-reset":
      return cmdCheckReset(args);
    case "node-checks":
      return cmdNodeChecks(args);
    case "probe":
      return cmdProbe(args);
    case "probe-set":
      return cmdProbeSet(args);
    case "probe-delete":
      return cmdProbeDelete(args);
    case "probe-run":
      return cmdProbeRun();
    case "bridge-tls-gate":
      return runBridgeTlsGate(args, { api });
    case "probe-results":
      return cmdProbeResults(args);
    case "probe-history":
      return cmdProbeHistory(args);
    case "bridge-probe":
      return cmdBridgeProbe(args);
    case "node-probe":
      return cmdNodeProbe(args);
    case "rules":
      return cmdRules(args);
    case "rules-refresh":
      return cmdRulesRefresh(args);
    case "rules-show":
      return cmdRulesShow(args);
    case "rules-diff":
      return cmdRulesDiff(args);
    case "rules-import":
      return cmdRulesImport(args);
    case "rules-activate":
      return cmdRulesActivate(args);
    case "rules-follow":
      return cmdRulesFollow(args);
    case "rules-notify":
      return cmdRulesNotify(args);
    case "global-routes-set":
      return cmdGlobalRoutesSet(args);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      usage();
      return;
    default:
      console.error(`Unknown command: ${command}\n`);
      usage();
      process.exitCode = 1;
  }
}

/**
 * Only run as a CLI when this file is the entry point — importing it (e.g.
 * from main.test.ts) must never dispatch a command against process.argv.
 *
 * Both sides are resolved to a real path before comparing: Node leaves
 * `process.argv[1]` as the path the shell invoked (no symlink resolution),
 * while the ESM loader always realpaths the module it turns into
 * `import.meta.url`. Comparing the raw values is fine for a direct `node
 * dist/main.js` invocation, but is false whenever `dist/main.js` is reached
 * through a symlink — exactly what `apps/cli/package.json`'s `bin` produces
 * under `npm link` or a `.bin` shim — which would make the CLI exit 0 having
 * dispatched nothing. `realpathSync` throws if the path does not exist at
 * all, which a real invocation of this file never hits.
 */
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  dispatch(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
