import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import {
  ACCESS_SYNC_DEDUPLICATION_KEY,
  isIpv4Literal,
  nodeEndpointDefaultName,
  NODE_IPV6_REJECT_STUB_JOB_TYPE,
  NODE_SWITCH_EGRESS_MODE_JOB_TYPE,
  NODE_SYNC_EGRESS_JOB_TYPE,
  REACHABILITY_NOTIFY_JOB_TYPE,
  RULES_REFRESH_DEDUPLICATION_KEY,
  revokeJobDedupKey,
  type HostNetworkReport,
  type NodeIpv6RejectStubState,
} from "@amnezia/contracts";
import {
  armAccessSyncRow,
  decryptSecret,
  encryptSecret,
  findOffboardedUsersEligibleForPurge,
  notServiceAccount,
  purgeOneOffboardedUser,
  requestReachabilityRun,
  auditEvents,
  globalRouteOverrides,
  jobOutbox,
  nodeAgentReleases,
  bridgeAgentReleases,
  nodeEgressIps,
  nodeEgressServiceCheckResults,
  nodeMetricsCurrent,
  nodeMetricsSamples,
  nodeServiceCheckResults,
  nodeServiceChecks,
  nodeVpnEndpoints,
  nodes,
  peerCurrent,
  peerSamples,
  portalPolicy,
  routeRuleVersions,
  trafficRollups,
  users,
  vpnKeys,
  type AccessSyncArmReason,
  type Database,
  type EncryptionKeyring,
} from "@amnezia/db";
import { selectEndpointToPromote } from "./primaryEndpoint.js";
import type {
  AccessReconcileResult,
  OutboxJob,
  NodeAgentUpdateRequested,
  NodeCapacityRequested,
  NodeEgressModeSwitchResult,
  NodeEgressSyncContext,
  NodeIpv6RejectStubApplied,
  NodeReconcileContext,
  NodeReconcileResult,
  WorkerKeyContext,
  WorkerRepository,
} from "./repository.js";
import { evaluateEgressMirror, formatEgressModeDriftAlert } from "./nodeEgress.js";
import type { NodeClientEgressHint } from "./nodeAgent.js";
import type {
  MaintenanceRepository,
  RollupPeriod,
  TrafficRollup,
} from "./maintenance.js";
import type {
  RuleProfile,
  RuleRepository,
  StoredRuleInput,
} from "./rules.js";
import { protocolsFromAgent } from "./nodeAgent.js";
import type {
  EgressServiceCheckResultRow,
  NodeServiceCheck,
  PreviousResult,
  ServiceCheckResultRow,
} from "./serviceChecks.js";
import {
  DEFAULT_METRICS_SAMPLE_SEC,
  shouldStoreMetricsSample,
  toNodeMetricsRow,
} from "./nodeMetrics.js";
import {
  DEFAULT_PEER_SAMPLE_INTERVAL_MS,
  shouldStoreSample,
  type NodeSnapshot,
  type PeerObservation,
  type TelemetryNode,
  type TelemetryRepository,
} from "./telemetry.js";

export type PostgresWorkerRepositoryOptions = {
  db: Database;
  keyring: EncryptionKeyring;
  activeKeyVersion: number;
  jobLeaseMs?: number;
  /**
   * How often a host-metrics history row is kept, in seconds. It decides how
   * fast node_metrics_samples grows, so it is an operator setting rather than a
   * constant - and it lives here rather than in nodeMetrics.ts so there is one
   * place it can be wrong.
   *
   * A function is asked before every snapshot, which is how an admin's edit
   * reaches the sampler without a restart. A plain number is still accepted and
   * is what the tests use.
   */
  metricsSampleSec?: number | (() => Promise<number>);
  /**
   * The floor on how often an UNCHANGED peer writes a peer_samples row. Same
   * shape and the same reason as metricsSampleSec above; a peer whose state
   * moved is always sampled regardless.
   */
  peerSampleSec?: number | (() => Promise<number>);
  /**
   * The worker's OWN defaults for the two sample periods, used when a resolver
   * above fails outright.
   *
   * Without it the fallback would be the contract's built-in constant, which is
   * the wrong number on any host that sets NODE_METRICS_SAMPLE_SEC: that
   * environment value is the default the worker actually runs on, so it is what
   * a failed lookup has to land on. Optional because the tests pass fixed
   * numbers and never reach the fallback at all.
   */
  periodDefaults?: {
    nodeMetricsSampleSec: number;
    peerSampleSec: number;
  };
};

// The transaction handle drizzle passes to `db.transaction(async (tx) => ...)`.
type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * The caller holds the node row lock shared by telemetry and endpoint edits.
 * True when the primary address changed, so its probe target did too.
 */
const syncResolvedPrimaryEndpoint = async (
  tx: DbTransaction,
  node: Pick<typeof nodes.$inferSelect, "id" | "name" | "publicName">,
  address: string,
): Promise<boolean> => {
  const endpoints = await tx
    .select({
      id: nodeVpnEndpoints.id,
      ordinal: nodeVpnEndpoints.ordinal,
      address: nodeVpnEndpoints.address,
      enabled: nodeVpnEndpoints.enabled,
      variantOrdinal: nodeVpnEndpoints.variantOrdinal,
    })
    .from(nodeVpnEndpoints)
    .where(eq(nodeVpnEndpoints.nodeId, node.id))
    .orderBy(desc(nodeVpnEndpoints.ordinal));
  const primary = endpoints.find((endpoint) => endpoint.ordinal === 1);
  if (primary?.address === address) return false;

  const matching = selectEndpointToPromote(endpoints, address);
  // The old measurement goes and the failure streak restarts; an open
  // incident stays, so it still ends with one recovery message.
  const resetEvidence = {
    revision: sql`${nodeVpnEndpoints.revision} + 1`,
    probeStatus: null,
    probeLevels: null,
    probeCheckedAt: null,
    probeDetail: null,
    probeConsecutiveFailures: 0,
    probeFailingSince: null,
  };
  if (matching) {
    if (primary) {
      // Free ordinal 1 before promoting the existing address. Both writes
      // commit together, and keys referencing either endpoint keep its ID.
      await tx.update(nodeVpnEndpoints)
        .set({ ordinal: (endpoints[0]?.ordinal ?? 1) + 1, ...resetEvidence })
        .where(eq(nodeVpnEndpoints.id, primary.id));
    }
    await tx.update(nodeVpnEndpoints)
      .set({ ordinal: 1, enabled: true, ...resetEvidence })
      .where(eq(nodeVpnEndpoints.id, matching.id));
  } else if (primary) {
    await tx.update(nodeVpnEndpoints)
      .set({ address, ...resetEvidence })
      .where(and(eq(nodeVpnEndpoints.nodeId, node.id), eq(nodeVpnEndpoints.address, primary.address)));
  } else {
    const defaultName = node.publicName || nodeEndpointDefaultName(node.name, 1);
    await tx.insert(nodeVpnEndpoints).values({
      nodeId: node.id,
      ordinal: 1,
      address,
      entryName: defaultName,
      variantOrdinal: 1,
      name: defaultName,
    });
  }
  return true;
};

// Caps one `rearmStuckRevokes` sweep's blast radius -- see the `.limit()` call
// in that method. Named and exported so the integration test that proves the
// cap asserts against this rather than a literal that could silently drift
// from the query.
export const REARM_STUCK_REVOKES_LIMIT = 25;

/**
 * Roll-up rows per INSERT. Five bind parameters a row keeps a batch at 25,000
 * parameters, well inside Postgres' 65,535 per statement.
 */
export const ROLLUP_INSERT_BATCH = 5_000;

const cleanReason = (reason: string): string =>
  reason.replace(/[\r\n\t]+/g, " ").slice(0, 2_000);

/**
 * A period option that may be a fixed number or a resolver, as one number.
 *
 * The resolver is the live-settings path and is expected not to throw (see
 * `periods.ts`, which swallows a failed read and hands back the last good
 * value). The catch here is the second line: a snapshot must be written even if
 * the panel cannot say how often to sample it, because losing the snapshot is
 * strictly worse than sampling it on the default period.
 */
