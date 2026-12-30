import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type {
  AwgDeviceRules,
  AwgGeneratorSettings,
  BridgeAgentUpdateState,
  BridgeManagementStatus,
  BridgeMetrics,
  BridgePanelDoorMode,
  BridgeRouteState,
  BridgeRouteTelemetry,
  BridgeRouteTransport,
  BridgeVerificationMethod,
  BridgeVerificationResult,
  CheckAssertion,
  CheckProbe,
  CustomRoutes,
  EndpointBridgeMode,
  GlobalRoutes,
  HostNetworkReport,
  InstallGuideVideos,
  KeyBridgeMode,
  NodeAgentUpdateState,
  NodeCapacityState,
  NodeEgressDaemonState,
  NodeEgressIpHostState,
  NodeEgressMode,
  NodeEgressModeState,
  NodeIpv6RejectStubState,
  NodeKeyLimits,
  PortalPolicyOverride,
  ProtocolKind,
  WytunnelTransportConfig,
} from "@amnezia/contracts";

export const roleEnum = pgEnum("role", ["user", "admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "disabled"]);
export const protocolKindEnum = pgEnum("protocol_kind", ["awg2", "awg3"]);
export const keyStateEnum = pgEnum("key_state", [
  "provisioning",
  "active",
  "disabled",
  "revoking",
  "revoked",
  "failed",
]);
export const routeProfileEnum = pgEnum("route_profile", [
  "full_tunnel",
  "ru_blacklist",
]);
// Mirrors `deviceTypeSchema` in @amnezia/contracts, value for value and in the
// same order; `schema.test.ts` fails if the two drift. Written out as a literal
// rather than imported because drizzle-kit reads this file directly and must
// not depend on the contracts package being built.
export const deviceTypeEnum = pgEnum("device_type", [
  "android",
  "ios",
  "macos",
  "windows",
  "linux",
  "other",
  "unspecified",
]);
export const quotaRequestStatusEnum = pgEnum("quota_request_status", [
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);
export const keyLimitModeEnum = pgEnum("key_limit_mode", ["per_node", "global"]);
export const ruleVersionStatusEnum = pgEnum("rule_version_status", [
  "active",
  "superseded",
  "quarantined",
]);
export const rollupPeriodEnum = pgEnum("rollup_period", ["hour", "day"]);
export const outboxStatusEnum = pgEnum("outbox_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: varchar("email", { length: 320 }).notNull(),
    displayName: varchar("display_name", { length: 160 }),
    role: roleEnum("role").default("user").notNull(),
    status: userStatusEnum("status").default("active").notNull(),
    keyLimitOverride: integer("key_limit_override"),
    // Per-node key limits for this user: { nodeId: limit }. Null (or a missing
    // node) falls back to `keyLimitOverride` and then to the global default.
    nodeKeyLimits: jsonb("node_key_limits").$type<NodeKeyLimits>(),
    policyOverride: jsonb("policy_override").$type<PortalPolicyOverride>(),
    // Admin-only AWG 3.1 client settings for every key of this user; null inherits.
    awgGenerator: jsonb("awg_generator").$type<AwgGeneratorSettings>(),
    awgMtu: integer("awg_mtu"),
    // The user's own profile/MTU per device type of their keys; null = none.
    awgDeviceRules: jsonb("awg_device_rules").$type<AwgDeviceRules>(),
    // Per-user extra routes layered on a split-tunnel profile's base feed at
    // export time (null = none). Keyed by profile: { ru_blacklist }.
    customRoutes: jsonb("custom_routes").$type<CustomRoutes>(),
    // How many times this user has answered each of the panel's two
    // interruptions: the install step after a new key, and the update notice in
    // front of an existing one. Monotonic counters, never derived and never
    // reset by anything but an administrator (`users/reset-notices`).
    //
    // They exist because the install step used to be read off
    // `vpn_keys.key_number`, which is max+1 per owner and therefore FALLS when
    // an admin purges that owner's rows — so a routine cleanup re-issued a
    // first-key warning to someone on their fortieth. A count of what the
    // person was actually shown cannot be undone by tidying up around them.
    installNoticeAcks: integer("install_notice_acks").default(0).notNull(),
    updateNoticeAcks: integer("update_notice_acks").default(0).notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    // Why the account is disabled, e.g. "admin_offboard" or "access_removed"
    // (Cloudflare Access membership revoked). Null while the account is active.
    deactivationReason: varchar("deactivation_reason", { length: 64 }),
    // A machine account, not a person: it owns the reachability probe's keys
    // and is kept out of every user-facing list, count and sync.
    serviceAccount: boolean("service_account").default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    check("users_email_lowercase", sql`${table.email} = lower(${table.email})`),
    check("users_awg_mtu_range", sql`${table.awgMtu} between 1280 and 1420`),
    check(
      "users_key_limit_override_positive",
      sql`${table.keyLimitOverride} is null or ${table.keyLimitOverride} >= 0`,
    ),
  ],
);

export const identities = pgTable(
  "identities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 80 }).notNull(),
    subject: varchar("subject", { length: 512 }).notNull(),
    emailAtLogin: varchar("email_at_login", { length: 320 }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("identities_provider_subject_unique").on(
      table.provider,
      table.subject,
    ),
    index("identities_user_idx").on(table.userId),
  ],
);

export const nodes = pgTable(
  "nodes",
  {
    awgGenerator: jsonb("awg_generator").$type<AwgGeneratorSettings>(),
    // Client MTU apart from the profile; null inherits.
    awgMtu: integer("awg_mtu"),
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    // Name users see for this server (falls back to `name` when empty). The
    // internal `name` stays admin-only.
    publicName: varchar("public_name", { length: 120 }),
    apiBaseUrl: text("api_base_url").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    protocol: protocolKindEnum("protocol").default("awg2").notNull(),
    // Subset of the node's supported protocols offered to users; null = all.
    enabledProtocols: jsonb("enabled_protocols").$type<ProtocolKind[]>(),
    maxPeers: integer("max_peers").default(500).notNull(),
    // Service checks on THIS node. `checksEnabled` false takes the node out of
    // checking entirely; `disabledCheckIds` names the ones it skips. Default is
    // on with nothing skipped, so an existing node keeps behaving as it did.
    checksEnabled: boolean("checks_enabled").default(true).notNull(),
    disabledCheckIds: jsonb("disabled_check_ids")
      .$type<string[]>()
      .default([])
      .notNull(),
    // Whether the external reachability probe tests this node. On by default,
    // including for a disabled node, so its recovery is noticed.
    reachabilityEnabled: boolean("reachability_enabled").default(true).notNull(),
    capabilities: jsonb("capabilities")
      .$type<Record<string, boolean | number>>()
      .default({})
      .notNull(),
    // Where clients reach this node: the node-agent's SERVER_PUBLIC_HOST as it
    // reports it in GET /server (IP literal or DNS name). Null until an agent
    // that reports the field has been polled successfully.
    publicHost: text("public_host"),
    // `publicHost` resolved to an IPv4 address by the worker. Null until the
    // first successful resolution; after that it is sticky, because a node's
    // public address is fixed for the server's lifetime and is therefore
    // resolved once rather than on every poll.
    publicIp: text("public_ip"),
    // When publicIp was learned. Null exactly when publicIp is null. It records
    // where the panel got that number and when — a diagnostic, not a staleness
    // clock.
    publicIpResolvedAt: timestamp("public_ip_resolved_at", { withTimezone: true }),
    credentialsCiphertext: text("credentials_ciphertext").notNull(),
    credentialsNonce: text("credentials_nonce").notNull(),
    credentialsAuthTag: text("credentials_auth_tag").notNull(),
    credentialsKeyVersion: integer("credentials_key_version").notNull(),
    labelSecretCiphertext: text("label_secret_ciphertext").notNull(),
    labelSecretNonce: text("label_secret_nonce").notNull(),
    labelSecretAuthTag: text("label_secret_auth_tag").notNull(),
    labelSecretKeyVersion: integer("label_secret_key_version").notNull(),
    lastHealthAt: timestamp("last_health_at", { withTimezone: true }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    // The agent version this node last reported on GET /server. Null until it
    // has been polled once, and stays null for agents older than 1.1.14, which
    // do not report the field at all — so a null here means "not known", never
    // "no agent". Cached from the node the same way the update state below is:
    // the node is the source of truth, this is what the panel can show without
    // reaching it.
    agentVersion: text("agent_version"),
    // The last in-panel agent update, mirrored from the node's own spool. It is
    // a cache of what the node reports, not the source of truth: the node
    // survives the panel and answers GET /server/update on its own.
    agentUpdateState: text("agent_update_state")
      .$type<NodeAgentUpdateState>()
      .default("idle")
      .notNull(),
    agentUpdateImage: text("agent_update_image"),
    agentUpdateMessage: text("agent_update_message"),
    // The tail the updater wrote. Kept on the node row so the card can show why
    // an update failed after the job that ran it is long gone.
    agentUpdateLog: text("agent_update_log").default("").notNull(),
    agentUpdateAt: timestamp("agent_update_at", { withTimezone: true }),
    // The last in-panel capacity change, mirrored from the node's own spool on
    // exactly the same terms as the agent update above: a cache of what the node
    // reports, never the source of truth. SERVER_MAX_PEERS lives in the node's
    // .env and the node answers GET /server/capacity on its own.
    capacityState: text("capacity_state")
      .$type<NodeCapacityState>()
      .default("idle")
      .notNull(),
    capacityRequestedPeers: integer("capacity_requested_peers"),
    capacityMessage: text("capacity_message"),
    // The tail the applier wrote, kept on the row so the card can show why a
    // change failed after the job that ran it is long gone.
    capacityLog: text("capacity_log").default("").notNull(),
    capacityAt: timestamp("capacity_at", { withTimezone: true }),
    // Bumped whenever the node's client-facing endpoint assignment changes
    // (Direct or a bridge route). Admin edits send the value they saw, so a
    // stale edit is refused. 0 for every pre-existing node, which stays Direct.
    // The active route itself is derived from `vpn_bridge_routes` (state
    // 'active'); it is deliberately not duplicated on this row.
    vpnEndpointRevision: integer("vpn_endpoint_revision").default(0).notNull(),
    // Per-node opt-in AWG 3.1 IPv6 active-reject stub (dedicated ULA /64 +
    // kernel `prohibit 2000::/3`). Desired toggle + prefix live here; worker
    // applies via `node.set-ipv6-reject-stub` and mirrors observed state from
    // `GET /server`. Turning it off reverts peers cleanly back to IPv4-only.
    ipv6RejectStubEnabled: boolean("ipv6_reject_stub_enabled")
      .default(false)
      .notNull(),
    ipv6RejectStubPrefix: text("ipv6_reject_stub_prefix")
      .default("fd6b:7c2e:4a91:9f::/64")
      .notNull(),
    ipv6RejectStubState: text("ipv6_reject_stub_state")
      .$type<NodeIpv6RejectStubState>()
      .default("off")
      .notNull(),
    ipv6RejectStubReason: text("ipv6_reject_stub_reason"),
    ipv6RejectStubObservedAt: timestamp("ipv6_reject_stub_observed_at", {
      withTimezone: true,
    }),
    egressMode: text("egress_mode")
      .$type<NodeEgressMode>()
      .default("masquerade")
      .notNull(),
    egressModeState: text("egress_mode_state")
      .$type<NodeEgressModeState>()
      .default("idle")
      .notNull(),
    egressModeMessage: varchar("egress_mode_message", { length: 300 }),
    egressModeAt: timestamp("egress_mode_at", { withTimezone: true }),
    egressDaemonVersion: varchar("egress_daemon_version", { length: 64 }),
    egressDaemonState: text("egress_daemon_state")
      .$type<NodeEgressDaemonState>()
      .default("unavailable")
      .notNull(),
    egressDaemonDetail: varchar("egress_daemon_detail", { length: 300 }),
    egressBlockSmtp: boolean("egress_block_smtp").default(true).notNull(),
    egressIsolatePrivate: boolean("egress_isolate_private").default(true).notNull(),
    egressDefaultIpId: uuid("egress_default_ip_id").references(
      (): AnyPgColumn => nodeEgressIps.id,
      { onDelete: "set null" },
    ),
    hostNetworkReport: jsonb("host_network_report").$type<HostNetworkReport>(),
    egressObservedAt: timestamp("egress_observed_at", { withTimezone: true }),
    keyUpdateNotifiedAt: timestamp("key_update_notified_at", { withTimezone: true }),
    keyUpdateNotifyNote: text("key_update_notify_note"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("nodes_name_unique").on(table.name),
    check("nodes_max_peers_positive", sql`${table.maxPeers} > 0`),
    check("nodes_awg_mtu_range", sql`${table.awgMtu} between 1280 and 1420`),
    check("nodes_egress_mode_valid", sql`${table.egressMode} in ('masquerade', 'routed')`),
    check(
      "nodes_egress_mode_state_valid",
      sql`${table.egressModeState} in ('idle', 'switching', 'failed')`,
    ),
    check(
      "nodes_egress_daemon_state_valid",
      sql`${table.egressDaemonState} in ('unavailable', 'masquerade_ready', 'routed_active', 'conflict', 'degraded')`,
    ),
  ],
);

export const nodeEgressIps = pgTable(
  "node_egress_ips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    ipv4: text("ipv4").notNull(),
    label: varchar("label", { length: 80 }),
    interfaceName: varchar("interface_name", { length: 32 }),
    gatewayIpv4: text("gateway_ipv4"),
    routingTableId: integer("routing_table_id"),
    dnsPrimary: text("dns_primary").default("1.1.1.1").notNull(),
    dnsSecondary: text("dns_secondary").default("1.0.0.1"),
    amneziaDnsDnat: boolean("amnezia_dns_dnat").default(true).notNull(),
    enforceDnsDnat: boolean("enforce_dns_dnat").default(false).notNull(),
    allowAsEntry: boolean("allow_as_entry").default(false).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    hostState: text("host_state")
      .$type<NodeEgressIpHostState>()
      .default("pending")
      .notNull(),
    hostDetail: varchar("host_detail", { length: 300 }),
    observedSubnetCidr: varchar("observed_subnet_cidr", { length: 32 }),
    detectedGatewayIpv4: text("detected_gateway_ipv4"),
    txBytes: bigint("tx_bytes", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    txPackets: bigint("tx_packets", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    hostObservedAt: timestamp("host_observed_at", { withTimezone: true }),
    keyUpdateNotifiedAt: timestamp("key_update_notified_at", { withTimezone: true }),
    keyUpdateNotifyNote: text("key_update_notify_note"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("node_egress_ips_node_ipv4_unique").on(table.nodeId, table.ipv4),
    uniqueIndex("node_egress_ips_node_table_unique")
      .on(table.nodeId, table.routingTableId)
      .where(sql`${table.routingTableId} is not null`),
    check(
      "node_egress_ips_routing_table_range",
      sql`${table.routingTableId} is null or ${table.routingTableId} between 200 and 219`,
    ),
    check(
      "node_egress_ips_host_state_valid",
      sql`${table.hostState} in ('active', 'pending', 'missing_ip', 'gateway_error', 'daemon_offline', 'disabled')`,
    ),
  ],
);

// A bridge: a public host running frps and bridge-agent that forwards a UDP
// port range to VPN nodes. The public IPv4 is normalized by the contracts
// before it gets here and is unique, so replacing a host means registering a
// new bridge and reassigning its nodes.
export const vpnBridges = pgTable(
  "vpn_bridges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    publicIpv4: text("public_ipv4").notNull(),
    reachabilityEnabled: boolean("reachability_enabled").default(true).notNull(),
    controlTcpPort: integer("control_tcp_port").default(7000).notNull(),
    udpPortStart: integer("udp_port_start").default(41000).notNull(),
    udpPortEnd: integer("udp_port_end").default(41031).notNull(),
    defaultTransport: text("default_transport")
      .$type<BridgeRouteTransport>()
      .default("frp_tcp")
      .notNull(),
    frpsEnabled: boolean("frps_enabled").default(true).notNull(),
    // Summary of the last bridge-agent observations; written by the poller.
    managementStatus: text("management_status")
      .$type<BridgeManagementStatus>()
      .default("pending_enrollment")
      .notNull(),
    // Last successful observation stored by the panel: the panel-clock start
    // of the last poll the agent answered for this bridge.
    lastObservedAt: timestamp("last_observed_at", { withTimezone: true }),
    lastPollAttemptAt: timestamp("last_poll_attempt_at", { withTimezone: true }),
    // Enrollment: the bridge-agent's private management endpoint and its API
    // credential, encrypted with the config keyring. All six are set together
    // or all null (pending enrollment).
    managementApiUrl: text("management_api_url"),
    managementCredentialCiphertext: text("management_credential_ciphertext"),
    managementCredentialNonce: text("management_credential_nonce"),
    managementCredentialAuthTag: text("management_credential_auth_tag"),
    managementCredentialKeyVersion: integer("management_credential_key_version"),
    // When the current credential was stored. A poll that read the agent with
    // an older credential compares this before it writes.
    managementEnrolledAt: timestamp("management_enrolled_at", { withTimezone: true }),
    // What the agent last reported about itself and its local frps.
    agentVersion: text("agent_version"),
    agentApiVersion: integer("agent_api_version"),
    agentCapabilities: jsonb("agent_capabilities").$type<string[]>(),
    // When `agent_capabilities` was last read from the agent's /v1/identity.
    agentCapabilitiesCheckedAt: timestamp("agent_capabilities_checked_at", {
      withTimezone: true,
    }),
    frpsVersion: text("frps_version"),
    frpsReachable: boolean("frps_reachable"),
    metrics: jsonb("metrics").$type<BridgeMetrics>(),
    // Optional panel DNS hostname assigned to this bridge (e.g. a per-bridge
    // subdomain whose A record points at publicIpv4 and forwards HTTPS to the panel).
    panelDnsHostname: text("panel_dns_hostname"),
    panelDoorMode: text("panel_door_mode")
      .$type<BridgePanelDoorMode>()
      .default("direct")
      .notNull(),
    panelDoorLocalPort: integer("panel_door_local_port").default(14443).notNull(),
    // Bounded code of the last poll problem; never upstream text or secrets.
    lastErrorCode: text("last_error_code"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("vpn_bridges_public_ipv4_unique").on(table.publicIpv4),
    check(
      "vpn_bridges_control_tcp_port_range",
      sql`${table.controlTcpPort} between 1 and 65535`,
    ),
    check(
      "vpn_bridges_udp_port_start_range",
      sql`${table.udpPortStart} between 1 and 65535`,
    ),
    check(
      "vpn_bridges_udp_port_end_range",
      sql`${table.udpPortEnd} between 1 and 65535`,
    ),
    check(
      "vpn_bridges_udp_port_order",
      sql`${table.udpPortStart} <= ${table.udpPortEnd}`,
    ),
    check(
      "vpn_bridges_default_transport_valid",
      sql`${table.defaultTransport} in ('frp_tcp', 'wytunnel', 'wypie')`,
    ),
    check(
      "vpn_bridges_management_status_valid",
      sql`${table.managementStatus} in ('pending_enrollment', 'ok', 'down', 'stale', 'identity_mismatch', 'unsupported')`,
    ),
    check(
      "vpn_bridges_management_enrollment_complete",
      sql`(${table.managementApiUrl} is null and ${table.managementCredentialCiphertext} is null and ${table.managementCredentialNonce} is null and ${table.managementCredentialAuthTag} is null and ${table.managementCredentialKeyVersion} is null and ${table.managementEnrolledAt} is null) or (${table.managementApiUrl} is not null and ${table.managementCredentialCiphertext} is not null and ${table.managementCredentialNonce} is not null and ${table.managementCredentialAuthTag} is not null and ${table.managementCredentialKeyVersion} is not null and ${table.managementEnrolledAt} is not null)`,
    ),
  ],
);

// One bridge-agent update operation: the panel's persisted record of an update
// intent, keyed by the stable operation id the agent and the host updater see.
// At most one operation per bridge is outstanding (queued, sent, acknowledged
// or running); the rest is history. Bounded codes only, never agent text.
export const vpnBridgeAgentUpdates = pgTable(
  "vpn_bridge_agent_updates",
  {
    id: uuid("id").primaryKey(),
    // Deleting a bridge deletes its update history.
    bridgeId: uuid("bridge_id")
      .notNull()
      .references(() => vpnBridges.id, { onDelete: "cascade" }),
    imageRepository: text("image_repository").notNull(),
    imageDigest: text("image_digest").notNull(),
    imageVersion: text("image_version"),
    fromVersion: text("from_version"),
    state: text("state").$type<BridgeAgentUpdateState>().default("queued").notNull(),
    // The agent's own last reported state name, for diagnostics.
    agentState: text("agent_state"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    // The panel's pickup deadline sent with the intent (requested_at + 120 s).
    notAfter: timestamp("not_after", { withTimezone: true }).notNull(),
    // Set once a POST was attempted, also when it got no usable answer: from
    // then on only the agent can say whether the intent arrived.
    sendAttemptedAt: timestamp("send_attempted_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    // Observation, not a state: the management endpoint gave no usable answer
    // (before pickup, or while the host replaces the agent) since this time;
    // cleared when the agent answers again.
    contactLostSince: timestamp("contact_lost_since", { withTimezone: true }),
    // Observation: a reachable agent still reports the intent unstarted past
    // not_after. The operation stays outstanding.
    acknowledgementOverdueSince: timestamp("acknowledgement_overdue_since", {
      withTimezone: true,
    }),
    errorCode: text("error_code"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    // One outstanding operation per bridge.
    uniqueIndex("vpn_bridge_agent_updates_outstanding_unique")
      .on(table.bridgeId)
      .where(sql`${table.state} in ('queued', 'sent', 'acknowledged', 'running')`),
    index("vpn_bridge_agent_updates_bridge_idx").on(table.bridgeId, table.requestedAt),
    check(
      "vpn_bridge_agent_updates_state_valid",
      sql`${table.state} in ('queued', 'sent', 'acknowledged', 'running', 'succeeded', 'rolled_back', 'rollback_failed', 'failed', 'pickup_timeout')`,
    ),
    check(
      "vpn_bridge_agent_updates_not_after_after_request",
      sql`${table.notAfter} > ${table.requestedAt}`,
    ),
    check(
      "vpn_bridge_agent_updates_digest_valid",
      sql`${table.imageDigest} ~ '^sha256:[0-9a-f]{64}$'`,
    ),
  ],
);

// One held reservation of a bridge UDP port for a VPN node. A row exists only
// while it is held (draft, active or retiring); releasing a route deletes it,
// so the uniqueness constraints below cover exactly the held routes.
export const vpnBridgeRoutes = pgTable(
  "vpn_bridge_routes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "restrict" }),
    bridgeId: uuid("bridge_id")
      .notNull()
      .references(() => vpnBridges.id, { onDelete: "restrict" }),
    publicUdpPort: integer("public_udp_port").notNull(),
    state: text("state").$type<BridgeRouteState>().default("draft").notNull(),
    transport: text("transport")
      .$type<BridgeRouteTransport>()
      .default("frp_tcp")
      .notNull(),
    transportPort: integer("transport_port"),
    reverseTransportPort: integer("reverse_transport_port"),
    transportConfigJson: jsonb("transport_config_json")
      .$type<Partial<WytunnelTransportConfig>>()
      .default({})
      .notNull(),
    // Encrypted 32-byte WyTunnel pre-shared key for raw/asymmetric transports.
    // All four are set together or all null; preserved across transport switches until route release.
    transportPskCiphertext: text("transport_psk_ciphertext"),
    transportPskNonce: text("transport_psk_nonce"),
    transportPskAuthTag: text("transport_psk_auth_tag"),
    transportPskKeyVersion: integer("transport_psk_key_version"),
    observedTelemetry: jsonb("observed_telemetry").$type<BridgeRouteTelemetry>(),
    // Always `awg-route-<route uuid>`; stored so observations can be matched.
    frpProxyName: text("frp_proxy_name").notNull(),
    observedOnline: boolean("observed_online"),
    observedRegistrationMarker: text("observed_registration_marker"),
    observedAt: timestamp("observed_at", { withTimezone: true }),
    alertConsecutiveFailures: integer("alert_consecutive_failures").default(0).notNull(),
    alertFailingSince: timestamp("alert_failing_since", { withTimezone: true }),
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
    verificationMethod: text("verification_method").$type<BridgeVerificationMethod>(),
    verifiedRegistrationMarker: text("verified_registration_marker"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationResult: text("verification_result").$type<BridgeVerificationResult>(),
    // Bounded short code; never free-form text or secrets.
    verificationError: text("verification_error"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    retiringSince: timestamp("retiring_since", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("vpn_bridge_routes_bridge_port_unique").on(
      table.bridgeId,
      table.publicUdpPort,
    ),
    uniqueIndex("vpn_bridge_routes_node_bridge_unique").on(
      table.nodeId,
      table.bridgeId,
    ),
    // At most one active route per node.
    uniqueIndex("vpn_bridge_routes_node_active_unique")
      .on(table.nodeId)
      .where(sql`${table.state} = 'active'`),
    // Distinct WyTunnel routes landing on the same VPN node must use distinct TCP transport ports.
    uniqueIndex("vpn_bridge_routes_node_wytunnel_port_unique")
      .on(table.nodeId, table.transportPort)
      .where(sql`${table.transport} = 'wytunnel' and ${table.transportPort} is not null`),
    // Distinct WyPie routes landing on the same VPN node must use distinct UDP transport ports.
    uniqueIndex("vpn_bridge_routes_node_wypie_port_unique")
      .on(table.nodeId, table.transportPort)
      .where(sql`${table.transport} = 'wypie' and ${table.transportPort} is not null`),
    // Distinct reverse/auto WyTunnel routes on the same bridge must use distinct inbound reverse ports.
    uniqueIndex("vpn_bridge_routes_bridge_reverse_port_uidx")
      .on(table.bridgeId, table.reverseTransportPort)
      .where(
        sql`${table.reverseTransportPort} is not null and ${table.state} in ('draft', 'active', 'retiring')`,
      ),
    check(
      "vpn_bridge_routes_reverse_transport_port_range",
      sql`${table.reverseTransportPort} is null or ${table.reverseTransportPort} between 1 and 65535`,
    ),
    check(
      "vpn_bridge_routes_transport_valid",
      sql`${table.transport} in ('frp_tcp', 'wytunnel', 'wypie')`,
    ),
    check(
      "vpn_bridge_routes_transport_port_range",
      sql`${table.transportPort} is null or ${table.transportPort} between 1 and 65535`,
    ),
    check(
      "vpn_bridge_routes_state_valid",
      sql`${table.state} in ('draft', 'active', 'retiring')`,
    ),
    // Membership in the bridge's UDP range needs the bridge row, so the
    // Control API enforces it when reserving a port; only the port bounds are
    // checked here.
    check(
      "vpn_bridge_routes_port_range",
      sql`${table.publicUdpPort} between 1 and 65535`,
    ),
    check(
      "vpn_bridge_routes_verification_method_valid",
      sql`${table.verificationMethod} is null or ${table.verificationMethod} in ('probe', 'operator')`,
    ),
    check(
      "vpn_bridge_routes_verification_result_valid",
      sql`${table.verificationResult} is null or ${table.verificationResult} in ('success', 'failure')`,
    ),
  ],
);

// The node-agent image the panel currently offers nodes, resolved from the
// registry by the worker. The panel never asks an admin to paste a digest and
// never passes a tag to a node: a tag is mutable, so the thing installed could
// differ from the thing confirmed. Keyed by repository, because that is what a
// node is configured to trust; `resolvedAt` is what lets a reader decide the
// answer is too old to offer.
export const nodeAgentReleases = pgTable("node_agent_releases", {
  repository: text("repository").primaryKey(),
  version: varchar("version", { length: 64 }).notNull(),
  digest: varchar("digest", { length: 80 }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }).notNull(),
});

// The bridge-agent image the panel offers bridge hosts: same shape and rules as
// `node_agent_releases`, kept apart because the two repositories are approved
// separately and a bridge must never be offered a node-agent digest.
export const bridgeAgentReleases = pgTable("bridge_agent_releases", {
  repository: text("repository").primaryKey(),
  version: varchar("version", { length: 64 }).notNull(),
  digest: varchar("digest", { length: 80 }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }).notNull(),
});

export const routeRuleVersions = pgTable(
  "route_rule_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    profile: routeProfileEnum("profile").notNull(),
    version: varchar("version", { length: 96 }).notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceEtag: text("source_etag"),
    sourceChecksum: varchar("source_checksum", { length: 128 }).notNull(),
    status: ruleVersionStatusEnum("status").notNull(),
    cidrCount: integer("cidr_count").default(0).notNull(),
    domainCount: integer("domain_count").default(0).notNull(),
    payload: jsonb("payload")
      .$type<{ cidrs: string[]; domains: string[] }>()
      .notNull(),
    validationReport: jsonb("validation_report").$type<Record<string, unknown>>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // Set when an ADMIN chose this version by hand, null when the worker
    // published it. A pinned active version freezes the profile: the fetcher
    // keeps downloading, still records every new version it finds, but stores
    // it as `superseded` instead of publishing it. Without this the admin's
    // choice would survive only until the next fetch tick, which would make
    // the activate button a lie. Cleared by the "follow the feed" action, and
    // at most one row per profile may hold it.
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    // Set once when an administrator announces this active version as an
    // important update for its profile. Users who have not delivered a config
    // since `notifiedAt` (and do not already carry this version) see the
    // prominent callout instead of the quiet auto-update hint.
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    notifyNote: text("notify_note"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("route_rule_versions_profile_version_unique").on(
      table.profile,
      table.version,
    ),
    index("route_rule_versions_status_idx").on(table.profile, table.status),
    // "At most one pinned version per profile", enforced by the table rather
    // than only by the transaction that writes it. The pin is what the worker
    // reads to decide whether it may publish; two of them for one profile
    // would make that read ambiguous.
    uniqueIndex("route_rule_versions_pinned_profile_unique")
      .on(table.profile)
      .where(sql`${table.pinnedAt} is not null`),
    index("route_rule_versions_notified_idx")
      .on(table.profile, table.notifiedAt)
      .where(sql`${table.notifiedAt} is not null`),
  ],
);

export const serviceCheckStatusEnum = pgEnum("service_check_status", [
  "ok",
  "failed",
  "error",
]);

export const reachabilityAlertKindEnum = pgEnum("reachability_alert_kind", [
  "node",
  "mass",
]);

export const nodeVpnEndpoints = pgTable(
  "node_vpn_endpoints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nodeId: uuid("node_id").notNull().references(() => nodes.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    address: text("address").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    entryName: varchar("entry_name", { length: 120 }).default("").notNull(),
    customName: varchar("custom_name", { length: 120 }),
    variantOrdinal: integer("variant_ordinal").default(1).notNull(),
    egressIpId: uuid("egress_ip_id").references(() => nodeEgressIps.id, {
      onDelete: "set null",
    }),
    egressAutoRotateEnabled: boolean("egress_auto_rotate_enabled").default(false).notNull(),
    egressAutoRotatePoolIds: jsonb("egress_auto_rotate_pool_ids")
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    egressAutoRotatedAt: timestamp("egress_auto_rotated_at", { withTimezone: true }),
    enabled: boolean("enabled").default(true).notNull(),
    enabledProtocols: jsonb("enabled_protocols").$type<ProtocolKind[]>(),
    reachabilityEnabled: boolean("reachability_enabled").default(true).notNull(),
    revision: integer("revision").default(0).notNull(),
    bridgeMode: text("bridge_mode").$type<EndpointBridgeMode>().default("inherit").notNull(),
    awgGenerator: jsonb("awg_generator").$type<AwgGeneratorSettings>(),
    awgMtu: integer("awg_mtu"),
    // Admin-only profile and MTU per device type for this address's keys.
    awgDeviceRules: jsonb("awg_device_rules").$type<AwgDeviceRules>(),
    probeStatus: serviceCheckStatusEnum("probe_status"),
    probeLevels: jsonb("probe_levels").$type<Record<string, unknown>>(),
    probeCheckedAt: timestamp("probe_checked_at", { withTimezone: true }),
    probeConsecutiveFailures: integer("probe_consecutive_failures").default(0).notNull(),
    probeFailingSince: timestamp("probe_failing_since", { withTimezone: true }),
    probeAlertedAt: timestamp("probe_alerted_at", { withTimezone: true }),
    probeAlertKind: reachabilityAlertKindEnum("probe_alert_kind"),
    probeDetail: varchar("probe_detail", { length: 300 }),
    probeObservedEgressIp: text("probe_observed_egress_ip"),
    probeEgressMatch: boolean("probe_egress_match"),
    keyUpdateNotifiedAt: timestamp("key_update_notified_at", { withTimezone: true }),
    keyUpdateNotifyNote: text("key_update_notify_note"),
  },
  (table) => [
    uniqueIndex("node_vpn_endpoints_ordinal_unique").on(table.nodeId, table.ordinal),
    // Migration 0072 creates this unique index with NULLS NOT DISTINCT in PostgreSQL;
    // Drizzle ORM 0.45 expresses NULLS NOT DISTINCT via unique() rather than uniqueIndex().
    unique("node_vpn_endpoints_address_egress_unique")
      .on(table.nodeId, table.address, table.egressIpId)
      .nullsNotDistinct(),
    uniqueIndex("node_vpn_endpoints_address_variant_unique").on(
      table.nodeId,
      table.address,
      table.variantOrdinal,
    ),
    check("node_vpn_endpoints_ordinal_positive", sql`${table.ordinal} > 0`),
    check("node_vpn_endpoints_variant_ordinal_positive", sql`${table.variantOrdinal} > 0`),
    check("node_vpn_endpoints_bridge_mode_valid", sql`${table.bridgeMode} in ('inherit', 'direct', 'bridge')`),
    check("node_vpn_endpoints_awg_mtu_range", sql`${table.awgMtu} between 1280 and 1420`),
    check(
      "node_vpn_endpoints_enabled_protocols_valid",
      sql`${table.enabledProtocols} is null or (jsonb_typeof(${table.enabledProtocols}) = 'array' and jsonb_array_length(${table.enabledProtocols}) > 0)`,
    ),
    check(
      "node_vpn_endpoints_egress_auto_rotate_pool_valid",
      sql`jsonb_typeof(${table.egressAutoRotatePoolIds}) = 'array'`,
    ),
  ],
);

export const vpnKeys = pgTable(
  "vpn_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    endpointId: uuid("endpoint_id").references(() => nodeVpnEndpoints.id, { onDelete: "set null" }),
    tunnelIpv4: text("tunnel_ipv4"),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "restrict" }),
    publicKey: text("public_key"),
    nodeLabel: varchar("node_label", { length: 80 }).notNull(),
    protocol: protocolKindEnum("protocol").notNull(),
    state: keyStateEnum("state").default("provisioning").notNull(),
    deviceType: deviceTypeEnum("device_type").default("unspecified").notNull(),
    deviceLabel: varchar("device_label", { length: 80 }),
    // Operator-only note about this key -- who it was issued to, what it
    // replaced, why it exists. Never rendered to the key's owner and never part
    // of a generated config. Distinct from `nodeLabel`, which is the peer's
    // name on the node itself, and from `deviceLabel`, which is the owner's own
    // name and feeds the connection name their client shows.
    internalName: varchar("internal_name", { length: 80 }),
    // Per-owner sequential key number (1, 2, 3, ...), assigned at creation.
    // Shown to the user and embedded in the client's server name as
    // "<node public name> #<keyNumber>". Nullable only for pre-migration rows.
    keyNumber: integer("key_number"),
    // Which parts make up the connection name shown by the AmneziaVPN client.
    // Defaults to "<node public name> <device label>"; the number is opt-in.
    // Rows created before this feature keep node + number (their old name).
    nameShowNode: boolean("name_show_node").default(true).notNull(),
    nameShowLabel: boolean("name_show_label").default(true).notNull(),
    nameShowNumber: boolean("name_show_number").default(false).notNull(),
    routeProfile: routeProfileEnum("route_profile").notNull(),
    routeRuleVersionId: uuid("route_rule_version_id").references(
      () => routeRuleVersions.id,
      { onDelete: "set null" },
    ),
    // Recorded when a split-profile config carrying an updated rule version is
    // actually delivered to the owner. Distinct from `configUpdatedAt`, which
    // also moves on admin-side AWG client profile changes.
    rulesDeliveredAt: timestamp("rules_delivered_at", { withTimezone: true }),
    // Updated ONLY when the key owner downloads/views their own config; used to
    // clear server/exit/endpoint important-change notices without admin leakage.
    configDeliveredAt: timestamp("config_delivered_at", { withTimezone: true }),
    configCiphertext: text("config_ciphertext"),
    configNonce: text("config_nonce"),
    configAuthTag: text("config_auth_tag"),
    configKeyVersion: integer("config_key_version"),
    // The per-key AWG 3.1 client profile (Jc/Jmin/Jmax and the I1-I3 order),
    // applied over the encrypted node-issued config at export. Metadata only,
    // never a config body. Null: the node's own parameters are exported.
    awgClientProfile: jsonb("awg_client_profile").$type<Record<string, unknown>>(),
    // Admin-only AWG 3.1 client settings of this key; null inherits.
    awgGenerator: jsonb("awg_generator").$type<AwgGeneratorSettings>(),
    awgMtu: integer("awg_mtu"),
    configUpdatedAt: timestamp("config_updated_at", { withTimezone: true }),
    configExportHashes: jsonb("config_export_hashes")
      .$type<Record<string, string>>().default({}).notNull(),
    // Admin-only per-key bridge routing override:
    // - `inherit` (default): follow the owner's effective `policy.useBridge`
    //   and the node's active bridge route;
    // - `direct`: always export the node's Direct endpoint;
    // - `route`: export through the pinned `vpnBridgeRouteId` route.
    bridgeMode: text("bridge_mode")
      .$type<KeyBridgeMode>()
      .default("inherit")
      .notNull(),
    vpnBridgeRouteId: uuid("vpn_bridge_route_id").references(
      () => vpnBridgeRoutes.id,
      { onDelete: "set null" },
    ),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    ...timestamps,
  },
  (table) => [
    check("vpn_keys_awg_mtu_range", sql`${table.awgMtu} between 1280 and 1420`),
    uniqueIndex("vpn_keys_node_label_unique").on(table.nodeId, table.nodeLabel),
    uniqueIndex("vpn_keys_node_public_key_unique").on(
      table.nodeId,
      table.publicKey,
    ),
    index("vpn_keys_owner_state_idx").on(table.ownerId, table.state),
    index("vpn_keys_node_state_idx").on(table.nodeId, table.state),
    check(
      "vpn_keys_config_envelope_complete",
      sql`(${table.configCiphertext} is null and ${table.configNonce} is null and ${table.configAuthTag} is null and ${table.configKeyVersion} is null) or (${table.configCiphertext} is not null and ${table.configNonce} is not null and ${table.configAuthTag} is not null and ${table.configKeyVersion} is not null)`,
    ),
    check(
      "vpn_keys_bridge_mode_valid",
      sql`${table.bridgeMode} in ('inherit', 'direct', 'route')`,
    ),
    check(
      "vpn_keys_bridge_route_consistency",
      sql`${table.bridgeMode} = 'route' or ${table.vpnBridgeRouteId} is null`,
    ),
  ],
);

export const quotaRequests = pgTable(
  "quota_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requestedLimit: integer("requested_limit").notNull(),
    // Which server the request is for. Null = every server (raises the flat
    // per-user override). A node id targets that one server. The node may be
    // removed while a request is still pending, so this is `set null` — the
    // node-removal path cancels such requests instead of letting them silently
    // become every-server asks.
    nodeId: uuid("node_id").references(() => nodes.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    status: quotaRequestStatusEnum("status").default("pending").notNull(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("quota_requests_one_pending_per_user")
      .on(table.userId)
      .where(sql`${table.status} = 'pending'`),
    index("quota_requests_status_created_idx").on(table.status, table.createdAt),
    check("quota_requests_limit_positive", sql`${table.requestedLimit} > 0`),
  ],
);

export const peerCurrent = pgTable("peer_current", {
  keyId: uuid("key_id")
    .primaryKey()
    .references(() => vpnKeys.id, { onDelete: "cascade" }),
  online: boolean("online").default(false).notNull(),
  endpoint: text("endpoint"),
  latestHandshakeAt: timestamp("latest_handshake_at", { withTimezone: true }),
  receivedBytes: bigint("received_bytes", { mode: "bigint" })
    .default(sql`0`)
    .notNull(),
  sentBytes: bigint("sent_bytes", { mode: "bigint" })
    .default(sql`0`)
    .notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const peerSamples = pgTable(
  "peer_samples",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    keyId: uuid("key_id")
      .notNull()
      .references(() => vpnKeys.id, { onDelete: "cascade" }),
    online: boolean("online").notNull(),
    endpoint: text("endpoint"),
    latestHandshakeAt: timestamp("latest_handshake_at", { withTimezone: true }),
    receivedBytes: bigint("received_bytes", { mode: "bigint" }).notNull(),
    sentBytes: bigint("sent_bytes", { mode: "bigint" }).notNull(),
    sampledAt: timestamp("sampled_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("peer_samples_key_sampled_idx").on(table.keyId, table.sampledAt)],
);

export const trafficRollups = pgTable(
  "traffic_rollups",
  {
    keyId: uuid("key_id")
      .notNull()
      .references(() => vpnKeys.id, { onDelete: "cascade" }),
    period: rollupPeriodEnum("period").notNull(),
    bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull(),
    receivedBytes: bigint("received_bytes", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    sentBytes: bigint("sent_bytes", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.period, table.bucketStart] }),
    index("traffic_rollups_period_bucket_idx").on(table.period, table.bucketStart),
  ],
);

/**
 * The latest host metrics a node's agent reported: one row per node, replaced on
 * every telemetry tick. Every metric is nullable, because an agent that predates
 * a field simply does not report it and the UI shows a dash - a missing metric
 * must never turn into a failed poll or a zero that reads as a measurement.
 */
export const nodeMetricsCurrent = pgTable("node_metrics_current", {
  nodeId: uuid("node_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  agentLatencyMs: integer("agent_latency_ms"),
  uptimeSec: bigint("uptime_sec", { mode: "number" }),
  cpuCores: integer("cpu_cores"),
  load1: real("load1"),
  load5: real("load5"),
  load15: real("load15"),
  // Real utilisation from the agent's /proc/stat, as a share of every core.
  // Load average stays alongside it: on a small VPS it is dominated by iowait
  // and reads several times the work the CPU is doing, which is why these
  // exist. Null from an agent older than 1.1.17.
  cpuUsedPercent: real("cpu_used_percent"),
  cpuIowaitPercent: real("cpu_iowait_percent"),
  cpuStealPercent: real("cpu_steal_percent"),
  cpuPerCorePercent: jsonb("cpu_per_core_percent").$type<number[]>(),
  memTotalBytes: bigint("mem_total_bytes", { mode: "bigint" }),
  memAvailableBytes: bigint("mem_available_bytes", { mode: "bigint" }),
  swapTotalBytes: bigint("swap_total_bytes", { mode: "bigint" }),
  swapUsedBytes: bigint("swap_used_bytes", { mode: "bigint" }),
  diskTotalBytes: bigint("disk_total_bytes", { mode: "bigint" }),
  diskAvailableBytes: bigint("disk_available_bytes", { mode: "bigint" }),
  diskUsedPercent: real("disk_used_percent"),
  // The cgroup task budget. On a small host this is what runs out first, and a
  // container that cannot fork looks healthy and low on memory while it does.
  agentPidsCurrent: integer("agent_pids_current"),
  agentPidsMax: integer("agent_pids_max"),
  awg3Up: boolean("awg3_up"),
  awg3Peers: integer("awg3_peers"),
  awg2Up: boolean("awg2_up"),
  awg2Peers: integer("awg2_peers"),
  publicHost: varchar("public_host", { length: 253 }),
  listenPorts: jsonb("listen_ports").$type<number[]>(),
});

/**
 * A trimmed history of the seven metrics worth a graph. Deliberately not every
 * field: this table grows per node per tick forever, and the rest are either
 * constant (cpuCores) or only interesting as their latest value.
 */
export const nodeMetricsSamples = pgTable(
  "node_metrics_samples",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    sampledAt: timestamp("sampled_at", { withTimezone: true }).notNull(),
    load1: real("load1"),
    cpuUsedPercent: real("cpu_used_percent"),
    memAvailableBytes: bigint("mem_available_bytes", { mode: "bigint" }),
    swapUsedBytes: bigint("swap_used_bytes", { mode: "bigint" }),
    diskUsedPercent: real("disk_used_percent"),
    agentPidsCurrent: integer("agent_pids_current"),
    awg3Peers: integer("awg3_peers"),
  },
  (table) => [
    index("node_metrics_samples_node_sampled_idx").on(
      table.nodeId,
      table.sampledAt,
    ),
  ],
);

/** Admin-defined HTTP probes every enabled node runs from its own egress. */
export const nodeServiceChecks = pgTable(
  "node_service_checks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    // What to do, and what must be true of the result. Both are open sets
    // validated by `checkProbeSchema` / `checkAssertionSchema` in
    // @amnezia/contracts, which is why they are documents rather than columns:
    // a new probe kind or assertion type must not need a migration, and the
    // four fixed columns this replaced (url, expected_statuses,
    // body_must_contain, body_must_not_contain, final_url_must_not_contain)
    // would have needed one for every rule nobody had thought of yet.
    //
    // The trade is that Postgres cannot check their shape. The control API
    // parses every write through the contract, and nothing else writes here.
    probe: jsonb("probe").$type<CheckProbe>().notNull(),
    assertions: jsonb("assertions").$type<CheckAssertion[]>().notNull(),
    // 12 hours. A blocked region is a state that lasts days, not minutes, so a
    // fast period would only add traffic from every node at once. An admin can
    // lower it per check while calibrating; the range check is the guard rail.
    intervalSec: integer("interval_sec").default(43_200).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    // A "run now" marker, not a schedule. Normal scheduling is per (node,
    // check) and derives from the result's checkedAt; the admin action sets
    // this to now(), and every node whose last result predates it runs once.
    nextDueAt: timestamp("next_due_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("node_service_checks_name_unique").on(table.name),
    // A check with no assertion is always green and looks exactly like a check
    // that is passing. The contract refuses it; so does the table, because the
    // contract is not the only thing that could ever write here.
    check(
      "node_service_checks_assertions_present",
      sql`jsonb_typeof(${table.assertions}) = 'array' AND jsonb_array_length(${table.assertions}) >= 1`,
    ),
    check(
      "node_service_checks_interval_range",
      sql`${table.intervalSec} >= 60 AND ${table.intervalSec} <= 86400`,
    ),
  ],
);

export const nodeServiceCheckResults = pgTable(
  "node_service_check_results",
  {
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    checkId: uuid("check_id")
      .notNull()
      .references(() => nodeServiceChecks.id, { onDelete: "cascade" }),
    status: serviceCheckStatusEnum("status").notNull(),
    httpStatus: integer("http_status"),
    latencyMs: integer("latency_ms"),
    detail: varchar("detail", { length: 300 }),
    // Where the node actually landed. Admin-only, and the reason a newly seeded
    // check's first run is a calibration reading rather than a verdict: a
    // service that answers a redirect instead of an error tells you nothing
    // until you can see the redirect target.
    finalUrl: varchar("final_url", { length: 500 }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    failingSince: timestamp("failing_since", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.nodeId, table.checkId] })],
);

export const nodeEgressServiceCheckResults = pgTable(
  "node_egress_service_check_results",
  {
    egressIpId: uuid("egress_ip_id")
      .notNull()
      .references(() => nodeEgressIps.id, { onDelete: "cascade" }),
    checkId: uuid("check_id")
      .notNull()
      .references(() => nodeServiceChecks.id, { onDelete: "cascade" }),
    status: serviceCheckStatusEnum("status").notNull(),
    httpStatus: integer("http_status"),
    latencyMs: integer("latency_ms"),
    detail: varchar("detail", { length: 300 }),
    finalUrl: varchar("final_url", { length: 500 }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    failingSince: timestamp("failing_since", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.egressIpId, table.checkId] })],
);

/**
 * The external reachability probe: one row or none. No row means the feature
 * is off. Settings and the worker's bookkeeping live together because there is
 * exactly one probe and both are read on every worker tick.
 */
export const reachabilityProbe = pgTable(
  "reachability_probe",
  {
    id: smallint("id").default(1).primaryKey(),
    // Where the probe stands, as shown in headings and alerts.
    label: varchar("label", { length: 80 }).notNull(),
    apiBaseUrl: text("api_base_url").notNull(),
    credentialsCiphertext: text("credentials_ciphertext").notNull(),
    credentialsNonce: text("credentials_nonce").notNull(),
    credentialsAuthTag: text("credentials_auth_tag").notNull(),
    credentialsKeyVersion: integer("credentials_key_version").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    // Fetched without the tunnel on every run; when it fails nothing can be
    // concluded about any node.
    controlUrl: text("control_url").notNull(),
    egressUrl: text("egress_url").default("https://api.ipify.org").notNull(),
    intervalSec: integer("interval_sec").default(3600).notNull(),
    failThreshold: integer("fail_threshold").default(2).notNull(),
    staleAfterSec: integer("stale_after_sec").default(10800).notNull(),
    probeDirectWhenBridged: boolean("probe_direct_when_bridged").default(false).notNull(),
    stealthMode: boolean("stealth_mode").default(true).notNull(),
    runRequestedAt: timestamp("run_requested_at", { withTimezone: true }),
    requestedRunId: uuid("requested_run_id"),
    currentRunId: uuid("current_run_id"),
    currentRunStartedAt: timestamp("current_run_started_at", { withTimezone: true }),
    lastResultAt: timestamp("last_result_at", { withTimezone: true }),
    lastIngestedRunId: uuid("last_ingested_run_id"),
    lastError: varchar("last_error", { length: 300 }),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    staleAlertedAt: timestamp("stale_alerted_at", { withTimezone: true }),
    // When monitoring (re)started: set on registration and whenever the probe
    // is switched back on, so a pause is not mistaken for a silent probe.
    enabledAt: timestamp("enabled_at", { withTimezone: true }).defaultNow().notNull(),
    // IANA zone the Telegram widget shows clock times in.
    timeZone: varchar("time_zone", { length: 64 }).default("UTC").notNull(),
    // The newest ingested run failed everywhere in the shape that points at
    // the probe itself (the combined-alert rule).
    lastRunMass: boolean("last_run_mass").default(false).notNull(),
    // Deprecated: the single widget message from before the widget was
    // shared. Migration 0063 copied it into `reachability_widget_messages`;
    // nothing writes these any more. Kept so an older image still starts.
    widgetMessageId: bigint("widget_message_id", { mode: "number" }),
    widgetChatId: text("widget_chat_id"),
    // The shared Telegram status widget every chat shows (Bot API
    // `sendWidget` with `is_shared`), and which HTML and caption it carries
    // (a sent widget's HTML cannot change). Its copies per chat are in
    // `reachability_widget_messages`.
    widgetSharedId: text("widget_shared_id"),
    widgetVersion: varchar("widget_version", { length: 64 }),
    widgetUpdatedAt: timestamp("widget_updated_at", { withTimezone: true }),
    // Deprecated with `widget_message_id`; the send time is per copy now.
    widgetSentAt: timestamp("widget_sent_at", { withTimezone: true }),
    widgetLastError: varchar("widget_last_error", { length: 300 }),
    // A bridge route candidate check holding the probe (optional AWG 3.1 node
    // bridges). The probe runs one run at a time, so this slot and
    // `current_run_id` are never both taken by a new run: a candidate run is
    // claimed only while both are empty, and the regular run waits while a
    // candidate holds the probe. Its result goes to the route only, never to
    // node status, history or alerts.
    candidateRunId: uuid("candidate_run_id"),
    candidateRouteId: uuid("candidate_route_id"),
    // The observed frps registration marker the check was queued for.
    candidateRegistrationMarker: text("candidate_registration_marker"),
    candidateRequestedAt: timestamp("candidate_requested_at", { withTimezone: true }),
    candidateRunStartedAt: timestamp("candidate_run_started_at", { withTimezone: true }),
    // The probe's reported capabilities (a list of names such as
    // "bridge-measurement") and when they were read; null means unknown, which
    // counts as unsupported. Read through `probeCapabilityInputOf`.
    capabilities: jsonb("capabilities").$type<string[]>(),
    capabilitiesCheckedAt: timestamp("capabilities_checked_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    check("reachability_probe_singleton", sql`${table.id} = 1`),
    check(
      "reachability_probe_candidate_complete",
      sql`(${table.candidateRunId} is null and ${table.candidateRouteId} is null and ${table.candidateRegistrationMarker} is null and ${table.candidateRequestedAt} is null and ${table.candidateRunStartedAt} is null) or (${table.candidateRunId} is not null and ${table.candidateRouteId} is not null and ${table.candidateRegistrationMarker} is not null and ${table.candidateRequestedAt} is not null and ${table.candidateRunStartedAt} is not null)`,
    ),
    check(
      "reachability_probe_interval_range",
      sql`${table.intervalSec} >= 300 AND ${table.intervalSec} <= 86400`,
    ),
    check(
      "reachability_probe_threshold_range",
      sql`${table.failThreshold} >= 1 AND ${table.failThreshold} <= 10`,
    ),
    check(
      "reachability_probe_stale_range",
      sql`${table.staleAfterSec} >= 600 AND ${table.staleAfterSec} <= 604800`,
    ),
  ],
);

/**
 * The status widget's copy in each chat that gets it: the message to pin,
 * unpin or replace. One row per chat.
 */
export const reachabilityWidgetMessages = pgTable("reachability_widget_messages", {
  chatId: text("chat_id").primaryKey(),
  messageId: bigint("message_id", { mode: "number" }).notNull(),
  // The shared widget this copy shows; null for a message sent before the
  // widget was shared, which is replaced on the next refresh.
  widgetId: text("widget_id"),
  // When this copy was sent; edits leave it alone. Null when unknown, which
  // counts as old.
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

/** The newest result per (node, protocol). */
export const nodeReachabilityResults = pgTable(
  "node_reachability_results",
  {
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    protocol: protocolKindEnum("protocol").notNull(),
    status: serviceCheckStatusEnum("status").notNull(),
    levels: jsonb("levels").$type<Record<string, unknown>>().notNull(),
    egressIp: text("egress_ip"),
    detail: varchar("detail", { length: 300 }),
    runId: uuid("run_id").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    // When this protocol's current run of consecutive failed results began.
    failingSince: timestamp("failing_since", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.nodeId, table.protocol] })],
);

/** Per-node verdict and the open incident, if any. */
export const nodeReachabilityState = pgTable("node_reachability_state", {
  nodeId: uuid("node_id")
    .primaryKey()
    .references(() => nodes.id, { onDelete: "cascade" }),
  status: serviceCheckStatusEnum("status").notNull(),
  consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
  failingSince: timestamp("failing_since", { withTimezone: true }),
  // Set while an incident is open: an unavailable message was queued.
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
  alertKind: reachabilityAlertKindEnum("alert_kind"),
  // The latest run judged this node by its addresses (one widget row each).
  addressBased: boolean("address_based").default(false).notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  detail: varchar("detail", { length: 300 }),
  directStatus: serviceCheckStatusEnum("direct_status"),
  directCheckedAt: timestamp("direct_checked_at", { withTimezone: true }),
  directDetail: varchar("direct_detail", { length: 300 }),
});

export const bridgeReachabilityState = pgTable("bridge_reachability_state", {
  bridgeId: uuid("bridge_id")
    .primaryKey()
    .references(() => vpnBridges.id, { onDelete: "cascade" }),
  mgmtStatus: serviceCheckStatusEnum("mgmt_status"),
  mgmtConsecutiveFailures: integer("mgmt_consecutive_failures").default(0).notNull(),
  mgmtFailingSince: timestamp("mgmt_failing_since", { withTimezone: true }),
  mgmtAlertedAt: timestamp("mgmt_alerted_at", { withTimezone: true }),
  mgmtAlertDetail: varchar("mgmt_alert_detail", { length: 300 }),
  probeStatus: serviceCheckStatusEnum("probe_status"),
  probeLevels: jsonb("probe_levels"),
  probeCheckedAt: timestamp("probe_checked_at", { withTimezone: true }),
  probeConsecutiveFailures: integer("probe_consecutive_failures").default(0).notNull(),
  probeFailingSince: timestamp("probe_failing_since", { withTimezone: true }),
  probeAlertedAt: timestamp("probe_alerted_at", { withTimezone: true }),
  probeDetail: varchar("probe_detail", { length: 300 }),
});

/** One row per node per ingested run, pruned by the maintenance task. */
export const nodeReachabilityHistory = pgTable(
  "node_reachability_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    status: serviceCheckStatusEnum("status").notNull(),
    detail: varchar("detail", { length: 300 }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("node_reachability_history_node_idx").on(table.nodeId, table.checkedAt),
  ],
);

export const portalPolicy = pgTable(
  "portal_policy",
  {
    id: boolean("id").primaryKey().default(true),
    defaultKeyLimit: integer("default_key_limit").default(5).notNull(),
    // How `defaultKeyLimit` / `users.keyLimitOverride` are read: per server
    // (the original behaviour) or as one total shared by every server. A user
    // may override it in `policyOverride.keyLimitMode`. See the contract
    // `keyLimitModeSchema` for the semantics.
    keyLimitMode: keyLimitModeEnum("key_limit_mode").default("per_node").notNull(),
    allowKeyCreation: boolean("allow_key_creation").default(true).notNull(),
    allowNodeSelection: boolean("allow_node_selection").default(true).notNull(),
    // Whether users inherit their node's active AWG 3.1 bridge route on config
    // export. Default OFF so users connect directly until an administrator turns
    // bridge routing on globally, per user (via policyOverride), or per key.
    useBridge: boolean("use_bridge").default(false).notNull(),
    allowedProtocols: jsonb("allowed_protocols")
      .$type<ProtocolKind[]>()
      .default(["awg3"])
      .notNull(),
    // Nodes offered to users; null = all nodes. A per-user override lives in
    // policyOverride.allowedNodeIds.
    allowedNodeIds: jsonb("allowed_node_ids").$type<string[]>(),
    // Individual node endpoints (IPs) offered to users; null = all enabled
    // endpoints on allowed nodes. Per-user override lives in
    // policyOverride.allowedEndpointIds.
    allowedEndpointIds: jsonb("allowed_endpoint_ids").$type<string[]>(),
    // Nodes badged as recommended for users. A HIGHLIGHT ONLY: it never
    // changes the order. Global-only (no per-user override); validated against
    // existing nodes on write, required to be a prefix of node_order, and
    // scrubbed on node delete.
    recommendedNodeIds: jsonb("recommended_node_ids")
      .$type<string[]>()
      .default([])
      .notNull(),
    // The admin's hand-made server order: the array index is the position, and
    // it is the only thing that decides where a node appears. Nodes missing
    // from it sort after every node that is in it (by name, then by id).
    // Global-only, same validation and scrubbing as above.
    nodeOrder: jsonb("node_order").$type<string[]>().default([]).notNull(),
    // Per-endpoint (individual IP) server order and recommended prefix.
    // Entries are node_vpn_endpoints.id UUIDs (or fallback node.id UUIDs for
    // nodes without endpoint rows). Global-only.
    endpointOrder: jsonb("endpoint_order").$type<string[]>().default([]).notNull(),
    recommendedEndpointIds: jsonb("recommended_endpoint_ids")
      .$type<string[]>()
      .default([])
      .notNull(),
    allowRouteProfileSelection: boolean("allow_route_profile_selection")
      .default(true)
      .notNull(),
    // Gate for user self-service custom-route editing; admins bypass it.
    allowCustomRoutes: boolean("allow_custom_routes").default(true).notNull(),
    allowConfigRedownload: boolean("allow_config_redownload")
      .default(true)
      .notNull(),
    allowQrDownload: boolean("allow_qr_download").default(true).notNull(),
    allowConfDownload: boolean("allow_conf_download").default(true).notNull(),
    allowSelfRevoke: boolean("allow_self_revoke").default(true).notNull(),
    // Whether the automatic maintenance sweep may hard-delete an offboarded
    // account at all. Default OFF, matching the contract: deleting a user row
    // is irreversible, so an existing deployment must not start doing it on a
    // timer because of an upgrade. See WORKER_PERIOD_FIELDS.offboardedUserRetentionDays
    // for how long a disabled account is kept once this is switched on.
    autoPurgeOffboardedUsers: boolean("auto_purge_offboarded_users")
      .default(false)
      .notNull(),
    showPublicKey: boolean("show_public_key").default(false).notNull(),
    showLastUsed: boolean("show_last_used").default(true).notNull(),
    showTraffic: boolean("show_traffic").default(true).notNull(),
    // Whether users see the per-node service-check chips. Ships ON: telling a
    // user that a service is unavailable from this node is what stops a ticket
    // about a node that is behaving exactly as designed.
    showNodeStatus: boolean("show_node_status").default(true).notNull(),
    // Whether users see each node's public address on their dashboard. Default
    // OFF, unlike the other display flags around it: an existing deployment
    // must not start showing the fleet's addresses because it was upgraded.
    showNodeAddress: boolean("show_node_address").default(false).notNull(),
    // Whether a regular user is stopped after creating one of their first keys
    // and told to install or update the AmneziaVPN client. Ships ON: a client
    // older than the AWG 3.1 floor cannot read the key that was just issued, so
    // an upgrade must not remove the warning from a panel that never set it.
    showInstallReminder: boolean("show_install_reminder")
      .default(true)
      .notNull(),
    // Whether a regular user is stopped on their first few reaches for a key
    // (QR, clipboard, config file) and made to sign that the client is up to
    // date. Ships ON for the same reason as the flag above, and counted by
    // `users.update_notice_acks` rather than by anything derived.
    showUpdateNotice: boolean("show_update_notice").default(true).notNull(),
    // Walkthrough videos for the in-panel connection guide, one URL per
    // audience ({ desktop, android, ios }). Nullable and null by default: the
    // guide renders a placeholder until an admin attaches recordings, so a
    // panel that has none is not broken, just not illustrated.
    // NOT NULL with an empty-object default: the contract models this as an
    // object with a `.default({})`, so a null here is a value the API's own
    // read hands out and its own write refuses - which wedged the whole admin
    // policy form on every panel that never set a video.
    installGuideVideos: jsonb("install_guide_videos")
      .$type<InstallGuideVideos>()
      .default({})
      .notNull(),
    dailyRetentionDays: integer("daily_retention_days"),
    // --- Worker polling periods ---------------------------------------------
    // Every background loop the panel runs against the fleet, plus the two
    // sampling floors that decide how fast the history tables grow. All
    // NULLABLE and null by default, and that is the whole upgrade story: a
    // panel that has never set one keeps the periods it already had, because
    // the worker falls back to its environment (TELEMETRY_POLL_SEC and friends)
    // or to its built-in constant. See WORKER_PERIOD_FIELDS in
    // @amnezia/contracts for the bounds and why each one is where it is.
    //
    // Global-only, like recommendedNodeIds/nodeOrder below: they are not part
    // of portalPolicySchema, so they can never be overridden per user. How
    // often the panel talks to a node is a property of the deployment, not of
    // whoever is looking at it.
    telemetryPollSec: integer("telemetry_poll_sec"),
    nodeMetricsSampleSec: integer("node_metrics_sample_sec"),
    nodeMetricsRetentionDays: integer("node_metrics_retention_days"),
    peerSampleSec: integer("peer_sample_sec"),
    maintenanceIntervalSec: integer("maintenance_interval_sec"),
    agentReleaseRefreshSec: integer("agent_release_refresh_sec"),
    ruleFetchIntervalSec: integer("rule_fetch_interval_sec"),
    accessReconcileSec: integer("access_reconcile_sec"),
    offboardedUserRetentionDays: integer("offboarded_user_retention_days"),
    // How long a `completed` job_outbox row is kept before
    // deleteCompletedJobsBefore removes it. Same nullable-period shape as the
    // others above: null means "use the worker's own default" (30 days). See
    // WORKER_PERIOD_FIELDS.completedJobRetentionDays in @amnezia/contracts.
    completedJobRetentionDays: integer("completed_job_retention_days"),
    // Cloudflare Access two-way sync config. The API token is stored encrypted
    // and never returned to the client (write-only, replaceable).
    cfAccessAccountId: varchar("cf_access_account_id", { length: 64 }),
    cfAccessAppId: varchar("cf_access_app_id", { length: 64 }),
    cfAccessPolicyId: varchar("cf_access_policy_id", { length: 64 }),
    cfApiTokenCiphertext: text("cf_api_token_ciphertext"),
    cfApiTokenNonce: text("cf_api_token_nonce"),
    cfApiTokenAuthTag: text("cf_api_token_auth_tag"),
    cfApiTokenKeyVersion: integer("cf_api_token_key_version"),
    // Baseline for the two-way Access sync: the email set last reconciled with
    // the Cloudflare policy. The 3-way merge compares the current panel set and
    // the current CF set against this to tell a panel-side add (protect it) from
    // a CF-side removal (disable the panel user). Null until the first sync.
    cfAccessSyncedEmails: jsonb("cf_access_synced_emails").$type<string[]>(),
    // Domains the panel keeps as `email_domain` rules in the Access policy.
    // Empty means the panel manages no domain rule. It gates BOTH doors: the
    // worker writes it into the Access policy, and `resolveIdentity` reads it
    // when the panel's own direct Google login self-registers an account.
    // AUTH_ALLOWED_DOMAINS is unioned with it rather than replaced — an
    // install with no Cloudflare has an empty list here and that env is then
    // its only allowlist.
    cfAccessAllowedDomains: jsonb("cf_access_allowed_domains")
      .$type<string[]>()
      .default([])
      .notNull(),
    // Baseline: the domain set the panel last wrote, so it can tell its own
    // rules from someone else's and never delete a rule it did not add.
    // Null until the first sync — the mirror of cf_access_synced_emails.
    cfAccessSyncedDomains: jsonb("cf_access_synced_domains").$type<string[]>(),
    ...timestamps,
  },
  (table) => [
    check("portal_policy_singleton", sql`${table.id} = true`),
    check("portal_policy_default_limit_positive", sql`${table.defaultKeyLimit} >= 0`),
    // Ranges for the worker periods above, mirroring WORKER_PERIOD_FIELDS in
    // @amnezia/contracts (schema.test.ts holds the two together). The control
    // API refuses an out-of-range write and the worker clamps on read, so these
    // are the third line rather than the first -- but the contract is not the
    // only thing that could ever write here, and a hand-edited row that asks
    // the panel to poll the whole fleet every second should be refused by the
    // table too. NULL always passes: it means "use the worker's default".
    check(
      "portal_policy_telemetry_poll_range",
      sql`${table.telemetryPollSec} IS NULL OR (${table.telemetryPollSec} >= 30 AND ${table.telemetryPollSec} <= 86400)`,
    ),
    check(
      "portal_policy_node_metrics_sample_range",
      sql`${table.nodeMetricsSampleSec} IS NULL OR (${table.nodeMetricsSampleSec} >= 30 AND ${table.nodeMetricsSampleSec} <= 86400)`,
    ),
    check(
      "portal_policy_node_metrics_retention_range",
      sql`${table.nodeMetricsRetentionDays} IS NULL OR (${table.nodeMetricsRetentionDays} >= 1 AND ${table.nodeMetricsRetentionDays} <= 3650)`,
    ),
    check(
      "portal_policy_peer_sample_range",
      sql`${table.peerSampleSec} IS NULL OR (${table.peerSampleSec} >= 60 AND ${table.peerSampleSec} <= 86400)`,
    ),
    check(
      "portal_policy_maintenance_interval_range",
      sql`${table.maintenanceIntervalSec} IS NULL OR (${table.maintenanceIntervalSec} >= 3600 AND ${table.maintenanceIntervalSec} <= 604800)`,
    ),
    check(
      "portal_policy_agent_release_refresh_range",
      sql`${table.agentReleaseRefreshSec} IS NULL OR (${table.agentReleaseRefreshSec} >= 300 AND ${table.agentReleaseRefreshSec} <= 604800)`,
    ),
    check(
      "portal_policy_rule_fetch_interval_range",
      sql`${table.ruleFetchIntervalSec} IS NULL OR (${table.ruleFetchIntervalSec} >= 900 AND ${table.ruleFetchIntervalSec} <= 604800)`,
    ),
    check(
      "portal_policy_access_reconcile_range",
      sql`${table.accessReconcileSec} IS NULL OR (${table.accessReconcileSec} >= 300 AND ${table.accessReconcileSec} <= 604800)`,
    ),
    check(
      "portal_policy_offboarded_user_retention_range",
      sql`${table.offboardedUserRetentionDays} IS NULL OR (${table.offboardedUserRetentionDays} >= 1 AND ${table.offboardedUserRetentionDays} <= 3650)`,
    ),
    check(
      "portal_policy_completed_job_retention_range",
      sql`${table.completedJobRetentionDays} IS NULL OR (${table.completedJobRetentionDays} >= 1 AND ${table.completedJobRetentionDays} <= 3650)`,
    ),
  ],
);

/**
 * Admin-wide additions/exclusions layered on the split-tunnel route feeds at
 * export time. Singleton, mirroring `portal_policy`: exactly one row with
 * `id = true`.
 */
export const globalRouteOverrides = pgTable(
  "global_route_overrides",
  {
    id: boolean("id").primaryKey().default(true),
    payload: jsonb("payload")
      .$type<GlobalRoutes>()
      .default({
        ru_blacklist: {
          add: { cidrs: [], domains: [] },
          exclude: { cidrs: [], domains: [] },
        },
      })
      .notNull(),
    ...timestamps,
  },
  (table) => [check("global_route_overrides_singleton", sql`${table.id} = true`)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorType: varchar("actor_type", { length: 32 }).notNull(),
    action: varchar("action", { length: 120 }).notNull(),
    targetType: varchar("target_type", { length: 80 }).notNull(),
    targetId: text("target_id"),
    requestId: uuid("request_id"),
    ipAddress: varchar("ip_address", { length: 64 }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_events_created_idx").on(table.createdAt),
    index("audit_events_target_idx").on(table.targetType, table.targetId),
  ],
);

export const jobOutbox = pgTable(
  "job_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: varchar("type", { length: 100 }).notNull(),
    deduplicationKey: varchar("deduplication_key", { length: 200 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: outboxStatusEnum("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    availableAt: timestamp("available_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("job_outbox_deduplication_unique").on(table.deduplicationKey),
    index("job_outbox_poll_idx").on(table.status, table.availableAt),
    // job_outbox has no FK to vpn_keys -- the key id only lives in the JSON
    // payload -- so every lookup "jobs for this key" filters on this
    // expression. Without an index it is a full-table scan; two callers
    // already pay it (deleteNode and the keys/purge action in
    // apps/control-api/src/postgresRepository.ts), and the stuck-revoke
    // re-arm sweep added in the worker adds a third, per-key, on every
    // maintenance run.
    index("job_outbox_key_id_idx").on(sql`(${table.payload}->>'keyId')`),
  ],
);