const resolveSeconds = async (
  option: number | (() => Promise<number>) | undefined,
  fallback: number,
): Promise<number> => {
  if (typeof option === "number") return option;
  if (option === undefined) return fallback;
  try {
    const value = await option();
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
};

export class PostgresWorkerRepository
  implements
    WorkerRepository,
    TelemetryRepository,
    MaintenanceRepository,
    RuleRepository
{
  constructor(private readonly options: PostgresWorkerRepositoryOptions) {}

  claimJob = async (): Promise<OutboxJob | null> =>
    this.options.db.transaction(async (tx) => {
      const now = new Date();
      const leaseCutoff = new Date(
        now.getTime() - (this.options.jobLeaseMs ?? 5 * 60_000),
      );
      const job = (
        await tx
          .select()
          .from(jobOutbox)
          .where(
            or(
              and(
                eq(jobOutbox.status, "pending"),
                lte(jobOutbox.availableAt, now),
              ),
              and(
                eq(jobOutbox.status, "processing"),
                or(
                  isNull(jobOutbox.lockedAt),
                  lte(jobOutbox.lockedAt, leaseCutoff),
                ),
              ),
            ),
          )
          .orderBy(asc(jobOutbox.availableAt), asc(jobOutbox.createdAt))
          .limit(1)
          .for("update", { skipLocked: true })
      )[0];
      if (!job) return null;
      const [claimed] = await tx
        .update(jobOutbox)
        .set({
          status: "processing",
          attempts: sql`${jobOutbox.attempts} + 1`,
          lockedAt: now,
          updatedAt: now,
        })
        .where(eq(jobOutbox.id, job.id))
        .returning();
      if (!claimed) return null;
      return {
        id: claimed.id,
        type: claimed.type,
        attempts: claimed.attempts,
        payload: claimed.payload,
      };
    });

  private enqueueNodeSyncEgressInTx = async (
    tx: DbTransaction,
    nodeId: string,
  ): Promise<void> => {
    await tx.insert(jobOutbox).values({
      type: NODE_SYNC_EGRESS_JOB_TYPE,
      deduplicationKey: `${NODE_SYNC_EGRESS_JOB_TYPE}:${nodeId}:${randomUUID()}`,
      payload: { nodeId },
    });
  };

  private mirrorNodeEgressReportInTx = async (
    tx: DbTransaction,
    node: Pick<typeof nodes.$inferSelect, "id" | "name" | "egressMode" | "egressDaemonState">,
    report: HostNetworkReport,
    observedAt: Date,
    options: { selfHealOnDegraded?: boolean } = {},
  ): Promise<void> => {
    const evaluated = evaluateEgressMirror(node.egressMode, report);
    await tx
      .update(nodes)
      .set({
        egressDaemonVersion: evaluated.daemonVersion,
        egressDaemonState: evaluated.daemonState,
        egressDaemonDetail: evaluated.daemonDetail,
        hostNetworkReport: report,
        egressObservedAt: observedAt,
        updatedAt: observedAt,
      })
      .where(eq(nodes.id, node.id));

    const existingExits = await tx
      .select({ id: nodeEgressIps.id, ipv4: nodeEgressIps.ipv4, enabled: nodeEgressIps.enabled })
      .from(nodeEgressIps)
      .where(eq(nodeEgressIps.nodeId, node.id));
    for (const exit of existingExits) {
      const observed = evaluated.exitsByIpv4.get(exit.ipv4);
      if (observed) {
        await tx
          .update(nodeEgressIps)
          .set({
            hostState: observed.hostState,
            hostDetail: observed.hostDetail,
            observedSubnetCidr: observed.observedSubnetCidr,
            detectedGatewayIpv4: observed.detectedGatewayIpv4,
            txBytes: observed.txBytes,
            txPackets: observed.txPackets,
            hostObservedAt: observedAt,
            updatedAt: observedAt,
          })
          .where(eq(nodeEgressIps.id, exit.id));
      } else {
        await tx
          .update(nodeEgressIps)
          .set({
            hostState: exit.enabled ? "pending" : "disabled",
            hostObservedAt: observedAt,
            updatedAt: observedAt,
          })
          .where(eq(nodeEgressIps.id, exit.id));
      }
    }

    if (
      options.selfHealOnDegraded &&
      node.egressMode === "routed" &&
      evaluated.daemonState === "degraded" &&
      (report.exits.length === 0 ||
        (report.detail &&
          (report.detail.includes("not loaded") ||
            report.detail.includes("no configured exits"))))
    ) {
      await this.enqueueNodeSyncEgressInTx(tx, node.id);
    }

    if (evaluated.modeDrift && node.egressDaemonState !== "conflict") {
      await tx
        .insert(jobOutbox)
        .values({
          type: REACHABILITY_NOTIFY_JOB_TYPE,
          deduplicationKey: `${REACHABILITY_NOTIFY_JOB_TYPE}:egress-mode-drift:${node.id}:${report.observedMode}:${node.egressMode}:${observedAt.getTime()}`,
          payload: {
            text: formatEgressModeDriftAlert(node.name, report.observedMode, node.egressMode),
          },
        })
        .onConflictDoNothing();
    }
  };

  loadKeyContext = async (keyId: string): Promise<WorkerKeyContext | null> => {
    const row = (
      await this.options.db
        .select({ key: vpnKeys, node: nodes })
        .from(vpnKeys)
        .innerJoin(nodes, eq(nodes.id, vpnKeys.nodeId))
        .where(eq(vpnKeys.id, keyId))
        .limit(1)
    )[0];
    if (!row) return null;
    let egressHint: NodeClientEgressHint | null = null;
    if (row.key.protocol === "awg3" && row.node.egressMode === "routed") {
      const [endpoint] = await this.options.db
        .select({
          address: nodeVpnEndpoints.address,
          egressIpId: nodeVpnEndpoints.egressIpId,
        })
        .from(nodeVpnEndpoints)
        .where(
          row.key.endpointId
            ? eq(nodeVpnEndpoints.id, row.key.endpointId)
            : and(eq(nodeVpnEndpoints.nodeId, row.node.id), eq(nodeVpnEndpoints.ordinal, 1)),
        )
        .limit(1);
      const targetEgressId = endpoint?.egressIpId ?? row.node.egressDefaultIpId ?? null;
      const [exit] = targetEgressId
        ? await this.options.db
            .select()
            .from(nodeEgressIps)
            .where(eq(nodeEgressIps.id, targetEgressId))
            .limit(1)
        : [];
      if (exit && (row.node.egressMode === "routed" || endpoint?.egressIpId)) {
        egressHint = {
          exitIp: exit.ipv4,
          dnsPrimary: exit.dnsPrimary,
          amneziaDnsDnat: exit.amneziaDnsDnat,
          enforceDnsDnat: exit.enforceDnsDnat,
          ...(exit.routingTableId !== null ? { routingTableId: exit.routingTableId } : {}),
        };
      } else if (row.node.egressMode === "routed") {
        const implicitIp =
          endpoint?.address && isIpv4Literal(endpoint.address)
            ? endpoint.address
            : row.node.publicIp;
        if (implicitIp && isIpv4Literal(implicitIp)) {
          egressHint = {
            exitIp: implicitIp,
            dnsPrimary: "1.1.1.1",
            amneziaDnsDnat: true,
            enforceDnsDnat: false,
          };
        }
      }
    }
    const apiKey = decryptSecret(
      {
        ciphertext: row.node.credentialsCiphertext,
        nonce: row.node.credentialsNonce,
        authTag: row.node.credentialsAuthTag,
        keyVersion: row.node.credentialsKeyVersion,
      },
      this.options.keyring,
    );
    return {
      keyId: row.key.id,
      state: row.key.state,
      nodeLabel: row.key.nodeLabel,
      protocol: row.key.protocol,
      publicKey: row.key.publicKey,
      tunnelIpv4: row.key.tunnelIpv4,
      egressHint,
      node: {
        id: row.node.id,
        baseUrl: row.node.apiBaseUrl,
        apiKey,
      },
    };
  };

  loadNodeReconcileContext = async (
    nodeId: string,
  ): Promise<NodeReconcileContext | null> => {
    const node = (
      await this.options.db
        .select()
        .from(nodes)
        .where(eq(nodes.id, nodeId))
        .limit(1)
    )[0];
    if (!node) return null;
    const keys = await this.options.db
      .select({
        keyId: vpnKeys.id,
        nodeLabel: vpnKeys.nodeLabel,
        publicKey: vpnKeys.publicKey,
        state: vpnKeys.state,
        protocol: vpnKeys.protocol,
        tunnelIpv4: vpnKeys.tunnelIpv4,
      })
      .from(vpnKeys)
      .where(
        and(
          eq(vpnKeys.nodeId, nodeId),
          inArray(vpnKeys.state, [
            "provisioning",
            "active",
            "disabled",
            "revoking",
          ]),
        ),
      );
    return {
      node: {
        id: node.id,
        baseUrl: node.apiBaseUrl,
        apiKey: decryptSecret(
          {
            ciphertext: node.credentialsCiphertext,
            nonce: node.credentialsNonce,
            authTag: node.credentialsAuthTag,
            keyVersion: node.credentialsKeyVersion,
          },
          this.options.keyring,
        ),
      },
      keys,
    };
  };

  completeNodeReconcile = async (
    result: NodeReconcileResult,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      const currentRows =
        result.managedKeyIds.length > 0
          ? await tx
              .select()
              .from(peerCurrent)
              .where(inArray(peerCurrent.keyId, result.managedKeyIds))
          : [];
      const previousByKeyId = new Map(
        currentRows.map((current) => [current.keyId, current] as const),
      );
      const observedByKeyId = new Map(
        result.peers.map((peer) => [peer.keyId, peer] as const),
      );
      for (const keyId of result.managedKeyIds) {
        const observed = observedByKeyId.get(keyId);
        const previous = previousByKeyId.get(keyId);
        await tx
          .insert(peerCurrent)
          .values({
            keyId,
            online: observed?.online ?? false,
            endpoint: observed?.endpoint ?? null,
            latestHandshakeAt:
              observed?.latestHandshakeAt ?? previous?.latestHandshakeAt ?? null,
            receivedBytes:
              observed?.receivedBytes ?? previous?.receivedBytes ?? 0n,
            sentBytes: observed?.sentBytes ?? previous?.sentBytes ?? 0n,
            observedAt: result.observedAt,
          })
          .onConflictDoUpdate({
            target: peerCurrent.keyId,
            set: {
              online: observed?.online ?? false,
              endpoint: observed?.endpoint ?? null,
              latestHandshakeAt:
                observed?.latestHandshakeAt ??
                previous?.latestHandshakeAt ??
                null,
              receivedBytes:
                observed?.receivedBytes ?? previous?.receivedBytes ?? 0n,
              sentBytes: observed?.sentBytes ?? previous?.sentBytes ?? 0n,
              observedAt: result.observedAt,
            },
          });
      }
      if (result.tunnelIpv4Backfills && result.tunnelIpv4Backfills.length > 0) {
        for (const backfill of result.tunnelIpv4Backfills) {
          await tx
            .update(vpnKeys)
            .set({ tunnelIpv4: backfill.tunnelIpv4, updatedAt: result.observedAt })
            .where(
              and(
                eq(vpnKeys.id, backfill.keyId),
                or(isNull(vpnKeys.tunnelIpv4), eq(vpnKeys.tunnelIpv4, "0.0.0.0")),
              ),
            );
        }
        await this.enqueueNodeSyncEgressInTx(tx, result.nodeId);
      }
      const mismatch =
        result.summary.missingManagedPeerCount > 0 ||
        result.summary.orphanNodePeerCount > 0;
      await tx
        .update(nodes)
        .set({
          lastSyncAt: result.observedAt,
          lastError: mismatch
            ? `Reconcile mismatch: missing=${result.summary.missingManagedPeerCount} orphan=${result.summary.orphanNodePeerCount}`
            : null,
          updatedAt: result.observedAt,
        })
        .where(eq(nodes.id, result.nodeId));
      await tx.insert(auditEvents).values({
        actorType: "system",
        action: "node.reconcile",
        targetType: "node",
        targetId: result.nodeId,
        metadata: { jobId: result.jobId, ...result.summary },
        createdAt: result.observedAt,
      });
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: result.observedAt,
          lockedAt: null,
          lastError: null,
          updatedAt: result.observedAt,
        })
        .where(eq(jobOutbox.id, result.jobId));
    });
  };

  completeNodeAgentUpdate = async (
    result: NodeAgentUpdateRequested,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      // The node has been asked, not updated. The outcome arrives through the
      // telemetry poll, which is also what clears this state if the node never
      // comes back with one.
      await tx
        .update(nodes)
        .set({
          agentUpdateState: "requested",
          agentUpdateImage: result.image,
          agentUpdateMessage: null,
          agentUpdateLog: "",
          agentUpdateAt: null,
          updatedAt: result.requestedAt,
        })
        .where(eq(nodes.id, result.nodeId));
      await tx.insert(auditEvents).values({
        actorType: "system",
        action: "node.agent-update.requested",
        targetType: "node",
        targetId: result.nodeId,
        metadata: { jobId: result.jobId, image: result.image },
        createdAt: result.requestedAt,
      });
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: result.requestedAt,
          lockedAt: null,
          lastError: null,
          updatedAt: result.requestedAt,
        })
        .where(eq(jobOutbox.id, result.jobId));
    });
  };

  completeNodeCapacityChange = async (
    result: NodeCapacityRequested,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      // The node has been asked, not changed. The outcome arrives through the
      // telemetry poll, which is also what clears this state if the node never
      // comes back with one.
      await tx
        .update(nodes)
        .set({
          capacityState: "requested",
          capacityRequestedPeers: result.maxPeers,
          capacityMessage: null,
          capacityLog: "",
          capacityAt: null,
          updatedAt: result.requestedAt,
        })
        .where(eq(nodes.id, result.nodeId));
      await tx.insert(auditEvents).values({
        actorType: "system",
        action: "node.set-capacity.requested",
        targetType: "node",
        targetId: result.nodeId,
        metadata: { jobId: result.jobId, maxPeers: result.maxPeers },
        createdAt: result.requestedAt,
      });
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: result.requestedAt,
          lockedAt: null,
          lastError: null,
          updatedAt: result.requestedAt,
        })
        .where(eq(jobOutbox.id, result.jobId));
    });
  };

  completeNodeIpv6RejectStub = async (
    result: NodeIpv6RejectStubApplied,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      await tx
        .update(nodes)
        .set({
          ipv6RejectStubEnabled: result.enabled,
          ipv6RejectStubPrefix: result.prefix,
          ipv6RejectStubState: result.state,
          ipv6RejectStubReason: result.reason,
          ipv6RejectStubObservedAt: result.observedAt,
          updatedAt: result.observedAt,
        })
        .where(eq(nodes.id, result.nodeId));
      await tx.insert(auditEvents).values({
        actorType: "system",
        action: "node.ipv6-reject-stub.applied",
        targetType: "node",
        targetId: result.nodeId,
        metadata: {
          jobId: result.jobId,
          enabled: result.enabled,
          prefix: result.prefix,
          state: result.state,
          reason: result.reason,
        },
        createdAt: result.observedAt,
      });
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: result.observedAt,
          lockedAt: null,
          lastError: null,
          updatedAt: result.observedAt,
        })
        .where(eq(jobOutbox.id, result.jobId));
    });
  };

  saveNodeAgentRelease = async (release: {
    repository: string;
    version: string;
    digest: string;
    resolvedAt: Date;
  }): Promise<void> => {
    await this.options.db
      .insert(nodeAgentReleases)
      .values(release)
      .onConflictDoUpdate({
        target: nodeAgentReleases.repository,
        set: {
          version: release.version,
          digest: release.digest,
          resolvedAt: release.resolvedAt,
        },
      });
  };

  saveBridgeAgentRelease = async (release: {
    repository: string;
    version: string;
    digest: string;
    resolvedAt: Date;
  }): Promise<void> => {
    await this.options.db
      .insert(bridgeAgentReleases)
      .values(release)
      .onConflictDoUpdate({
        target: bridgeAgentReleases.repository,
        set: {
          version: release.version,
          digest: release.digest,
          resolvedAt: release.resolvedAt,
        },
      });
  };

  // Disable one user and queue their keys for revocation, inside a transaction.
  // Shared by reconcileAccess (allowlist mode) and deactivateByEmail (targeted).
  private disableAndRevoke = async (
    tx: DbTransaction,
    user: { id: string; email: string },
  ): Promise<void> => {
    const revocableStates = [
      "provisioning",
      "active",
      "disabled",
      "failed",
    ] as const;
    await tx
      .update(users)
      .set({
        status: "disabled",
        disabledAt: new Date(),
        deactivationReason: "access_removed",
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    const keysToRevoke = await tx
      .update(vpnKeys)
      .set({ state: "revoking", updatedAt: new Date() })
      .where(
        and(
          eq(vpnKeys.ownerId, user.id),
          inArray(vpnKeys.state, [...revocableStates]),
        ),
      )
      .returning({ id: vpnKeys.id, nodeId: vpnKeys.nodeId });

    for (const key of keysToRevoke) {
      await tx.insert(jobOutbox).values({
        type: "vpn-key.revoke",
        deduplicationKey: revokeJobDedupKey(key.id, randomUUID()),
        payload: { keyId: key.id },
      });
    }

    const revokedNodeIds = [...new Set(keysToRevoke.map((key) => key.nodeId))];
    await tx.insert(auditEvents).values({
      actorType: "system",
      action: "user.access_revoked",
      targetType: "user",
      targetId: user.id,
      metadata: {
        email: user.email,
        keysQueuedForRevoke: keysToRevoke.length,
        ...(revokedNodeIds.length > 0 ? { nodeIds: revokedNodeIds } : {}),
      },
    });
  };

  reconcileAccess = async (
    allowedEmails: string[],
  ): Promise<AccessReconcileResult> => {
    // Guard: an empty allowlist almost always means the directory lookup failed.
    // Deactivating everyone in that case would be catastrophic, so do nothing.
    if (allowedEmails.length === 0) {
      return { deactivated: [], skippedAdmins: [] };
    }
    const allowed = new Set(allowedEmails.map((email) => email.toLowerCase()));

    return this.options.db.transaction(async (tx) => {
      // The probe's service account is never on the Access allowlist (it never
      // logs in), so without this filter every reconcile would disable it.
      const active = await tx
        .select({ id: users.id, email: users.email, role: users.role })
        .from(users)
        .where(and(eq(users.status, "active"), notServiceAccount));

      const deactivated: string[] = [];
      const skippedAdmins: string[] = [];

      for (const user of active) {
        if (allowed.has(user.email.toLowerCase())) continue;
        // Admins are never auto-disabled — losing the last admin would lock the
        // panel. They are surfaced for a human to offboard deliberately.
        if (user.role === "admin") {
          skippedAdmins.push(user.email);
          continue;
        }
        await this.disableAndRevoke(tx, user);
        deactivated.push(user.email);
      }

      return { deactivated, skippedAdmins };
    });
  };

  // Disable EXACTLY the given emails (active non-admins), revoking their keys.
  // Unlike reconcileAccess ("disable everyone not in the allowlist"), this
  // targets an explicit set, so a user created concurrently is never touched —
  // used by the two-way Access sync to honour a Cloudflare-side removal.
  deactivateByEmail = async (
    emails: string[],
  ): Promise<AccessReconcileResult> => {
    const targets = new Set(
      emails.map((email) => email.trim().toLowerCase()).filter(Boolean),
    );
    if (targets.size === 0) return { deactivated: [], skippedAdmins: [] };

    return this.options.db.transaction(async (tx) => {
      // Never the probe's service account, even when named explicitly.
      const active = await tx
        .select({ id: users.id, email: users.email, role: users.role })
        .from(users)
        .where(and(eq(users.status, "active"), notServiceAccount));

      const deactivated: string[] = [];
      const skippedAdmins: string[] = [];

      for (const user of active) {
        if (!targets.has(user.email.toLowerCase())) continue;
        if (user.role === "admin") {
          skippedAdmins.push(user.email);
          continue;
        }
        await this.disableAndRevoke(tx, user);
        deactivated.push(user.email);
      }

      return { deactivated, skippedAdmins };
    });
  };

  // Two-way Access sync baseline: the email set last reconciled with Cloudflare.
  getAccessSyncBaseline = async (): Promise<string[]> => {
    const [row] = await this.options.db
      .select({ emails: portalPolicy.cfAccessSyncedEmails })
      .from(portalPolicy)
      .limit(1);
    return row?.emails ?? [];
  };

  // Domains the operator has asked the panel to manage as `email_domain`
  // rules (cf_access_allowed_domains). NOT NULL default `[]`, so no fallback
  // is needed once the row exists; a missing row (Cloudflare never
  // configured) reads as "no domains desired".
  getAccessSyncDesiredDomains = async (): Promise<string[]> => {
    const [row] = await this.options.db
      .select({ domains: portalPolicy.cfAccessAllowedDomains })
      .from(portalPolicy)
      .limit(1);
    return row?.domains ?? [];
  };

  // Domain half of the two-way Access sync baseline: the domain set the panel
  // itself last wrote as `email_domain` rules. Mirrors getAccessSyncBaseline;
  // null until the first domain sync.
  getAccessSyncBaselineDomains = async (): Promise<string[]> => {
    const [row] = await this.options.db
      .select({ domains: portalPolicy.cfAccessSyncedDomains })
      .from(portalPolicy)
      .limit(1);
    return row?.domains ?? [];
  };

  setAccessSyncBaseline = async (
    emails: string[],
    domains: string[],
  ): Promise<void> => {
    // portal_policy is a singleton (id = true) that exists once Cloudflare has
    // been configured — the only path that calls this. Both baselines are
    // written in the SAME statement so a crash between them can never leave
    // one ahead of the other.
    await this.options.db
      .update(portalPolicy)
      .set({
        cfAccessSyncedEmails: emails,
        cfAccessSyncedDomains: domains,
        updatedAt: new Date(),
      })
      .where(eq(portalPolicy.id, true));
  };

  recordAccessSyncAborted = async (details: {
    candidates: string[];
    limit: number;
    activeCount: number;
    overAbsoluteCap: boolean;
    overMajority: boolean;
  }): Promise<void> => {
    await this.options.db.insert(auditEvents).values({
      actorType: "system",
      action: "access.sync_aborted",
      targetType: "access_policy",
      metadata: {
        candidateCount: details.candidates.length,
        // Capped so one anomalous run cannot write an unbounded audit row.
        candidates: details.candidates.slice(0, 50),
        limit: details.limit,
        // Which half of the blast-radius cap fired (either or both), and the
        // active-user count it was judged against — without these a
        // proportional-only abort reads as self-contradictory
        // (candidateCount under limit) to whoever opens this row.
        activeCount: details.activeCount,
        overAbsoluteCap: details.overAbsoluteCap,
        overMajority: details.overMajority,
      },
    });
  };

  // The upsert lives in @amnezia/db (armAccessSyncRow) because Task 4 arms the
  // same row from control-api's postgresRepository, inside the transaction of
  // the user mutation that triggers it -- two copies of this statement would
  // only ever drift.
  armAccessSync = async (reason: AccessSyncArmReason): Promise<void> => {
    await armAccessSyncRow(this.options.db, reason);
  };

  finishAccessSync = async (jobId: string, armId: string): Promise<void> => {
    // Complete only if nothing armed the row again while this run was in
    // flight. If something did, leave it pending so the change costs one more
    // run rather than an hour of staleness.
    await this.options.db
      .update(jobOutbox)
      .set({
        status: sql`CASE WHEN ${jobOutbox.payload} ->> 'armId' = ${armId} THEN 'completed'::outbox_status ELSE 'pending'::outbox_status END`,
        completedAt: sql`CASE WHEN ${jobOutbox.payload} ->> 'armId' = ${armId} THEN now() ELSE NULL END`,
        availableAt: sql`CASE WHEN ${jobOutbox.payload} ->> 'armId' = ${armId} THEN ${jobOutbox.availableAt} ELSE now() END`,
        attempts: 0,
        lockedAt: null,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(jobOutbox.id, jobId));
  };

  getCloudflareConfig = async (): Promise<{
    accountId: string;
    appId: string;
    policyId: string;
    apiToken: string;
  } | null> => {
    const [row] = await this.options.db.select().from(portalPolicy).limit(1);
    if (
      !row?.cfAccessAccountId ||
      !row.cfAccessAppId ||
      !row.cfAccessPolicyId ||
      !row.cfApiTokenCiphertext ||
      !row.cfApiTokenNonce ||
      !row.cfApiTokenAuthTag ||
      row.cfApiTokenKeyVersion == null
    ) {
      return null;
    }
    const apiToken = decryptSecret(
      {
        ciphertext: row.cfApiTokenCiphertext,
        nonce: row.cfApiTokenNonce,
        authTag: row.cfApiTokenAuthTag,
        keyVersion: row.cfApiTokenKeyVersion,
      },
      this.options.keyring,
    );
    return {
      accountId: row.cfAccessAccountId,
      appId: row.cfAccessAppId,
      policyId: row.cfAccessPolicyId,
      apiToken,
    };
  };

  listActiveUserEmails = async (): Promise<string[]> => {
    // People only: the probe's service account must never reach the Access
    // allowlist (nor count towards the sync's "majority removed" guard).
    const rows = await this.options.db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.status, "active"), notServiceAccount));
    return rows.map((row) => row.email);
  };

  /**
   * Whether `purgeOffboardedUsers` may run at all this cycle. Read fresh
   * every call rather than cached, unlike the worker periods in `periods.ts`:
   * maintenance already runs on an hourly-or-slower period, so one extra
   * query per run costs nothing, and it is a plain boolean rather than a
   * number, so it does not fit that module's WorkerPeriodOverrides shape.
   * `main.ts` wires this in as `createMaintenanceRunner`'s
   * `autoPurgeOffboardedUsers` resolver, which already treats a throw here as
   * "off" -- see `resolveGate` in maintenance.ts.
   */
  getAutoPurgeOffboardedUsersEnabled = async (): Promise<boolean> => {
    const [row] = await this.options.db
      .select({ enabled: portalPolicy.autoPurgeOffboardedUsers })
      .from(portalPolicy)
      .limit(1);
    return row?.enabled ?? false;
  };

  purgeOffboardedUsers = async (
    disabledBefore: Date,
  ): Promise<{ deleted: string[] }> => {
    return this.options.db.transaction(async (tx) => {
      // The eligibility rule (disabled, past the retention cutoff, no key that
      // could still hold a peer) is shared with the control API's manual purge
      // admin action -- see findOffboardedUsersEligibleForPurge in @amnezia/db
      // for why it must never fork into two copies that can disagree.
      const eligible = await findOffboardedUsersEligibleForPurge(
        tx,
        disabledBefore,
      );
      const deleted: string[] = [];
      for (const user of eligible) {
        // A key that raced into a live state since the eligibility check above
        // still blocks the user delete (FK restrict), and the whole
        // transaction rolls back — the user is retried next cycle, never
        // half-deleted with a stranded peer.
        await purgeOneOffboardedUser(tx, user.id);
        await tx.insert(auditEvents).values({
          actorType: "system",
          action: "user.deleted",
          targetType: "user",
          targetId: user.id,
          metadata: { email: user.email },
        });
        deleted.push(user.email);
      }
      return { deleted };
    });
  };

  deleteCompletedJobsBefore = async (cutoff: Date): Promise<void> => {
    await this.options.db
      .delete(jobOutbox)
      .where(
        and(
          eq(jobOutbox.status, "completed"),
          lt(jobOutbox.completedAt, cutoff),
          // The `rules.refresh` and `access.sync` rows are singletons reused
          // forever (armAccessSyncRow / the rules-refresh arm upsert into the
          // SAME row every time rather than inserting a new one) and back the
          // admin status endpoints getRulesRefreshStatus / getAccessSyncStatus.
          // Deleting either makes the admin UI report that job as "idle" and
          // loses the last run's error, so both are spared no matter their
          // status or age.
          ne(jobOutbox.deduplicationKey, RULES_REFRESH_DEDUPLICATION_KEY),
          ne(jobOutbox.deduplicationKey, ACCESS_SYNC_DEDUPLICATION_KEY),
        ),
      );
  };

  rearmStuckRevokes = async (): Promise<{ rearmed: number }> => {
    return this.options.db.transaction(async (tx) => {
      // A `vpn-key.revoke` job already live for this key -- stops a second job
      // stacking on one already in flight.
      const liveRevokeJob = tx
        .select({ one: sql`1` })
        .from(jobOutbox)
        .where(
          and(
            eq(jobOutbox.type, "vpn-key.revoke"),
            sql`${jobOutbox.payload} ->> 'keyId' = ${vpnKeys.id}::text`,
            inArray(jobOutbox.status, ["pending", "processing"]),
          ),
        );
      // How many `vpn-key.revoke` jobs for this key have already exhausted
      // their retries and failed. `failed` rows are never pruned (Fix 1 above
      // only prunes `completed`), so this count is monotonic and survives any
      // future retention change: 5 sweeps x 10 attempts is at most 50 contacts
      // with the node, then the key is left to a human. This IS the permanent
      // stop -- without it a node that always 500s would be re-armed forever.
      const failedRevokeJobCount = tx
        .select({ value: count() })
        .from(jobOutbox)
        .where(
          and(
            eq(jobOutbox.type, "vpn-key.revoke"),
            sql`${jobOutbox.payload} ->> 'keyId' = ${vpnKeys.id}::text`,
            eq(jobOutbox.status, "failed"),
          ),
        );
      const candidates = await tx
        .select({ id: vpnKeys.id })
        .from(vpnKeys)
        .innerJoin(nodes, eq(nodes.id, vpnKeys.nodeId))
        .where(
          and(
            eq(vpnKeys.state, "revoking"),
            eq(nodes.enabled, true),
            // THE hot-loop guard. `last_sync_at` is moved only by the
            // telemetry poller and by `completeNodeReconcile`, so a node that
            // is genuinely gone stops advancing it and its keys are never
            // re-armed again. Without this a dead node's keys would be
            // retried forever.
            gt(nodes.lastSyncAt, sql`now() - interval '30 minutes'`),
            notExists(liveRevokeJob),
            lt(failedRevokeJobCount, 5),
          ),
        )
        // Caps one sweep's blast radius.
        .limit(REARM_STUCK_REVOKES_LIMIT);

      for (const key of candidates) {
        await tx.insert(jobOutbox).values({
          type: "vpn-key.revoke",
          deduplicationKey: revokeJobDedupKey(key.id, randomUUID()),
          payload: { keyId: key.id },
        });
      }
      if (candidates.length > 0) {
        await tx.insert(auditEvents).values({
          actorType: "system",
          action: "vpn_key.revoke_rearmed",
          targetType: "vpn_key",
          metadata: { rearmedCount: candidates.length },
        });
      }
      return { rearmed: candidates.length };
    });
  };

  completeProvision = async ({
    jobId,
    keyId,
    publicKey,
    vpnConfig,
    tunnelIpv4,
  }: {
    jobId: string;
    keyId: string;
    publicKey: string;
    vpnConfig: string;
    tunnelIpv4?: string | null;
  }): Promise<void> => {
    const encrypted = encryptSecret(
      vpnConfig,
      this.options.keyring,
      this.options.activeKeyVersion,
    );
    await this.options.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(vpnKeys)
        .set({
          publicKey,
          state: "active",
          ...(tunnelIpv4 !== undefined ? { tunnelIpv4 } : {}),
          configCiphertext: encrypted.ciphertext,
          configNonce: encrypted.nonce,
          configAuthTag: encrypted.authTag,
          configKeyVersion: encrypted.keyVersion,
          configUpdatedAt: sql`greatest(${vpnKeys.configUpdatedAt}, clock_timestamp())`,
          failureReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(vpnKeys.id, keyId), eq(vpnKeys.state, "provisioning")))
        .returning({ id: vpnKeys.id, nodeId: vpnKeys.nodeId, protocol: vpnKeys.protocol });
      if (!updated) throw new Error("Provisioning key changed state before completion");
      if (updated.protocol === "awg3") {
        const [node] = await tx
          .select({ egressMode: nodes.egressMode, egressDaemonState: nodes.egressDaemonState })
          .from(nodes)
          .where(eq(nodes.id, updated.nodeId))
          .limit(1);
        if (node && (node.egressMode === "routed" || node.egressDaemonState === "conflict")) {
          await this.enqueueNodeSyncEgressInTx(tx, updated.nodeId);
        }
      }
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: new Date(),
          lockedAt: null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(jobOutbox.id, jobId));
    });
  };

  completeLifecycle = async (
    jobId: string,
    keyId: string,
    state: WorkerKeyContext["state"],
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(vpnKeys)
        .set({
          state,
          ...(state === "revoked" ? { tunnelIpv4: null } : {}),
          revokedAt: state === "revoked" ? new Date() : undefined,
          updatedAt: new Date(),
        })
        .where(eq(vpnKeys.id, keyId))
        .returning({ id: vpnKeys.id, nodeId: vpnKeys.nodeId, protocol: vpnKeys.protocol });
      if (updated?.protocol === "awg3") {
        const [node] = await tx
          .select({ egressMode: nodes.egressMode, egressDaemonState: nodes.egressDaemonState })
          .from(nodes)
          .where(eq(nodes.id, updated.nodeId))
          .limit(1);
        if (node && (node.egressMode === "routed" || node.egressDaemonState === "conflict")) {
          await this.enqueueNodeSyncEgressInTx(tx, updated.nodeId);
        }
      }
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: new Date(),
          lockedAt: null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(jobOutbox.id, jobId));
    });
  };

  completeJob = async (jobId: string): Promise<void> => {
    await this.options.db
      .update(jobOutbox)
      .set({
        status: "completed",
        completedAt: new Date(),
        lockedAt: null,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(jobOutbox.id, jobId));
  };

  retryJob = async (jobId: string, reason: string): Promise<void> => {
    const job = (
      await this.options.db
        .select({ attempts: jobOutbox.attempts })
        .from(jobOutbox)
        .where(eq(jobOutbox.id, jobId))
        .limit(1)
    )[0];
    const delaySeconds = Math.min(300, 2 ** Math.min(job?.attempts ?? 1, 8));
    await this.options.db
      .update(jobOutbox)
      .set({
        status: "pending",
        availableAt: new Date(Date.now() + delaySeconds * 1_000),
        lockedAt: null,
        lastError: cleanReason(reason),
        updatedAt: new Date(),
      })
      .where(eq(jobOutbox.id, jobId));
  };

  failJob = async (jobId: string, reason: string): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      const job = (
        await tx
          .select({ type: jobOutbox.type, payload: jobOutbox.payload })
          .from(jobOutbox)
          .where(eq(jobOutbox.id, jobId))
          .limit(1)
      )[0];
      await tx
        .update(jobOutbox)
        .set({
          status: "failed",
          lockedAt: null,
          lastError: cleanReason(reason),
          updatedAt: new Date(),
        })
        .where(eq(jobOutbox.id, jobId));
      const keyId = job?.payload.keyId;
      if (typeof keyId === "string") {
        // `failed` means "this key never came into existence" -- a provision
        // that did not complete. A revoke that did not complete is a different
        // thing: the owner asked for the key to be gone, and the request is
        // still outstanding. Moving it to `failed` used to surface a key the
        // user had just deleted, labelled "Error", that could not be deleted
        // again. It stays in `revoking` and only records why the attempt
        // failed, so the retry paths still recognise it.
        await tx
          .update(vpnKeys)
          .set({
            state: "failed",
            failureReason: cleanReason(reason),
            updatedAt: new Date(),
          })
          .where(
            and(eq(vpnKeys.id, keyId), eq(vpnKeys.state, "provisioning")),
          );
        await tx
          .update(vpnKeys)
          .set({ failureReason: cleanReason(reason), updatedAt: new Date() })
          .where(and(eq(vpnKeys.id, keyId), eq(vpnKeys.state, "revoking")));
      }
      if (job?.type === NODE_SWITCH_EGRESS_MODE_JOB_TYPE) {
        const nodeId = job.payload.nodeId;
        if (typeof nodeId === "string") {
          const now = new Date();
          await tx
            .update(nodes)
            .set({
              egressModeState: "failed",
              egressModeMessage: cleanReason(reason).slice(0, 300),
              egressModeAt: now,
              updatedAt: now,
            })
            .where(and(eq(nodes.id, nodeId), eq(nodes.egressModeState, "switching")));
        }
      }
    });
  };

  listTelemetryNodes = async (): Promise<TelemetryNode[]> => {
    const [rows, exitRows] = await Promise.all([
      this.options.db
        .select({ node: nodes, key: vpnKeys })
        .from(nodes)
        .leftJoin(
          vpnKeys,
          and(
            eq(vpnKeys.nodeId, nodes.id),
            inArray(vpnKeys.state, ["active", "disabled", "revoking"]),
          ),
        )
        .where(eq(nodes.enabled, true))
        .orderBy(nodes.name),
      this.options.db
        .select({
          id: nodeEgressIps.id,
          nodeId: nodeEgressIps.nodeId,
          ipv4: nodeEgressIps.ipv4,
          enabled: nodeEgressIps.enabled,
          hostState: nodeEgressIps.hostState,
        })
        .from(nodeEgressIps)
        .where(eq(nodeEgressIps.enabled, true))
        .orderBy(nodeEgressIps.routingTableId, nodeEgressIps.ipv4),
    ]);
    const activeExitsByNode = new Map<string, Array<{ id: string; ipv4: string }>>();
    for (const exit of exitRows) {
      if (exit.hostState === "missing_ip" || exit.hostState === "disabled") continue;
      const list = activeExitsByNode.get(exit.nodeId) ?? [];
      list.push({ id: exit.id, ipv4: exit.ipv4 });
      activeExitsByNode.set(exit.nodeId, list);
    }
    const result = new Map<string, TelemetryNode>();
    for (const row of rows) {
      let node = result.get(row.node.id);
      if (!node) {
        node = {
          id: row.node.id,
          baseUrl: row.node.apiBaseUrl,
          apiKey: decryptSecret(
            {
              ciphertext: row.node.credentialsCiphertext,
              nonce: row.node.credentialsNonce,
              authTag: row.node.credentialsAuthTag,
              keyVersion: row.node.credentialsKeyVersion,
            },
            this.options.keyring,
          ),
          keys: [],
          // Carried into the poll so it can tell whether this node's address is
          // already known and skip the DNS lookup.
          publicHost: row.node.publicHost,
          publicIp: row.node.publicIp,
          // Only a node with an update in flight is asked about one, so a fleet
          // with nothing to update costs no extra request per tick.
          agentUpdateState: row.node.agentUpdateState,
          // Same again for a capacity change in flight.
          capacityState: row.node.capacityState,
          // Whether this node takes part in service checks at all, and which it
          // skips. Read here rather than joined per check: the poll already has
          // the node row, and a check the node does not run must never be
          // dispatched to it.
          checksEnabled: row.node.checksEnabled,
          disabledCheckIds: row.node.disabledCheckIds ?? [],
          egressMode: row.node.egressMode,
          activeExitIps: activeExitsByNode.get(row.node.id) ?? [],
        };
        result.set(row.node.id, node);
      }
      if (row.key) {
        node.keys.push({
          keyId: row.key.id,
          publicKey: row.key.publicKey,
          nodeLabel: row.key.nodeLabel,
        });
      }
    }
    return [...result.values()];
  };

  recordNodeSnapshot = async (snapshot: NodeSnapshot): Promise<void> => {
    // Resolved BEFORE the transaction opens, never inside it: the resolver
    // reads the panel's settings row, and doing that while this transaction
    // already holds a pool connection is how a small pool deadlocks itself.
    const metricsSampleMs =
      (await resolveSeconds(
        this.options.metricsSampleSec,
        this.options.periodDefaults?.nodeMetricsSampleSec ??
          DEFAULT_METRICS_SAMPLE_SEC,
      )) * 1_000;
    const peerSampleMs =
      (await resolveSeconds(
        this.options.peerSampleSec,
        this.options.periodDefaults?.peerSampleSec ??
          DEFAULT_PEER_SAMPLE_INTERVAL_MS / 1_000,
      )) * 1_000;
    // Set when the primary address moved on a node with checks on; the probe
    // run is queued once this transaction commits (`requestReachabilityRun`).
    let addressMoved = false;
    await this.options.db.transaction(async (tx) => {
      const node = (
        await tx.select().from(nodes).where(eq(nodes.id, snapshot.nodeId)).limit(1).for("no key update")
      )[0];
      if (!node) return;
      const supportedProtocols = protocolsFromAgent(snapshot.server.protocols);
      // A host change invalidates the stored IP: it answers for the PREVIOUS
      // name, not a good value a lookup failed to refresh. Blanking it is what
      // makes the next tick look the new host up (telemetry.ts:285) and what
      // stops users being handed the old server's address. Guarded on a
      // non-null new host for the same reason telemetry is: an agent that
      // stops reporting a host has not moved.
      const hostChanged =
        snapshot.publicHost !== null && snapshot.publicHost !== node.publicHost;
      // Only defer mirroring IPv6 reject stub telemetry while an outbox job for
      // this node is genuinely still pending/processing. If a job permanently
      // failed (`status = 'failed'`), telemetry reconciles the real node state
      // instead of leaving the UI switch stuck at "pending".
      const hasPendingIpv6StubJob =
        node.ipv6RejectStubState === "pending" &&
        (
          await tx
            .select({ id: jobOutbox.id })
            .from(jobOutbox)
            .where(
              and(
                eq(jobOutbox.type, NODE_IPV6_REJECT_STUB_JOB_TYPE),
                inArray(jobOutbox.status, ["pending", "processing"]),
                sql`${jobOutbox.payload}->>'nodeId' = ${snapshot.nodeId}`,
              ),
            )
            .limit(1)
        ).length > 0;
      await tx
        .update(nodes)
        .set({
          capabilities: {
            ...node.capabilities,
            reportedMaxPeers: snapshot.server.maxPeers,
            reportedTotalPeers: snapshot.server.totalPeers,
            healthz: true,
            serverStatus: true,
            serverLoad: true,
            diskMetrics: snapshot.load.disk !== null,
            networkMetrics: snapshot.load.network !== null,
            dockerMetrics: snapshot.load.docker !== null,
            freeMemoryAtLeast200MiB:
              snapshot.load.memory.freeBytes >= 200 * 1024 * 1024,
            // Protocol availability reported by the node agent, used by the
            // control API to offer only the protocols a node actually runs.
            awg2: supportedProtocols.includes("awg2"),
            awg3: supportedProtocols.includes("awg3"),
          },
          // What the agent says it is. An agent too old to report it sends
          // nothing, and `undefined` here leaves the stored value alone rather
          // than blanking it: a node briefly answered by an older build should
          // not erase a version the panel already knows.
          ...(snapshot.server.agentVersion === undefined
            ? {}
            : { agentVersion: snapshot.server.agentVersion }),
          // The host is what the node reported this poll, including null when
          // it stops reporting one, so it is written unconditionally.
          publicHost: snapshot.publicHost,
          // The IP is not: a null here means "no new answer" — either the
          // address was already known and no lookup was made, or the lookup
          // failed. Writing it would blank a good value and make the admin card
          // flicker between an address and "not resolved". The timestamp
          // records when the address was LEARNED, not how fresh it is; a node's
          // public address does not change, so there is nothing to go stale.
          // The exception is a host change with a failed lookup: the stored IP
          // then answers for the PREVIOUS host, not a good value that a lookup
          // failed to refresh, and must be blanked (see hostChanged below).
          ...(snapshot.publicIp === null
            ? hostChanged
              ? { publicIp: null, publicIpResolvedAt: null }
              : {}
            : {
                publicIp: snapshot.publicIp,
                publicIpResolvedAt: snapshot.observedAt,
              }),
          // undefined means the node was not asked this tick, so the stored
          // state is left alone; null means the agent does not serve the route,
          // which ends the wait rather than leaving the card spinning forever.
          ...(snapshot.agentUpdate === undefined
            ? {}
            : snapshot.agentUpdate === null
              ? {
                  agentUpdateState: "failed" as const,
                  agentUpdateMessage:
                    "The node-agent does not serve /server/update",
                  agentUpdateAt: snapshot.observedAt,
                }
              : {
                  agentUpdateState: snapshot.agentUpdate.state,
                  agentUpdateImage:
                    snapshot.agentUpdate.image ?? node.agentUpdateImage,
                  agentUpdateMessage: snapshot.agentUpdate.message ?? null,
                  agentUpdateLog: snapshot.agentUpdate.log,
                  agentUpdateAt: snapshot.agentUpdate.updatedAt
                    ? new Date(snapshot.agentUpdate.updatedAt)
                    : null,
                }),
          // The same three cases for capacity.
          ...(snapshot.capacity === undefined
            ? {}
            : snapshot.capacity === null
              ? {
                  capacityState: "failed" as const,
                  capacityMessage:
                    "The node-agent does not serve /server/capacity",
                  capacityAt: snapshot.observedAt,
                }
              : {
                  capacityState: snapshot.capacity.state,
                  capacityRequestedPeers:
                    snapshot.capacity.requestedMaxPeers ??
                    node.capacityRequestedPeers,
                  capacityMessage: snapshot.capacity.message ?? null,
                  capacityLog: snapshot.capacity.log,
                  capacityAt: snapshot.capacity.updatedAt
                    ? new Date(snapshot.capacity.updatedAt)
                    : null,
                }),
          // Mirror observed IPv6 reject stub status unless a toggle job is in
          // flight (`pending`), so stale telemetry cannot overwrite a pending change.
          ...(hasPendingIpv6StubJob
            ? {}
            : snapshot.server.ipv6RejectStub === undefined
              ? {
                  ipv6RejectStubState: "unsupported" as const,
                  ipv6RejectStubReason: "agent_unsupported",
                  ipv6RejectStubObservedAt: snapshot.observedAt,
                }
              : snapshot.server.ipv6RejectStub === null
                ? {
                    ipv6RejectStubState: "unsupported" as const,
                    ipv6RejectStubReason: "awg3_unavailable",
                    ipv6RejectStubObservedAt: snapshot.observedAt,
                  }
                : (() => {
                    const stub = snapshot.server.ipv6RejectStub;
                    const observedState: NodeIpv6RejectStubState =
                      !stub.supported
                        ? "unsupported"
                        : stub.enabled && stub.active
                          ? "active"
                          : !stub.enabled && !stub.active
                            ? "off"
                            : "error";
                    return {
                      ipv6RejectStubEnabled: stub.enabled,
                      ipv6RejectStubPrefix: stub.prefix,
                      ipv6RejectStubState: observedState,
                      ipv6RejectStubReason: stub.reason,
                      ipv6RejectStubObservedAt: snapshot.observedAt,
                    };
                  })()),
          lastHealthAt: snapshot.observedAt,
          lastSyncAt: snapshot.observedAt,
          lastError: null,
          updatedAt: snapshot.observedAt,
        })
        .where(eq(nodes.id, snapshot.nodeId));

      if (supportedProtocols.includes("awg3") && snapshot.publicIp && isIpv4Literal(snapshot.publicIp)) {
        const moved = await syncResolvedPrimaryEndpoint(tx, node, snapshot.publicIp);
        addressMoved = moved && node.reachabilityEnabled;
        // Implicit exits and entry marks are built from endpoint addresses, so
        // the host must learn the new one whether or not checks are on.
        if (moved && node.egressMode === "routed") {
          await this.enqueueNodeSyncEgressInTx(tx, node.id);
        }
      }

      if (node.egressModeState !== "switching") {
        if (snapshot.server.egressReport) {
          await this.mirrorNodeEgressReportInTx(
            tx,
            node,
            snapshot.server.egressReport,
            snapshot.observedAt,
            { selfHealOnDegraded: true },
          );
        } else if (snapshot.server.egressReport === null) {
          await tx
            .update(nodes)
            .set({
              egressDaemonState: "unavailable",
              egressObservedAt: snapshot.observedAt,
            })
            .where(eq(nodes.id, snapshot.nodeId));
        }
      }

      // Host metrics: one current row per node, replaced every tick, plus a
      // downsampled history row. They are written inside the same transaction
      // as the node row above, so a card never shows a fresh lastHealthAt next
      // to metrics from the previous tick.
      const metricsRow = toNodeMetricsRow(snapshot);
      await tx
        .insert(nodeMetricsCurrent)
        .values(metricsRow)
        // nodeId is the conflict target, so setting it to the value it already
        // has is a no-op and the row can be reused as the update verbatim.
        .onConflictDoUpdate({
          target: nodeMetricsCurrent.nodeId,
          set: metricsRow,
        });

      const [latestSample] = await tx
        .select({ sampledAt: nodeMetricsSamples.sampledAt })
        .from(nodeMetricsSamples)
        .where(eq(nodeMetricsSamples.nodeId, snapshot.nodeId))
        .orderBy(desc(nodeMetricsSamples.sampledAt))
        .limit(1);
      if (
        shouldStoreMetricsSample(
          snapshot.observedAt,
          latestSample?.sampledAt ?? null,
          metricsSampleMs,
        )
      ) {
        // Deliberately a subset of the current row: this table grows per node
        // per period forever, and the rest is either constant or only
        // interesting as its latest value.
        await tx.insert(nodeMetricsSamples).values({
          nodeId: snapshot.nodeId,
          sampledAt: snapshot.observedAt,
          load1: metricsRow.load1 ?? null,
          cpuUsedPercent: metricsRow.cpuUsedPercent ?? null,
          memAvailableBytes: metricsRow.memAvailableBytes ?? null,
          swapUsedBytes: metricsRow.swapUsedBytes ?? null,
          diskUsedPercent: metricsRow.diskUsedPercent ?? null,
          agentPidsCurrent: metricsRow.agentPidsCurrent ?? null,
          awg3Peers: metricsRow.awg3Peers ?? null,
        });
      }

      const observedKeyIds = new Set(snapshot.peers.map((peer) => peer.keyId));
      const missingRows = await tx
        .select({ current: peerCurrent })
        .from(vpnKeys)
        .innerJoin(peerCurrent, eq(peerCurrent.keyId, vpnKeys.id))
        .where(
          and(
            eq(vpnKeys.nodeId, snapshot.nodeId),
            inArray(vpnKeys.state, ["active", "disabled", "revoking"]),
          ),
        );
      const observations = [...snapshot.peers];
      for (const { current } of missingRows) {
        if (observedKeyIds.has(current.keyId)) continue;
        observations.push({
          keyId: current.keyId,
          online: false,
          endpoint: null,
          latestHandshakeAt: current.latestHandshakeAt,
          receivedBytes: current.receivedBytes,
          sentBytes: current.sentBytes,
          observedAt: snapshot.observedAt,
        });
      }
      for (const observation of observations) {
        await this.storePeerObservation(tx, observation, peerSampleMs);
      }
    });
    if (addressMoved && !(await requestReachabilityRun(this.options.db))) {
      console.warn("reachability: could not queue a probe run; the scheduled run measures the new address");
    }
  };

  private readonly storePeerObservation = async (
    tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
    observation: PeerObservation,
    peerSampleMs: number,
  ): Promise<void> => {
    const latestSample = (
      await tx
        .select()
        .from(peerSamples)
        .where(eq(peerSamples.keyId, observation.keyId))
        .orderBy(desc(peerSamples.sampledAt))
        .limit(1)
    )[0];
    await tx
      .insert(peerCurrent)
      .values({
        keyId: observation.keyId,
        online: observation.online,
        endpoint: observation.endpoint,
        latestHandshakeAt: observation.latestHandshakeAt,
        receivedBytes: observation.receivedBytes,
        sentBytes: observation.sentBytes,
        observedAt: observation.observedAt,
      })
      .onConflictDoUpdate({
        target: peerCurrent.keyId,
        set: {
          online: observation.online,
          endpoint: observation.endpoint,
          latestHandshakeAt: observation.latestHandshakeAt,
          receivedBytes: observation.receivedBytes,
          sentBytes: observation.sentBytes,
          observedAt: observation.observedAt,
        },
      });
    if (observation.latestHandshakeAt) {
      await tx
        .update(vpnKeys)
        .set({
          lastUsedAt: observation.latestHandshakeAt,
          updatedAt: observation.observedAt,
        })
        .where(eq(vpnKeys.id, observation.keyId));
    }
    const previous = latestSample
      ? {
          keyId: latestSample.keyId,
          online: latestSample.online,
          endpoint: latestSample.endpoint,
          latestHandshakeAt: latestSample.latestHandshakeAt,
          receivedBytes: latestSample.receivedBytes,
          sentBytes: latestSample.sentBytes,
          observedAt: latestSample.sampledAt,
        }
      : null;
    if (shouldStoreSample(observation, previous, peerSampleMs)) {
      await tx.insert(peerSamples).values({
        keyId: observation.keyId,
        online: observation.online,
        endpoint: observation.endpoint,
        latestHandshakeAt: observation.latestHandshakeAt,
        receivedBytes: observation.receivedBytes,
        sentBytes: observation.sentBytes,
        sampledAt: observation.observedAt,
      });
    }
  };

  recordNodeFailure = async (
    nodeId: string,
    observedAt: Date,
    reason: string,
  ): Promise<void> => {
    await this.options.db
      .update(nodes)
      .set({ lastError: cleanReason(reason), updatedAt: observedAt })
      .where(eq(nodes.id, nodeId));
  };

  listServiceChecks = async (): Promise<{
    checks: NodeServiceCheck[];
    previousByNode: Map<string, Map<string, PreviousResult>>;
    previousByEgressIp: Map<string, Map<string, PreviousResult>>;
  }> => {
    // Three reads per tick for the whole fleet, not N per node/exit: the definitions
    // are shared, and the results tables hold one row per target and check.
    const [definitions, results, egressResults] = await Promise.all([
      this.options.db
        .select({
          id: nodeServiceChecks.id,
          name: nodeServiceChecks.name,
          probe: nodeServiceChecks.probe,
          assertions: nodeServiceChecks.assertions,
          intervalSec: nodeServiceChecks.intervalSec,
          enabled: nodeServiceChecks.enabled,
          nextDueAt: nodeServiceChecks.nextDueAt,
        })
        .from(nodeServiceChecks),
      this.options.db
        .select({
          nodeId: nodeServiceCheckResults.nodeId,
          checkId: nodeServiceCheckResults.checkId,
          status: nodeServiceCheckResults.status,
          checkedAt: nodeServiceCheckResults.checkedAt,
          failingSince: nodeServiceCheckResults.failingSince,
        })
        .from(nodeServiceCheckResults),
      this.options.db
        .select({
          egressIpId: nodeEgressServiceCheckResults.egressIpId,
          checkId: nodeEgressServiceCheckResults.checkId,
          status: nodeEgressServiceCheckResults.status,
          checkedAt: nodeEgressServiceCheckResults.checkedAt,
          failingSince: nodeEgressServiceCheckResults.failingSince,
        })
        .from(nodeEgressServiceCheckResults),
    ]);

    const previousByNode = new Map<string, Map<string, PreviousResult>>();
    for (const row of results) {
      const perNode =
        previousByNode.get(row.nodeId) ?? new Map<string, PreviousResult>();
      perNode.set(row.checkId, {
        status: row.status,
        checkedAt: row.checkedAt,
        failingSince: row.failingSince,
      });
      previousByNode.set(row.nodeId, perNode);
    }

    const previousByEgressIp = new Map<string, Map<string, PreviousResult>>();
    for (const row of egressResults) {
      const perExit =
        previousByEgressIp.get(row.egressIpId) ?? new Map<string, PreviousResult>();
      perExit.set(row.checkId, {
        status: row.status,
        checkedAt: row.checkedAt,
        failingSince: row.failingSince,
      });
      previousByEgressIp.set(row.egressIpId, perExit);
    }

    return {
      checks: definitions.map((row) => ({
        ...row,
        assertions: row.assertions ?? [],
      })),
      previousByNode,
      previousByEgressIp,
    };
  };

  recordServiceCheckResults = async (
    rows: ServiceCheckResultRow[],
  ): Promise<void> => {
    if (rows.length === 0) return;
    // One row per (node, check): the latest result IS the schedule, so there is
    // no history table here and nothing to prune.
    await this.options.db
      .insert(nodeServiceCheckResults)
      .values(rows)
      .onConflictDoUpdate({
        target: [nodeServiceCheckResults.nodeId, nodeServiceCheckResults.checkId],
        set: {
          status: sql`excluded.status`,
          httpStatus: sql`excluded.http_status`,
          latencyMs: sql`excluded.latency_ms`,
          detail: sql`excluded.detail`,
          finalUrl: sql`excluded.final_url`,
          checkedAt: sql`excluded.checked_at`,
          failingSince: sql`excluded.failing_since`,
        },
      });
  };

  recordEgressServiceCheckResults = async (
    rows: EgressServiceCheckResultRow[],
  ): Promise<void> => {
    if (rows.length === 0) return;
    await this.options.db
      .insert(nodeEgressServiceCheckResults)
      .values(rows)
      .onConflictDoUpdate({
        target: [nodeEgressServiceCheckResults.egressIpId, nodeEgressServiceCheckResults.checkId],
        set: {
          status: sql`excluded.status`,
          httpStatus: sql`excluded.http_status`,
          latencyMs: sql`excluded.latency_ms`,
          detail: sql`excluded.detail`,
          finalUrl: sql`excluded.final_url`,
          checkedAt: sql`excluded.checked_at`,
          failingSince: sql`excluded.failing_since`,
        },
      });
  };

  loadNodeEgressSyncContext = async (
    nodeId: string,
  ): Promise<NodeEgressSyncContext | null> => {
    const [node] = await this.options.db
      .select()
      .from(nodes)
      .where(eq(nodes.id, nodeId))
      .limit(1);
    if (!node) return null;
    const [exits, endpoints, keys] = await Promise.all([
      this.options.db
        .select()
        .from(nodeEgressIps)
        .where(eq(nodeEgressIps.nodeId, nodeId))
        .orderBy(asc(nodeEgressIps.routingTableId), asc(nodeEgressIps.ipv4)),
      this.options.db
        .select({
          id: nodeVpnEndpoints.id,
          ordinal: nodeVpnEndpoints.ordinal,
          address: nodeVpnEndpoints.address,
          egressIpId: nodeVpnEndpoints.egressIpId,
          enabled: nodeVpnEndpoints.enabled,
        })
        .from(nodeVpnEndpoints)
        .where(eq(nodeVpnEndpoints.nodeId, nodeId))
        .orderBy(asc(nodeVpnEndpoints.ordinal)),
      this.options.db
        .select({
          keyId: vpnKeys.id,
          state: vpnKeys.state,
          protocol: vpnKeys.protocol,
          endpointId: vpnKeys.endpointId,
          tunnelIpv4: vpnKeys.tunnelIpv4,
          publicKey: vpnKeys.publicKey,
          nodeLabel: vpnKeys.nodeLabel,
        })
        .from(vpnKeys)
        .where(
          and(
            eq(vpnKeys.nodeId, nodeId),
            eq(vpnKeys.protocol, "awg3"),
            inArray(vpnKeys.state, ["active", "disabled"]),
          ),
        ),
    ]);
    return {
      node: {
        id: node.id,
        publicIp: node.publicIp,
        egressBlockSmtp: node.egressBlockSmtp,
        egressIsolatePrivate: node.egressIsolatePrivate,
        egressDefaultIpId: node.egressDefaultIpId,
        baseUrl: node.apiBaseUrl,
        apiKey: decryptSecret(
          {
            ciphertext: node.credentialsCiphertext,
            nonce: node.credentialsNonce,
            authTag: node.credentialsAuthTag,
            keyVersion: node.credentialsKeyVersion,
          },
          this.options.keyring,
        ),
        egressMode: node.egressMode,
      },
      exits: exits.map((exit) => ({
        id: exit.id,
        ipv4: exit.ipv4,
        interfaceName: exit.interfaceName,
        gatewayIpv4: exit.gatewayIpv4,
        routingTableId: exit.routingTableId,
        dnsPrimary: exit.dnsPrimary,
        dnsSecondary: exit.dnsSecondary,
        amneziaDnsDnat: exit.amneziaDnsDnat,
        enforceDnsDnat: exit.enforceDnsDnat,
        enabled: exit.enabled,
      })),
      endpoints,
      keys,
    };
  };

  backfillKeyTunnelIpv4s = async (
    backfills: Array<{ keyId: string; tunnelIpv4: string }>,
    observedAt: Date,
  ): Promise<void> => {
    if (backfills.length === 0) return;
    await this.options.db.transaction(async (tx) => {
      for (const backfill of backfills) {
        await tx
          .update(vpnKeys)
          .set({ tunnelIpv4: backfill.tunnelIpv4, updatedAt: observedAt })
          .where(
            and(
              eq(vpnKeys.id, backfill.keyId),
              or(isNull(vpnKeys.tunnelIpv4), eq(vpnKeys.tunnelIpv4, "0.0.0.0")),
            ),
          );
      }
    });
  };

  mirrorNodeEgressReport = async (
    nodeId: string,
    report: HostNetworkReport,
    observedAt: Date,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      const [node] = await tx
        .select({
          id: nodes.id,
          name: nodes.name,
          egressMode: nodes.egressMode,
          egressDaemonState: nodes.egressDaemonState,
        })
        .from(nodes)
        .where(eq(nodes.id, nodeId))
        .limit(1);
      if (!node) return;
      await this.mirrorNodeEgressReportInTx(tx, node, report, observedAt);
    });
  };

  markNodeEgressUnavailable = async (nodeId: string, observedAt: Date): Promise<void> => {
    await this.options.db
      .update(nodes)
      .set({
        egressDaemonState: "unavailable",
        egressObservedAt: observedAt,
        updatedAt: observedAt,
      })
      .where(eq(nodes.id, nodeId));
  };

  completeNodeEgressModeSwitch = async (
    result: NodeEgressModeSwitchResult,
  ): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      const [node] = await tx
        .select({
          id: nodes.id,
          name: nodes.name,
          egressMode: nodes.egressMode,
          egressDaemonState: nodes.egressDaemonState,
        })
        .from(nodes)
        .where(eq(nodes.id, result.nodeId))
        .limit(1);
      if (node) {
        const finalMode =
          result.state === "idle"
            ? result.mode
            : (result.report?.observedMode ?? result.previousMode ?? node.egressMode);
        await tx
          .update(nodes)
          .set({
            egressMode: finalMode,
            egressModeState: result.state,
            egressModeMessage: result.message?.slice(0, 300) ?? null,
            egressModeAt: result.observedAt,
            updatedAt: result.observedAt,
          })
          .where(eq(nodes.id, result.nodeId));
        if (result.report) {
          await this.mirrorNodeEgressReportInTx(
            tx,
            { ...node, egressMode: finalMode },
            result.report,
            result.observedAt,
          );
        }
        if (result.state === "idle" && finalMode !== node.egressMode) {
          // An open incident stays, so it still ends with one recovery message.
          await tx
            .update(nodeVpnEndpoints)
            .set({
              probeObservedEgressIp: null,
              probeEgressMatch: null,
              probeStatus: null,
              probeLevels: null,
              probeCheckedAt: null,
              probeConsecutiveFailures: 0,
              probeFailingSince: null,
              probeDetail: null,
              revision: sql`${nodeVpnEndpoints.revision} + 1`,
            })
            .where(eq(nodeVpnEndpoints.nodeId, result.nodeId));
          if (finalMode === "masquerade") {
            const egressIpRows = await tx
              .select({ id: nodeEgressIps.id })
              .from(nodeEgressIps)
              .where(eq(nodeEgressIps.nodeId, result.nodeId));
            if (egressIpRows.length > 0) {
              await tx
                .delete(nodeEgressServiceCheckResults)
                .where(
                  inArray(
                    nodeEgressServiceCheckResults.egressIpId,
                    egressIpRows.map((row) => row.id),
                  ),
                );
            }
          }
        }
        await tx.insert(auditEvents).values({
          actorType: "system",
          action: "node.egress_mode_switch_finished",
          targetType: "node",
          targetId: result.nodeId,
          metadata: {
            requestedMode: result.mode,
            finalMode,
            state: result.state,
            message: result.message,
          },
          createdAt: result.observedAt,
        });
      }
      await tx
        .update(jobOutbox)
        .set({
          status: "completed",
          completedAt: result.observedAt,
          lockedAt: null,
          lastError: null,
          updatedAt: result.observedAt,
        })
        .where(eq(jobOutbox.id, result.jobId));
    });
  };

  rollUpSamplesSince = async (
    since: Date,
    period: RollupPeriod,
  ): Promise<TrafficRollup[]> => {
    // The window plus, per key, the last sample before it: that one is only
    // ever a `lag` baseline, never a bucket of its own (it has no predecessor
    // here), exactly like the first sample of a key with no history.
    // `date_trunc(unit, ts, 'UTC')` buckets in UTC whatever the session's
    // TimeZone is. Dates go in as ISO text: see the note on binding a Date in
    // a `sql` template in @amnezia/db.
    const sinceText = since.toISOString();
    const rows = await this.options.db.execute<{
      key_id: string;
      bucket_start: Date | string;
      received_bytes: string | number | bigint;
      sent_bytes: string | number | bigint;
    }>(sql`
      with window_samples as (
        select key_id, sampled_at, received_bytes, sent_bytes
        from (
          select distinct on (key_id) key_id, sampled_at, received_bytes, sent_bytes
          from ${peerSamples}
          where sampled_at < ${sinceText}::timestamptz
          order by key_id, sampled_at desc
        ) baseline
        union all
        select key_id, sampled_at, received_bytes, sent_bytes
        from ${peerSamples}
        where sampled_at >= ${sinceText}::timestamptz
      ),
      deltas as (
        select
          key_id,
          sampled_at,
          received_bytes,
          lag(received_bytes) over w as prev_received,
          sent_bytes,
          lag(sent_bytes) over w as prev_sent
        from window_samples
        window w as (partition by key_id order by sampled_at)
      )
      select
        key_id,
        date_trunc(${period}, sampled_at, 'UTC') as bucket_start,
        sum(case when received_bytes >= prev_received
                 then received_bytes - prev_received
                 else received_bytes end)::bigint as received_bytes,
        sum(case when sent_bytes >= prev_sent
                 then sent_bytes - prev_sent
                 else sent_bytes end)::bigint as sent_bytes
      from deltas
      where prev_received is not null
      group by key_id, bucket_start
      order by key_id, bucket_start
    `);
    return rows.map((row) => ({
      keyId: row.key_id,
      period,
      bucketStart: new Date(row.bucket_start),
      receivedBytes: BigInt(row.received_bytes),
      sentBytes: BigInt(row.sent_bytes),
    }));
  };

  replaceRollups = async (
    period: RollupPeriod,
    rollups: TrafficRollup[],
  ): Promise<void> => {
    if (rollups.length === 0) return;
    // A reduce, not Math.min(...spread): a spread passes every element as an
    // argument and runs out of stack on a big enough fleet.
    const earliest = new Date(
      rollups.reduce(
        (min, rollup) => Math.min(min, rollup.bucketStart.getTime()),
        Number.POSITIVE_INFINITY,
      ),
    );
    await this.options.db.transaction(async (tx) => {
      await tx
        .delete(trafficRollups)
        .where(
          and(
            eq(trafficRollups.period, period),
            gte(trafficRollups.bucketStart, earliest),
          ),
        );
      // Postgres takes at most 65,535 bind parameters per statement and each
      // row binds five. A week of hourly buckets for ~80 keys is already
      // ~11.7k rows (58k parameters), so one INSERT for all of them is a
      // few keys away from failing outright.
      for (let index = 0; index < rollups.length; index += ROLLUP_INSERT_BATCH) {
        await tx
          .insert(trafficRollups)
          .values(rollups.slice(index, index + ROLLUP_INSERT_BATCH));
      }
    });
  };

  deleteSamplesBefore = async (cutoff: Date): Promise<void> => {
    await this.options.db
      .delete(peerSamples)
      .where(lt(peerSamples.sampledAt, cutoff));
  };

  deleteNodeMetricsSamplesBefore = async (cutoff: Date): Promise<void> => {
    await this.options.db
      .delete(nodeMetricsSamples)
      .where(lt(nodeMetricsSamples.sampledAt, cutoff));
  };

  deleteRollupsBefore = async (
    period: RollupPeriod,
    cutoff: Date,
  ): Promise<void> => {
    await this.options.db
      .delete(trafficRollups)
      .where(
        and(
          eq(trafficRollups.period, period),
          lt(trafficRollups.bucketStart, cutoff),
        ),
      );
  };

  getLastKnownGoodRule = async (
    profile: RuleProfile,
  ): Promise<{
    version: string;
    etag: string | null;
    pinned: boolean;
  } | null> => {
    const row = (
      await this.options.db
        .select({
          version: routeRuleVersions.version,
          etag: routeRuleVersions.sourceEtag,
          pinnedAt: routeRuleVersions.pinnedAt,
        })
        .from(routeRuleVersions)
        .where(
          and(
            eq(routeRuleVersions.profile, profile),
            eq(routeRuleVersions.status, "active"),
          ),
        )
        .orderBy(desc(routeRuleVersions.publishedAt))
        .limit(1)
    )[0];
    return row
      ? { version: row.version, etag: row.etag, pinned: row.pinnedAt !== null }
      : null;
  };

  getGlobalRouteOverrides = async (
    profile: RuleProfile,
  ): Promise<{ addCidrs: string[]; excludeCidrs: string[] }> => {
    const [row] = await this.options.db
      .select({ payload: globalRouteOverrides.payload })
      .from(globalRouteOverrides)
      .where(eq(globalRouteOverrides.id, true))
      .limit(1);
    const entry = row?.payload?.[profile];
    return {
      addCidrs: entry?.add?.cidrs ?? [],
      excludeCidrs: entry?.exclude?.cidrs ?? [],
    };
  };

  storeQuarantinedRule = async (input: StoredRuleInput): Promise<void> => {
    await this.options.db
      .insert(routeRuleVersions)
      .values({
        profile: input.profile,
        version: input.version,
        sourceUrl: input.sourceUrl,
        sourceEtag: input.etag,
        sourceChecksum: input.checksum,
        status: "quarantined",
        cidrCount: input.payload.cidrs.length,
        domainCount: input.payload.domains.length,
        payload: input.payload,
        validationReport: input.validationReport,
        createdAt: input.fetchedAt,
        updatedAt: input.fetchedAt,
      })
      .onConflictDoNothing();
  };

  storeUnpublishedRule = async (input: StoredRuleInput): Promise<void> => {
    await this.options.db
      .insert(routeRuleVersions)
      .values({
        profile: input.profile,
        version: input.version,
        sourceUrl: input.sourceUrl,
        sourceEtag: input.etag,
        sourceChecksum: input.checksum,
        // Fetched and valid, but held back because the profile is pinned. It
        // has never been published, so publishedAt stays null.
        status: "superseded",
        cidrCount: input.payload.cidrs.length,
        domainCount: input.payload.domains.length,
        payload: input.payload,
        validationReport: input.validationReport,
        createdAt: input.fetchedAt,
        updatedAt: input.fetchedAt,
      })
      .onConflictDoNothing();
  };

  activateRuleVersion = async (input: StoredRuleInput): Promise<void> => {
    await this.options.db.transaction(async (tx) => {
      // Re-check the pin inside the transaction. createRuleFetcher already
      // read it, but an admin can pin between that read and this write, and
      // publishing over a pin would leave the pinned row superseded-yet-pinned
      // — the one state the "at most one pin per profile" index cannot catch.
      // Bailing here drops this fetch on the floor, which is fine: the next
      // tick sees the pin up front and records the version via
      // storeUnpublishedRule instead.
      const [pinned] = await tx
        .select({ id: routeRuleVersions.id })
        .from(routeRuleVersions)
        .where(
          and(
            eq(routeRuleVersions.profile, input.profile),
            eq(routeRuleVersions.status, "active"),
            isNotNull(routeRuleVersions.pinnedAt),
          ),
        )
        .limit(1);
      if (pinned) return;
      await tx
        .update(routeRuleVersions)
        .set({ status: "superseded", updatedAt: input.fetchedAt })
        .where(
          and(
            eq(routeRuleVersions.profile, input.profile),
            eq(routeRuleVersions.status, "active"),
            ne(routeRuleVersions.version, input.version),
          ),
        );
      await tx
        .insert(routeRuleVersions)
        .values({
          profile: input.profile,
          version: input.version,
          sourceUrl: input.sourceUrl,
          sourceEtag: input.etag,
          sourceChecksum: input.checksum,
          status: "active",
          cidrCount: input.payload.cidrs.length,
          domainCount: input.payload.domains.length,
          payload: input.payload,
          validationReport: input.validationReport,
          publishedAt: input.fetchedAt,
          createdAt: input.fetchedAt,
          updatedAt: input.fetchedAt,
        })
        .onConflictDoUpdate({
          target: [routeRuleVersions.profile, routeRuleVersions.version],
          set: {
            status: "active",
            publishedAt: input.fetchedAt,
            updatedAt: input.fetchedAt,
          },
        });
    });
  };
}
