import { randomBytes, randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  adminReachabilityViewSchema,
  awgGeneratorPresets,
  createKeyRequestSchema,
  type AwgGeneratorPreset,
  defaultKeyNameDisplay,
  idleAccessSyncStatus,
  quotaRequestNotifyPayloadSchema,
  REACHABILITY_DEFAULTS,
  WORKER_PERIOD_FIELD_NAMES,
} from "@amnezia/contracts";
import type { KeyLimitMode } from "@amnezia/contracts";
import {
  auditEvents,
  createDatabase,
  decryptSecret,
  encryptSecret,
  identities,
  jobOutbox,
  LIVE_KEY_STATES,
  nodeAgentReleases,
  nodeEgressIps,
  nodeEgressServiceCheckResults,
  nodeMetricsCurrent,
  nodeReachabilityHistory,
  nodeReachabilityResults,
  nodeReachabilityState,
  nodeServiceCheckResults,
  nodeServiceChecks,
  nodeVpnEndpoints,
  nodes,
  peerCurrent,
  portalPolicy,
  quotaRequests,
  reachabilityProbe,
  routeRuleVersions,
  trafficRollups,
  users,
  vpnBridgeRoutes,
  vpnBridges,
  vpnKeys,
} from "@amnezia/db";
import { PostgresControlRepository } from "./postgresRepository.js";
import type { Actor } from "./service.js";
import { awg31Link, readCopies } from "./awg31.fixture.js";
import {
  awgClientProfileV1Schema,
  configRefreshToken,
  selectAwgClientProfile,
} from "./awgClientProfile.js";
import { createDefaultControlApiService } from "./defaultService.js";
import { decodeVpnLink } from "./vpnConfig.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const runDatabaseTest = databaseUrl ? it : it.skip;

/**
 * Resolves to the rejection value of `promise`, or null when it fulfils.
 * `expect(...).rejects.toMatchObject({ message: expect.stringContaining(x) })`
 * would type the matcher as `any`, which the lint rules reject; this keeps the
 * assertion on the message explicit and typed.
 */
const failureOf = async (
  promise: Promise<unknown>,
): Promise<{ statusCode?: number; code?: string; message?: string } | null> => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error as { statusCode?: number; code?: string; message?: string };
  }
};

describe("PostgresControlRepository concurrent identity resolution", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const emails: string[] = [];

  afterAll(async () => {
    if (!database) return;
    if (emails.length > 0) await database.db.delete(users).where(inArray(users.email, emails));
    await database.client.end();
  });

  runDatabaseTest.each([
    { scenario: "the same login", secondProvider: "google", sameSubject: true, sameEmail: true },
    { scenario: "different providers with the same email", secondProvider: "cloudflare-access", sameSubject: false, sameEmail: true },
    { scenario: "the same provider identity with different emails", secondProvider: "google", sameSubject: true, sameEmail: false },
  ])("resolves concurrent requests for $scenario to one account", async ({
    secondProvider, sameSubject, sameEmail,
  }) => {
    if (!database) return;
    const firstEmail = `identity-${randomUUID()}@example.test`;
    const secondEmail = sameEmail ? firstEmail : `identity-${randomUUID()}@example.test`;
    emails.push(firstEmail, secondEmail);
    const subject = randomUUID();
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
      allowedEmailDomains: new Set(["example.test"]),
    });
    const claims = [
      { provider: "google", subject, email: firstEmail },
      {
        provider: secondProvider,
        subject: sameSubject ? subject : randomUUID(),
        email: secondEmail.toUpperCase(),
      },
    ];

    const { pending, waiters } = await database.db.transaction(async (tx) => {
      // Both requests can read while the lock holds. Release it only after both
      // need to write, so the test exercises a real concurrent first login.
      await tx.execute(sql`lock table ${users} in share mode`);
      const pending = Promise.allSettled(claims.map((claim) => repository.resolveIdentity(claim)));
      let waiters = 0;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const [row] = await database.db.execute<{ waiting: number }>(sql`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `);
        waiters = row?.waiting ?? 0;
        if (waiters >= claims.length) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return { pending, waiters };
    });

    const results = await pending;
    expect(waiters).toBeGreaterThanOrEqual(claims.length);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    const actorIds = results.flatMap((result) => result.status === "fulfilled" ? [result.value.id] : []);
    const accounts = await database.db.select({ id: users.id }).from(users)
      .where(inArray(users.email, [firstEmail, secondEmail]));
    expect(accounts).toHaveLength(1);
    expect(actorIds).toEqual([accounts[0]?.id, accounts[0]?.id]);
    const links = await database.db.select({ userId: identities.userId }).from(identities)
      .where(inArray(identities.userId, actorIds));
    expect(links).toHaveLength(sameSubject ? 1 : 2);
  });
});

describe("PostgresControlRepository quota race", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let actor: Actor;
  let nodeId: string;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(jobOutbox);
    await database.db.delete(vpnKeys);
    await database.db.delete(nodes);
    await database.db.delete(portalPolicy);
    // Audit rows are cascaded away with their users, but rows left by an
    // earlier run against a re-used database are not: some assertions here
    // COUNT audit events, so the table has to start empty for the suite to be
    // self-contained rather than only passing on CI's throwaway database.
    await database.db.delete(auditEvents);
    await database.db.delete(users);
    const [user] = await database.db
      .insert(users)
      .values({ email: "race@example.com" })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    actor = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
    await database.db
      .insert(portalPolicy)
      .values({ defaultKeyLimit: 5, allowedProtocols: ["awg2", "awg3"] });
    const labelSecret = randomBytes(32).toString("base64");
    const encryptedCredentials = encryptSecret("api-key", keyring, 1);
    const encryptedLabel = encryptSecret(labelSecret, keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "race-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: encryptedCredentials.ciphertext,
        credentialsNonce: encryptedCredentials.nonce,
        credentialsAuthTag: encryptedCredentials.authTag,
        credentialsKeyVersion: encryptedCredentials.keyVersion,
        labelSecretCiphertext: encryptedLabel.ciphertext,
        labelSecretNonce: encryptedLabel.nonce,
        labelSecretAuthTag: encryptedLabel.authTag,
        labelSecretKeyVersion: encryptedLabel.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  runDatabaseTest("creates exactly five keys from ten concurrent requests", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        repository.createProvisioningKey(actor, {
          nodeId,
          protocol: "awg2",
          deviceType: "other",
          deviceLabel: `race-${index}`,
          routeProfile: "full_tunnel",
          nameDisplay: defaultKeyNameDisplay,
        }),
      ),
    );

    const failures = results
      .filter((result) => result.status === "rejected")
      .map((result) => {
        const reason = result.reason as {
          code?: unknown;
          cause?: { code?: unknown };
          message?: unknown;
        };
        return {
          code: reason.code,
          causeCode: reason.cause?.code,
          message: reason.message,
        };
      });
    expect(
      results.filter((result) => result.status === "fulfilled"),
      JSON.stringify(failures),
    ).toHaveLength(5);
    const [keyCount] = await database.db
      .select({ value: count() })
      .from(vpnKeys)
      .where(eq(vpnKeys.ownerId, actor.id));
    const [jobCount] = await database.db
      .select({ value: count() })
      .from(jobOutbox);
    expect(keyCount?.value).toBe(5);
    expect(jobCount?.value).toBe(5);
  });

  runDatabaseTest(
    "creates an awg3 key on a node whose capabilities advertise awg3",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });

      const [capUser] = await database.db
        .insert(users)
        .values({ email: "cap@example.com" })
        .returning();
      if (!capUser) throw new Error("Failed to seed capability user");
      const capActor: Actor = {
        id: capUser.id,
        email: capUser.email,
        displayName: null,
        role: "user",
        status: "active",
      };

      const credentials = encryptSecret("api-key", keyring, 1);
      const label = encryptSecret(randomBytes(32).toString("base64"), keyring, 1);
      // Node's primary protocol is awg2, but it reports awg3 in capabilities.
      const [capNode] = await database.db
        .insert(nodes)
        .values({
          name: "cap-node",
          apiBaseUrl: "http://127.0.0.1:4002",
          protocol: "awg2",
          capabilities: { awg2: true, awg3: true },
          credentialsCiphertext: credentials.ciphertext,
          credentialsNonce: credentials.nonce,
          credentialsAuthTag: credentials.authTag,
          credentialsKeyVersion: credentials.keyVersion,
          labelSecretCiphertext: label.ciphertext,
          labelSecretNonce: label.nonce,
          labelSecretAuthTag: label.authTag,
          labelSecretKeyVersion: label.keyVersion,
        })
        .returning();
      if (!capNode) throw new Error("Failed to seed capability node");

      const key = (await repository.createProvisioningKey(capActor, {
        nodeId: capNode.id,
        protocol: "awg3",
        deviceType: "other",
        deviceLabel: "awg3-device",
        routeProfile: "full_tunnel",
        nameDisplay: defaultKeyNameDisplay,
      })) as { id: string; state: string };

      expect(key.state).toBe("provisioning");
      const [stored] = await database.db
        .select({ protocol: vpnKeys.protocol, nodeId: vpnKeys.nodeId })
        .from(vpnKeys)
        .where(eq(vpnKeys.id, key.id));
      expect(stored?.protocol).toBe("awg3");
      expect(stored?.nodeId).toBe(capNode.id);
    },
  );

  runDatabaseTest("promotes only an explicitly allowlisted bootstrap admin", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
      bootstrapAdminEmails: new Set([actor.email]),
    });

    const resolved = await repository.resolveIdentity({
      provider: "dev",
      subject: actor.email,
      email: actor.email,
    });

    expect(resolved.role).toBe("admin");
  });

  runDatabaseTest("encrypts node credentials and audits registration", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
      activeKeyVersion: 1,
    });
    const admin: Actor = { ...actor, role: "admin" };
    const apiKey = "node-api-key".padEnd(32, "x");

    const created = (await repository.createNode(admin, {
      name: "registered-node",
      apiBaseUrl: "http://127.0.0.1:4001/",
      apiKey,
      enabled: true,
      protocol: "awg2",
      maxPeers: 500,
      capabilities: { peerLifecycle: true },
    })) as { id: string; apiBaseUrl: string; apiKey?: string };

    expect(created.apiBaseUrl).toBe("http://127.0.0.1:4001");
    expect(created.apiKey).toBeUndefined();
    const [stored] = await database.db
      .select()
      .from(nodes)
      .where(eq(nodes.id, created.id));
    if (!stored) throw new Error("Registered node was not persisted");
    expect(
      decryptSecret(
        {
          ciphertext: stored.credentialsCiphertext,
          nonce: stored.credentialsNonce,
          authTag: stored.credentialsAuthTag,
          keyVersion: stored.credentialsKeyVersion,
        },
        keyring,
      ),
    ).toBe(apiKey);
    const events = await database.db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.targetId, created.id));
    expect(events).toEqual([{ action: "node.created" }]);
  });

  runDatabaseTest(
    "rejects a duplicate node name with 409 NODE_EXISTS",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
        activeKeyVersion: 1,
      });
      const admin: Actor = { ...actor, role: "admin" };

      await repository.createNode(admin, {
        name: "duplicate-node",
        apiBaseUrl: "http://127.0.0.1:4001/",
        apiKey: "node-api-key".padEnd(32, "x"),
        enabled: true,
        protocol: "awg2",
        maxPeers: 500,
        capabilities: { peerLifecycle: true },
      });
      const failure = await failureOf(
        repository.createNode(admin, {
          name: "duplicate-node",
          apiBaseUrl: "http://127.0.0.1:4002/",
          apiKey: "node-api-key-2".padEnd(32, "x"),
          enabled: true,
          protocol: "awg2",
          maxPeers: 500,
          capabilities: { peerLifecycle: true },
        }),
      );

      expect(failure?.statusCode).toBe(409);
      expect(failure?.code).toBe("NODE_EXISTS");
    },
  );

  /** A node with no keys, so `deleteNode` can remove it. */
  const seedNode = async (name: string): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret(randomBytes(32).toString("base64"), keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name,
        publicName: `${name} (public)`,
        apiBaseUrl: `http://127.0.0.1:4001/${name}`,
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning({ id: nodes.id });
    if (!node) throw new Error("Failed to seed node");
    return node.id;
  };

  const seedQuotaUser = async (
    email: string,
    values: {
      keyLimitOverride?: number | null;
      nodeKeyLimits?: Record<string, number> | null;
      allowedNodeIds?: string[] | null;
    } = {},
  ): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const [user] = await database.db
      .insert(users)
      .values({
        email,
        keyLimitOverride: values.keyLimitOverride ?? null,
        nodeKeyLimits: values.nodeKeyLimits ?? null,
        policyOverride:
          values.allowedNodeIds === undefined
            ? null
            : { allowedNodeIds: values.allowedNodeIds },
      })
      .returning();
    if (!user) throw new Error("Failed to seed quota user");
    return {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
  };

  /**
   * Polls `pg_stat_activity` until some backend is actually blocked on a lock
   * while running a query matching `queryPattern`, instead of hoping a fixed
   * sleep was long enough. Throws (failing the test) if no backend blocks
   * within `timeoutMs` — proving the race precondition never held is more
   * useful than a test that can silently pass without ever racing.
   */
  const waitForBlockedBackend = async (
    queryPattern: string,
    timeoutMs = 5_000,
  ): Promise<void> => {
    if (!database) throw new Error("No database");
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const blocked = await database.db.execute(sql`
        select pid
        from pg_stat_activity
        where wait_event_type = 'Lock'
          and query ilike ${`%${queryPattern}%`}
      `);
      if (blocked.length > 0) return;
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for a backend to block on a query matching "${queryPattern}" - the race precondition never held`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  /** Flip the singleton's mode; the row exists because beforeAll inserted it. */
  const setGlobalKeyLimitMode = async (mode: KeyLimitMode): Promise<void> => {
    if (!database) throw new Error("No database");
    await database.db.update(portalPolicy).set({ keyLimitMode: mode });
  };

  const seedQuotaEndpoints = async (
    name: string,
    [publicIp, ...additionalIps]: [string, ...string[]],
    maxPeers = 500,
  ) => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode(name);
    await database.db.update(nodes).set({ protocol: "awg3", publicIp, maxPeers })
      .where(eq(nodes.id, nodeId));
    const endpoints = [publicIp, ...additionalIps].map((address, index) => ({
      id: randomUUID(),
      nodeId,
      address,
      ordinal: index + 1,
      name: `${name}-${index + 1}`,
    }));
    await database.db.insert(nodeVpnEndpoints).values(endpoints);
    return endpoints;
  };

  const createKeyAtEndpoint = (
    repository: PostgresControlRepository,
    owner: Actor,
    endpoint: { id: string; nodeId: string },
    deviceLabel: string,
  ) => repository.createProvisioningKey(owner, {
    nodeId: endpoint.nodeId,
    endpointId: endpoint.id,
    protocol: "awg3",
    deviceType: "other",
    deviceLabel,
    routeProfile: "full_tunnel",
    nameDisplay: defaultKeyNameDisplay,
  });

  runDatabaseTest("saves the primary endpoint explicitly on a default AWG 3.1 key", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({ db: database.db, keyring });
    const [primary] = await seedQuotaEndpoints("default-endpoint", ["192.0.2.60", "192.0.2.61"]);
    if (!primary) throw new Error("Failed to seed the primary endpoint");
    const owner = await seedQuotaUser("default-endpoint@example.com", {});
    await repository.createProvisioningKey(owner, {
      nodeId: primary.nodeId,
      protocol: "awg3",
      deviceType: "other",
      deviceLabel: "default address",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    });
    expect(
      await database.db.select({ endpointId: vpnKeys.endpointId }).from(vpnKeys)
        .where(eq(vpnKeys.ownerId, owner.id)),
    ).toEqual([{ endpointId: primary.id }]);
  });

  runDatabaseTest("counts explicit public IP selections together per node and globally", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({ db: database.db, keyring });
    const [firstIp, secondIp] = await seedQuotaEndpoints("quota-addresses-a", ["192.0.2.10", "192.0.2.11"]);
    const [otherIp] = await seedQuotaEndpoints("quota-addresses-b", ["198.51.100.12"]);
    if (!firstIp || !secondIp || !otherIp) throw new Error("Failed to seed quota addresses");
    const owner = await seedQuotaUser("quota-addresses@example.com", {
      keyLimitOverride: 3,
      nodeKeyLimits: { [firstIp.nodeId]: 2 },
    });
    const create = (endpoint: typeof firstIp, label: string) =>
      createKeyAtEndpoint(repository, owner, endpoint, label);

    await create(firstIp, "first IP");
    await create(secondIp, "second IP");
    await expect(create(secondIp, "over shared node quota")).rejects.toMatchObject({
      statusCode: 409,
      code: "QUOTA_EXCEEDED",
    });
    await create(otherIp, "other node");

    const assigned = await database.db.select({ nodeId: vpnKeys.nodeId, endpointId: vpnKeys.endpointId })
      .from(vpnKeys).where(eq(vpnKeys.ownerId, owner.id)).orderBy(vpnKeys.keyNumber);
    expect(assigned).toEqual([
      { nodeId: firstIp.nodeId, endpointId: firstIp.id },
      { nodeId: firstIp.nodeId, endpointId: secondIp.id },
      { nodeId: otherIp.nodeId, endpointId: otherIp.id },
    ]);
    const counts = [
      { nodeId: firstIp.nodeId, used: 2, limit: 2 },
      { nodeId: otherIp.nodeId, used: 1, limit: 3 },
    ].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    expect(await repository.getMe(owner)).toMatchObject({
      keyLimitMode: "per_node", keyLimit: 3, keyCount: 3, perNode: counts,
    });

    await setGlobalKeyLimitMode("global");
    try {
      await expect(create(otherIp, "over global quota")).rejects.toMatchObject({
        statusCode: 409,
        code: "QUOTA_EXCEEDED",
      });
      expect(await repository.getMe(owner)).toMatchObject({
        keyLimitMode: "global", keyLimit: 3, keyCount: 3,
        perNode: counts.map((entry) => ({ ...entry, limit: 3 })),
      });
    } finally {
      await setGlobalKeyLimitMode("per_node");
    }
  });

  runDatabaseTest("shares node peer capacity across public IPs and owners", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({ db: database.db, keyring });
    const [firstIp, secondIp] = await seedQuotaEndpoints("capacity-addresses", ["192.0.2.20", "192.0.2.21"], 1);
    if (!firstIp || !secondIp) throw new Error("Failed to seed capacity addresses");
    const firstOwner = await seedQuotaUser("capacity-first@example.com");
    const secondOwner = await seedQuotaUser("capacity-second@example.com");

    await createKeyAtEndpoint(repository, firstOwner, firstIp, "first IP");
    await expect(createKeyAtEndpoint(repository, secondOwner, secondIp, "second IP"))
      .rejects.toMatchObject({ statusCode: 409, code: "NODE_AT_CAPACITY" });
    expect(await repository.getMe(secondOwner)).toMatchObject({ keyCount: 0 });
  });

  runDatabaseTest(
    "a new quota request queues one notification with what the message needs",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const targetNode = await seedNode("quota-notify");
      const owner = await seedQuotaUser("notify@example.com");

      const created = await repository.createQuotaRequest(owner, {
        requestedLimit: 6,
        nodeId: targetNode,
        reason: "second laptop",
      });

      const jobs = await database.db
        .select({
          type: jobOutbox.type,
          deduplicationKey: jobOutbox.deduplicationKey,
          payload: jobOutbox.payload,
          status: jobOutbox.status,
        })
        .from(jobOutbox)
        .where(eq(jobOutbox.type, "notify.quota_request"));
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        deduplicationKey: `notify.quota_request:${created.id}`,
        status: "pending",
        payload: {
          quotaRequestId: created.id,
          email: "notify@example.com",
          requestedLimit: 6,
          nodeName: "quota-notify",
          reason: "second laptop",
        },
      });
      expect(
        quotaRequestNotifyPayloadSchema.safeParse(jobs[0]?.payload).success,
      ).toBe(true);
    },
  );

  runDatabaseTest(
    "approving a per-server request raises that server only",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const targetNode = await seedNode("quota-target");
      const owner = await seedQuotaUser("per-node@example.com", {
        keyLimitOverride: 4,
        // An explicit per-node limit that used to beat the flat override and
        // made approvals a no-op on exactly the server that ran out of room.
        nodeKeyLimits: { [targetNode]: 1 },
      });

      const created = await repository.createQuotaRequest(owner, {
        requestedLimit: 7,
        nodeId: targetNode,
      });
      await repository.adminAction(
        admin,
        "quota-requests",
        created.id,
        "approve",
        {},
      );

      const [updated] = await database.db
        .select({
          keyLimitOverride: users.keyLimitOverride,
          nodeKeyLimits: users.nodeKeyLimits,
        })
        .from(users)
        .where(eq(users.id, owner.id));
      expect(updated?.nodeKeyLimits).toEqual({ [targetNode]: 7 });
      // The flat override is untouched, so every other server keeps its limit.
      expect(updated?.keyLimitOverride).toBe(4);
    },
  );

  runDatabaseTest(
    "approving an every-server request clears shadowing per-node limits",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const nodeA = await seedNode("quota-all-a");
      const owner = await seedQuotaUser("every-node@example.com", {
        keyLimitOverride: 2,
        nodeKeyLimits: { [nodeA]: 1 },
      });

      const created = await repository.createQuotaRequest(owner, {
        requestedLimit: 9,
      });
      await repository.adminAction(
        admin,
        "quota-requests",
        created.id,
        "approve",
        {},
      );

      const [updated] = await database.db
        .select({
          keyLimitOverride: users.keyLimitOverride,
          nodeKeyLimits: users.nodeKeyLimits,
        })
        .from(users)
        .where(eq(users.id, owner.id));
      expect(updated?.keyLimitOverride).toBe(9);
      // Approval outranks the earlier per-node values, which would otherwise
      // keep overriding the grant on the servers the admin just said yes to.
      expect(updated?.nodeKeyLimits).toBeNull();
      // Filter on the action too: the request id is also the target of the
      // earlier `quota_request.created` event, so matching on the id alone
      // would assert against whichever of the two the planner returned first.
      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, created.id),
            eq(auditEvents.action, "admin.quota-requests.approve"),
          ),
        );
      expect(event?.metadata).toMatchObject({ clearedNodeLimitCount: 1 });
    },
  );

  runDatabaseTest(
    "global mode: the limit is one pool across every server",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await setGlobalKeyLimitMode("global");
      try {
        const nodeA = await seedNode("pool-a");
        const nodeB = await seedNode("pool-b");
        // Pool of 2, with a dormant per-node limit of 0 on B that must NOT apply.
        const owner = await seedQuotaUser("pool@example.com", {
          keyLimitOverride: 2,
          nodeKeyLimits: { [nodeB]: 0 },
        });
        const create = (nodeId: string, label: string) =>
          repository.createProvisioningKey(owner, {
            nodeId,
            protocol: "awg2",
            deviceType: "other",
            deviceLabel: label,
            routeProfile: "full_tunnel",
            nameDisplay: defaultKeyNameDisplay,
          });

        await create(nodeA, "pool-1");
        await create(nodeB, "pool-2");
        await expect(create(nodeA, "pool-3")).rejects.toMatchObject({
          code: "QUOTA_EXCEEDED",
        });

        const me = (await repository.getMe(owner)) as {
          keyLimit: number;
          keyLimitMode: string;
          keyCount: number;
          perNode: Array<{ nodeId: string; used: number; limit: number }>;
        };
        expect(me.keyLimitMode).toBe("global");
        expect(me.keyLimit).toBe(2);
        expect(me.keyCount).toBe(2);
        // Every per-node entry reports the pool, not the dormant per-node value.
        expect(me.perNode.find((entry) => entry.nodeId === nodeB)?.limit).toBe(2);
      } finally {
        await setGlobalKeyLimitMode("per_node");
      }
    },
  );

  runDatabaseTest(
    "global mode: ten concurrent requests across two servers create exactly the pool",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await setGlobalKeyLimitMode("global");
      try {
        const nodeA = await seedNode("pool-race-a");
        const nodeB = await seedNode("pool-race-b");
        const owner = await seedQuotaUser("pool-race@example.com", {
          keyLimitOverride: 3,
        });
        const results = await Promise.allSettled(
          Array.from({ length: 10 }, (_, index) =>
            repository.createProvisioningKey(owner, {
              nodeId: index % 2 === 0 ? nodeA : nodeB,
              protocol: "awg2",
              deviceType: "other",
              deviceLabel: `pool-race-${index}`,
              routeProfile: "full_tunnel",
              nameDisplay: defaultKeyNameDisplay,
            }),
          ),
        );
        expect(
          results.filter((result) => result.status === "fulfilled"),
        ).toHaveLength(3);
        const [total] = await database.db
          .select({ value: count() })
          .from(vpnKeys)
          .where(eq(vpnKeys.ownerId, owner.id));
        expect(total?.value).toBe(3);
      } finally {
        await setGlobalKeyLimitMode("per_node");
      }
    },
  );

  runDatabaseTest("a per-user mode override wins over the global mode", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    const admin: Actor = { ...actor, role: "admin" };
    const nodeA = await seedNode("override-a");
    const nodeB = await seedNode("override-b");
    const owner = await seedQuotaUser("override@example.com", {
      keyLimitOverride: 1,
    });
    // Global policy stays per_node; this user alone is switched to global.
    const result = await repository.adminAction(
      admin,
      "users",
      owner.id,
      "set-limit",
      { keyLimitOverride: 1, keyLimitMode: "global" },
    );
    expect(result).toMatchObject({ keyLimitMode: "global" });
    const [row] = await database.db
      .select({ policyOverride: users.policyOverride })
      .from(users)
      .where(eq(users.id, owner.id));
    expect(row?.policyOverride).toEqual({ keyLimitMode: "global" });

    await repository.createProvisioningKey(owner, {
      nodeId: nodeA,
      protocol: "awg2",
      deviceType: "other",
      deviceLabel: "override-1",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    });
    // Per-node mode would allow one key on B as well; the pool of 1 does not.
    await expect(
      repository.createProvisioningKey(owner, {
        nodeId: nodeB,
        protocol: "awg2",
        deviceType: "other",
        deviceLabel: "override-2",
        routeProfile: "full_tunnel",
        nameDisplay: defaultKeyNameDisplay,
      }),
    ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });

    // Clearing the override (null) removes the key and leaves nothing behind.
    await repository.adminAction(admin, "users", owner.id, "set-limit", {
      keyLimitOverride: 1,
      keyLimitMode: null,
    });
    const [cleared] = await database.db
      .select({ policyOverride: users.policyOverride })
      .from(users)
      .where(eq(users.id, owner.id));
    expect(cleared?.policyOverride).toBeNull();
  });

  runDatabaseTest(
    "global mode: a per-server request is refused, a legacy one is coerced on approval",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const nodeA = await seedNode("coerce-a");
      const owner = await seedQuotaUser("coerce@example.com", {
        keyLimitOverride: 2,
        nodeKeyLimits: { [nodeA]: 1 },
      });
      // Created while the user is still in per-node mode.
      const legacy = await repository.createQuotaRequest(owner, {
        requestedLimit: 6,
        nodeId: nodeA,
      });
      await setGlobalKeyLimitMode("global");
      try {
        await expect(
          repository.createQuotaRequest(owner, {
            requestedLimit: 7,
            nodeId: nodeA,
          }),
        ).rejects.toMatchObject({ code: "NODE_TARGET_NOT_APPLICABLE" });

        await repository.adminAction(
          admin,
          "quota-requests",
          legacy.id,
          "approve",
          {},
        );
        const [updated] = await database.db
          .select({
            keyLimitOverride: users.keyLimitOverride,
            nodeKeyLimits: users.nodeKeyLimits,
          })
          .from(users)
          .where(eq(users.id, owner.id));
        // The pool was raised; the dormant per-node entry is untouched.
        expect(updated?.keyLimitOverride).toBe(6);
        expect(updated?.nodeKeyLimits).toEqual({ [nodeA]: 1 });
        const [event] = await database.db
          .select({ metadata: auditEvents.metadata })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.targetId, legacy.id),
              eq(auditEvents.action, "admin.quota-requests.approve"),
            ),
          );
        expect(event?.metadata).toMatchObject({
          keyLimitMode: "global",
          targetCoerced: true,
          clearedNodeLimitCount: 0,
        });
      } finally {
        await setGlobalKeyLimitMode("per_node");
      }
    },
  );

  // S8, the half that is easiest to break by accident: approving a request moves
  // a NUMBER. It must never move the mode, in either direction -- an admin who
  // clicks approve is answering "may they have more keys", not "should everyone
  // read their limits differently". Checked against the database rather than the
  // return value, because the damage would be a stray column write.
  runDatabaseTest("approving a request never moves the key limit mode", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    const admin: Actor = { ...actor, role: "admin" };
    await setGlobalKeyLimitMode("global");
    try {
      const owner = await seedQuotaUser("mode-invariant@example.com", {
        keyLimitOverride: 2,
      });
      const request = await repository.createQuotaRequest(owner, {
        requestedLimit: 6,
      });

      await repository.adminAction(
        admin,
        "quota-requests",
        request.id,
        "approve",
        {},
      );

      const [policy] = await database.db.select().from(portalPolicy);
      expect(policy?.keyLimitMode).toBe("global");
      const [user] = await database.db
        .select({ policyOverride: users.policyOverride })
        .from(users)
        .where(eq(users.id, owner.id));
      // Untouched: the user never had a mode override, and approval must not
      // invent one -- that would silently pin them against a later switch.
      expect(user?.policyOverride?.keyLimitMode).toBeUndefined();
    } finally {
      await setGlobalKeyLimitMode("per_node");
    }
  });

  runDatabaseTest(
    "refuses a request for a server the user may not use",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const allowedNode = await seedNode("quota-allowed");
      const forbiddenNode = await seedNode("quota-forbidden");
      const owner = await seedQuotaUser("restricted@example.com", {
        allowedNodeIds: [allowedNode],
      });

      await expect(
        repository.createQuotaRequest(owner, {
          requestedLimit: 3,
          nodeId: forbiddenNode,
        }),
      ).rejects.toMatchObject({ code: "NODE_NOT_ALLOWED", statusCode: 403 });
      await expect(
        repository.createQuotaRequest(owner, {
          requestedLimit: 3,
          nodeId: "11111111-1111-4111-8111-111111111111",
        }),
      ).rejects.toMatchObject({ code: "NODE_NOT_FOUND", statusCode: 400 });
      const [pending] = await database.db
        .select({ value: count() })
        .from(quotaRequests)
        .where(eq(quotaRequests.userId, owner.id));
      expect(pending?.value).toBe(0);
    },
  );

  runDatabaseTest(
    "cancels pending requests aimed at a removed server",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const doomedNode = await seedNode("quota-doomed");
      const owner = await seedQuotaUser("doomed-node@example.com");
      const created = await repository.createQuotaRequest(owner, {
        requestedLimit: 6,
        nodeId: doomedNode,
      });

      await repository.deleteNode(admin, doomedNode);

      const [request] = await database.db
        .select({
          status: quotaRequests.status,
          nodeId: quotaRequests.nodeId,
          reviewNote: quotaRequests.reviewNote,
        })
        .from(quotaRequests)
        .where(eq(quotaRequests.id, created.id));
      // Without this the ON DELETE SET NULL would silently turn a per-server
      // ask into an every-server one.
      expect(request?.status).toBe("cancelled");
      expect(request?.reviewNote).toBe("target server was removed");
      expect(request?.nodeId).toBeNull();
    },
  );

  runDatabaseTest(
    "maps a duplicate pending request to 409 PENDING_QUOTA_REQUEST_EXISTS",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const owner = await seedQuotaUser("pending-race@example.com");

      // createQuotaRequest cancels the caller's own pending row before
      // inserting a new one, so a row seeded through it (or through a
      // same-connection insert) would just be superseded here instead of
      // colliding. Reproduce the real race the catch block guards against -
      // a second pending row committed by ANOTHER transaction between this
      // call's supersede UPDATE (which cannot see an uncommitted row) and
      // its INSERT (which then collides once that other transaction
      // commits) - by holding the seed insert open on its own transaction.
      let markSeeded = () => {};
      const seeded = new Promise<void>((resolve) => {
        markSeeded = resolve;
      });
      let releaseHold = () => {};
      const holdOpen = new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
      const heldTransaction = database.db.transaction(async (tx) => {
        await tx.insert(quotaRequests).values({
          userId: owner.id,
          requestedLimit: 5,
          reason: "",
        });
        markSeeded();
        await holdOpen;
      });

      await seeded;
      // failureOf() is attached the moment the call is made, not after the
      // awaits below. The rejection lands while this test is still waiting on
      // heldTransaction, and a promise that has no handler at that instant is
      // reported by vitest as an unhandled error - failing the whole run even
      // though the assertion further down would have consumed it.
      const conflicting = failureOf(
        repository.createQuotaRequest(owner, { requestedLimit: 6 }),
      );
      // Prove the race precondition actually held: wait until the
      // conflicting call's INSERT is really blocked in postgres on the
      // still-uncommitted seed row (not just "probably enough time passed")
      // before releasing it. Fails the test if it never blocks.
      await waitForBlockedBackend('insert into "quota_requests"');
      releaseHold();
      await heldTransaction;

      const failure = await conflicting;
      expect(failure?.statusCode).toBe(409);
      expect(failure?.code).toBe("PENDING_QUOTA_REQUEST_EXISTS");
    },
  );

  // resolvePortalPolicy spreads a user's override over the global policy, so
  // every field the override carries is a field that user stops inheriting.
  // zod materialises defaults on a .partial() parse, so persisting the parse
  // result verbatim would freeze a user against every future global change the
  // moment an admin saved anything about them. Pinned against a real database
  // because the damage is in what is written, not in what is computed.
  runDatabaseTest(
    "stores only the policy fields an admin actually named",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const target = await seedQuotaUser("policy-target@example.com");

      await repository.adminAction(admin, "users", target.id, "set-policy", {
        allowKeyCreation: false,
      });

      const [row] = await database.db
        .select({ policyOverride: users.policyOverride })
        .from(users)
        .where(eq(users.id, target.id));
      expect(row?.policyOverride).toEqual({ allowKeyCreation: false });
    },
  );

  runDatabaseTest(
    "keeps one rule refresh in flight and re-arms a finished one",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      await database.db
        .delete(jobOutbox)
        .where(eq(jobOutbox.deduplicationKey, "rules.refresh"));

      const first = await repository.adminAction(
        admin,
        "rules",
        "global",
        "refresh",
        {},
      );
      const second = await repository.adminAction(
        admin,
        "rules",
        "global",
        "refresh",
        {},
      );
      expect(first).toMatchObject({ status: "pending" });
      // A second click while one run is in flight must not queue another.
      expect(second).toMatchObject({
        status: "pending",
        queuedAt: (first as { queuedAt: string }).queuedAt,
      });
      const [queued] = await database.db
        .select({ value: count() })
        .from(jobOutbox)
        .where(eq(jobOutbox.deduplicationKey, "rules.refresh"));
      expect(queued?.value).toBe(1);

      // The completed row still holds the unique key, so the next ask has to
      // reuse it rather than insert a duplicate.
      await database.db
        .update(jobOutbox)
        .set({ status: "completed", completedAt: new Date() })
        .where(eq(jobOutbox.deduplicationKey, "rules.refresh"));
      const rearmed = await repository.adminAction(
        admin,
        "rules",
        "global",
        "refresh",
        {},
      );
      expect(rearmed).toMatchObject({ status: "pending", completedAt: null });
      const [afterRearm] = await database.db
        .select({ value: count() })
        .from(jobOutbox)
        .where(eq(jobOutbox.deduplicationKey, "rules.refresh"));
      expect(afterRearm?.value).toBe(1);
      expect(await repository.getRulesRefreshStatus()).toMatchObject({
        status: "pending",
      });
      const [audits] = await database.db
        .select({ value: count() })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "admin.rules.refresh"),
            eq(auditEvents.targetType, "rules"),
          ),
        );
      expect(audits?.value).toBe(3);
    },
  );

  runDatabaseTest("deduplicates retries but allows later lifecycle cycles", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    const admin: Actor = { ...actor, role: "admin" };
    const [key] = await database.db
      .select({ id: vpnKeys.id })
      .from(vpnKeys)
      .where(eq(vpnKeys.ownerId, actor.id))
      .limit(1);
    if (!key) throw new Error("Expected a seeded key");

    await database.db.delete(jobOutbox);
    await database.db
      .update(vpnKeys)
      .set({ state: "active" })
      .where(eq(vpnKeys.id, key.id));

    await repository.adminAction(admin, "keys", key.id, "disable", {});
    await repository.adminAction(admin, "keys", key.id, "disable", {});
    await database.db
      .update(jobOutbox)
      .set({ status: "completed" })
      .where(eq(jobOutbox.type, "vpn-key.disable"));
    await repository.adminAction(admin, "keys", key.id, "enable", {});
    await database.db
      .update(jobOutbox)
      .set({ status: "completed" })
      .where(eq(jobOutbox.type, "vpn-key.enable"));
    await repository.adminAction(admin, "keys", key.id, "disable", {});

    // Ordered explicitly: the assertion is a sequence, and an unordered select
    // returns rows in whatever physical order the updates above left them in.
    const jobs = await database.db
      .select({ type: jobOutbox.type })
      .from(jobOutbox)
      .orderBy(jobOutbox.createdAt);
    expect(jobs.map(({ type }) => type)).toEqual([
      "vpn-key.disable",
      "vpn-key.enable",
      "vpn-key.disable",
    ]);

    await database.db
      .update(vpnKeys)
      .set({ state: "revoked" })
      .where(eq(vpnKeys.id, key.id));
    await expect(
      repository.adminAction(admin, "keys", key.id, "enable", {}),
    ).rejects.toMatchObject({ code: "INVALID_KEY_TRANSITION" });
  });

  runDatabaseTest("refuses to delete a node that still has keys", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({ db: database.db, keyring });
    const admin: Actor = { ...actor, role: "admin" };
    const node = await seedNode("delete-guard");
    const owner = await seedQuotaUser("delete-guard@example.com");
    await repository.createProvisioningKey(owner, {
      nodeId: node,
      protocol: "awg2",
      deviceType: "other",
      deviceLabel: "laptop",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    });

    await expect(
      repository.deleteNode(admin, node, { deleteKeys: false }),
    ).rejects.toMatchObject({ code: "NODE_HAS_KEYS" });
    // The refusal must leave everything exactly as it was.
    const [stillThere] = await database.db
      .select({ id: nodes.id })
      .from(nodes)
      .where(eq(nodes.id, node));
    expect(stillThere?.id).toBe(node);
  });

  runDatabaseTest("deletes a node together with its keys when asked", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({ db: database.db, keyring });
    const admin: Actor = { ...actor, role: "admin" };
    const node = await seedNode("delete-cascade");
    const owner = await seedQuotaUser("delete-cascade@example.com");
    const key = (await repository.createProvisioningKey(owner, {
      nodeId: node,
      protocol: "awg2",
      deviceType: "other",
      deviceLabel: "laptop",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    })) as { id: string };
    // Provisioning enqueues a job whose key id lives in the payload, not in a
    // foreign key — the delete has to clear it or the worker retries forever.
    const jobKey = `vpn-key.provision:${key.id}`;
    const [queued] = await database.db
      .select({ id: jobOutbox.id })
      .from(jobOutbox)
      .where(eq(jobOutbox.deduplicationKey, jobKey));
    expect(queued?.id).toBeDefined();

    const result = (await repository.deleteNode(admin, node, {
      deleteKeys: true,
    })) as { deletedKeys: number; affectedOwners: number; droppedJobs: number };
    expect(result.deletedKeys).toBe(1);
    expect(result.affectedOwners).toBe(1);
    expect(result.droppedJobs).toBe(1);

    expect(
      await database.db.select().from(nodes).where(eq(nodes.id, node)),
    ).toHaveLength(0);
    expect(
      await database.db.select().from(vpnKeys).where(eq(vpnKeys.id, key.id)),
    ).toHaveLength(0);
    expect(
      await database.db
        .select()
        .from(jobOutbox)
        .where(eq(jobOutbox.deduplicationKey, jobKey)),
    ).toHaveLength(0);
    // The owner survives; only their key on that node is gone.
    expect(
      await database.db.select().from(users).where(eq(users.id, owner.id)),
    ).toHaveLength(1);
    const [event] = await database.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.targetId, node),
          eq(auditEvents.action, "node.deleted"),
        ),
      );
    expect(event?.metadata).toMatchObject({ deletedKeys: 1, affectedOwners: 1 });
  });

  runDatabaseTest(
    "scrubs a deleted node from the policy node lists",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const doomed = await seedNode("scrub-doomed");
      const survivor = await seedNode("scrub-survivor");
      const tail = await seedNode("scrub-tail");
      // doomed and survivor are the recommended top two; tail is only
      // positioned.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        nodeOrder: [doomed, survivor, tail],
        recommendedNodeIds: [doomed, survivor],
      });

      await repository.deleteNode(admin, doomed, { deleteKeys: false });

      const [policy] = await database.db
        .select({
          recommendedNodeIds: portalPolicy.recommendedNodeIds,
          nodeOrder: portalPolicy.nodeOrder,
        })
        .from(portalPolicy);
      // Only the deleted id goes; the survivors keep their relative positions,
      // and the recommended set is still a prefix of the order.
      expect(policy?.recommendedNodeIds).toEqual([survivor]);
      expect(policy?.nodeOrder).toEqual([survivor, tail]);

      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "node.deleted"),
            eq(auditEvents.targetId, doomed),
          ),
        );
      expect(event?.metadata).toMatchObject({
        scrubbedFromRecommended: true,
        scrubbedFromOrder: true,
      });

      // Leave the shared policy row as the later cases expect to find it.
      // Both fields go in one payload: clearing the order alone while a
      // recommended id survives is exactly what the prefix check rejects.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        recommendedNodeIds: [],
        nodeOrder: [],
      });
    },
  );

  runDatabaseTest(
    "auto-picks in the admin order and never a node the user may not use",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const alpha = await seedNode("auto-alpha");
      const beta = await seedNode("auto-beta");
      await database.db
        .update(portalPolicy)
        .set({ allowNodeSelection: false })
        .where(eq(portalPolicy.id, true));
      try {
        // Phase A: both nodes available, admin put beta first. The pick must
        // follow that, not the uuid order the SELECT locks rows in.
        const bothUser = await seedQuotaUser("auto-both@example.com", {
          allowedNodeIds: [alpha, beta],
        });
        await repository.adminAction(
          admin,
          "portal-policy",
          "global",
          "update",
          { nodeOrder: [beta, alpha], recommendedNodeIds: [] },
        );
        const firstKey = (await repository.createProvisioningKey(bothUser, {
          nodeId: alpha, // ignored while node selection is off
          protocol: "awg2",
          deviceType: "other",
          deviceLabel: "auto-a",
          routeProfile: "full_tunnel",
          nameDisplay: defaultKeyNameDisplay,
        })) as { id: string };
        const [storedA] = await database.db
          .select({ nodeId: vpnKeys.nodeId })
          .from(vpnKeys)
          .where(eq(vpnKeys.id, firstKey.id));
        expect(storedA?.nodeId).toBe(beta);

        // Phase B: alpha is now first in the order AND the recommended one
        // (which the prefix rule allows, since it is the top), but this user is
        // not allowed to use it. It must not be picked, and beta must not
        // inherit any "recommended" preference - it is simply the next
        // available node in the admin order.
        const limitedUser = await seedQuotaUser("auto-limited@example.com", {
          allowedNodeIds: [beta],
        });
        await repository.adminAction(
          admin,
          "portal-policy",
          "global",
          "update",
          { nodeOrder: [alpha, beta], recommendedNodeIds: [alpha] },
        );
        const secondKey = (await repository.createProvisioningKey(limitedUser, {
          nodeId: alpha,
          protocol: "awg2",
          deviceType: "other",
          deviceLabel: "auto-b",
          routeProfile: "full_tunnel",
          nameDisplay: defaultKeyNameDisplay,
        })) as { id: string };
        const [storedB] = await database.db
          .select({ nodeId: vpnKeys.nodeId })
          .from(vpnKeys)
          .where(eq(vpnKeys.id, secondKey.id));
        expect(storedB?.nodeId).toBe(beta);
      } finally {
        // Restore the shared policy row for the cases that run after this one.
        await database.db
          .update(portalPolicy)
          .set({
            allowNodeSelection: true,
            recommendedNodeIds: [],
            nodeOrder: [],
          })
          .where(eq(portalPolicy.id, true));
      }
    },
  );

  // The panel resolves a host once and keeps the answer, which is right because
  // a server's address does not change under it. The one case that breaks is a
  // server moving to a new IP behind the same DNS name -- and without this the
  // only remedy would be an UPDATE against production. Both columns must clear
  // together: the timestamp answers "when did the panel learn this address", so
  // leaving it behind would stamp an address that is gone.
  runDatabaseTest("forgets a resolved public IP on request", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    const admin: Actor = { ...actor, role: "admin" };
    const nodeId = await seedNode("address-clearable");
    await database.db
      .update(nodes)
      .set({
        publicHost: "vpn.example.com",
        publicIp: "203.0.113.10",
        publicIpResolvedAt: new Date("2026-09-03T08:00:00Z"),
      })
      .where(eq(nodes.id, nodeId));

    await repository.updateNode(admin, nodeId, { publicIp: null });

    const [row] = await database.db
      .select({
        publicHost: nodes.publicHost,
        publicIp: nodes.publicIp,
        publicIpResolvedAt: nodes.publicIpResolvedAt,
      })
      .from(nodes)
      .where(eq(nodes.id, nodeId));
    expect(row?.publicIp).toBeNull();
    expect(row?.publicIpResolvedAt).toBeNull();
    // The reported host survives: it is the node's own configuration, not
    // something the panel worked out, and clearing it would only make the
    // worker wait for the next poll before it could resolve anything.
    expect(row?.publicHost).toBe("vpn.example.com");
  });

  runDatabaseTest(
    "lists each node's public host and resolved IP for admins",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const reported = await seedNode("address-reported");
      const unreported = await seedNode("address-unreported");
      await database.db
        .update(nodes)
        .set({ publicHost: "vpn.example.com", publicIp: "203.0.113.10" })
        .where(eq(nodes.id, reported));

      const rows = (await repository.adminList(admin, "nodes")) as Array<{
        id: string;
        publicHost: string | null;
        publicIp: string | null;
      }>;

      expect(rows.find((row) => row.id === reported)).toMatchObject({
        publicHost: "vpn.example.com",
        publicIp: "203.0.113.10",
      });
      expect(rows.find((row) => row.id === unreported)).toMatchObject({
        publicHost: null,
        publicIp: null,
      });
    },
  );

  runDatabaseTest(
    "lists each node's reported agent version, null for one that never said",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const admin: Actor = { ...actor, role: "admin" };
      const reported = await seedNode("agent-reported");
      const silent = await seedNode("agent-silent");
      await database.db
        .update(nodes)
        .set({ agentVersion: "1.1.14" })
        .where(eq(nodes.id, reported));

      const rows = (await repository.adminList(admin, "nodes")) as Array<{
        id: string;
        agentVersion: string | null;
      }>;

      expect(rows.find((row) => row.id === reported)).toMatchObject({
        agentVersion: "1.1.14",
      });
      // Null, not absent: the admin card and the CLI both render this as a
      // dash, and an undefined would render as "undefined" instead.
      expect(rows.find((row) => row.id === silent)).toMatchObject({
        agentVersion: null,
      });
    },
  );

  // Both sides of the gate live in one test on purpose: the "off" branch passes
  // trivially before the feature exists, so only pairing it with the "on"
  // branch keeps the two from drifting apart.
  runDatabaseTest(
    "shows users a node's address only when the policy allows it",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const named = await seedNode("user-address-named");
      await database.db
        .update(nodes)
        .set({
          publicHost: "vpn.example.com",
          publicIp: "203.0.113.10",
          publicIpResolvedAt: new Date("2026-08-20T08:10:00.000Z"),
        })
        .where(eq(nodes.id, named));

      // Default policy: the field is absent entirely, not null and not empty —
      // an absent key is what keeps it out of the JSON the browser receives.
      await database.db.update(portalPolicy).set({ showNodeAddress: false });
      const hidden = (await repository.listNodes(actor)) as Array<
        Record<string, unknown>
      >;
      const hiddenRow = hidden.find((row) => row.id === named);
      expect(hiddenRow).toBeDefined();
      expect("publicAddress" in (hiddenRow ?? {})).toBe(false);
      // The raw pair must never reach a user either, flag or no flag.
      expect("publicHost" in (hiddenRow ?? {})).toBe(false);
      expect("publicIp" in (hiddenRow ?? {})).toBe(false);
      expect("publicIpResolvedAt" in (hiddenRow ?? {})).toBe(false);

      await database.db.update(portalPolicy).set({ showNodeAddress: true });
      const shown = (await repository.listNodes(actor)) as Array<
        Record<string, unknown>
      >;
      const shownRow = shown.find((row) => row.id === named);
      // One string, the resolved IPv4 — not the host, not a pair, no timestamp.
      expect(shownRow).toMatchObject({ publicAddress: "203.0.113.10" });
      expect("publicIpResolvedAt" in (shownRow ?? {})).toBe(false);
      expect("publicHost" in (shownRow ?? {})).toBe(false);
      expect("publicIp" in (shownRow ?? {})).toBe(false);

      // A node whose name has never resolved still has a truthful answer.
      const unresolved = await seedNode("user-address-unresolved");
      await database.db
        .update(nodes)
        .set({ publicHost: "v6.example.com", publicIp: null })
        .where(eq(nodes.id, unresolved));
      const withFallback = (await repository.listNodes(actor)) as Array<
        Record<string, unknown>
      >;
      expect(withFallback.find((row) => row.id === unresolved)).toMatchObject({
        publicAddress: "v6.example.com",
      });

      // A node that reported nothing at all stays silent even with the flag on:
      // there is no "unknown" state on the user side.
      const silent = await seedNode("user-address-silent");
      const withSilent = (await repository.listNodes(actor)) as Array<
        Record<string, unknown>
      >;
      const silentRow = withSilent.find((row) => row.id === silent);
      expect(silentRow).toBeDefined();
      expect("publicAddress" in (silentRow ?? {})).toBe(false);

      // Restore the default so a later test cannot inherit an enabled flag.
      await database.db.update(portalPolicy).set({ showNodeAddress: false });
    },
  );
});

describe("PostgresControlRepository user node order", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let viewer: Actor;
  let admin: Actor;
  const seeded: string[] = [];

  const seedNode = async (name: string, publicName: string | null) => {
    if (!database) throw new Error("no database");
    const encryptedCredentials = encryptSecret("api-key", keyring, 1);
    const encryptedLabel = encryptSecret(
      randomBytes(32).toString("base64"),
      keyring,
      1,
    );
    const [node] = await database.db
      .insert(nodes)
      .values({
        name,
        publicName,
        apiBaseUrl: `http://127.0.0.1:4100/${name}`,
        credentialsCiphertext: encryptedCredentials.ciphertext,
        credentialsNonce: encryptedCredentials.nonce,
        credentialsAuthTag: encryptedCredentials.authTag,
        credentialsKeyVersion: encryptedCredentials.keyVersion,
        labelSecretCiphertext: encryptedLabel.ciphertext,
        labelSecretNonce: encryptedLabel.nonce,
        labelSecretAuthTag: encryptedLabel.authTag,
        labelSecretKeyVersion: encryptedLabel.keyVersion,
      })
      .returning({ id: nodes.id });
    if (!node) throw new Error(`Failed to seed node ${name}`);
    seeded.push(node.id);
    return node.id;
  };

  beforeAll(async () => {
    if (!database) return;
    const [user] = await database.db
      .insert(users)
      .values({ email: "order-viewer@example.com" })
      .returning();
    if (!user) throw new Error("Failed to seed viewer");
    viewer = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
    const [adminUser] = await database.db
      .insert(users)
      .values({ email: "order-admin@example.com", role: "admin" })
      .returning();
    if (!adminUser) throw new Error("Failed to seed admin");
    admin = {
      id: adminUser.id,
      email: adminUser.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
    // Internal names deliberately sort the other way round from the public
    // names, so a test that passes must be sorting on what the user sees.
    await seedNode("order-c", "Zurich");
    await seedNode("order-b", "amsterdam");
    await seedNode("order-a", null);
  });

  afterAll(async () => {
    if (!database) return;
    for (const id of seeded) {
      await database.db.delete(nodes).where(eq(nodes.id, id));
    }
    await database.db.delete(users).where(eq(users.id, viewer.id));
    await database.db.delete(users).where(eq(users.id, admin.id));
    await database.client.end();
  });

  runDatabaseTest(
    "returns the same name-ordered list before and after a node row is rewritten",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const names = (rows: unknown[]) =>
        rows.map((row) => (row as { name: string }).name);

      // Only this block's nodes: the first describe in this file leaves its own
      // seeded nodes behind, and listNodes returns every enabled node.
      const ours = (rows: unknown[]) =>
        names(rows.filter((row) => seeded.includes((row as { id: string }).id)));
      const first = await repository.listNodes(viewer);
      expect(ours(first)).toEqual(["amsterdam", "order-a", "Zurich"]);

      // The worker touches node rows on every poll; a rewrite must not move
      // the node in the user's list.
      await database.db
        .update(nodes)
        .set({ lastHealthAt: new Date(), updatedAt: new Date() })
        .where(eq(nodes.id, seeded[0]!));
      const second = await repository.listNodes(viewer);
      expect(names(second)).toEqual(names(first));
    },
  );

  // The order is set FIRST, because nothing can be recommended before it has a
  // position: the recommended set must be a prefix of the order.
  runDatabaseTest(
    "stores the node order verbatim, first duplicate wins",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      // Deliberately NOT the name order, and with a duplicate in the middle:
      // the stored value must keep the admin positions, dropping the later copy.
      const wanted = [seeded[2]!, seeded[0]!, seeded[2]!, seeded[1]!];

      const updated = (await repository.adminAction(
        admin,
        "portal-policy",
        "global",
        "update",
        { nodeOrder: wanted },
      )) as { nodeOrder: string[] };
      expect(updated.nodeOrder).toEqual([seeded[2], seeded[0], seeded[1]]);

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ nodeOrder: string[] }>;
      expect(row?.nodeOrder).toEqual([seeded[2], seeded[0], seeded[1]]);

      const events = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.actorUserId, admin.id),
            eq(auditEvents.action, "admin.portal-policy.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      expect(events[0]?.metadata).toMatchObject({
        fields: ["nodeOrder"],
        orderedNodeCount: 3,
      });
    },
  );

  runDatabaseTest(
    "stores a deduplicated recommended list, canonicalized into order sequence",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      // The order is [seeded[2], seeded[0], seeded[1]]; recommend its top two,
      // sent bottom-up and with a duplicate. The check is on the set, the
      // stored form follows the order.
      const updated = (await repository.adminAction(
        admin,
        "portal-policy",
        "global",
        "update",
        { recommendedNodeIds: [seeded[0]!, seeded[2]!, seeded[0]!] },
      )) as { recommendedNodeIds: string[] };
      expect(updated.recommendedNodeIds).toEqual([seeded[2], seeded[0]]);

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ recommendedNodeIds: string[]; nodeOrder: string[] }>;
      expect(row?.recommendedNodeIds).toEqual([seeded[2], seeded[0]]);
      // The order itself was not touched by a recommended-only write.
      expect(row?.nodeOrder).toEqual([seeded[2], seeded[0], seeded[1]]);

      const events = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.actorUserId, admin.id),
            eq(auditEvents.action, "admin.portal-policy.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      expect(events[0]?.metadata).toMatchObject({
        fields: ["recommendedNodeIds"],
        recommendedNodeCount: 2,
      });
    },
  );

  runDatabaseTest(
    "rejects an id that is not a node, in either list",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const ghost = "00000000-0000-4000-8000-000000000000";
      // Existence is checked before the prefix rule, so a ghost id reports the
      // problem the admin can actually act on.
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          recommendedNodeIds: [ghost],
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: "NODE_NOT_FOUND" });
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          nodeOrder: [seeded[0]!, ghost],
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: "NODE_NOT_FOUND" });
      // The rejected write must not have half-applied.
      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ nodeOrder: string[]; recommendedNodeIds: string[] }>;
      expect(row?.nodeOrder).toEqual([seeded[2], seeded[0], seeded[1]]);
      expect(row?.recommendedNodeIds).toEqual([seeded[2], seeded[0]]);
    },
  );

  runDatabaseTest(
    "refuses to recommend a server that is not at the top of the order",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      // seeded[1] is last in the order and seeded[0] before it would stop being
      // recommended, so this set is not a prefix.
      const failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          recommendedNodeIds: [seeded[2]!, seeded[1]!],
        }),
      );
      expect(failure).toMatchObject({
        statusCode: 400,
        code: "RECOMMENDED_NOT_PREFIX",
      });
      // The message names the node the admin has to move or un-recommend.
      expect(failure?.message).toContain(seeded[1]!);

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ recommendedNodeIds: string[] }>;
      expect(row?.recommendedNodeIds).toEqual([seeded[2], seeded[0]]);
    },
  );

  runDatabaseTest(
    "refuses a reorder that would leave an already recommended server behind",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      // Recommended is [seeded[2], seeded[0]]; moving seeded[1] to the top
      // would push both down. The reorder is REJECTED rather than silently
      // trimming the recommended set.
      const failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          nodeOrder: [seeded[1]!, seeded[2]!, seeded[0]!],
        }),
      );
      expect(failure).toMatchObject({
        statusCode: 400,
        code: "RECOMMENDED_NOT_PREFIX",
      });
      expect(failure?.message).toContain(seeded[2]!);
      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ nodeOrder: string[] }>;
      expect(row?.nodeOrder).toEqual([seeded[2], seeded[0], seeded[1]]);

      // The way out: send both fields together. The admin is never stuck.
      const updated = (await repository.adminAction(
        admin,
        "portal-policy",
        "global",
        "update",
        {
          nodeOrder: [seeded[1]!, seeded[2]!, seeded[0]!],
          recommendedNodeIds: [seeded[1]!],
        },
      )) as { nodeOrder: string[]; recommendedNodeIds: string[] };
      expect(updated.nodeOrder).toEqual([seeded[1], seeded[2], seeded[0]]);
      expect(updated.recommendedNodeIds).toEqual([seeded[1]]);

      // Clearing the recommended set is always valid, whatever the order is.
      const cleared = (await repository.adminAction(
        admin,
        "portal-policy",
        "global",
        "update",
        { recommendedNodeIds: [] },
      )) as { recommendedNodeIds: string[] };
      expect(cleared.recommendedNodeIds).toEqual([]);
    },
  );


  runDatabaseTest(
    "lists nodes in the admin order and flags the recommended prefix",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        // Deliberately not the name order: "Zurich" first, "amsterdam" last.
        nodeOrder: [seeded[0]!, seeded[2]!, seeded[1]!],
        recommendedNodeIds: [seeded[0]!],
      });
      const rows = (await repository.listNodes(viewer)) as Array<{
        id: string;
        name: string;
        recommended: boolean;
      }>;
      const ours = rows.filter((row) => seeded.includes(row.id));
      expect(ours.map((row) => [row.name, row.recommended])).toEqual([
        ["Zurich", true],
        ["order-a", false],
        ["amsterdam", false],
      ]);
      // Nothing outside our seed is recommended either.
      expect(
        rows.filter((row) => row.recommended).map((row) => row.id),
      ).toEqual([seeded[0]]);
    },
  );

  runDatabaseTest(
    "un-recommending a server does not move it, and recommending does not either",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const order = [seeded[0]!, seeded[2]!, seeded[1]!];
      const names = async () => {
        const rows = (await repository.listNodes(viewer)) as Array<{
          id: string;
          name: string;
        }>;
        return rows
          .filter((row) => seeded.includes(row.id))
          .map((row) => row.name);
      };

      // Recommend the top two, then none at all. The badge is the only thing
      // that changes: the order is the admin list in both cases.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        nodeOrder: order,
        recommendedNodeIds: [seeded[0]!, seeded[2]!],
      });
      const withBadges = await names();
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        recommendedNodeIds: [],
      });
      const withoutBadges = await names();

      expect(withBadges).toEqual(["Zurich", "order-a", "amsterdam"]);
      expect(withoutBadges).toEqual(withBadges);
    },
  );

  runDatabaseTest(
    "hides a node excluded by a per-user override and closes the gap",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        nodeOrder: [seeded[1]!, seeded[2]!, seeded[0]!],
        // "amsterdam" is the recommended one, at the top of the order ...
        recommendedNodeIds: [seeded[1]!],
      });
      // ... but this user may only use the other two. Recommending a node must
      // never widen what a user can see, and nothing is substituted for it:
      // the user simply gets the remaining two, in the admin order.
      await database.db
        .update(users)
        .set({ policyOverride: { allowedNodeIds: [seeded[2]!, seeded[0]!] } })
        .where(eq(users.id, viewer.id));

      const rows = (await repository.listNodes(viewer)) as Array<{
        id: string;
        name: string;
        recommended: boolean;
      }>;
      const ours = rows.filter((row) => seeded.includes(row.id));
      expect(ours.map((row) => row.name)).toEqual(["order-a", "Zurich"]);
      expect(ours.some((row) => row.id === seeded[1])).toBe(false);
      // No other node inherits the badge.
      expect(ours.some((row) => row.recommended)).toBe(false);

      // Restore, so the later cases see the unrestricted user again.
      await database.db
        .update(users)
        .set({ policyOverride: null })
        .where(eq(users.id, viewer.id));
    },
  );

});

describe("PostgresControlRepository global policy update", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let admin: Actor;

  beforeAll(async () => {
    if (!database) return;
    const [adminUser] = await database.db
      .insert(users)
      .values({ email: "policy-admin@example.com", role: "admin" })
      .returning();
    if (!adminUser) throw new Error("Failed to seed admin");
    admin = {
      id: adminUser.id,
      email: adminUser.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
  });

  afterAll(async () => {
    if (!database) return;
    await database.db.delete(users).where(eq(users.id, admin.id));
    await database.client.end();
  });

  runDatabaseTest(
    "a single-field update leaves every other policy field alone",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      // Two fields that are NOT sent by the second call, each with a value
      // that differs from its schema default, so a full-replace write is
      // visible as a reset rather than a no-op.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        showNodeAddress: true,
        keyLimitMode: "global",
      });

      await repository.adminAction(admin, "portal-policy", "global", "update", {
        defaultKeyLimit: 7,
      });

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{
        showNodeAddress: boolean;
        keyLimitMode: string;
        defaultKeyLimit: number | null;
      }>;
      expect(row?.defaultKeyLimit).toBe(7);
      // `portalPolicySchema.partial()` still applies every `.default()`, so
      // parsing the one-field payload yields sixteen fields. Writing those
      // would put both of these back to false / "per_node".
      expect(row?.showNodeAddress).toBe(true);
      expect(row?.keyLimitMode).toBe("global");

      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.actorUserId, admin.id),
            eq(auditEvents.action, "admin.portal-policy.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      // The audit trail must name the field the admin actually changed, not
      // every field the schema defaulted on their behalf.
      expect(event?.metadata).toMatchObject({ fields: ["defaultKeyLimit"] });
    },
  );

  // The admin policy page reads this row and posts it straight back, so the
  // read output must always be valid write input. It was not: install_guide_videos
  // was nullable while the contract models an object, so on any panel that had
  // never attached a video the whole form failed with a VALIDATION_ERROR and
  // nothing on the page could be saved. The round trip is asserted over the
  // whole row rather than that one field, so the next column with the same
  // shape is caught here instead of in production.
  runDatabaseTest(
    "accepts its own policy read back unchanged",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<Record<string, unknown>>;
      expect(row).toBeDefined();
      // Exactly what apps/web/app/admin/policy/page.tsx submits.
      const payload = { ...row };
      delete payload.cfApiTokenSet;

      await expect(
        repository.adminAction(
          admin,
          "portal-policy",
          "global",
          "update",
          payload,
        ),
      ).resolves.toBeDefined();
    },
  );

  // The write-side half of the same fix. The column is NOT NULL from migration
  // 0017 on, so a stored null can no longer be produced to test the read-side
  // normalisation against a migrated database - but a CLIENT can still send
  // one (an older panel's row echoed back, a script), and that must save
  // rather than reject the whole request.
  runDatabaseTest(
    "takes a null installGuideVideos as 'no videos' rather than refusing",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          installGuideVideos: null,
        }),
      ).resolves.toBeDefined();

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ installGuideVideos: unknown }>;
      expect(row?.installGuideVideos).toEqual({});
    },
  );

  // The other half of the same guarantee, in a second field. A node id that
  // names no node is inert on every read path (it matches nothing) but the
  // update's existence check rejects it - so a stale id in the stored order
  // made the whole policy page unsaveable, exactly like the null did.
  // deleteNode scrubs both lists, so this state comes from a row removed
  // out-of-band; the read drops the id, and the next save cleans the row.
  runDatabaseTest(
    "survives a node id in the stored order whose node is gone",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      const encryptedCredentials = encryptSecret("api-key", keyring, 1);
      const encryptedLabel = encryptSecret(
        randomBytes(32).toString("base64"),
        keyring,
        1,
      );
      const [doomed] = await database.db
        .insert(nodes)
        .values({
          name: "policy-stale",
          apiBaseUrl: "http://127.0.0.1:4100/policy-stale",
          credentialsCiphertext: encryptedCredentials.ciphertext,
          credentialsNonce: encryptedCredentials.nonce,
          credentialsAuthTag: encryptedCredentials.authTag,
          credentialsKeyVersion: encryptedCredentials.keyVersion,
          labelSecretCiphertext: encryptedLabel.ciphertext,
          labelSecretNonce: encryptedLabel.nonce,
          labelSecretAuthTag: encryptedLabel.authTag,
          labelSecretKeyVersion: encryptedLabel.keyVersion,
        })
        .returning({ id: nodes.id });
      if (!doomed) throw new Error("Failed to seed the node");

      await repository.adminAction(admin, "portal-policy", "global", "update", {
        nodeOrder: [doomed.id],
        recommendedNodeIds: [doomed.id],
      });
      // Deleted around deleteNode, which is what leaves the id behind.
      await database.db.delete(nodes).where(eq(nodes.id, doomed.id));

      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<Record<string, unknown>>;
      expect(row?.nodeOrder).toEqual([]);
      expect(row?.recommendedNodeIds).toEqual([]);

      const payload = { ...row };
      delete payload.cfApiTokenSet;
      await expect(
        repository.adminAction(
          admin,
          "portal-policy",
          "global",
          "update",
          payload,
        ),
      ).resolves.toBeDefined();
    },
  );

  runDatabaseTest(
    "normalises and de-duplicates the domains it stores",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAllowedDomains: ["@Company.TLD", "company.tld", " other.tld "],
      });
      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ cfAccessAllowedDomains: string[] }>;
      expect(row?.cfAccessAllowedDomains).toEqual(["company.tld", "other.tld"]);
    },
  );

  runDatabaseTest(
    "refuses an address in the domain list",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          cfAccessAllowedDomains: ["someone@company.tld"],
        }),
      ).rejects.toThrow(/address/i);
    },
  );

  runDatabaseTest(
    "records the domain list itself in the audit event, not just the field name",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAllowedDomains: ["company.tld"],
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAllowedDomains: ["company.tld", "other.tld"],
      });

      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.actorUserId, admin.id),
            eq(auditEvents.action, "admin.portal-policy.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      // "who let company.tld in" is not reconstructable from `fields` alone —
      // the value, and what it replaced, must be in the same row.
      expect(event?.metadata).toMatchObject({
        fields: ["cfAccessAllowedDomains"],
        cfAccessAllowedDomains: ["company.tld", "other.tld"],
        cfAccessAllowedDomainsBefore: ["company.tld"],
      });
    },
  );

  runDatabaseTest(
    "never puts the API token's value in the audit event",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfApiToken: "cf-api-token-audit-canary",
      });

      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.actorUserId, admin.id),
            eq(auditEvents.action, "admin.portal-policy.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      // The field NAME is fine to record (it already is, via `fields`); the
      // secret VALUE must never appear anywhere in the row.
      expect(JSON.stringify(event?.metadata)).not.toContain(
        "cf-api-token-audit-canary",
      );
    },
  );

  // Must run with no portal_policy row present, so the row is cleared here
  // rather than relying on suite order to leave the table empty.
  runDatabaseTest(
    "gives a fresh install an empty domain list to round-trip",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await database.db.delete(portalPolicy);
      const [row] = (await repository.adminList(
        admin,
        "portal-policy",
      )) as Array<{ cfAccessAllowedDomains: string[] }>;
      expect(row?.cfAccessAllowedDomains).toEqual([]);
    },
  );

  runDatabaseTest("reports every worker period as unset on a fresh panel", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    await database.db.delete(portalPolicy);
    const [row] = (await repository.adminList(admin, "portal-policy")) as Array<
      Record<string, unknown>
    >;
    // Null, not the default number: the admin form shows "default" for a period
    // nobody has chosen, and a number here would claim one had been.
    for (const field of WORKER_PERIOD_FIELD_NAMES) {
      expect(row?.[field], field).toBeNull();
    }
  });

  runDatabaseTest("stores a period and hands it back, then clears it", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    await database.db.delete(portalPolicy);
    await repository.adminAction(admin, "portal-policy", "global", "update", {
      telemetryPollSec: 120,
      nodeMetricsSampleSec: 600,
      ruleFetchIntervalSec: 43_200,
    });
    let [row] = (await repository.adminList(admin, "portal-policy")) as Array<
      Record<string, unknown>
    >;
    expect(row).toMatchObject({
      telemetryPollSec: 120,
      nodeMetricsSampleSec: 600,
      ruleFetchIntervalSec: 43_200,
      // Untouched periods stay unset rather than being written to a default.
      maintenanceIntervalSec: null,
    });

    // Null is the way back to the worker's own default, and it has to survive
    // the round trip as null rather than as "field not named".
    await repository.adminAction(admin, "portal-policy", "global", "update", {
      ruleFetchIntervalSec: null,
    });
    [row] = (await repository.adminList(admin, "portal-policy")) as Array<
      Record<string, unknown>
    >;
    expect(row).toMatchObject({
      ruleFetchIntervalSec: null,
      telemetryPollSec: 120,
    });
  });

  runDatabaseTest("refuses a period outside its bounds", async () => {
    if (!database) return;
    const repository = new PostgresControlRepository({
      db: database.db,
      keyring,
    });
    for (const payload of [
      { telemetryPollSec: 1 },
      { telemetryPollSec: 86_401 },
      { peerSampleSec: 30 },
      { ruleFetchIntervalSec: 60 },
      { nodeMetricsRetentionDays: 0 },
      // The maintenance floor is an hour: a run loads the whole raw retention
      // window of peer_samples into the worker's heap, and the container has
      // 160 MB. Half an hour was legal before that cost was accounted for.
      { maintenanceIntervalSec: 1_800 },
      { offboardedUserRetentionDays: 0 },
    ]) {
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", payload),
      ).rejects.toBeDefined();
    }
  });

  runDatabaseTest(
    "refuses a metrics sample period below the poll period, on either side of the pair",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await database.db.delete(portalPolicy);

      // Both named at once.
      let failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          telemetryPollSec: 600,
          nodeMetricsSampleSec: 300,
        }),
      );
      expect(failure).toMatchObject({
        statusCode: 400,
        code: "SAMPLE_BELOW_POLL",
      });
      expect(failure?.message).toContain("600");

      // Only the poll named, checked against the STORED sample period: the pair
      // has to be validated whichever half of it an admin is editing.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        nodeMetricsSampleSec: 300,
      });
      failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          telemetryPollSec: 600,
        }),
      );
      expect(failure).toMatchObject({ code: "SAMPLE_BELOW_POLL" });

      // Only the sample named, checked against the stored poll period.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        telemetryPollSec: 300,
        nodeMetricsSampleSec: 300,
      });
      failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          nodeMetricsSampleSec: 60,
        }),
      );
      expect(failure).toMatchObject({ code: "SAMPLE_BELOW_POLL" });

      // The refused write must not have half-applied.
      const [row] = (await repository.adminList(admin, "portal-policy")) as Array<
        Record<string, unknown>
      >;
      expect(row).toMatchObject({
        telemetryPollSec: 300,
        nodeMetricsSampleSec: 300,
      });
    },
  );

  runDatabaseTest(
    "refuses a peer sample period below the poll period as well",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await database.db.delete(portalPolicy);

      // The exact pair the CLI, the schema, the CHECK and the worker all used
      // to accept: peer_samples rows are written by a poll too, so the panel
      // would have displayed 60 s while an idle peer was recorded once an hour.
      let failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          telemetryPollSec: 3_600,
          // Kept legal, so the refusal below can only be about the peer period.
          nodeMetricsSampleSec: 3_600,
          peerSampleSec: 60,
        }),
      );
      expect(failure).toMatchObject({
        statusCode: 400,
        code: "SAMPLE_BELOW_POLL",
      });
      // Named as the peer period, not as the metrics one.
      expect(failure?.message).toContain("peer sample period");
      expect(failure?.message).toContain("3600");

      // And from the other side: raising the poll period past a STORED peer
      // sample period is refused rather than silently clamped later.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        telemetryPollSec: 60,
        peerSampleSec: 60,
      });
      failure = await failureOf(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          telemetryPollSec: 300,
        }),
      );
      expect(failure).toMatchObject({ code: "SAMPLE_BELOW_POLL" });

      const [row] = (await repository.adminList(admin, "portal-policy")) as Array<
        Record<string, unknown>
      >;
      expect(row).toMatchObject({ telemetryPollSec: 60, peerSampleSec: 60 });
    },
  );

  runDatabaseTest(
    "clearing the poll period compares against the default, not the value being cleared",
    async () => {
      if (!database) return;
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });
      await database.db.delete(portalPolicy);
      // Poll 30 s, sample 45 s: legal together.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        telemetryPollSec: 30,
        nodeMetricsSampleSec: 45,
      });
      // Clearing the poll period puts it back to the 60 s default, which the
      // 45 s sample period is now below. A check that read the value being
      // cleared would let this through and leave a sampler that never fires
      // more than once per poll anyway.
      await expect(
        repository.adminAction(admin, "portal-policy", "global", "update", {
          telemetryPollSec: null,
        }),
      ).rejects.toMatchObject({ code: "SAMPLE_BELOW_POLL" });
    },
  );
});

describe("PostgresControlRepository node agent update", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const repository = database
    ? new PostgresControlRepository({ db: database.db, keyring })
    : null;
  const repositoryName = "ghcr.io/owner/repo/node-agent";
  const digest = `sha256:${"a".repeat(64)}`;
  let admin: Actor;
  let nodeId: string;

  // Other blocks in this file leave rows in job_outbox, so every assertion here
  // is scoped to this job type rather than to the table.
  const agentJobs = async () =>
    database
      ? database.db
          .select()
          .from(jobOutbox)
          .where(eq(jobOutbox.type, "node.agent-update"))
      : [];
  const clearAgentJobs = async () => {
    if (database) {
      await database.db
        .delete(jobOutbox)
        .where(eq(jobOutbox.type, "node.agent-update"));
    }
  };

  beforeAll(async () => {
    if (!database) return;
    const [adminUser] = await database.db
      .insert(users)
      .values({ email: "agent-update-admin@example.com", role: "admin" })
      .returning();
    if (!adminUser) throw new Error("Failed to seed admin");
    admin = {
      id: adminUser.id,
      email: adminUser.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
    const encryptedCredentials = encryptSecret("api-key", keyring, 1);
    const encryptedLabel = encryptSecret(
      randomBytes(32).toString("base64"),
      keyring,
      1,
    );
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "agent-update-node",
        apiBaseUrl: "http://127.0.0.1:4100/agent-update",
        credentialsCiphertext: encryptedCredentials.ciphertext,
        credentialsNonce: encryptedCredentials.nonce,
        credentialsAuthTag: encryptedCredentials.authTag,
        credentialsKeyVersion: encryptedCredentials.keyVersion,
        labelSecretCiphertext: encryptedLabel.ciphertext,
        labelSecretNonce: encryptedLabel.nonce,
        labelSecretAuthTag: encryptedLabel.authTag,
        labelSecretKeyVersion: encryptedLabel.keyVersion,
      })
      .returning({ id: nodes.id });
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  afterAll(async () => {
    if (!database) return;
    await clearAgentJobs();
    await database.db.delete(auditEvents).where(eq(auditEvents.targetId, nodeId));
    await database.db.delete(nodes).where(eq(nodes.id, nodeId));
    await database.db.delete(users).where(eq(users.id, admin.id));
    await database.db.delete(nodeAgentReleases);
    await database.client.end();
  });

  runDatabaseTest("refuses until a release has been resolved", async () => {
    if (!database || !repository) return;
    await database.db.delete(nodeAgentReleases);

    // There is deliberately no fall back to a tag: a tag is the mutable
    // reference the node's own preflight refuses, so "not resolved" has to mean
    // "not offered".
    const failure = await failureOf(
      repository.adminAction(admin, "nodes", nodeId, "agent-update", {}),
    );
    expect(failure?.code).toBe("AGENT_IMAGE_UNRESOLVED");
    expect(await agentJobs()).toHaveLength(0);
  });

  runDatabaseTest("enqueues the resolved digest and audits it", async () => {
    if (!database || !repository) return;
    await clearAgentJobs();
    await database.db.insert(nodeAgentReleases).values({
      repository: repositoryName,
      version: "1.1.3",
      digest,
      resolvedAt: new Date(),
    });

    const result = (await repository.adminAction(
      admin,
      "nodes",
      nodeId,
      "agent-update",
      {},
    )) as { image: string; queued: boolean };
    expect(result).toMatchObject({
      image: `${repositoryName}@${digest}`,
      queued: true,
    });

    const [job] = await agentJobs();
    expect(job?.type).toBe("node.agent-update");
    expect(job?.payload).toEqual({
      nodeId,
      image: `${repositoryName}@${digest}`,
    });
    const [event] = await database.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "admin.nodes.agent-update"));
    expect(event?.metadata).toEqual({ image: `${repositoryName}@${digest}` });
  });

  runDatabaseTest("refuses an image outside the published repository", async () => {
    if (!database || !repository) return;
    await clearAgentJobs();

    // The admin may only confirm what the panel resolved. This is checked here,
    // again on the node, and again by the host-side updater.
    const failure = await failureOf(
      repository.adminAction(admin, "nodes", nodeId, "agent-update", {
        image: `ghcr.io/evil/repo/node-agent@${digest}`,
      }),
    );
    expect(failure?.code).toBe("AGENT_IMAGE_INVALID");

    const tagFailure = await failureOf(
      repository.adminAction(admin, "nodes", nodeId, "agent-update", {
        image: `${repositoryName}:1.1.3`,
      }),
    );
    expect(tagFailure?.code).toBe("AGENT_IMAGE_INVALID");
    expect(await agentJobs()).toHaveLength(0);
  });

  runDatabaseTest("refuses an update aimed at a node that is gone", async () => {
    if (!database || !repository) return;
    const failure = await failureOf(
      repository.adminAction(
        admin,
        "nodes",
        "00000000-0000-4000-8000-000000000000",
        "agent-update",
        {},
      ),
    );
    expect(failure?.code).toBe("NODE_NOT_FOUND");
  });
});

describe("PostgresControlRepository service checks", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let admin: Actor;

  const probe = {
    kind: "http" as const,
    url: "https://gemini.google.com/",
    method: "GET" as const,
    timeoutMs: 10_000,
  };

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(nodeServiceChecks);
    // Deliberately NOT deleting users or audit rows. The suites in this file
    // share one database and run in order, and the one before this leaves keys
    // behind - a blanket `delete from users` here fails on their foreign key
    // and takes this suite down with it. Nothing below needs an empty table:
    // the audit assertion filters by target id.
    const [user] = await database.db
      .insert(users)
      .values({ email: "checks-admin@example.com", role: "admin" })
      .onConflictDoUpdate({
        target: users.email,
        set: { role: "admin" },
      })
      .returning();
    if (!user) throw new Error("Failed to seed admin");
    admin = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
  });

  beforeEach(async () => {
    if (!database) return;
    await database.db.delete(nodeServiceChecks);
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = () =>
    new PostgresControlRepository({ db: database!.db, keyring });

  runDatabaseTest("creates a check and audits it", async () => {
    if (!database) return;
    const created = (await subject().createServiceCheck(admin, {
      name: "Gemini",
      probe,
      assertions: [{ type: "bodyContains", value: "conversation-container" }],
      intervalSec: 43_200,
      enabled: true,
    })) as { id: string; name: string };

    expect(created.name).toBe("Gemini");
    const audit = await database.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.targetId, created.id));
    expect(audit).toEqual([
      expect.objectContaining({
        action: "admin.service_check.create",
        targetType: "service_check",
      }),
    ]);
  });

  runDatabaseTest("changes only the field an update names", async () => {
    if (!database) return;
    const repository = subject();
    const created = (await repository.createServiceCheck(admin, {
      name: "Flow",
      probe,
      assertions: [{ type: "statusIn", statuses: [200] }],
      intervalSec: 600,
      enabled: true,
    })) as { id: string };

    await repository.updateServiceCheck(admin, created.id, { enabled: false });

    // The bug this guards against is not hypothetical: a partial built from a
    // DEFAULTED schema materialises every key, so "disable this check" would
    // also have reset the period to twelve hours and replaced the assertions.
    const [stored] = await database.db
      .select()
      .from(nodeServiceChecks)
      .where(eq(nodeServiceChecks.id, created.id));
    expect(stored).toMatchObject({
      enabled: false,
      intervalSec: 600,
      assertions: [{ type: "statusIn", statuses: [200] }],
    });
  });

  runDatabaseTest("answers 409 for a duplicate name, not 500", async () => {
    if (!database) return;
    const repository = subject();
    const definition = {
      name: "Gemini",
      probe,
      assertions: [{ type: "statusIn" as const, statuses: [200] }],
      intervalSec: 43_200,
      enabled: true,
    };
    await repository.createServiceCheck(admin, definition);

    // Two checks named "Gemini" would put two chips with different verdicts in
    // front of a user. Retyping a name is an ordinary mistake and deserves an
    // ordinary answer.
    await expect(
      repository.createServiceCheck(admin, definition),
    ).rejects.toMatchObject({ statusCode: 409, code: "CHECK_NAME_TAKEN" });
  });

  runDatabaseTest("run-now moves the marker rather than running anything", async () => {
    if (!database) return;
    const repository = subject();
    const created = (await repository.createServiceCheck(admin, {
      name: "Flow",
      probe,
      assertions: [{ type: "statusIn", statuses: [200] }],
      intervalSec: 43_200,
      enabled: true,
    })) as { id: string; nextDueAt: Date };

    const before = created.nextDueAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await repository.runServiceCheckNow(admin, created.id);

    const [stored] = await database.db
      .select({ nextDueAt: nodeServiceChecks.nextDueAt })
      .from(nodeServiceChecks)
      .where(eq(nodeServiceChecks.id, created.id));
    expect(stored!.nextDueAt.getTime()).toBeGreaterThan(before.getTime());
  });

  runDatabaseTest("refuses to update or delete a check that is not there", async () => {
    if (!database) return;
    const repository = subject();
    const missing = "0b48cc4c-404b-47a6-af28-4cf15f305e30";
    await expect(
      repository.updateServiceCheck(admin, missing, { enabled: false }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      repository.deleteServiceCheck(admin, missing),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("PostgresControlRepository node status surfaces", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let actor: Actor;
  let nodeId: string;
  let checkId: string;

  const probe = {
    kind: "http" as const,
    url: "https://gemini.google.com/",
    method: "GET" as const,
    timeoutMs: 10_000,
  };

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(nodeServiceChecks);
    await database.db.delete(portalPolicy);
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "status-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;

    const [user] = await database.db
      .insert(users)
      .values({ email: "status-viewer@example.com" })
      .onConflictDoUpdate({ target: users.email, set: { status: "active" } })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    actor = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };

    const [check] = await database.db
      .insert(nodeServiceChecks)
      .values({
        name: "Google Gemini",
        probe,
        assertions: [{ type: "statusIn", statuses: [200] }],
      })
      .returning();
    if (!check) throw new Error("Failed to seed check");
    checkId = check.id;
    await database.db.insert(nodeServiceCheckResults).values({
      nodeId,
      checkId,
      status: "failed",
      httpStatus: 200,
      latencyMs: 412,
      detail: 'body does not contain "conversation-container"',
      finalUrl: "https://gemini.google.com/",
      checkedAt: new Date(),
      failingSince: new Date(),
    });
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = () =>
    new PostgresControlRepository({ db: database!.db, keyring });

  /**
   * The node THIS suite seeded, found by id.
   *
   * `listNodes` returns every enabled node in the database, and the earlier
   * suites in this file leave theirs behind - so taking the first row asserted
   * against whichever name happened to sort first, which is a test that passes
   * or fails on the alphabet.
   */
  const seededNode = <T extends { id: string }>(rows: T[]): T => {
    const row = rows.find((candidate) => candidate.id === nodeId);
    if (!row) throw new Error("the seeded node is missing from the listing");
    return row;
  };

  runDatabaseTest("gives a user a name and a state, and nothing else", async () => {
    if (!database) return;
    const node = seededNode(
      (await subject().listNodes(actor)) as Array<{
        id: string;
        status?: { checks: Array<{ name: string; state: string }> };
        endpoint?: unknown;
      }>,
    );

    // The narrowing, asserted rather than described: `checks` and only `checks`.
    // The probe's verdict travels separately as `reachability`.
    expect(Object.keys(node.status ?? {})).toEqual(["checks"]);
    expect(node.status?.checks).toEqual([
      { name: "Google Gemini", state: "unavailable" },
    ]);
    // The handshake signal is an admin diagnostic and must not leak here.
    expect(node.endpoint).toBeUndefined();
  });

  runDatabaseTest("shows a user no detail, no URL and no HTTP status", async () => {
    if (!database) return;
    const node = seededNode(
      (await subject().listNodes(actor)) as Array<{
        id: string;
        status?: { checks: Array<Record<string, unknown>> };
      }>,
    );
    const payload = JSON.stringify(node);
    expect(payload).not.toContain("conversation-container");
    expect(payload).not.toContain("gemini.google.com");
    // Asserted on the chip's own KEYS rather than by searching the payload for
    // "412": a random uuid contains three-digit runs, so that search failed on
    // a node id and said nothing about latency.
    for (const chip of node.status?.checks ?? []) {
      expect(Object.keys(chip).sort()).toEqual(["name", "state"]);
    }
  });

  runDatabaseTest("omits status entirely when the policy says so", async () => {
    if (!database) return;
    await database.db.insert(portalPolicy).values({ showNodeStatus: false });
    const node = seededNode(
      (await subject().listNodes(actor)) as Array<{
        id: string;
        status?: unknown;
      }>,
    );
    // Absent, not empty: an empty array would render as a node with no checks,
    // which is a different statement from "this panel does not show them".
    expect("status" in node).toBe(false);
    await database.db.delete(portalPolicy);
  });

  describe("reachability verdict", () => {
    const seedProbe = async (over: Partial<typeof reachabilityProbe.$inferInsert> = {}) => {
      if (!database) return;
      const credentials = encryptSecret("probe-api-key", keyring, 1);
      await database.db.delete(reachabilityProbe);
      await database.db.insert(reachabilityProbe).values({
        label: "Vantage-Label-Secret",
        apiBaseUrl: "http://probe-host.invalid:4002",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        controlUrl: "https://control.invalid/",
        lastResultAt: new Date(),
        enabledAt: new Date(Date.now() - 86_400_000),
        timeZone: "Europe/Belgrade",
        ...over,
      });
    };
    const failingSince = new Date("2026-11-12T09:11:00Z");

    afterEach(async () => {
      if (!database) return;
      await database.db.delete(reachabilityProbe);
      await database.db
        .delete(nodeReachabilityState)
        .where(eq(nodeReachabilityState.nodeId, nodeId));
    });

    const listed = async () =>
      seededNode(
        (await subject().listNodes(actor)) as Array<{ id: string; reachability?: unknown }>,
      );

    runDatabaseTest("tells a user a failed node is blocked, and since when", async () => {
      if (!database) return;
      await seedProbe();
      await database.db.insert(nodeReachabilityState).values({
        nodeId,
        status: "failed",
        consecutiveFailures: 1,
        failingSince,
        checkedAt: new Date(),
        detail: "no handshake",
      });
      const node = await listed();
      expect(node.reachability).toEqual({
        state: "blocked",
        since: failingSince.toISOString(),
      });
      // The probe's own settings and the verdict's detail stay on the admin side.
      const payload = JSON.stringify(node);
      expect(payload).not.toContain("Vantage-Label-Secret");
      expect(payload).not.toContain("probe-host.invalid");
      expect(payload).not.toContain("no handshake");
      expect(payload).not.toContain("Europe/Belgrade");
    });

    runDatabaseTest("reads unknown without a probe or without a verdict", async () => {
      if (!database) return;
      await database.db.insert(nodeReachabilityState).values({
        nodeId,
        status: "ok",
        checkedAt: new Date(),
      });
      expect((await listed()).reachability).toEqual({
        state: "unknown",
        since: null,
      });
      await database.db
        .delete(nodeReachabilityState)
        .where(eq(nodeReachabilityState.nodeId, nodeId));
      await seedProbe();
      expect((await listed()).reachability).toMatchObject({ state: "unknown" });
    });

    runDatabaseTest("reads unknown after a mass failure", async () => {
      if (!database) return;
      await seedProbe({ lastRunMass: true });
      await database.db.insert(nodeReachabilityState).values({
        nodeId,
        status: "failed",
        failingSince,
        checkedAt: new Date(),
      });
      expect((await listed()).reachability).toMatchObject({ state: "unknown" });
    });

    runDatabaseTest("gives a key the verdict of a server the user can no longer pick", async () => {
      if (!database) return;
      await seedProbe();
      await database.db.insert(nodeReachabilityState).values({
        nodeId,
        status: "failed",
        failingSince,
        checkedAt: new Date(),
      });
      await database.db.insert(nodeReachabilityResults).values({
        nodeId,
        protocol: "awg3",
        status: "failed",
        levels: {},
        runId: randomUUID(),
        failingSince,
        checkedAt: new Date(),
      });
      // No node offered for new keys, yet the key stays on its server.
      await database.db.insert(portalPolicy).values({ allowedNodeIds: [] });
      const [key] = await database.db
        .insert(vpnKeys)
        .values({
          ownerId: actor.id,
          nodeId,
          nodeLabel: `ap_status_${randomBytes(4).toString("hex")}`,
          protocol: "awg3",
          routeProfile: "full_tunnel",
          state: "active",
        })
        .returning();
      try {
        const listedNodes = (await subject().listNodes(actor)) as Array<{ id: string }>;
        expect(listedNodes.some((node) => node.id === nodeId)).toBe(false);
        const view = (await subject().listKeys(actor)).find((row) => row.id === key?.id);
        expect(view?.nodeReachability).toEqual({
          state: "blocked",
          since: failingSince.toISOString(),
          });
      } finally {
        if (key) await database.db.delete(vpnKeys).where(eq(vpnKeys.id, key.id));
        await database.db.delete(portalPolicy);
        await database.db
          .delete(nodeReachabilityResults)
          .where(eq(nodeReachabilityResults.nodeId, nodeId));
      }
    });

    runDatabaseTest(
      "each key card reads its own protocol's result, with its failing-since, on a bridged and on a Direct node",
      async () => {
        if (!database) return;
        await seedProbe();
        await database.db.update(reachabilityProbe).set({ probeDirectWhenBridged: true });
        await database.db.insert(portalPolicy).values({ useBridge: true });
        const checkedAt = new Date();
        // The worker's verdict for a bridged node follows the AWG 3.1 path.
        await database.db.insert(nodeReachabilityState).values({
          nodeId,
          status: "failed",
          failingSince,
          checkedAt,
        });
        await database.db.insert(nodeReachabilityResults).values([
          { nodeId, protocol: "awg3", status: "failed", levels: {}, runId: randomUUID(), failingSince, checkedAt },
          { nodeId, protocol: "awg2", status: "ok", levels: {}, runId: randomUUID(), checkedAt },
        ]);
        const [bridge] = await database.db
          .insert(vpnBridges)
          .values({
            name: `key-card-${randomBytes(3).toString("hex")}`,
            publicIpv4: `47.${randomBytes(1)[0]}.${randomBytes(1)[0]}.9`,
          })
          .returning();
        if (!bridge) throw new Error("Failed to seed bridge");
        const routeId = randomUUID();
        await database.db.insert(vpnBridgeRoutes).values({
          id: routeId,
          nodeId,
          bridgeId: bridge.id,
          publicUdpPort: 41000,
          state: "active",
          frpProxyName: `awg-route-${routeId}`,
        });
        const keys = await database.db
          .insert(vpnKeys)
          .values(
            (["awg3", "awg2"] as const).map((protocol) => ({
              ownerId: actor.id,
              nodeId,
              nodeLabel: `ap_bridged_${protocol}_${randomBytes(4).toString("hex")}`,
              protocol,
              routeProfile: "full_tunnel" as const,
              state: "active" as const,
            })),
          )
          .returning();
        try {
          const views = await subject().listKeys(actor);
          const viewOfIn = (list: typeof views, protocol: string) =>
            list.find((row) => keys.some((key) => key.id === row.id && key.protocol === protocol));
          const viewOf = (protocol: string) => viewOfIn(views, protocol);
          expect(viewOf("awg3")?.nodeReachability).toEqual({
            state: "blocked",
            since: failingSince.toISOString(),
          });
          expect(viewOf("awg2")?.nodeReachability).toEqual({ state: "ok", since: null });
          await database.db.update(reachabilityProbe).set({ probeDirectWhenBridged: false });
          expect(viewOfIn(await subject().listKeys(actor), "awg2")?.nodeReachability)
            .toEqual({ state: "unknown", since: null });
          await database.db.update(reachabilityProbe).set({ probeDirectWhenBridged: true });

          // Declining the bridge makes its measurement irrelevant to the
          // owner's AWG 3.1 key while the active route is still assigned.
          await database.db.update(portalPolicy).set({ useBridge: false });
          expect(viewOfIn(await subject().listKeys(actor), "awg3")?.nodeReachability)
            .toEqual({ state: "unknown", since: null });

          // A failing AWG 2 path carries its own failing-since.
          const awg2Since = new Date(failingSince.getTime() + 60_000);
          await database.db
            .update(nodeReachabilityResults)
            .set({ status: "failed", failingSince: awg2Since })
            .where(
              and(
                eq(nodeReachabilityResults.nodeId, nodeId),
                eq(nodeReachabilityResults.protocol, "awg2"),
              ),
            );
          expect(
            viewOfIn(await subject().listKeys(actor), "awg2")?.nodeReachability,
          ).toEqual({ state: "blocked", since: awg2Since.toISOString() });

          // Without its own result, the AWG 2 card is unknown, not the node's.
          await database.db
            .delete(nodeReachabilityResults)
            .where(
              and(
                eq(nodeReachabilityResults.nodeId, nodeId),
                eq(nodeReachabilityResults.protocol, "awg2"),
              ),
            );
          expect(
            viewOfIn(await subject().listKeys(actor), "awg2")?.nodeReachability,
          ).toEqual({ state: "unknown", since: null });

          // An error result (the probe could not measure) is unknown too.
          await database.db.insert(nodeReachabilityResults).values({
            nodeId,
            protocol: "awg2",
            status: "error",
            levels: {},
            runId: randomUUID(),
            checkedAt,
          });
          expect(
            viewOfIn(await subject().listKeys(actor), "awg2")?.nodeReachability,
          ).toEqual({ state: "unknown", since: null });

          // Back on Direct each card still reads its own protocol: AWG 3.1
          // blocked while AWG 2 works, even though the node verdict is failed.
          await database.db
            .update(nodeReachabilityResults)
            .set({ status: "ok", failingSince: null })
            .where(
              and(
                eq(nodeReachabilityResults.nodeId, nodeId),
                eq(nodeReachabilityResults.protocol, "awg2"),
              ),
            );
          await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
          const direct = await subject().listKeys(actor);
          expect(viewOfIn(direct, "awg3")?.nodeReachability).toEqual({
            state: "blocked",
            since: failingSince.toISOString(),
          });
          expect(viewOfIn(direct, "awg2")?.nodeReachability).toEqual({
            state: "ok",
            since: null,
          });
        } finally {
          await database.db.delete(portalPolicy);
          await database.db.delete(vpnKeys).where(inArray(vpnKeys.id, keys.map((key) => key.id)));
          await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
          await database.db.delete(vpnBridges).where(eq(vpnBridges.id, bridge.id));
          await database.db
            .delete(nodeReachabilityResults)
            .where(eq(nodeReachabilityResults.nodeId, nodeId));
        }
      },
    );

    runDatabaseTest("an AWG 3 key card on a node with addresses reads the path its key takes there", async () => {
      if (!database) return;
      await seedProbe();
      await database.db.insert(portalPolicy).values({ useBridge: false });
      const checkedAt = new Date();
      const since = new Date(checkedAt.getTime() - 3_600_000);
      // The node summary and its path row read available: another address answered.
      await database.db.insert(nodeReachabilityState).values({ nodeId, status: "ok", checkedAt });
      await database.db.insert(nodeReachabilityResults).values({
        nodeId, protocol: "awg3", status: "ok", levels: {}, runId: randomUUID(), checkedAt,
      });
      const [primary] = await database.db.insert(nodeVpnEndpoints).values({
        nodeId, ordinal: 1, address: "203.0.113.120", name: "Primary",
        probeStatus: "failed", probeCheckedAt: checkedAt, probeFailingSince: since,
      }).returning();
      const [key] = await database.db.insert(vpnKeys).values({
        ownerId: actor.id,
        nodeId,
        nodeLabel: `ap_address_${randomBytes(4).toString("hex")}`,
        protocol: "awg3",
        routeProfile: "full_tunnel",
        state: "active",
      }).returning();
      const [bridge] = await database.db.insert(vpnBridges).values({
        name: `address-card-${randomBytes(3).toString("hex")}`,
        publicIpv4: `47.${randomBytes(1)[0]}.${randomBytes(1)[0]}.11`,
      }).returning();
      if (!primary || !key || !bridge) throw new Error("Fixtures missing");
      const routeId = randomUUID();
      const card = async () =>
        (await subject().listKeys(actor)).find((row) => row.id === key.id)?.nodeReachability;
      const owner = (useBridge: boolean | null) => database.db.update(users)
        .set({ policyOverride: useBridge === null ? null : { useBridge } }).where(eq(users.id, actor.id));
      try {
        // Direct: the address's verdict, not the node summary.
        expect(await card()).toEqual({ state: "blocked", since: since.toISOString() });

        await database.db.insert(vpnBridgeRoutes).values({
          id: routeId, nodeId, bridgeId: bridge.id, publicUdpPort: 41000, state: "active",
          frpProxyName: `awg-route-${routeId}`,
        });
        // The portal default sends the address through the bridge, and the key with it.
        await database.db.update(portalPolicy).set({ useBridge: true });
        expect(await card()).toEqual({ state: "blocked", since: since.toISOString() });

        // The owner goes through the bridge, the address was measured direct:
        // the node's bridge path row.
        await database.db.update(portalPolicy).set({ useBridge: false });
        await owner(true);
        expect(await card()).toEqual({ state: "ok", since: null });

        // The owner goes direct, the address was measured through the bridge.
        await database.db.update(portalPolicy).set({ useBridge: true });
        await owner(false);
        expect(await card()).toEqual({ state: "unknown", since: null });
      } finally {
        await owner(null);
        await database.db.delete(portalPolicy);
        await database.db.delete(vpnKeys).where(eq(vpnKeys.id, key.id));
        await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
        await database.db.delete(vpnBridges).where(eq(vpnBridges.id, bridge.id));
        await database.db.delete(nodeVpnEndpoints).where(eq(nodeVpnEndpoints.id, primary.id));
        await database.db.delete(nodeReachabilityResults).where(eq(nodeReachabilityResults.nodeId, nodeId));
      }
    });

    runDatabaseTest("a server badge reads the bridge path for a user bridged on an address measured direct", async () => {
      if (!database) return;
      await seedProbe();
      await database.db.insert(portalPolicy).values({ useBridge: false });
      const checkedAt = new Date();
      const since = new Date(checkedAt.getTime() - 3_600_000);
      await database.db.insert(nodeReachabilityState).values({ nodeId, status: "ok", checkedAt });
      await database.db.insert(nodeReachabilityResults).values({
        nodeId, protocol: "awg3", status: "failed", levels: {}, runId: randomUUID(), failingSince: since, checkedAt,
      });
      const [primary] = await database.db.insert(nodeVpnEndpoints).values({
        nodeId, ordinal: 1, address: "203.0.113.121", name: "Primary", probeStatus: "ok", probeCheckedAt: checkedAt,
      }).returning();
      const [bridge] = await database.db.insert(vpnBridges).values({
        name: `address-badge-${randomBytes(3).toString("hex")}`,
        publicIpv4: `47.${randomBytes(1)[0]}.${randomBytes(1)[0]}.12`,
      }).returning();
      if (!primary || !bridge) throw new Error("Fixtures missing");
      const routeId = randomUUID();
      await database.db.insert(vpnBridgeRoutes).values({
        id: routeId, nodeId, bridgeId: bridge.id, publicUdpPort: 41000, state: "active",
        frpProxyName: `awg-route-${routeId}`,
      });
      const owner = (useBridge: boolean | null) => database.db.update(users)
        .set({ policyOverride: useBridge === null ? null : { useBridge } }).where(eq(users.id, actor.id));
      // Addresses are listed for AWG 3.1 nodes only.
      const [{ protocol: savedProtocol } = { protocol: "awg2" as const }] = await database.db
        .select({ protocol: nodes.protocol }).from(nodes).where(eq(nodes.id, nodeId));
      await database.db.update(nodes).set({ protocol: "awg3" }).where(eq(nodes.id, nodeId));
      const badge = async () => {
        const listedNodes = (await subject().listNodes(actor)) as Array<{
          id: string; publicEndpoints?: Array<{ id: string; reachability?: unknown }>;
        }>;
        return listedNodes.find((node) => node.id === nodeId)?.publicEndpoints
          ?.find((endpoint) => endpoint.id === primary.id)?.reachability;
      };
      try {
        expect(await badge()).toEqual({ state: "ok", since: null });
        await owner(true);
        expect(await badge()).toEqual({ state: "blocked", since: since.toISOString() });
      } finally {
        await database.db.update(nodes).set({ protocol: savedProtocol }).where(eq(nodes.id, nodeId));
        await owner(null);
        await database.db.delete(portalPolicy);
        await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
        await database.db.delete(vpnBridges).where(eq(vpnBridges.id, bridge.id));
        await database.db.delete(nodeVpnEndpoints).where(eq(nodeVpnEndpoints.id, primary.id));
        await database.db.delete(nodeReachabilityResults).where(eq(nodeReachabilityResults.nodeId, nodeId));
      }
    });

    runDatabaseTest("omits the verdict when the policy hides node status", async () => {
      if (!database) return;
      await seedProbe();
      await database.db.insert(portalPolicy).values({ showNodeStatus: false });
      try {
        expect("reachability" in (await listed())).toBe(false);
      } finally {
        await database.db.delete(portalPolicy);
      }
    });

    runDatabaseTest(
      "listNodes resolves per-endpoint reachability by bridge policy and omits synthetic bridgeReachability",
      async () => {
        if (!database) return;
        await seedProbe();
        await database.db
          .update(nodes)
          .set({ protocol: "awg3", capabilities: { awg3: true, awg2: true } })
          .where(eq(nodes.id, nodeId));
        await database.db.insert(portalPolicy).values({ useBridge: true, showNodeStatus: true });
        const checkedAt = new Date();
        await database.db.insert(nodeReachabilityState).values({
          nodeId,
          status: "ok",
          checkedAt,
        });
        const [bridge] = await database.db
          .insert(vpnBridges)
          .values({
            name: `ep-policy-${randomBytes(3).toString("hex")}`,
            publicIpv4: `47.${randomBytes(1)[0]}.${randomBytes(1)[0]}.19`,
          })
          .returning();
        if (!bridge) throw new Error("Failed to seed bridge");
        const routeId = randomUUID();
        await database.db.insert(vpnBridgeRoutes).values({
          id: routeId,
          nodeId,
          bridgeId: bridge.id,
          publicUdpPort: 41000,
          state: "active",
          frpProxyName: `awg-route-${routeId}`,
        });
        const endpoints = await database.db
          .insert(nodeVpnEndpoints)
          .values([
            {
              nodeId,
              ordinal: 1,
              name: "Bridged-Address",
              address: "198.51.100.11",
              enabled: true,
              reachabilityEnabled: true,
              bridgeMode: "bridge",
              probeStatus: "ok",
              probeCheckedAt: checkedAt,
            },
            {
              nodeId,
              ordinal: 2,
              name: "Direct-Address",
              address: "198.51.100.12",
              enabled: true,
              reachabilityEnabled: true,
              bridgeMode: "direct",
              probeStatus: "failed",
              probeCheckedAt: checkedAt,
              probeFailingSince: failingSince,
            },
            {
              nodeId,
              ordinal: 3,
              name: "Inherit-Address",
              address: "198.51.100.13",
              enabled: true,
              reachabilityEnabled: true,
              bridgeMode: "inherit",
              probeStatus: "ok",
              probeCheckedAt: checkedAt,
            },
          ])
          .returning();
        try {
          const rows = (await subject().listNodes(actor)) as Array<{
            id: string;
            bridgeReachability?: unknown;
            publicEndpoints?: Array<{
              name: string;
              reachability?: { state: string; since: string | null };
            }>;
          }>;
          const node = rows.find((item) => item.id === nodeId);
          expect(node).toBeDefined();
          expect("bridgeReachability" in (node ?? {})).toBe(false);
          expect(node?.publicEndpoints?.map((ep) => [ep.name, ep.reachability])).toEqual([
            ["Bridged-Address", { state: "ok", since: null }],
            ["Direct-Address", { state: "blocked", since: failingSince.toISOString() }],
            ["Inherit-Address", { state: "ok", since: null }],
          ]);

          // When the user explicitly declines the bridge, the inherited
          // endpoint has no direct measurement yet -> unknown, while direct
          // and forced-bridge endpoints keep their own policy verdicts.
          await database.db
            .update(users)
            .set({ policyOverride: { useBridge: false } })
            .where(eq(users.id, actor.id));
          const optedOutRows = (await subject().listNodes(actor)) as typeof rows;
          const optedOutNode = optedOutRows.find((item) => item.id === nodeId);
          expect(optedOutNode?.publicEndpoints?.map((ep) => [ep.name, ep.reachability])).toEqual([
            ["Bridged-Address", { state: "ok", since: null }],
            ["Direct-Address", { state: "blocked", since: failingSince.toISOString() }],
            ["Inherit-Address", { state: "unknown", since: null }],
          ]);
        } finally {
          await database.db
            .update(nodes)
            .set({ protocol: "awg2", capabilities: {} })
            .where(eq(nodes.id, nodeId));
          await database.db
            .update(users)
            .set({ policyOverride: null })
            .where(eq(users.id, actor.id));
          await database.db.delete(portalPolicy);
          await database.db
            .delete(nodeVpnEndpoints)
            .where(inArray(nodeVpnEndpoints.id, endpoints.map((ep) => ep.id)));
          await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
          await database.db.delete(vpnBridges).where(eq(vpnBridges.id, bridge.id));
        }
      },
    );

    runDatabaseTest(
      "listNodes resolves per-variant egress service checks for users with disabledCheckIds, showNodeStatus=false, and node fallback",
      async () => {
        if (!database) return;
        const checkedAt = new Date();
        const [check] = await database.db
          .insert(nodeServiceChecks)
          .values({
            name: `Flow-${randomBytes(3).toString("hex")}`,
            probe: { kind: "http", url: "https://labs.google/", method: "GET", timeoutMs: 5000 },
            assertions: [{ type: "statusIn", statuses: [200] }],
            intervalSec: 3600,
            enabled: true,
          })
          .returning();
        if (!check) throw new Error("Failed to seed service check");
        const [ipA, ipB] = await database.db
          .insert(nodeEgressIps)
          .values([
            { nodeId, ipv4: "198.51.100.10", interfaceName: "eth0", label: "Primary" },
            { nodeId, ipv4: "198.51.100.20", interfaceName: "eth0", label: "Clean" },
          ])
          .returning();
        if (!ipA || !ipB) throw new Error("Failed to seed egress IPs");
        await database.db
          .update(nodes)
          .set({
            protocol: "awg3",
            capabilities: { awg3: true, awg2: true },
            egressMode: "routed",
            egressDefaultIpId: ipA.id,
            checksEnabled: true,
            disabledCheckIds: [],
          })
          .where(eq(nodes.id, nodeId));
        const endpoints = await database.db
          .insert(nodeVpnEndpoints)
          .values([
            {
              nodeId,
              ordinal: 1,
              name: "Exit-A",
              address: "198.51.100.10",
              enabled: true,
              egressIpId: ipA.id,
            },
            {
              nodeId,
              ordinal: 2,
              name: "Exit-B",
              address: "198.51.100.20",
              enabled: true,
              egressIpId: ipB.id,
            },
          ])
          .returning();
        await database.db.insert(nodeServiceCheckResults).values({
          nodeId,
          checkId: check.id,
          status: "error",
          checkedAt,
        });
        await database.db.insert(nodeEgressServiceCheckResults).values([
          { egressIpId: ipA.id, checkId: check.id, status: "ok", checkedAt },
          { egressIpId: ipB.id, checkId: check.id, status: "failed", checkedAt },
        ]);
        await database.db.insert(portalPolicy).values({ showNodeStatus: true });

        try {
          const readEndpoints = async () => {
            const rows = (await subject().listNodes(actor)) as Array<{
              id: string;
              egressMode?: unknown;
              egressDefaultIpId?: unknown;
              publicEndpoints?: Array<{
                name: string;
                status?: { checks: Array<{ name: string; state: string }> };
              }>;
            }>;
            return rows.find((item) => item.id === nodeId);
          };

          const readChecks = (ep: { status?: { checks: Array<{ name: string; state: string }> } }) =>
            (ep.status?.checks ?? []).filter((item) => item.name === check.name);

          const initial = await readEndpoints();
          expect("egressMode" in (initial ?? {})).toBe(false);
          expect("egressDefaultIpId" in (initial ?? {})).toBe(false);
          expect(initial?.publicEndpoints?.map((ep) => [ep.name, readChecks(ep)])).toEqual([
            ["Exit-A", [{ name: check.name, state: "works" }]],
            ["Exit-B", [{ name: check.name, state: "unavailable" }]],
          ]);

          // Disabling the check on the node hides it from both variants.
          await database.db
            .update(nodes)
            .set({ disabledCheckIds: [check.id] })
            .where(eq(nodes.id, nodeId));
          const disabled = await readEndpoints();
          expect(disabled?.publicEndpoints?.map((ep) => [ep.name, readChecks(ep)])).toEqual([
            ["Exit-A", []],
            ["Exit-B", []],
          ]);

          // Switching back to masquerade falls back to node-level results ("error" -> "unknown").
          await database.db
            .update(nodes)
            .set({ egressMode: "masquerade", disabledCheckIds: [] })
            .where(eq(nodes.id, nodeId));
          const masquerade = await readEndpoints();
          expect(masquerade?.publicEndpoints?.map((ep) => [ep.name, readChecks(ep)])).toEqual([
            ["Exit-A", [{ name: check.name, state: "unknown" }]],
            ["Exit-B", [{ name: check.name, state: "unknown" }]],
          ]);

          // Hiding node status omits status from every endpoint.
          await database.db.delete(portalPolicy);
          await database.db.insert(portalPolicy).values({ showNodeStatus: false });
          const hidden = await readEndpoints();
          for (const ep of hidden?.publicEndpoints ?? []) {
            expect("status" in ep).toBe(false);
          }
        } finally {
          await database.db
            .update(nodes)
            .set({
              protocol: "awg2",
              capabilities: {},
              egressMode: "masquerade",
              egressDefaultIpId: null,
              disabledCheckIds: [],
            })
            .where(eq(nodes.id, nodeId));
          await database.db.delete(portalPolicy);
          await database.db
            .delete(nodeVpnEndpoints)
            .where(inArray(nodeVpnEndpoints.id, endpoints.map((ep) => ep.id)));
          await database.db.delete(nodeEgressIps).where(inArray(nodeEgressIps.id, [ipA.id, ipB.id]));
          await database.db.delete(nodeServiceChecks).where(eq(nodeServiceChecks.id, check.id));
        }
      },
    );
  });

  runDatabaseTest("gives an admin the metrics row and the handshake signal", async () => {
    if (!database) return;
    await database.db.insert(nodeMetricsCurrent).values({
      nodeId,
      observedAt: new Date(),
      agentLatencyMs: 12,
      uptimeSec: 3_600,
      cpuCores: 2,
      cpuUsedPercent: 23.5,
      cpuIowaitPercent: 18.5,
      cpuStealPercent: 0.5,
      cpuPerCorePercent: [30.5, 16.5],
      memAvailableBytes: 361_267_200n,
    });

    const node = seededNode(
      (await subject().adminList({ ...actor, role: "admin" }, "nodes")) as Array<{
        id: string;
        metrics: {
          memAvailableBytes: unknown;
          cpuUsedPercent: unknown;
          cpuIowaitPercent: unknown;
          cpuStealPercent: unknown;
          cpuPerCorePercent: unknown;
        } | null;
        endpoint: { status: string; lastHandshakeAt: Date | null };
      }>,
    );

    // A STRING, and asserted as one. The previous version of this test wrote
    // String(...) around it, so it passed with a BigInt - and a BigInt is what
    // shipped, where JSON.stringify refuses it and the whole page 500s.
    expect(node.metrics?.memAvailableBytes).toBe("361267200");
    expect(typeof node.metrics?.memAvailableBytes).toBe("string");
    // The CPU figures the card draws its bar and hover from travel as plain
    // numbers, the per-core list as an array.
    expect(node.metrics).toMatchObject({
      cpuUsedPercent: 23.5,
      cpuIowaitPercent: 18.5,
      cpuStealPercent: 0.5,
      cpuPerCorePercent: [30.5, 16.5],
    });
    // The real test is that the payload can leave the process at all.
    expect(() => JSON.stringify(node)).not.toThrow();
    // No peer has ever handshaked on this node, so the honest answer is
    // "unknown" - not "stale", which would claim we once saw one.
    expect(node.endpoint).toEqual({
      status: "unknown",
      lastHandshakeAt: null,
    });
    await database.db.delete(nodeMetricsCurrent);
  });

  runDatabaseTest("persists the per-node service-check policy", async () => {
    if (!database) return;
    // The patch is built field by field in updateNode, so a field the schema
    // accepts and that block does not know is dropped in silence: the API
    // answers 200 and the CLI prints "updated" for a change that never
    // happened. Asserted against the ROW, not the response.
    const repository = subject();
    await repository.updateNode({ ...actor, role: "admin" }, nodeId, {
      checksEnabled: false,
      disabledCheckIds: ["11111111-1111-4111-8111-111111111111"],
    });
    const [stored] = await database.db
      .select({
        checksEnabled: nodes.checksEnabled,
        disabledCheckIds: nodes.disabledCheckIds,
      })
      .from(nodes)
      .where(eq(nodes.id, nodeId));
    expect(stored).toEqual({
      checksEnabled: false,
      disabledCheckIds: ["11111111-1111-4111-8111-111111111111"],
    });

    // And back, so neither direction is one-way.
    await repository.updateNode({ ...actor, role: "admin" }, nodeId, {
      checksEnabled: true,
      disabledCheckIds: [],
    });
    const [restored] = await database.db
      .select({ checksEnabled: nodes.checksEnabled })
      .from(nodes)
      .where(eq(nodes.id, nodeId));
    expect(restored?.checksEnabled).toBe(true);
  });

  runDatabaseTest(
    "reads the handshake age on a node that actually has a peer",
    async () => {
      if (!database) return;
      // The case the other endpoint test could not reach: its node has no
      // peers, so `max(latest_handshake_at)` came back NULL and the branch that
      // reads the value was never taken. It threw in production the first time
      // an admin opened the page - a raw `sql` fragment gets no type parser, so
      // postgres-js returns a STRING and .getTime() is not a function on it.
      const [user] = await database.db
        .insert(users)
        .values({ email: "handshake-owner@example.com" })
        .onConflictDoUpdate({ target: users.email, set: { status: "active" } })
        .returning();
      if (!user) throw new Error("Failed to seed the key owner");
      const credentials = encryptSecret("cfg", keyring, 1);
      const [key] = await database.db
        .insert(vpnKeys)
        .values({
          ownerId: user.id,
          nodeId,
          nodeLabel: "handshake_probe",
          protocol: "awg3",
          state: "active",
          routeProfile: "full_tunnel",
          configCiphertext: credentials.ciphertext,
          configNonce: credentials.nonce,
          configAuthTag: credentials.authTag,
          configKeyVersion: credentials.keyVersion,
        })
        .returning();
      if (!key) throw new Error("Failed to seed the key");
      const handshake = new Date(Date.now() - 30_000);
      await database.db.insert(peerCurrent).values({
        keyId: key.id,
        online: true,
        latestHandshakeAt: handshake,
        receivedBytes: 0n,
        sentBytes: 0n,
        observedAt: new Date(),
      });

      const node = seededNode(
        (await subject().adminList({ ...actor, role: "admin" }, "nodes")) as Array<{
          id: string;
          endpoint: { status: string; lastHandshakeAt: Date | string | null };
        }>,
      );

      // 30 seconds is inside the 180-second window the node-agent's own
      // contract calls online.
      expect(node.endpoint.status).toBe("reachable");
      expect(node.endpoint.lastHandshakeAt).not.toBeNull();
      expect(new Date(node.endpoint.lastHandshakeAt!).getTime()).toBeCloseTo(
        handshake.getTime(),
        -3,
      );

      await database.db.delete(peerCurrent);
      await database.db.delete(vpnKeys);
    },
  );

  runDatabaseTest("calls a handshake older than the window stale", async () => {
    if (!database) return;
    const [user] = await database.db
      .insert(users)
      .values({ email: "handshake-owner@example.com" })
      .onConflictDoUpdate({ target: users.email, set: { status: "active" } })
      .returning();
    if (!user) throw new Error("Failed to seed the key owner");
    const credentials = encryptSecret("cfg", keyring, 1);
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId: user.id,
        nodeId,
        nodeLabel: "handshake_stale",
        protocol: "awg3",
        state: "active",
        routeProfile: "full_tunnel",
        configCiphertext: credentials.ciphertext,
        configNonce: credentials.nonce,
        configAuthTag: credentials.authTag,
        configKeyVersion: credentials.keyVersion,
      })
      .returning();
    if (!key) throw new Error("Failed to seed the key");
    await database.db.insert(peerCurrent).values({
      keyId: key.id,
      online: false,
      latestHandshakeAt: new Date(Date.now() - 10 * 60_000),
      receivedBytes: 0n,
      sentBytes: 0n,
      observedAt: new Date(),
    });

    const node = seededNode(
      (await subject().adminList({ ...actor, role: "admin" }, "nodes")) as Array<{
        id: string;
        endpoint: { status: string };
      }>,
    );
    // Stale, not unknown: we HAVE seen a handshake, it is simply old. Reporting
    // "unknown" there would throw away the one reachability fact we hold.
    expect(node.endpoint.status).toBe("stale");

    await database.db.delete(peerCurrent);
    await database.db.delete(vpnKeys);
  });

  runDatabaseTest("reports no metrics for a node that has never been polled", async () => {
    if (!database) return;
    const node = seededNode(
      (await subject().adminList({ ...actor, role: "admin" }, "nodes")) as Array<{
        id: string;
        metrics: unknown;
      }>,
    );
    // null, not an object of nulls: "we have never heard from this node" and
    // "this node reports nothing" are different, and the card says so.
    expect(node.metrics).toBeNull();
  });
});

describe("PostgresControlRepository revoke retries", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "revoke-retry-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  beforeEach(async () => {
    if (!database) return;
    await database.db.delete(jobOutbox);
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  /** An owner and one key of theirs, in the state under test. */
  const seedOwnedKey = async (
    state: "active" | "revoking",
  ): Promise<{ owner: Actor; keyId: string }> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `revoke-retry-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId: user.id,
        nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_retry_${suffix}`,
        protocol: "awg2",
        state,
        routeProfile: "full_tunnel",
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    return {
      owner: {
        id: user.id,
        email: user.email,
        displayName: null,
        role: "user",
        status: "active",
      },
      keyId: key.id,
    };
  };

  const revokeJobsFor = async (keyId: string): Promise<number> => {
    if (!database) throw new Error("No database");
    const rows = await database.db
      .select({ payload: jobOutbox.payload })
      .from(jobOutbox)
      .where(eq(jobOutbox.type, "vpn-key.revoke"));
    return rows.filter((row) => row.payload.keyId === keyId).length;
  };

  runDatabaseTest(
    "lets the owner retry a revoke that is still stuck in revoking",
    async () => {
      if (!database) return;
      const { owner, keyId } = await seedOwnedKey("revoking");

      await subject().enqueueOwnRevoke(owner, keyId);

      expect(await revokeJobsFor(keyId)).toBe(1);
    },
  );

  runDatabaseTest(
    "queues a fresh job when the previous revoke attempt already failed",
    async () => {
      if (!database) return;
      const { owner, keyId } = await seedOwnedKey("active");

      await subject().enqueueOwnRevoke(owner, keyId);
      // The worker gave up on the first attempt: the row stays behind, failed.
      await database.db
        .update(jobOutbox)
        .set({ status: "failed", lastError: "node unreachable" });
      await subject().enqueueOwnRevoke(owner, keyId);

      // A deduplication key that never changed made the second insert a no-op,
      // so the user's retry was accepted and then did nothing at all.
      const pending = await database.db
        .select({ id: jobOutbox.id })
        .from(jobOutbox)
        .where(
          and(
            eq(jobOutbox.type, "vpn-key.revoke"),
            eq(jobOutbox.status, "pending"),
          ),
        );
      expect(pending).toHaveLength(1);
    },
  );

  runDatabaseTest(
    "lets an admin retry a revoke that is still stuck in revoking",
    async () => {
      if (!database) return;
      const { owner, keyId } = await seedOwnedKey("revoking");
      const admin: Actor = { ...owner, role: "admin" };

      await subject().adminAction(admin, "keys", keyId, "revoke", {});

      expect(await revokeJobsFor(keyId)).toBe(1);
    },
  );

  runDatabaseTest("still refuses to revoke an already revoked key", async () => {
    if (!database) return;
    const { owner, keyId } = await seedOwnedKey("active");
    await database.db
      .update(vpnKeys)
      .set({ state: "revoked" })
      .where(eq(vpnKeys.id, keyId));

    const failure = await failureOf(subject().enqueueOwnRevoke(owner, keyId));

    expect(failure?.code).toBe("KEY_NOT_FOUND");
    expect(await revokeJobsFor(keyId)).toBe(0);
  });
});

describe("PostgresControlRepository offboard revoke states", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;
  let admin: Actor;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "offboard-states-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
    const [adminUser] = await database.db
      .insert(users)
      .values({ email: "offboard-states-admin@example.com", role: "admin" })
      .returning();
    if (!adminUser) throw new Error("Failed to seed admin");
    admin = {
      id: adminUser.id,
      email: adminUser.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
  });

  afterAll(async () => {
    if (!database) return;
    await database.db.delete(users).where(eq(users.id, admin.id));
    await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  /** A regular user, with one key of theirs seeded straight into `state`. */
  const seedUserWithKey = async (
    state: "provisioning" | "active" | "disabled" | "revoking" | "failed",
  ): Promise<{ userId: string; keyId: string }> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `offboard-states-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId: user.id,
        nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_offboard_${suffix}`,
        protocol: "awg2",
        state,
        routeProfile: "full_tunnel",
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    return { userId: user.id, keyId: key.id };
  };

  const revokeJobsFor = async (keyId: string): Promise<number> => {
    if (!database) throw new Error("No database");
    const rows = await database.db
      .select({ payload: jobOutbox.payload })
      .from(jobOutbox)
      .where(eq(jobOutbox.type, "vpn-key.revoke"));
    return rows.filter((row) => row.payload.keyId === keyId).length;
  };

  runDatabaseTest(
    "offboard queues a revoke for a key that failed to provision",
    async () => {
      if (!database) return;
      const { userId, keyId } = await seedUserWithKey("failed");

      await subject().adminAction(admin, "users", userId, "offboard", {});

      const [key] = await database.db
        .select({ state: vpnKeys.state })
        .from(vpnKeys)
        .where(eq(vpnKeys.id, keyId));
      expect(key?.state).toBe("revoking");
      expect(await revokeJobsFor(keyId)).toBe(1);
    },
  );

  runDatabaseTest(
    "offboard queues a fresh job for a key already in revoking",
    async () => {
      if (!database) return;
      const { userId, keyId } = await seedUserWithKey("revoking");
      // A previous revoke attempt for this key already gave up. This literal
      // string is the PRE-FIX deduplication key shape — fixed per keyId, no
      // per-attempt suffix — reproduced on purpose because it is what a row
      // written before Fix 1 looks like and what is actually sitting in
      // production `job_outbox` tables today. Written as a literal, not via
      // `revokeJobDedupKey`, so it does not move if that helper's shape ever
      // changes: the point of this test is to pin history's key, not today's.
      await database.db.insert(jobOutbox).values({
        type: "vpn-key.revoke",
        deduplicationKey: `vpn-key.revoke:${keyId}`,
        payload: { keyId },
        status: "failed",
        lastError: "node unreachable",
      });

      await subject().adminAction(admin, "users", userId, "offboard", {});

      // This is the regression Fix 1 prevents: against the old fixed
      // deduplication key, the insert below would have conflicted with the
      // failed row above and been silently dropped.
      expect(await revokeJobsFor(keyId)).toBe(2);
    },
  );
});

describe("PostgresControlRepository internal key name", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  // Distinctive enough that a substring search over a whole response body is a
  // real assertion rather than a coincidence.
  const internalName = "kochkina, replaced 04.09";
  let nodeId: string;
  let owner: Actor;
  let admin: Actor;
  let keyId: string;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "internal-name-node",
        publicName: "Internal Name Node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  beforeEach(async () => {
    if (!database) return;
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `internal-name-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    owner = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
    admin = { ...owner, role: "admin" };
    const config = encryptSecret("vpn://stored-config", keyring, 1);
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId: user.id,
        nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_internal_${suffix}`,
        protocol: "awg2",
        state: "active",
        routeProfile: "full_tunnel",
        deviceLabel: "Laptop",
        configCiphertext: config.ciphertext,
        configNonce: config.nonce,
        configAuthTag: config.authTag,
        configKeyVersion: config.keyVersion,
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    keyId = key.id;
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const storedInternalName = async (): Promise<string | null> => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ internalName: vpnKeys.internalName })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, keyId));
    return row?.internalName ?? null;
  };

  runDatabaseTest(
    "persists the internal name and never leaks it to a regular owner",
    async () => {
      if (!database) return;
      await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
        internalName,
      });

      // Asserted against the ROW, not the response. An update path built field
      // by field answers 200 for a column it silently drops, and a test that
      // read the response body would have passed with that bug (see PR #49).
      expect(await storedInternalName()).toBe(internalName);

      // `owner` is the same account as `admin` below, at role `user`: the note
      // is withheld on the caller's ROLE, not on which rows came back.
      const ownerView = await subject().listKeys(owner);
      expect(JSON.stringify(ownerView)).not.toContain("kochkina");
      expect(JSON.stringify(ownerView)).not.toContain("internalName");
    },
  );

  runDatabaseTest(
    "gives an administrator the note on their own key in the ordinary panel",
    async () => {
      if (!database) return;
      await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
        internalName,
      });

      // Same account, same route (`/api/keys`), admin role — the whole of what
      // changed: an administrator sees their own operator note where they
      // actually look at their keys.
      const adminView = await subject().listKeys(admin);
      expect(adminView.find((row) => row.id === keyId)?.internalName).toBe(
        internalName,
      );
    },
  );

  runDatabaseTest(
    "does not carry another user's note to an administrator's own list",
    async () => {
      if (!database) return;
      await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
        internalName,
      });
      const [stranger] = await database.db
        .insert(users)
        .values({
          email: `internal-name-admin-${randomBytes(6).toString("hex")}@example.com`,
          role: "admin",
        })
        .returning();
      if (!stranger) throw new Error("Failed to seed the second admin");

      // `listKeys` filters on `ownerId`, so an owner-facing route cannot reach
      // somebody else's key at all — role or no role. Reading another user's
      // note stays a trip through `/api/admin/keys`.
      const strangerView = await subject().listKeys({
        id: stranger.id,
        email: stranger.email,
        displayName: null,
        role: "admin",
        status: "active",
      });
      expect(strangerView).toHaveLength(0);
      expect(JSON.stringify(strangerView)).not.toContain("kochkina");
    },
  );

  runDatabaseTest("shows the internal name to admins", async () => {
    if (!database) return;
    await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
      internalName,
    });

    const rows = (await subject().adminList(admin, "keys")) as Array<{
      id: string;
      internalName?: string | null;
    }>;
    expect(rows.find((row) => row.id === keyId)?.internalName).toBe(
      internalName,
    );
  });

  runDatabaseTest("clears the internal name when given an empty one", async () => {
    if (!database) return;
    await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
      internalName,
    });

    await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
      internalName: "",
    });

    expect(await storedInternalName()).toBeNull();
  });

  runDatabaseTest(
    "deletes a revoked key from the panel, row and pending jobs alike",
    async () => {
      if (!database) return;
      await database.db
        .update(vpnKeys)
        .set({ state: "revoked", revokedAt: new Date() })
        .where(eq(vpnKeys.id, keyId));
      // A job the worker never got to. job_outbox does not reference vpn_keys,
      // so nothing cascades it away, and a leftover row makes the worker retry
      // for a key that no longer exists.
      await database.db.insert(jobOutbox).values({
        type: "vpn-key.revoke",
        deduplicationKey: `vpn-key.revoke:${keyId}:purge-test`,
        payload: { keyId },
      });

      await subject().adminAction(admin, "keys", keyId, "purge", {});

      const rows = await database.db
        .select({ id: vpnKeys.id })
        .from(vpnKeys)
        .where(eq(vpnKeys.id, keyId));
      expect(rows).toHaveLength(0);
      const jobs = await database.db
        .select({ id: jobOutbox.id })
        .from(jobOutbox)
        .where(sql`${jobOutbox.payload} ->> 'keyId' = ${keyId}`);
      expect(jobs).toHaveLength(0);
    },
  );

  // The row is the only thing that remembers the peer's label, and reconcile
  // finds an orphan by that label. Deleting it while the node may still carry
  // the peer strands the peer for good.
  runDatabaseTest(
    "refuses every state where the node may still carry the peer",
    async () => {
      if (!database) return;
      const states = [
        "provisioning",
        "active",
        "disabled",
        "revoking",
        "failed",
      ] as const;

      for (const state of states) {
        await database.db
          .update(vpnKeys)
          .set({ state })
          .where(eq(vpnKeys.id, keyId));

        await expect(
          subject().adminAction(admin, "keys", keyId, "purge", {}),
        ).rejects.toMatchObject({ statusCode: 409, code: "KEY_NOT_PURGEABLE" });

        const rows = await database.db
          .select({ id: vpnKeys.id })
          .from(vpnKeys)
          .where(eq(vpnKeys.id, keyId));
        expect(rows, `a ${state} key must survive`).toHaveLength(1);
      }
    },
  );

  runDatabaseTest("records what the key was, since the row will not exist", async () => {
    if (!database) return;
    await database.db
      .update(vpnKeys)
      .set({ state: "revoked", internalName: internalName })
      .where(eq(vpnKeys.id, keyId));

    await subject().adminAction(admin, "keys", keyId, "purge", {});

    const [event] = await database.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "admin.keys.purge"),
          eq(auditEvents.targetId, keyId),
        ),
      );
    expect(event?.metadata).toMatchObject({
      nodeId,
      deviceLabel: "Laptop",
      internalName,
    });
  });

  runDatabaseTest("keeps the internal name out of config generation", async () => {
    if (!database) return;
    await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
      internalName,
    });

    // Everything the config path is given about a key. The name the client
    // shows is built from `deviceLabel` and the node's name; the operator's
    // note must not be reachable from here at all. Unlike `listKeys` this
    // takes no actor, so the rule holds for an administrator downloading their
    // own config too: a config file is a thing people forward.
    const stored = await subject().findKeyConfig(keyId);
    expect(stored).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain("kochkina");
  });

  runDatabaseTest("refuses a name longer than the column", async () => {
    if (!database) return;
    const failure = await failureOf(
      subject().adminAction(admin, "keys", keyId, "set-internal-name", {
        internalName: "x".repeat(81),
      }),
    );

    expect(failure).not.toBeNull();
    expect(await storedInternalName()).toBeNull();
  });

  runDatabaseTest("records who renamed the key", async () => {
    if (!database) return;
    await subject().adminAction(admin, "keys", keyId, "set-internal-name", {
      internalName,
    });

    const events = await database.db
      .select({ action: auditEvents.action, actorUserId: auditEvents.actorUserId })
      .from(auditEvents)
      .where(eq(auditEvents.targetId, keyId));
    expect(events).toContainEqual({
      action: "admin.keys.set-internal-name",
      actorUserId: admin.id,
    });
  });
});

describe("PostgresControlRepository rename own key", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "rename-node",
        publicName: "Rename Node",
        apiBaseUrl: "http://127.0.0.1:4002",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedOwner = async (): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `rename-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    return {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
  };

  const seedKey = async (
    ownerId: string,
    overrides: {
      deviceLabel?: string | null;
      routeProfile?: "full_tunnel" | "ru_blacklist";
      nameShowLabel?: boolean;
      state?: "active" | "disabled" | "failed" | "provisioning";
    } = {},
  ): Promise<string> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const config = encryptSecret("vpn://stored-config", keyring, 1);
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId,
        nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_rename_${suffix}`,
        protocol: "awg2",
        state: overrides.state ?? "active",
        routeProfile: overrides.routeProfile ?? "ru_blacklist",
        deviceLabel: overrides.deviceLabel ?? "Laptop",
        nameShowLabel: overrides.nameShowLabel ?? true,
        configCiphertext: config.ciphertext,
        configNonce: config.nonce,
        configAuthTag: config.authTag,
        configKeyVersion: config.keyVersion,
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    return key.id;
  };

  const storedKey = async (keyId: string) => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ deviceLabel: vpnKeys.deviceLabel, state: vpnKeys.state })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, keyId));
    return row;
  };

  const rotateJobFor = async (keyId: string) => {
    if (!database) throw new Error("No database");
    return database.db
      .select({ id: jobOutbox.id })
      .from(jobOutbox)
      .where(
        and(
          eq(jobOutbox.type, "vpn-key.rotate"),
          sql`${jobOutbox.payload} ->> 'keyId' = ${keyId}`,
        ),
      );
  };

  runDatabaseTest(
    "renames the label and queues a rotate under the new name",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, {
        deviceLabel: "Laptop",
        nameShowLabel: true,
      });

      const result = await subject().renameOwnKey(owner, keyId, "New Laptop");

      expect(result).toMatchObject({ id: keyId, state: "provisioning", reissued: true });
      expect(await storedKey(keyId)).toMatchObject({
        deviceLabel: "New Laptop",
        state: "provisioning",
      });
      expect(await rotateJobFor(keyId)).toHaveLength(1);
      const [event] = await database.db
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "vpn_key.renamed"),
            eq(auditEvents.targetId, keyId),
          ),
        );
      expect(event?.metadata).toMatchObject({
        deviceLabel: "New Laptop",
        reissued: true,
      });
    },
  );

  runDatabaseTest(
    "reissues a full_tunnel key too, unlike the plain rotate button",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      // `enqueueOwnRotate` refuses `full_tunnel` with ROTATION_NOT_APPLICABLE
      // because there are no rules for it to refresh. Renaming rotates for a
      // different reason -- forcing a config with the old name out of
      // circulation -- which applies to every profile, so this must succeed
      // where the plain "Reissue" button would not.
      const keyId = await seedKey(owner.id, {
        routeProfile: "full_tunnel",
        deviceLabel: "Laptop",
        nameShowLabel: true,
      });

      const result = await subject().renameOwnKey(owner, keyId, "New Laptop");

      expect(result.reissued).toBe(true);
      expect(await storedKey(keyId)).toMatchObject({ state: "provisioning" });
      expect(await rotateJobFor(keyId)).toHaveLength(1);
    },
  );

  runDatabaseTest(
    "updates the label without a rotate when it is not part of the displayed name",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      // `nameShowLabel: false` -- the connection name is composed from the
      // node's name alone. A rename here changes nothing the client shows, so
      // forcing the working config to break would have no honest payoff.
      const keyId = await seedKey(owner.id, {
        deviceLabel: "Laptop",
        nameShowLabel: false,
      });

      const result = await subject().renameOwnKey(owner, keyId, "New Laptop");

      expect(result).toMatchObject({ state: "active", reissued: false });
      expect(await storedKey(keyId)).toMatchObject({
        deviceLabel: "New Laptop",
        state: "active",
      });
      expect(await rotateJobFor(keyId)).toHaveLength(0);
      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "vpn_key.renamed"),
            eq(auditEvents.targetId, keyId),
          ),
        );
      expect(event?.metadata).toMatchObject({ reissued: false });
    },
  );

  runDatabaseTest(
    "updates nothing observable and skips the rotate when the new label composes to the same name",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, {
        deviceLabel: "Laptop",
        nameShowLabel: true,
      });

      const result = await subject().renameOwnKey(owner, keyId, "Laptop");

      expect(result).toMatchObject({ state: "active", reissued: false });
      expect(await rotateJobFor(keyId)).toHaveLength(0);
    },
  );

  runDatabaseTest(
    "refuses to rename a key owned by someone else, admin included",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, { deviceLabel: "Laptop" });
      const stranger = await seedOwner();
      const strangerAdmin: Actor = { ...stranger, role: "admin" };

      await expect(
        subject().renameOwnKey(stranger, keyId, "Hijacked"),
      ).rejects.toMatchObject({ statusCode: 404, code: "KEY_NOT_FOUND" });
      await expect(
        subject().renameOwnKey(strangerAdmin, keyId, "Hijacked"),
      ).rejects.toMatchObject({ statusCode: 404, code: "KEY_NOT_FOUND" });

      expect(await storedKey(keyId)).toMatchObject({ deviceLabel: "Laptop" });
    },
  );

  runDatabaseTest(
    "refuses to rename a key an administrator disabled, and touches nothing",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      // `nameShowLabel: true` so the new label WOULD change the composed
      // name and normally trigger a rotate -- proving the rejection comes
      // from the `disabled` guard in `queueKeyRotate`, not from the "nothing
      // to reissue" short-circuit that a same-name rename would also hit.
      const keyId = await seedKey(owner.id, {
        deviceLabel: "Laptop",
        nameShowLabel: true,
        state: "disabled",
      });

      await expect(
        subject().renameOwnKey(owner, keyId, "New Laptop"),
      ).rejects.toMatchObject({ statusCode: 409, code: "KEY_DISABLED_BY_ADMIN" });

      // The whole call is one transaction: the label write that happens
      // before `queueKeyRotate` throws must roll back with it, or an owner
      // could still rename a disabled key even though the reissue is
      // refused.
      expect(await storedKey(keyId)).toMatchObject({
        deviceLabel: "Laptop",
        state: "disabled",
      });
      expect(await rotateJobFor(keyId)).toHaveLength(0);
    },
  );
});

describe("PostgresControlRepository rotate own key", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "rotate-node",
        publicName: "Rotate Node",
        apiBaseUrl: "http://127.0.0.1:4003",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedOwner = async (): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `rotate-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    return {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
  };

  const seedKey = async (
    ownerId: string,
    overrides: {
      routeProfile?: "full_tunnel" | "ru_blacklist";
      state?: "active" | "disabled" | "failed" | "provisioning";
    } = {},
  ): Promise<string> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const config = encryptSecret("vpn://stored-config", keyring, 1);
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId,
        nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_rotate_${suffix}`,
        protocol: "awg2",
        state: overrides.state ?? "active",
        routeProfile: overrides.routeProfile ?? "ru_blacklist",
        deviceLabel: "Laptop",
        configCiphertext: config.ciphertext,
        configNonce: config.nonce,
        configAuthTag: config.authTag,
        configKeyVersion: config.keyVersion,
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    return key.id;
  };

  const storedKey = async (keyId: string) => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ state: vpnKeys.state })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, keyId));
    return row;
  };

  const rotateJobFor = async (keyId: string) => {
    if (!database) throw new Error("No database");
    return database.db
      .select({ id: jobOutbox.id })
      .from(jobOutbox)
      .where(
        and(
          eq(jobOutbox.type, "vpn-key.rotate"),
          sql`${jobOutbox.payload} ->> 'keyId' = ${keyId}`,
        ),
      );
  };

  runDatabaseTest(
    "refuses the plain rotate on a key an administrator disabled",
    async () => {
      if (!database) return;
      // Before this fix, a split-tunnel key in `disabled` was in
      // `rotatableStates`, so the plain rotate button (or a direct API/CLI
      // call) could re-issue it back into `active` -- silently undoing
      // `keys/disable`. This pins that it now fails the same way rename
      // does.
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, {
        routeProfile: "ru_blacklist",
        state: "disabled",
      });

      await expect(
        subject().enqueueOwnRotate(owner, keyId),
      ).rejects.toMatchObject({ statusCode: 409, code: "KEY_DISABLED_BY_ADMIN" });

      expect(await storedKey(keyId)).toMatchObject({ state: "disabled" });
      expect(await rotateJobFor(keyId)).toHaveLength(0);
    },
  );

  runDatabaseTest(
    "still rotates an active rule-based key",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, {
        routeProfile: "ru_blacklist",
        state: "active",
      });

      await subject().enqueueOwnRotate(owner, keyId);

      expect(await storedKey(keyId)).toMatchObject({ state: "provisioning" });
      expect(await rotateJobFor(keyId)).toHaveLength(1);
    },
  );

  const seedRuleVersion = async (
    status: "active" | "superseded",
    publishedAt: Date,
  ): Promise<string> => {
    if (!database) throw new Error("No database");
    const version = `rotate-${randomBytes(6).toString("hex")}`;
    const [row] = await database.db
      .insert(routeRuleVersions)
      .values({
        profile: "ru_blacklist",
        version,
        sourceUrl: "https://feed.example/list.lst",
        sourceChecksum: version,
        status,
        cidrCount: 1,
        domainCount: 0,
        payload: { cidrs: ["203.0.113.0/24"], domains: [] },
        publishedAt,
        createdAt: publishedAt,
        updatedAt: publishedAt,
      })
      .returning({ id: routeRuleVersions.id });
    if (!row) throw new Error("Failed to seed rule version");
    return row.id;
  };

  const appliedVersion = async (keyId: string) => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ id: vpnKeys.routeRuleVersionId })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, keyId));
    return row?.id ?? null;
  };

  runDatabaseTest(
    "moves the key onto the active rule version, so 'rules updated' does not come straight back",
    async () => {
      if (!database) return;
      // The "rules updated" callout's own button is this rotate. The flag is
      // "active version != the key's version", and a rotate used to leave the
      // key's version where it was: the card showed the callout again the
      // moment the reissued key came back active. The old config is dead after
      // a rotate and the next download is exported with the current rules, so
      // the key now carries the active version.
      const far = Date.now() + 365 * 24 * 60 * 60 * 1000;
      const stale = await seedRuleVersion("superseded", new Date(far));
      const current = await seedRuleVersion("active", new Date(far + 60_000));
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, { routeProfile: "ru_blacklist" });
      await database.db
        .update(vpnKeys)
        .set({ routeRuleVersionId: stale })
        .where(eq(vpnKeys.id, keyId));

      await subject().enqueueOwnRotate(owner, keyId);

      expect(await appliedVersion(keyId)).toBe(current);
    },
  );

  runDatabaseTest(
    "leaves a full_tunnel key without a rule version when a rename reissues it",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id, { routeProfile: "full_tunnel" });

      await subject().renameOwnKey(owner, keyId, "Renamed laptop");

      expect(await rotateJobFor(keyId)).toHaveLength(1);
      expect(await appliedVersion(keyId)).toBeNull();
    },
  );
});

describe("PostgresControlRepository Access sync arming", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let admin: Actor;

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
  });

  beforeEach(async () => {
    if (!database) return;
    await database.db
      .delete(jobOutbox)
      .where(eq(jobOutbox.deduplicationKey, "access.sync"));
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `access-sync-admin-${suffix}@example.com`, role: "admin" })
      .returning();
    if (!user) throw new Error("Failed to seed admin");
    admin = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const readAccessSyncRow = async () => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.deduplicationKey, "access.sync"));
    return row;
  };

  runDatabaseTest(
    "arms the Access sync when an admin creates, offboards or reinstates a user",
    async () => {
      if (!database) return;
      const repository = subject();
      const created = (await repository.createUser(admin, {
        email: `access-sync-user-${randomBytes(6).toString("hex")}@example.com`,
        role: "user",
      })) as { id: string };

      const afterCreate = await readAccessSyncRow();
      expect(afterCreate).not.toBeUndefined();

      const beforeOffboard = afterCreate!.payload.armId;
      await repository.adminAction(admin, "users", created.id, "offboard", {});
      const afterOffboard = await readAccessSyncRow();
      expect(afterOffboard!.payload.armId).not.toBe(beforeOffboard);

      const beforeReinstate = afterOffboard!.payload.armId;
      await repository.adminAction(admin, "users", created.id, "reinstate", {});
      const afterReinstate = await readAccessSyncRow();
      expect(afterReinstate!.payload.armId).not.toBe(beforeReinstate);
    },
  );

  runDatabaseTest(
    "does not arm the Access sync for changes the policy cannot see",
    async () => {
      if (!database) return;
      const repository = subject();
      const created = (await repository.createUser(admin, {
        email: `access-sync-user-${randomBytes(6).toString("hex")}@example.com`,
        role: "user",
      })) as { id: string };
      // The row exists because the create above armed it -- control-api has no
      // public arm method, the helper is private and joins a transaction.
      const before = (await readAccessSyncRow())!.payload.armId;
      await repository.adminAction(admin, "users", created.id, "set-role", {
        role: "admin",
      });
      const after = (await readAccessSyncRow())!.payload.armId;
      expect(after).toBe(before);
    },
  );

  // The field set is the business rule at the centre of this gate: exercising
  // two of its members (not just one) is what would catch a future edit that
  // drops a field from CF_ACCESS_CONFIG_FIELDS without anyone noticing.
  runDatabaseTest(
    "arms the Access sync when a portal-policy update names a Cloudflare configuration field",
    async () => {
      if (!database) return;
      const repository = subject();
      expect(await readAccessSyncRow()).toBeUndefined();

      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAccountId: "cf-account-placeholder",
      });
      const afterAccountId = await readAccessSyncRow();
      expect(afterAccountId).not.toBeUndefined();

      const beforeToken = afterAccountId!.payload.armId;
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfApiToken: "cf-api-token-placeholder",
      });
      const afterToken = await readAccessSyncRow();
      expect(afterToken!.payload.armId).not.toBe(beforeToken);
    },
  );

  runDatabaseTest(
    "arms the Access sync when the domain list is named",
    async () => {
      if (!database) return;
      const repository = subject();
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAccountId: "cf-account-placeholder",
      });
      const before = (await readAccessSyncRow())!.payload.armId;

      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAllowedDomains: ["company.tld"],
      });
      const after = (await readAccessSyncRow())!.payload.armId;
      expect(after).not.toBe(before);
    },
  );

  runDatabaseTest(
    "does not arm the Access sync for a portal-policy update that names no Cloudflare configuration field",
    async () => {
      if (!database) return;
      const repository = subject();
      // Arm a baseline row first so the marker has something to stay equal
      // to -- comparing against "no row" would make this assertion vacuous.
      await repository.adminAction(admin, "portal-policy", "global", "update", {
        cfAccessAccountId: "cf-account-placeholder",
      });
      const before = (await readAccessSyncRow())!.payload.armId;

      await repository.adminAction(admin, "portal-policy", "global", "update", {
        defaultKeyLimit: 9,
      });
      const after = (await readAccessSyncRow())!.payload.armId;
      expect(after).toBe(before);
    },
  );

  const latestRunAudit = async () => {
    if (!database) throw new Error("No database");
    const [event] = await database.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.actorUserId, admin.id),
          eq(auditEvents.action, "admin.access-sync.run"),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(1);
    return event;
  };

  runDatabaseTest(
    "the run action arms with the operator reason and reports whether a run was already under way",
    async () => {
      if (!database) return;
      const repository = subject();
      expect(await readAccessSyncRow()).toBeUndefined();

      // Idle (no row at all) -> not already running.
      await repository.adminAction(admin, "access-sync", "global", "run", {});
      const armed = await readAccessSyncRow();
      expect(armed!.payload.reason).toBe("operator");
      expect((await latestRunAudit())?.metadata).toMatchObject({
        alreadyRunning: false,
      });

      // The arm above leaves the row "pending" -> a second click coalesces
      // into the run already on its way.
      await repository.adminAction(admin, "access-sync", "global", "run", {});
      expect((await latestRunAudit())?.metadata).toMatchObject({
        alreadyRunning: true,
      });

      // Simulate the worker having finished the run.
      await database.db
        .update(jobOutbox)
        .set({ status: "completed", completedAt: new Date() })
        .where(eq(jobOutbox.deduplicationKey, "access.sync"));
      await repository.adminAction(admin, "access-sync", "global", "run", {});
      expect((await latestRunAudit())?.metadata).toMatchObject({
        alreadyRunning: false,
      });

      // Simulate a run that is already mid-flight (locked by the poller).
      await database.db
        .update(jobOutbox)
        .set({ status: "processing" })
        .where(eq(jobOutbox.deduplicationKey, "access.sync"));
      await repository.adminAction(admin, "access-sync", "global", "run", {});
      expect((await latestRunAudit())?.metadata).toMatchObject({
        alreadyRunning: true,
      });
    },
  );

  runDatabaseTest(
    "getAccessSyncStatus reports idle with no row and maps a real row's fields",
    async () => {
      if (!database) return;
      const repository = subject();
      expect(await repository.getAccessSyncStatus()).toEqual(idleAccessSyncStatus);

      const requestedAt = new Date("2026-01-01T00:00:00.000Z");
      const completedAt = new Date("2026-01-01T00:05:00.000Z");
      await database.db.insert(jobOutbox).values({
        type: "access.sync",
        deduplicationKey: "access.sync",
        payload: {
          requestedAt: requestedAt.toISOString(),
          armId: "status-read-test-arm-id",
          reason: "operator",
        },
        status: "failed",
        availableAt: requestedAt,
        completedAt,
        lastError: "Cloudflare API request timed out",
      });

      expect(await repository.getAccessSyncStatus()).toEqual({
        status: "failed",
        queuedAt: requestedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        lastError: "Cloudflare API request timed out",
      });
    },
  );
});

describe("PostgresControlRepository rule version pinning", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let admin: Actor;

  const payload = { cidrs: ["203.0.113.0/24"], domains: ["example.ru"] };

  /** Insert one version of the ru_blacklist profile. */
  const seedVersion = async (
    version: string,
    status: "active" | "superseded" | "quarantined",
    options: { pinned?: boolean; createdAt?: Date } = {},
  ): Promise<string> => {
    if (!database) throw new Error("No database");
    const at = options.createdAt ?? new Date();
    const [row] = await database.db
      .insert(routeRuleVersions)
      .values({
        profile: "ru_blacklist",
        version,
        sourceUrl:
          "https://iplist.opencck.org/?format=text&data=cidr4 https://github.com/1andrevich/Re-filter-lists/releases/latest/download/domains_all.lst",
        sourceChecksum: version,
        status,
        cidrCount: 1,
        domainCount: 1,
        payload,
        publishedAt: status === "active" ? at : null,
        pinnedAt: options.pinned ? at : null,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    if (!row) throw new Error("Failed to seed rule version");
    return row.id;
  };

  const readVersions = async () => {
    if (!database) throw new Error("No database");
    return database.db
      .select()
      .from(routeRuleVersions)
      .orderBy(desc(routeRuleVersions.createdAt));
  };

  beforeEach(async () => {
    if (!database) return;
    await database.db.delete(routeRuleVersions);
    const suffix = randomBytes(6).toString("hex");
    const [user] = await database.db
      .insert(users)
      .values({ email: `rules-admin-${suffix}@example.com`, role: "admin" })
      .returning();
    if (!user) throw new Error("Failed to seed admin");
    admin = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  runDatabaseTest(
    "activating a superseded version rolls back to it and pins the profile",
    async () => {
      if (!database) return;
      const older = await seedVersion("v1", "superseded", {
        createdAt: new Date(Date.now() - 60_000),
      });
      const live = await seedVersion("v2", "active");

      await subject().adminAction(admin, "rules", older, "activate", {});

      const rows = await readVersions();
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(older)?.status).toBe("active");
      expect(byId.get(older)?.pinnedAt).not.toBeNull();
      expect(byId.get(older)?.publishedAt).not.toBeNull();
      // The version that was live is demoted, not deleted: it is still there
      // to roll forward to.
      expect(byId.get(live)?.status).toBe("superseded");
      expect(byId.get(live)?.pinnedAt).toBeNull();
    },
  );

  runDatabaseTest("lists versions without their rule payload", async () => {
    if (!database) return;
    // Every admin page load asks for this list, and nothing that reads it
    // uses the payload -- the preview fetches one version by id. With the
    // payload included, 24 kept versions of an ~80k-domain feed came to 38 MB
    // of JSON and drove control-api past its heap limit on every page load.
    await seedVersion("v1", "superseded", {
      createdAt: new Date(Date.now() - 60_000),
    });
    const live = await seedVersion("v2", "active");

    const rows = (await subject().adminList(admin, "rules")) as Array<
      Record<string, unknown>
    >;

    expect(rows.map((row) => row.id)[0]).toBe(live);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).not.toHaveProperty("payload");
      expect(row).toMatchObject({ cidrCount: 1, domainCount: 1 });
    }
  });

  runDatabaseTest("moves the pin rather than ever holding two", async () => {
    if (!database) return;
    // The partial unique index would reject a second pin outright, so this
    // failing looks like a constraint violation rather than a wrong answer.
    const first = await seedVersion("v1", "active", { pinned: true });
    const second = await seedVersion("v2", "superseded");

    await subject().adminAction(admin, "rules", second, "activate", {});

    const rows = await readVersions();
    expect(
      rows.filter((row) => row.pinnedAt !== null).map((row) => row.id),
    ).toEqual([second]);
    expect(
      rows.filter((row) => row.status === "active").map((row) => row.id),
    ).toEqual([second]);
    expect(rows.find((row) => row.id === first)?.status).toBe("superseded");
  });

  runDatabaseTest(
    "follow releases the pin and leaves the active version alone",
    async () => {
      if (!database) return;
      const live = await seedVersion("v1", "active", { pinned: true });

      const result = await subject().adminAction(admin, "rules", live, "follow", {});

      expect(result).toEqual({ profile: "ru_blacklist", pinned: false });
      const [row] = await readVersions();
      // Only the pin goes. Un-pinning is not a rollback: whatever is serving
      // traffic keeps serving it until the worker publishes something newer.
      expect(row?.pinnedAt).toBeNull();
      expect(row?.status).toBe("active");
      expect(row?.publishedAt).not.toBeNull();
    },
  );

  runDatabaseTest(
    "follow is harmless on a profile that is not pinned",
    async () => {
      if (!database) return;
      const live = await seedVersion("v1", "active");

      await subject().adminAction(admin, "rules", live, "follow", {});

      const [row] = await readVersions();
      expect(row?.status).toBe("active");
      expect(row?.pinnedAt).toBeNull();
    },
  );

  runDatabaseTest("records who pinned and who released it", async () => {
    if (!database) return;
    await database.db.delete(auditEvents);
    const live = await seedVersion("v1", "active");
    await subject().adminAction(admin, "rules", live, "activate", {});
    await subject().adminAction(admin, "rules", live, "follow", {});

    const events = await database.db
      .select()
      .from(auditEvents)
      .orderBy(desc(auditEvents.createdAt));
    expect(events.map((event) => event.action)).toEqual([
      "admin.rules.follow",
      "admin.rules.activate",
    ]);
    expect(events.every((event) => event.actorUserId === admin.id)).toBe(true);
  });

  runDatabaseTest(
    "marks an active rule version as an important update once, logs it, and refuses duplicates or inactive versions",
    async () => {
      if (!database) return;
      await database.db.delete(auditEvents);
      const superseded = await seedVersion("v1", "superseded");
      const live = await seedVersion("v2", "active");

      const inactiveErr = await failureOf(
        subject().adminAction(admin, "rules", superseded, "notify", {}),
      );
      expect(inactiveErr).toMatchObject({ statusCode: 409, code: "RULE_NOT_ACTIVE" });

      const activeKeysBefore = await database.db
        .select({ id: vpnKeys.id, routeRuleVersionId: vpnKeys.routeRuleVersionId })
        .from(vpnKeys)
        .where(
          and(
            eq(vpnKeys.state, "active"),
            eq(vpnKeys.routeProfile, "ru_blacklist"),
          ),
        );
      const expectedAffected = activeKeysBefore.filter(
        (key) => key.routeRuleVersionId !== live,
      ).length;

      const notified = (await subject().adminAction(admin, "rules", live, "notify", {
        note: "Added Clarity\nand fixed HoYoLAB",
      })) as { id: string; notifiedAt: Date; notifyNote: string | null; affectedKeys: number };
      expect(notified.id).toBe(live);
      expect(notified.notifiedAt).toBeInstanceOf(Date);
      expect(notified.notifyNote).toBe("Added Clarity and fixed HoYoLAB");
      expect(notified.affectedKeys).toBe(expectedAffected);

      const duplicateErr = await failureOf(
        subject().adminAction(admin, "rules", live, "notify", { note: "second" }),
      );
      expect(duplicateErr).toMatchObject({ statusCode: 409, code: "ALREADY_NOTIFIED" });

      const events = await database.db
        .select()
        .from(auditEvents)
        .orderBy(desc(auditEvents.createdAt));
      expect(events[0]?.action).toBe("admin.rules.notify");
      expect(events[0]?.metadata).toMatchObject({
        profile: "ru_blacklist",
        version: "v2",
        affectedKeys: expectedAffected,
        hasNote: true,
      });
    },
  );

  runDatabaseTest(
    "refuses to activate a version that does not exist",
    async () => {
      if (!database) return;
      const failure = await failureOf(
        subject().adminAction(
          admin,
          "rules",
          "00000000-0000-0000-0000-000000000000",
          "activate",
          {},
        ),
      );
      expect(failure?.statusCode).toBe(404);
    },
  );

  runDatabaseTest(
    "import with activate pins the imported version and moves the pin off the incumbent",
    async () => {
      if (!database) return;
      await seedVersion("v1", "active", { pinned: true });

      await subject().adminAction(admin, "rules", "import", "import", {
        profile: "ru_blacklist",
        version: "v2",
        cidrs: ["198.51.100.0/24"],
      });

      const rows = await readVersions();
      const pinned = rows.filter((row) => row.pinnedAt !== null);
      expect(pinned).toHaveLength(1);
      expect(pinned[0]?.version).toBe("v2");
      expect(rows.find((row) => row.version === "v2")?.status).toBe("active");
      const superseded = rows.find((row) => row.version === "v1");
      expect(superseded?.status).toBe("superseded");
      expect(superseded?.pinnedAt).toBeNull();
    },
  );

  runDatabaseTest(
    "import over the currently active version keeps exactly one pin",
    async () => {
      if (!database) return;
      await seedVersion("v1", "active", { pinned: true });

      await subject().adminAction(admin, "rules", "import", "import", {
        profile: "ru_blacklist",
        version: "v1",
        cidrs: ["198.51.100.0/24"],
      });

      const rows = await readVersions();
      expect(rows.filter((row) => row.pinnedAt !== null)).toHaveLength(1);
    },
  );

  runDatabaseTest(
    "import without activate quarantines the row and releases its pin",
    async () => {
      if (!database) return;
      // v1 stays the active, pinned version; v2 is the one imported
      // unactivated. Importing the currently active version itself is
      // refused (see the next test) - this scenario is about a sibling
      // import leaving the incumbent's pin alone.
      await seedVersion("v1", "active", { pinned: true });

      await subject().adminAction(admin, "rules", "import", "import", {
        profile: "ru_blacklist",
        version: "v2",
        cidrs: ["198.51.100.0/24"],
        activate: false,
      });

      const rows = await readVersions();
      const row = rows.find((candidate) => candidate.version === "v2");
      expect(row?.status).toBe("quarantined");
      expect(row?.pinnedAt).toBeNull();
      expect(row?.publishedAt).toBeNull();
      // The incumbent v1 keeps serving, still pinned - only one pin exists
      // and it did not move.
      const incumbent = rows.find((candidate) => candidate.version === "v1");
      expect(incumbent?.status).toBe("active");
      expect(incumbent?.pinnedAt).not.toBeNull();
      expect(
        rows.filter((candidate) => candidate.pinnedAt !== null),
      ).toHaveLength(1);
    },
  );

  runDatabaseTest(
    "refuses to quarantine the version a profile is currently serving",
    async () => {
      if (!database) return;
      await seedVersion("v1", "active", { pinned: true });

      const failure = await failureOf(
        subject().adminAction(admin, "rules", "import", "import", {
          profile: "ru_blacklist",
          version: "v1",
          cidrs: ["198.51.100.0/24"],
          activate: false,
        }),
      );

      expect(failure?.statusCode).toBe(409);
      expect(failure?.code).toBe("RULE_VERSION_ACTIVE");
      const rows = await readVersions();
      const row = rows.find((candidate) => candidate.version === "v1");
      expect(row?.status).toBe("active");
      expect(row?.pinnedAt).not.toBeNull();
    },
  );

  runDatabaseTest(
    "import records the pin in the audit trail",
    async () => {
      if (!database) return;
      await database.db.delete(auditEvents);
      await seedVersion("v1", "active");

      await subject().adminAction(admin, "rules", "import", "import", {
        profile: "ru_blacklist",
        version: "v2",
        cidrs: ["198.51.100.0/24"],
      });

      const [event] = await database.db
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(eq(auditEvents.action, "admin.rules.import"));
      expect(event?.metadata).toMatchObject({ pinned: true });
    },
  );
});

describe("PostgresControlRepository offboard admin guards", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;
  // The last-admin guard counts every active admin in the whole `users`
  // table. Several describe blocks above this one seed their own admin row
  // and some never delete it (e.g. checks-admin@example.com), so without
  // this the "sole active admin" premise below would be false. Park every
  // stray active admin for the duration of this describe and restore them
  // afterwards, rather than deleting rows another describe still owns.
  let parkedAdminIds: string[] = [];

  beforeAll(async () => {
    if (!database) return;
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "offboard-guard-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;

    const strays = await database.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.status, "active")));
    parkedAdminIds = strays.map((row) => row.id);
    if (parkedAdminIds.length > 0) {
      await database.db
        .update(users)
        .set({ status: "disabled" })
        .where(inArray(users.id, parkedAdminIds));
    }
  });

  afterAll(async () => {
    if (!database) return;
    if (parkedAdminIds.length > 0) {
      await database.db
        .update(users)
        .set({ status: "active" })
        .where(inArray(users.id, parkedAdminIds));
    }
    await database.client.end();
  });

  // Every user a test seeds must stop counting as an active admin once that
  // test ends, or an admin left active by one test (a refused offboard is a
  // no-op) would inflate the count the next test relies on. Neutralizing
  // (rather than deleting) sidesteps vpn_keys.owner_id's `restrict` FK, which
  // the last test's seeded owner can still be subject to.
  let createdUserIds: string[] = [];

  afterEach(async () => {
    if (!database || createdUserIds.length === 0) return;
    await database.db
      .update(users)
      .set({ role: "user", status: "disabled" })
      .where(inArray(users.id, createdUserIds));
    createdUserIds = [];
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedAdmin = async (
    status: "active" | "disabled" = "active",
  ): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [row] = await database.db
      .insert(users)
      .values({
        email: `offboard-guard-admin-${suffix}@example.com`,
        role: "admin",
        status,
      })
      .returning();
    if (!row) throw new Error("Failed to seed admin");
    createdUserIds.push(row.id);
    return {
      id: row.id,
      email: row.email,
      displayName: null,
      role: "admin",
      status: row.status,
    };
  };

  const seedUser = async (): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [row] = await database.db
      .insert(users)
      .values({ email: `offboard-guard-user-${suffix}@example.com` })
      .returning();
    if (!row) throw new Error("Failed to seed user");
    createdUserIds.push(row.id);
    return {
      id: row.id,
      email: row.email,
      displayName: null,
      role: "user",
      status: "active",
    };
  };

  const statusOf = async (userId: string): Promise<string | undefined> => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    return row?.status;
  };

  // A real admin actor is itself one of the locked `admins` rows, so it can
  // never trip LAST_ADMIN by offboarding someone else sequentially: the
  // locked set always holds the caller plus whichever target it picks, at
  // least two rows. These two tests used to build their caller with
  // seedUser() (a non-admin) to force the guard to fire -- an actor state
  // app.ts's onRequest hook and adminFor() both reject before adminAction is
  // ever reached in production, which hid this. They now use a genuine
  // active admin caller and assert what that caller can actually do: offboard
  // down to itself without ever being refused. The path that DOES still
  // reach LAST_ADMIN -- two admins racing to offboard each other -- is
  // covered separately below.
  runDatabaseTest(
    "offboards the only other admin when the caller is a genuine active admin",
    async () => {
      if (!database) return;
      const caller = await seedAdmin();
      const target = await seedAdmin();

      const result = (await subject().adminAction(
        caller,
        "users",
        target.id,
        "offboard",
        {},
      )) as { status: string };

      expect(result.status).toBe("disabled");
      expect(await statusOf(target.id)).toBe("disabled");
      expect(await statusOf(caller.id)).toBe("active");
    },
  );

  runDatabaseTest(
    "keeps letting an active admin offboard others down to itself, never tripping LAST_ADMIN",
    async () => {
      if (!database) return;
      const caller = await seedAdmin();
      const adminB = await seedAdmin();
      const adminC = await seedAdmin();

      await subject().adminAction(caller, "users", adminB.id, "offboard", {});
      expect(await statusOf(adminB.id)).toBe("disabled");

      // The locked active-admin set at the start of this second call is
      // {caller, adminC} -- still two rows, because the caller counts as an
      // active admin right alongside whichever target it picks next.
      await subject().adminAction(caller, "users", adminC.id, "offboard", {});
      expect(await statusOf(adminC.id)).toBe("disabled");
      expect(await statusOf(caller.id)).toBe("active");
    },
  );

  runDatabaseTest(
    "lets exactly one of two admins offboarding each other succeed, refusing the other with LAST_ADMIN",
    async () => {
      if (!database) return;
      const adminA = await seedAdmin();
      const adminB = await seedAdmin();

      const results = await Promise.allSettled([
        subject().adminAction(adminA, "users", adminB.id, "offboard", {}),
        subject().adminAction(adminB, "users", adminA.id, "offboard", {}),
      ]);

      const fulfilled = results.filter(
        (result): result is PromiseFulfilledResult<unknown> =>
          result.status === "fulfilled",
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      // FOR UPDATE serialises the two calls on the overlapping active-admin
      // rows; whichever commits second re-reads them under READ COMMITTED,
      // finds the winner's target already disabled, and is the one refused --
      // regardless of which side happens to win the race.
      expect(
        fulfilled,
        JSON.stringify(rejected.map((result): unknown => result.reason)),
      ).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const failure = rejected[0]?.reason as {
        statusCode?: number;
        code?: string;
      };
      expect(failure?.statusCode).toBe(409);
      expect(failure?.code).toBe("LAST_ADMIN");

      const [statusA, statusB] = await Promise.all([
        statusOf(adminA.id),
        statusOf(adminB.id),
      ]);
      expect(
        [statusA, statusB].filter((status) => status === "active"),
      ).toHaveLength(1);
    },
  );

  runDatabaseTest(
    "offboards an already-disabled admin while one other stays active",
    async () => {
      if (!database) return;
      await seedAdmin(); // the one other active admin
      const disabledAdmin = await seedAdmin("disabled");
      const caller = await seedUser();

      // Without the `status === "active"` guard, this would falsely read as
      // "the last admin" -- `disabledAdmin` never appears in the locked
      // active-admin set, so only one row (the other admin above) does.
      const result = (await subject().adminAction(
        caller,
        "users",
        disabledAdmin.id,
        "offboard",
        {},
      )) as { status: string };

      expect(result.status).toBe("disabled");
      expect(await statusOf(disabledAdmin.id)).toBe("disabled");
    },
  );

  runDatabaseTest("refuses to let an admin offboard themselves", async () => {
    if (!database) return;
    const admin = await seedAdmin();

    const failure = await failureOf(
      subject().adminAction(admin, "users", admin.id, "offboard", {}),
    );

    expect(failure?.statusCode).toBe(409);
    expect(failure?.code).toBe("SELF_OFFBOARD");
    expect(await statusOf(admin.id)).toBe("active");
  });

  runDatabaseTest(
    "still offboards an ordinary user exactly as before",
    async () => {
      if (!database) return;
      const caller = await seedAdmin();
      const owner = await seedUser();
      const [key] = await database.db
        .insert(vpnKeys)
        .values({
          ownerId: owner.id,
          nodeId,
          publicKey: `pk-${randomBytes(6).toString("hex")}`,
          nodeLabel: `ap_offboard_guard_${randomBytes(6).toString("hex")}`,
          protocol: "awg2",
          state: "active",
          routeProfile: "full_tunnel",
        })
        .returning({ id: vpnKeys.id });
      if (!key) throw new Error("Failed to seed key");

      const result = (await subject().adminAction(
        caller,
        "users",
        owner.id,
        "offboard",
        {},
      )) as { status: string; keysQueuedForRevoke: number };

      expect(result.status).toBe("disabled");
      expect(result.keysQueuedForRevoke).toBe(1);
      const [revokedKey] = await database.db
        .select({ state: vpnKeys.state })
        .from(vpnKeys)
        .where(eq(vpnKeys.id, key.id));
      expect(revokedKey?.state).toBe("revoking");
    },
  );
});

describe("PostgresControlRepository offboarded-user purge", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const DAY_MS = 24 * 60 * 60 * 1_000;
  const RETENTION_DAYS = 20;
  let nodeId: string;
  let createdUserIds: string[] = [];

  beforeAll(async () => {
    if (!database) return;
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "purge-admin-action-node",
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
    // Fixed, known retention window for every test below -- an upsert rather
    // than an insert, because an earlier describe block in this file may
    // already have written the singleton row.
    await database.db
      .insert(portalPolicy)
      .values({ id: true, offboardedUserRetentionDays: RETENTION_DAYS })
      .onConflictDoUpdate({
        target: portalPolicy.id,
        set: { offboardedUserRetentionDays: RETENTION_DAYS },
      });
  });

  afterAll(async () => {
    if (!database) return;
    await database.client.end();
  });

  // Unlike the other describe blocks in this file, these tests actually run
  // an eligibility SWEEP -- a disabled user merely left behind by an earlier
  // test (rather than deleted, or restored to active) is exactly the shape of
  // row the next test's purge would also pick up. So this deletes rather than
  // neutralizes: every seeded user's own keys first (vpn_keys.owner_id is
  // `restrict`), then the user row -- both are no-ops for a user this test's
  // own confirmed purge already removed.
  afterEach(async () => {
    if (!database || createdUserIds.length === 0) return;
    await database.db
      .delete(vpnKeys)
      .where(inArray(vpnKeys.ownerId, createdUserIds));
    await database.db.delete(users).where(inArray(users.id, createdUserIds));
    createdUserIds = [];
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedAdmin = async (): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [row] = await database.db
      .insert(users)
      .values({
        email: `purge-admin-${suffix}@example.com`,
        role: "admin",
        status: "active",
      })
      .returning();
    if (!row) throw new Error("Failed to seed admin");
    createdUserIds.push(row.id);
    return {
      id: row.id,
      email: row.email,
      displayName: null,
      role: "admin",
      status: row.status,
    };
  };

  /** Mirrors apps/worker's own seedDisabledUser -- same shape, same states. */
  const seedDisabledUser = async (options: {
    disabledAt: Date | null;
    keyStates: Array<
      "provisioning" | "active" | "disabled" | "revoking" | "revoked" | "failed"
    >;
  }): Promise<{ userId: string; email: string }> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const email = `purge-target-${suffix}@example.com`;
    const [user] = await database.db
      .insert(users)
      .values({
        email,
        status: "disabled",
        disabledAt: options.disabledAt,
        deactivationReason: "admin_offboard",
      })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    createdUserIds.push(user.id);
    for (const [index, state] of options.keyStates.entries()) {
      await database.db.insert(vpnKeys).values({
        ownerId: user.id,
        nodeId,
        nodeLabel: `ap_purge_action_${index}_${randomBytes(6).toString("hex")}`,
        protocol: "awg2",
        state,
        routeProfile: "full_tunnel",
      });
    }
    return { userId: user.id, email };
  };

  const stillExists = async (userId: string): Promise<boolean> => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId));
    return row !== undefined;
  };

  type PurgeResult = {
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

  runDatabaseTest(
    "dry run (the default) reports the eligible set and deletes nothing",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const { userId, email } = await seedDisabledUser({
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked", "revoked"],
      });

      const result = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        {},
      )) as PurgeResult;

      expect(result.confirmed).toBe(false);
      expect(result.deleted).toEqual([]);
      expect(result.eligible).toContainEqual(
        expect.objectContaining({ id: userId, email, revokedKeyCount: 2 }),
      );
      expect(await stillExists(userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "confirmed run deletes exactly the reported set",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const eligible = await seedDisabledUser({
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked"],
      });
      // Ineligible for a different reason each, seeded alongside so a purge
      // that deleted too much would be caught here rather than in a separate
      // test that never gives it the chance to.
      const insideWindow = await seedDisabledUser({
        disabledAt: new Date(now - 5 * DAY_MS),
        keyStates: ["revoked"],
      });
      const withLiveKey = await seedDisabledUser({
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked", "revoking"],
      });

      const result = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        { confirm: true },
      )) as PurgeResult;

      expect(result.confirmed).toBe(true);
      expect(result.deleted).toEqual([eligible.email]);
      expect(await stillExists(eligible.userId)).toBe(false);
      expect(await stillExists(insideWindow.userId)).toBe(true);
      expect(await stillExists(withLiveKey.userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "an account inside its retention window is reported by neither dry run nor delete",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const { userId, email } = await seedDisabledUser({
        disabledAt: new Date(now - 5 * DAY_MS),
        keyStates: ["revoked"],
      });

      const dryRun = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        {},
      )) as PurgeResult;
      expect(dryRun.eligible.map((row) => row.email)).not.toContain(email);

      const confirmed = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        { confirm: true },
      )) as PurgeResult;
      expect(confirmed.deleted).not.toContain(email);
      expect(await stillExists(userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "an account with a live key is reported by neither dry run nor delete",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const { userId, email } = await seedDisabledUser({
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked", "disabled"],
      });

      const dryRun = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        {},
      )) as PurgeResult;
      expect(dryRun.eligible.map((row) => row.email)).not.toContain(email);

      const confirmed = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        { confirm: true },
      )) as PurgeResult;
      expect(confirmed.deleted).not.toContain(email);
      expect(await stillExists(userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "a confirmed purge's audit event names the admin who asked",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const { userId, email } = await seedDisabledUser({
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked"],
      });

      await subject().adminAction(admin, "users", "offboarded", "purge", {
        confirm: true,
      });

      const [event] = await database.db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.targetId, userId));
      expect(event).toMatchObject({
        actorUserId: admin.id,
        actorType: "user",
        action: "user.deleted",
        targetType: "user",
        metadata: { email },
      });
    },
  );
});

// The Delete-button ladder's second rung: "users"/"delete" with a real user
// id. Distinct from the bulk "users"/"purge" sweep above (whose id is always
// the literal string "offboarded") on purpose -- see the comment on the
// action itself. These tests exist because both refusals are load-bearing:
// an admin must not be able to delete a user that has not been offboarded
// yet, and must not be able to strand a peer by deleting a user whose key
// still holds one.
describe("PostgresControlRepository per-user delete", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const DAY_MS = 24 * 60 * 60 * 1_000;
  let nodeId: string;
  let createdUserIds: string[] = [];

  beforeAll(async () => {
    if (!database) return;
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: "user-delete-action-node",
        apiBaseUrl: "http://127.0.0.1:4002",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
    // A generous retention window on purpose: "disabled minutes ago" must
    // still sit well inside it, so a test proving this path ignores the
    // window cannot pass by accident because the window had already elapsed.
    await database.db
      .insert(portalPolicy)
      .values({ id: true, offboardedUserRetentionDays: 30 })
      .onConflictDoUpdate({
        target: portalPolicy.id,
        set: { offboardedUserRetentionDays: 30 },
      });
  });

  afterAll(async () => {
    if (!database) return;
    await database.client.end();
  });

  afterEach(async () => {
    if (!database || createdUserIds.length === 0) return;
    await database.db
      .delete(vpnKeys)
      .where(inArray(vpnKeys.ownerId, createdUserIds));
    await database.db.delete(users).where(inArray(users.id, createdUserIds));
    createdUserIds = [];
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedAdmin = async (): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const [row] = await database.db
      .insert(users)
      .values({
        email: `delete-admin-${suffix}@example.com`,
        role: "admin",
        status: "active",
      })
      .returning();
    if (!row) throw new Error("Failed to seed admin");
    createdUserIds.push(row.id);
    return {
      id: row.id,
      email: row.email,
      displayName: null,
      role: "admin",
      status: row.status,
    };
  };

  /** Mirrors the offboarded-purge describe block's own seedDisabledUser. */
  const seedUser = async (options: {
    status: "active" | "disabled";
    disabledAt: Date | null;
    keyStates: Array<
      "provisioning" | "active" | "disabled" | "revoking" | "revoked" | "failed"
    >;
  }): Promise<{ userId: string; email: string }> => {
    if (!database) throw new Error("No database");
    const suffix = randomBytes(6).toString("hex");
    const email = `delete-target-${suffix}@example.com`;
    const [user] = await database.db
      .insert(users)
      .values({
        email,
        status: options.status,
        disabledAt: options.disabledAt,
        deactivationReason: options.status === "disabled" ? "admin_offboard" : null,
      })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    createdUserIds.push(user.id);
    for (const [index, state] of options.keyStates.entries()) {
      await database.db.insert(vpnKeys).values({
        ownerId: user.id,
        nodeId,
        nodeLabel: `ap_delete_action_${index}_${randomBytes(6).toString("hex")}`,
        protocol: "awg2",
        state,
        routeProfile: "full_tunnel",
      });
    }
    return { userId: user.id, email };
  };

  const stillExists = async (userId: string): Promise<boolean> => {
    if (!database) throw new Error("No database");
    const [row] = await database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId));
    return row !== undefined;
  };

  runDatabaseTest(
    "deletes a disabled user with only revoked keys -- the row, its key rows, and an actor-named user.deleted",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const { userId, email } = await seedUser({
        status: "disabled",
        disabledAt: new Date(Date.now() - 40 * DAY_MS),
        keyStates: ["revoked", "revoked"],
      });

      const result = await subject().adminAction(admin, "users", userId, "delete", {});

      expect(result).toMatchObject({ id: userId, deleted: true, email });
      expect(await stillExists(userId)).toBe(false);
      const remainingKeys = await database.db
        .select({ id: vpnKeys.id })
        .from(vpnKeys)
        .where(eq(vpnKeys.ownerId, userId));
      expect(remainingKeys).toHaveLength(0);

      const [event] = await database.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, userId), eq(auditEvents.action, "user.deleted")),
        );
      expect(event).toMatchObject({
        actorUserId: admin.id,
        actorType: "user",
        action: "user.deleted",
        targetType: "user",
        metadata: { email },
      });
    },
  );

  runDatabaseTest(
    "refuses an ACTIVE user with a distinct error code, and leaves the row untouched",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const { userId } = await seedUser({
        status: "active",
        disabledAt: null,
        keyStates: [],
      });

      const failure = await failureOf(
        subject().adminAction(admin, "users", userId, "delete", {}),
      );

      expect(failure).toMatchObject({
        statusCode: 409,
        code: "USER_NOT_DISABLED",
      });
      expect(await stillExists(userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "refuses a disabled user still holding a live key with its own error code, and leaves the row untouched",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      // Drawn from the shared LIVE_KEY_STATES list -- not a state hand-picked
      // for this test -- so it stays true to whatever that list actually is.
      const liveState = LIVE_KEY_STATES[0]!;
      const { userId } = await seedUser({
        status: "disabled",
        disabledAt: new Date(Date.now() - 40 * DAY_MS),
        keyStates: ["revoked", liveState],
      });

      const failure = await failureOf(
        subject().adminAction(admin, "users", userId, "delete", {}),
      );

      expect(failure).toMatchObject({
        statusCode: 409,
        code: "USER_HAS_LIVE_KEYS",
      });
      expect(await stillExists(userId)).toBe(true);
    },
  );

  runDatabaseTest(
    "deletes an account disabled MINUTES ago -- the retention window does not gate this path",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const { userId } = await seedUser({
        status: "disabled",
        disabledAt: new Date(Date.now() - 5 * 60 * 1_000),
        keyStates: ["revoked"],
      });

      await subject().adminAction(admin, "users", userId, "delete", {});

      expect(await stillExists(userId)).toBe(false);
    },
  );

  runDatabaseTest(
    "the bulk offboarded-user sweep still behaves exactly as before, unaffected by the per-user action existing",
    async () => {
      if (!database) return;
      const admin = await seedAdmin();
      const now = Date.now();
      const eligible = await seedUser({
        status: "disabled",
        disabledAt: new Date(now - 40 * DAY_MS),
        keyStates: ["revoked"],
      });
      const insideWindow = await seedUser({
        status: "disabled",
        disabledAt: new Date(now - 5 * DAY_MS),
        keyStates: ["revoked"],
      });

      const result = (await subject().adminAction(
        admin,
        "users",
        "offboarded",
        "purge",
        { confirm: true },
      )) as { deleted: string[] };

      expect(result.deleted).toEqual([eligible.email]);
      expect(await stillExists(eligible.userId)).toBe(false);
      expect(await stillExists(insideWindow.userId)).toBe(true);
    },
  );
  /**
   * Self-registration on the direct Google door used to answer to
   * AUTH_ALLOWED_DOMAINS alone — a static env read once at boot — while the
   * Cloudflare door answered to `portal_policy.cf_access_allowed_domains`,
   * which an admin edits in the UI and `cf-domains` edits from a shell. Two
   * allowlists for one question, and only one of them visible where domains
   * are actually managed. The panel list is now consulted as well, so adding a
   * domain admits it at both doors without a redeploy.
   */
  runDatabaseTest(
    "admits a new account on a domain the panel manages for Access",
    async () => {
      if (!database) return;
      await database.db
        .update(portalPolicy)
        .set({ cfAccessAllowedDomains: ["managed.example"] });
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
      });

      const resolved = await repository.resolveIdentity({
        provider: "google",
        subject: "managed-domain-subject",
        email: "newcomer@managed.example",
      });

      expect(resolved.email).toBe("newcomer@managed.example");
      expect(resolved.role).toBe("user");
      await database.db.update(portalPolicy).set({ cfAccessAllowedDomains: [] });
    },
  );

  // The env keeps working on its own: an install with no Cloudflare at all has
  // an empty panel list and must not lose its only allowlist.
  runDatabaseTest(
    "still admits a new account on an AUTH_ALLOWED_DOMAINS domain",
    async () => {
      if (!database) return;
      await database.db.update(portalPolicy).set({ cfAccessAllowedDomains: [] });
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
        allowedEmailDomains: new Set(["env.example"]),
      });

      const resolved = await repository.resolveIdentity({
        provider: "google",
        subject: "env-domain-subject",
        email: "newcomer@env.example",
      });

      expect(resolved.email).toBe("newcomer@env.example");
    },
  );

  runDatabaseTest(
    "refuses a new account on a domain in neither list",
    async () => {
      if (!database) return;
      await database.db
        .update(portalPolicy)
        .set({ cfAccessAllowedDomains: ["managed.example"] });
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
        allowedEmailDomains: new Set(["env.example"]),
      });

      const failure = await failureOf(
        repository.resolveIdentity({
          provider: "google",
          subject: "stranger-subject",
          email: "stranger@elsewhere.example",
        }),
      );

      expect(failure?.statusCode).toBe(403);
      expect(failure?.code).toBe("NOT_ALLOWED");
      await database.db.update(portalPolicy).set({ cfAccessAllowedDomains: [] });
    },
  );

  // Cloudflare already allowlisted its own path at the edge, so that provider
  // is trusted here and neither list applies to it. Merging the lists must not
  // start gating the door that was never gated.
  runDatabaseTest(
    "leaves the Cloudflare door ungated by either list",
    async () => {
      if (!database) return;
      await database.db.update(portalPolicy).set({ cfAccessAllowedDomains: [] });
      const repository = new PostgresControlRepository({
        db: database.db,
        keyring,
        allowedEmailDomains: new Set(["env.example"]),
      });

      const resolved = await repository.resolveIdentity({
        provider: "cloudflare-access",
        subject: "edge-subject",
        email: "edge@anywhere.example",
      });

      expect(resolved.email).toBe("edge@anywhere.example");
    },
  );
});

/**
 * A key outlives the permission to create keys on its server: the admin can
 * switch the node off for new keys or take it out of the user's allowed list.
 * `/api/nodes` drops such a node, and the key card used to look its server up
 * there, so it showed "—". The name now comes with the key itself.
 */
describe("PostgresControlRepository reachability probe", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const apiKey = `probe-key-${randomBytes(16).toString("hex")}`;
  let suffix: string;
  let admin: Actor;
  let serviceAccountId: string;
  let ownerId: string;
  let nodeAId: string;
  let nodeBId: string;

  const seedNode = async (values: {
    name: string;
    enabled: boolean;
    capabilities: Record<string, boolean>;
    enabledProtocols: Array<"awg2" | "awg3"> | null;
  }): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        ...values,
        apiBaseUrl: "http://192.0.2.10:4001",
        protocol: "awg3",
        maxPeers: 42,
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning({ id: nodes.id });
    if (!node) throw new Error("Failed to seed node");
    return node.id;
  };

  const seedKey = async (values: {
    ownerId: string;
    nodeId: string;
    protocol: "awg2" | "awg3";
    state: "provisioning" | "active" | "revoked";
    createdAt: Date;
  }): Promise<void> => {
    if (!database) throw new Error("No database");
    const config = encryptSecret("vpn://stored-config", keyring, 1);
    const tag = randomBytes(6).toString("hex");
    await database.db.insert(vpnKeys).values({
      ...values,
      publicKey: `pk-${tag}`,
      nodeLabel: `ap_reach_${tag}`,
      routeProfile: "full_tunnel",
      deviceLabel: "Probe",
      configCiphertext: config.ciphertext,
      configNonce: config.nonce,
      configAuthTag: config.authTag,
      configKeyVersion: config.keyVersion,
    });
  };

  beforeEach(async () => {
    if (!database) return;
    suffix = randomBytes(6).toString("hex");
    await database.db.delete(reachabilityProbe);
    const [adminRow] = await database.db
      .insert(users)
      .values({ email: `reach-admin-${suffix}@example.com`, role: "admin" })
      .returning();
    if (!adminRow) throw new Error("Failed to seed admin");
    admin = {
      id: adminRow.id,
      email: adminRow.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
    const [serviceRow] = await database.db
      .insert(users)
      .values({
        email: `reach-probe-${suffix}@probe.invalid`,
        serviceAccount: true,
      })
      .returning({ id: users.id });
    if (!serviceRow) throw new Error("Failed to seed service account");
    serviceAccountId = serviceRow.id;
    const [ownerRow] = await database.db
      .insert(users)
      .values({ email: `reach-owner-${suffix}@example.com` })
      .returning({ id: users.id });
    if (!ownerRow) throw new Error("Failed to seed owner");
    ownerId = ownerRow.id;
    nodeAId = await seedNode({
      name: `node-a-${suffix}`,
      enabled: true,
      capabilities: { awg2: true, awg3: true },
      enabledProtocols: null,
    });
    nodeBId = await seedNode({
      name: `node-b-${suffix}`,
      enabled: false,
      capabilities: { awg2: true, awg3: true },
      enabledProtocols: ["awg3"],
    });
  });

  // Leave nothing behind: vpn_keys.node_id and owner_id are RESTRICT, and the
  // worker suite that shares this database clears `nodes` and `users`.
  afterEach(async () => {
    if (!database) return;
    const nodeIds = [nodeAId, nodeBId];
    await database.db.delete(reachabilityProbe);
    await database.db.delete(vpnKeys).where(inArray(vpnKeys.nodeId, nodeIds));
    await database.db.delete(nodes).where(inArray(nodes.id, nodeIds));
    await database.db
      .delete(auditEvents)
      .where(eq(auditEvents.actorUserId, admin.id));
    await database.db
      .delete(users)
      .where(inArray(users.id, [admin.id, serviceAccountId, ownerId]));
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const probeRow = async () => {
    if (!database) throw new Error("No database");
    const [row] = await database.db.select().from(reachabilityProbe);
    return row;
  };

  const auditRows = async () => {
    if (!database) throw new Error("No database");
    return database.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.actorUserId, admin.id),
          eq(auditEvents.targetType, "reachability_probe"),
        ),
      )
      .orderBy(auditEvents.id);
  };

  const create = () =>
    subject().upsertReachabilityProbe(admin, {
      label: "Testland",
      apiBaseUrl: "http://127.0.0.1:8090/",
      apiKey,
      controlUrl: "https://control.example.com/",
    });

  runDatabaseTest("creates the probe with defaults and an encrypted key", async () => {
    if (!database) return;
    const view = await create();

    expect(view).toEqual({
      label: "Testland",
      apiBaseUrl: "http://127.0.0.1:8090",
      enabled: true,
      controlUrl: "https://control.example.com/",
      egressUrl: REACHABILITY_DEFAULTS.egressUrl,
      intervalSec: REACHABILITY_DEFAULTS.intervalSec,
      failThreshold: REACHABILITY_DEFAULTS.failThreshold,
      staleAfterSec: REACHABILITY_DEFAULTS.staleAfterSec,
      lastResultAt: null,
      lastError: null,
      lastErrorAt: null,
      stale: false,
      runInFlight: false,
      runRequestedAt: null,
      timeZone: "UTC",
      probeDirectWhenBridged: false,
      stealthMode: true,
      widgetUpdatedAt: null,
      widgetLastError: null,
    });
    expect(JSON.stringify(view)).not.toContain(apiKey);
    const row = await probeRow();
    expect(row?.credentialsCiphertext).not.toContain(apiKey);
    expect(
      decryptSecret(
        {
          ciphertext: row!.credentialsCiphertext,
          nonce: row!.credentialsNonce,
          authTag: row!.credentialsAuthTag,
          keyVersion: row!.credentialsKeyVersion,
        },
        keyring,
      ),
    ).toBe(apiKey);
  });

  runDatabaseTest("refuses to create a probe without a key", async () => {
    if (!database) return;
    const failure = await failureOf(
      subject().upsertReachabilityProbe(admin, {
        label: "Testland",
        apiBaseUrl: "http://127.0.0.1:8090",
        controlUrl: "https://control.example.com/",
      }),
    );
    expect(failure).toMatchObject({ statusCode: 400, code: "API_KEY_REQUIRED" });
    expect(await probeRow()).toBeUndefined();
  });

  runDatabaseTest(
    "an update without a key keeps the stored key and the stored settings",
    async () => {
      if (!database) return;
      await subject().upsertReachabilityProbe(admin, {
        label: "Testland",
        apiBaseUrl: "http://127.0.0.1:8090",
        apiKey,
        controlUrl: "https://control.example.com/",
        intervalSec: 600,
        enabled: false,
        timeZone: "Europe/Belgrade",
      });

      const view = await subject().upsertReachabilityProbe(admin, {
        label: "Testland two",
        apiBaseUrl: "http://127.0.0.1:8090",
        controlUrl: "https://control.example.com/",
      });

      expect(view).toMatchObject({
        label: "Testland two",
        intervalSec: 600,
        enabled: false,
        timeZone: "Europe/Belgrade",
      });
      const row = await probeRow();
      expect(
        decryptSecret(
          {
            ciphertext: row!.credentialsCiphertext,
            nonce: row!.credentialsNonce,
            authTag: row!.credentialsAuthTag,
            keyVersion: row!.credentialsKeyVersion,
          },
          keyring,
        ),
      ).toBe(apiKey);
      const audit = await auditRows();
      expect(audit.map((entry) => entry.action)).toEqual([
        "admin.reachability.probe_set",
        "admin.reachability.probe_set",
      ]);
      expect(audit[1]?.metadata).toEqual({ created: false, fields: ["label"] });
    },
  );

  runDatabaseTest("the audit trail never carries the key", async () => {
    if (!database) return;
    await create();
    // A replaced key is named as a changed field, never written down.
    await subject().upsertReachabilityProbe(admin, {
      label: "Testland",
      apiBaseUrl: "http://127.0.0.1:8090",
      apiKey: `${apiKey}-next`,
      controlUrl: "https://control.example.com/",
    });
    await subject().runReachabilityNow(admin);
    await subject().deleteReachabilityProbe(admin);

    const audit = await auditRows();
    expect(audit.map((entry) => entry.action)).toEqual([
      "admin.reachability.probe_set",
      "admin.reachability.probe_set",
      "admin.reachability.run",
      "admin.reachability.probe_deleted",
    ]);
    expect(audit[1]?.metadata).toEqual({ created: false, fields: ["apiKey"] });
    expect(JSON.stringify(audit)).not.toContain(apiKey);
  });

  runDatabaseTest(
    "lists every node, a disabled one included, with no status before a result",
    async () => {
      if (!database) return;
      const empty = await subject().getReachability(admin);
      expect(empty.probe).toBeNull();

      await create();
      // The newest service-account key wins; a person's key never counts.
      await seedKey({
        ownerId: serviceAccountId,
        nodeId: nodeAId,
        protocol: "awg3",
        state: "revoked",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });
      await seedKey({
        ownerId: serviceAccountId,
        nodeId: nodeAId,
        protocol: "awg3",
        state: "active",
        createdAt: new Date("2026-02-01T00:00:00Z"),
      });
      await seedKey({
        ownerId,
        nodeId: nodeAId,
        protocol: "awg2",
        state: "active",
        createdAt: new Date("2026-03-01T00:00:00Z"),
      });

      const view = adminReachabilityViewSchema.parse(
        await subject().getReachability(admin),
      );
      expect(view.probe).toMatchObject({ label: "Testland", stale: false });
      const mine = view.nodes.filter((node) =>
        [nodeAId, nodeBId].includes(node.nodeId),
      );
      expect(mine.map((node) => node.nodeId)).toEqual([nodeAId, nodeBId]);
      expect(mine[0]).toEqual({
        nodeId: nodeAId,
        nodeName: `node-a-${suffix}`,
        nodeEnabled: true,
        reachabilityEnabled: true,
        status: null,
        checkedAt: null,
        failingSince: null,
        consecutiveFailures: 0,
        incidentOpen: false,
        detail: null,
        directStatus: null,
        directCheckedAt: null,
        directDetail: null,
        protocols: [
          {
            protocol: "awg3",
            status: null,
            levels: null,
            egressIp: null,
            detail: null,
            checkedAt: null,
            keyState: "active",
          },
          {
            protocol: "awg2",
            status: null,
            levels: null,
            egressIp: null,
            detail: null,
            checkedAt: null,
            keyState: null,
          },
        ],
      });
      // Disabled, and offering only awg3 of the two it supports.
      expect(mine[1]).toMatchObject({
        nodeEnabled: false,
        status: null,
        protocols: [{ protocol: "awg3", status: null, keyState: null }],
      });
    },
  );

  runDatabaseTest("maps a stored verdict and an open incident", async () => {
    if (!database) return;
    await create();
    const checkedAt = new Date("2026-11-10T10:00:00Z");
    const failingSince = new Date("2026-11-10T08:00:00Z");
    const levels = {
      ping: { ok: true, detail: null, latencyMs: 40 },
      tcp: { ok: null, detail: null, latencyMs: null },
      handshake: { ok: false, detail: "no handshake", latencyMs: null },
      http: { ok: null, detail: null, latencyMs: null },
    };
    await database.db.insert(nodeReachabilityState).values({
      nodeId: nodeAId,
      status: "failed",
      consecutiveFailures: 3,
      failingSince,
      alertedAt: checkedAt,
      alertKind: "node",
      checkedAt,
      detail: "no handshake",
    });
    await database.db.insert(nodeReachabilityResults).values({
      nodeId: nodeAId,
      protocol: "awg3",
      status: "failed",
      levels,
      egressIp: "192.0.2.10",
      detail: "no handshake",
      runId: randomUUID(),
      checkedAt,
    });
    // Nothing measured: the worker stores `{}`, which reads as no levels.
    await database.db.insert(nodeReachabilityResults).values({
      nodeId: nodeAId,
      protocol: "awg2",
      status: "error",
      levels: {},
      egressIp: null,
      detail: "key provisioning",
      runId: randomUUID(),
      checkedAt,
    });

    const view = adminReachabilityViewSchema.parse(
      await subject().getReachability(admin),
    );
    const nodeA = view.nodes.find((node) => node.nodeId === nodeAId);
    expect(nodeA).toMatchObject({
      status: "failed",
      checkedAt: checkedAt.toISOString(),
      failingSince: failingSince.toISOString(),
      consecutiveFailures: 3,
      incidentOpen: true,
      detail: "no handshake",
    });
    expect(nodeA?.protocols[0]).toEqual({
      protocol: "awg3",
      status: "failed",
      levels,
      egressIp: "192.0.2.10",
      detail: "no handshake",
      checkedAt: checkedAt.toISOString(),
      keyState: null,
    });
    expect(nodeA?.protocols[1]).toMatchObject({
      protocol: "awg2",
      status: "error",
      levels: null,
      detail: "key provisioning",
    });
  });

  runDatabaseTest("reports a probe silent for too long as stale", async () => {
    if (!database) return;
    await create();
    await database.db
      .update(reachabilityProbe)
      .set({
        enabledAt: new Date(Date.now() - 5 * 3_600_000),
        currentRunId: randomUUID(),
      });
    const { probe } = await subject().getReachability(admin);
    expect(probe).toMatchObject({ stale: true, runInFlight: true });
  });

  runDatabaseTest("run sets the marker, and needs a probe", async () => {
    if (!database) return;
    expect(await failureOf(subject().runReachabilityNow(admin))).toMatchObject({
      statusCode: 404,
      code: "PROBE_NOT_FOUND",
    });

    await create();
    const view = await subject().runReachabilityNow(admin);

    expect(view.runRequestedAt).not.toBeNull();
    const row = await probeRow();
    expect(row?.runRequestedAt?.toISOString()).toBe(view.runRequestedAt);
  });

  runDatabaseTest("concurrent run requests keep the pending run ID", async () => {
    if (!database) return;
    await create();
    const repository = subject();
    const [first, second] = await Promise.all([
      repository.runReachabilityNow(admin),
      repository.runReachabilityNow(admin),
    ]);

    expect(first.requestedRunId).toBeDefined();
    expect(second.requestedRunId).toBe(first.requestedRunId);
    expect(second.runRequestedAt).toBe(first.runRequestedAt);
    expect((await probeRow())?.requestedRunId).toBe(first.requestedRunId);
  });

  runDatabaseTest("a fresh run waits for the pending slot and survives later requests", async () => {
    if (!database) return;
    await create();
    const repository = subject();
    const pending = await repository.runReachabilityNow(admin);

    expect(await failureOf(repository.runReachabilityNow(admin, true))).toMatchObject({
      statusCode: 409,
      code: "PROBE_RUN_PENDING",
    });
    expect((await probeRow())?.requestedRunId).toBe(pending.requestedRunId);

    await database.db.update(reachabilityProbe).set({
      currentRunId: pending.requestedRunId,
      requestedRunId: null,
    });
    const fresh = await repository.runReachabilityNow(admin, true);
    expect(fresh.requestedRunId).toBeDefined();
    expect(fresh.requestedRunId).not.toBe(pending.requestedRunId);
    expect((await repository.runReachabilityNow(admin)).requestedRunId).toBe(fresh.requestedRunId);
  });

  runDatabaseTest("delete removes the probe and keeps results", async () => {
    if (!database) return;
    expect(
      await failureOf(subject().deleteReachabilityProbe(admin)),
    ).toMatchObject({ statusCode: 404, code: "PROBE_NOT_FOUND" });

    await create();
    await database.db.insert(nodeReachabilityState).values({
      nodeId: nodeAId,
      status: "ok",
      checkedAt: new Date(),
    });
    await subject().deleteReachabilityProbe(admin);

    expect(await probeRow()).toBeUndefined();
    const state = await database.db
      .select()
      .from(nodeReachabilityState)
      .where(eq(nodeReachabilityState.nodeId, nodeAId));
    expect(state).toHaveLength(1);
  });

  runDatabaseTest("history is newest first and limited", async () => {
    if (!database) return;
    const runs = [1, 2, 3].map(() => randomUUID());
    await database.db.insert(nodeReachabilityHistory).values([
      {
        nodeId: nodeAId,
        runId: runs[0]!,
        status: "ok",
        detail: null,
        checkedAt: new Date("2026-11-10T01:00:00Z"),
      },
      {
        nodeId: nodeAId,
        runId: runs[2]!,
        status: "error",
        detail: "key provisioning",
        checkedAt: new Date("2026-11-10T03:00:00Z"),
      },
      {
        nodeId: nodeAId,
        runId: runs[1]!,
        status: "failed",
        detail: "no handshake",
        checkedAt: new Date("2026-11-10T02:00:00Z"),
      },
      {
        nodeId: nodeBId,
        runId: runs[2]!,
        status: "ok",
        detail: null,
        checkedAt: new Date("2026-11-10T04:00:00Z"),
      },
    ]);

    const history = await subject().listReachabilityHistory(admin, {
      nodeId: nodeAId,
      limit: 2,
    });

    expect(history).toEqual([
      {
        runId: runs[2],
        status: "error",
        detail: "key provisioning",
        checkedAt: "2026-11-10T03:00:00.000Z",
      },
      {
        runId: runs[1],
        status: "failed",
        detail: "no handshake",
        checkedAt: "2026-11-10T02:00:00.000Z",
      },
    ]);
  });

  runDatabaseTest(
    "a reachabilityEnabled patch persists and touches no other column",
    async () => {
      if (!database) return;
      await database.db
        .update(nodes)
        .set({ checksEnabled: false })
        .where(eq(nodes.id, nodeBId));
      const [before] = await database.db
        .select()
        .from(nodes)
        .where(eq(nodes.id, nodeBId));

      const updated = (await subject().updateNode(admin, nodeBId, {
        reachabilityEnabled: false,
      })) as Record<string, unknown>;

      expect(updated).toMatchObject({
        reachabilityEnabled: false,
        checksEnabled: false,
        disabledCheckIds: [],
      });
      const [after] = await database.db
        .select()
        .from(nodes)
        .where(eq(nodes.id, nodeBId));
      expect(after).toEqual({
        ...before,
        reachabilityEnabled: false,
        updatedAt: after!.updatedAt,
      });
      const listed = (await subject().adminList(admin, "nodes")) as Array<{
        id: string;
        reachabilityEnabled: boolean;
      }>;
      expect(
        listed.find((node) => node.id === nodeBId)?.reachabilityEnabled,
      ).toBe(false);
      expect(
        listed.find((node) => node.id === nodeAId)?.reachabilityEnabled,
      ).toBe(true);
    },
  );
});

describe("PostgresControlRepository server name on keys", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  let nodeId: string;
  let owner: Actor;

  beforeEach(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    const suffix = randomBytes(6).toString("hex");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: `closed-node-${suffix}`,
        publicName: `Closed ${suffix}`,
        apiBaseUrl: "http://127.0.0.1:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    nodeId = node.id;
    const [user] = await database.db
      .insert(users)
      .values({ email: `server-name-${suffix}@example.com` })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    owner = {
      id: user.id,
      email: user.email,
      displayName: null,
      role: "user",
      status: "active",
    };
    const config = encryptSecret("vpn://stored-config", keyring, 1);
    await database.db.insert(vpnKeys).values({
      ownerId: user.id,
      nodeId,
      publicKey: `pk-${suffix}`,
      nodeLabel: `ap_server_name_${suffix}`,
      protocol: "awg3",
      state: "active",
      routeProfile: "full_tunnel",
      deviceLabel: "Laptop",
      configCiphertext: config.ciphertext,
      configNonce: config.nonce,
      configAuthTag: config.authTag,
      configKeyVersion: config.keyVersion,
    });
  });

  // Last block in the file: leave no keys behind, or the worker suite that
  // shares this database cannot clear `nodes` (vpn_keys.node_id is RESTRICT).
  afterEach(async () => {
    if (!database) return;
    await database.db.delete(vpnKeys).where(eq(vpnKeys.nodeId, nodeId));
    await database.db.delete(nodes).where(eq(nodes.id, nodeId));
    await database.db.delete(users).where(eq(users.id, owner.id));
  });

  afterAll(async () => {
    if (database) await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const listedNodeIds = async (): Promise<string[]> =>
    ((await subject().listNodes(owner)) as Array<{ id: string }>).map(
      (node) => node.id,
    );

  runDatabaseTest("names the server of a key on a disabled node", async () => {
    if (!database) return;
    await database.db
      .update(nodes)
      .set({ enabled: false })
      .where(eq(nodes.id, nodeId));

    const [key] = await subject().listKeys(owner);
    expect(key?.nodeName).toMatch(/^Closed /);
    expect(JSON.stringify(key)).not.toContain("closed-node-");
    // The create form still does not offer it.
    expect(await listedNodeIds()).not.toContain(nodeId);
  });

  runDatabaseTest(
    "names the server of a key outside the user's allowed nodes",
    async () => {
      if (!database) return;
      await database.db
        .update(users)
        .set({ policyOverride: { allowedNodeIds: [randomUUID()] } })
        .where(eq(users.id, owner.id));

      const [key] = await subject().listKeys(owner);
      expect(key?.nodeName).toMatch(/^Closed /);
      expect(await listedNodeIds()).not.toContain(nodeId);
    },
  );
});

describe("PostgresControlRepository service account", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const SERVICE_EMAIL = "reachability-probe@service.invalid";
  const PROBE_RECEIVED = 5_000n;
  const PROBE_SENT = 7_000n;
  const PERSON_RECEIVED = 100n;
  const PERSON_SENT = 200n;
  let person: Actor;
  let serviceId: string;
  let nodeId: string;
  let personKeyId: string;
  let probeKeyId: string;
  const createdNodeIds: string[] = [];
  const createdUserIds: string[] = [];

  const seedNode = async (name: string): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret("label-secret", keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name,
        apiBaseUrl: "http://192.0.2.10:4001",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    createdNodeIds.push(node.id);
    return node.id;
  };

  const seedKey = async (ownerId: string, onNode: string): Promise<string> => {
    if (!database) throw new Error("No database");
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId,
        nodeId: onNode,
        nodeLabel: `ap_service_${randomBytes(6).toString("hex")}`,
        protocol: "awg3",
        state: "active",
        routeProfile: "full_tunnel",
      })
      .returning();
    if (!key) throw new Error("Failed to seed key");
    return key.id;
  };

  beforeAll(async () => {
    if (!database) return;
    const suffix = randomBytes(6).toString("hex");
    const [personRow] = await database.db
      .insert(users)
      .values({ email: `service-person-${suffix}@example.com`, role: "admin" })
      .returning();
    const [serviceRow] = await database.db
      .insert(users)
      .values({ email: SERVICE_EMAIL, serviceAccount: true })
      .returning();
    if (!personRow || !serviceRow) throw new Error("Failed to seed users");
    createdUserIds.push(personRow.id, serviceRow.id);
    person = {
      id: personRow.id,
      email: personRow.email,
      displayName: null,
      role: "admin",
      status: "active",
    };
    serviceId = serviceRow.id;
    nodeId = await seedNode("node-a");
    personKeyId = await seedKey(person.id, nodeId);
    probeKeyId = await seedKey(serviceId, nodeId);
    // The probe's key is the one that would flip every result: it is online
    // with a fresh handshake and the larger traffic, the person's is stale.
    await database.db.insert(peerCurrent).values([
      {
        keyId: personKeyId,
        online: false,
        latestHandshakeAt: new Date(Date.now() - 10 * 60_000),
        receivedBytes: PERSON_RECEIVED,
        sentBytes: PERSON_SENT,
        observedAt: new Date(),
      },
      {
        keyId: probeKeyId,
        online: true,
        latestHandshakeAt: new Date(),
        receivedBytes: PROBE_RECEIVED,
        sentBytes: PROBE_SENT,
        observedAt: new Date(),
      },
    ]);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    await database.db.insert(trafficRollups).values([
      {
        keyId: personKeyId,
        period: "day",
        bucketStart: today,
        receivedBytes: PERSON_RECEIVED,
        sentBytes: PERSON_SENT,
      },
      {
        keyId: probeKeyId,
        period: "day",
        bucketStart: today,
        receivedBytes: PROBE_RECEIVED,
        sentBytes: PROBE_SENT,
      },
    ]);
  });

  afterAll(async () => {
    if (!database) return;
    // FK RESTRICT order: keys, then nodes, then users. peer_current and
    // traffic_rollups cascade from vpn_keys.
    if (createdNodeIds.length > 0) {
      await database.db
        .delete(vpnKeys)
        .where(inArray(vpnKeys.nodeId, createdNodeIds));
      await database.db.delete(nodes).where(inArray(nodes.id, createdNodeIds));
    }
    if (createdUserIds.length > 0) {
      await database.db
        .delete(vpnKeys)
        .where(inArray(vpnKeys.ownerId, createdUserIds));
      await database.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await database.client.end();
  });

  const subject = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  /**
   * Runs `read` with the service account flagged, then again with the flag
   * cleared, and restores it. A difference between the two proves the flag
   * alone is what keeps the account out -- other describes in this file leave
   * rows behind, so absolute counts are not meaningful here.
   */
  const withAndWithoutFlag = async <T>(
    read: () => Promise<T>,
  ): Promise<{ flagged: T; unflagged: T }> => {
    if (!database) throw new Error("No database");
    const flagged = await read();
    await database.db
      .update(users)
      .set({ serviceAccount: false })
      .where(eq(users.id, serviceId));
    try {
      return { flagged, unflagged: await read() };
    } finally {
      await database.db
        .update(users)
        .set({ serviceAccount: true })
        .where(eq(users.id, serviceId));
    }
  };

  runDatabaseTest("leaves the service account out of the admin users list", async () => {
    if (!database) return;
    const rows = (await subject().adminList(person, "users")) as Array<{ id: string }>;
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(person.id);
    expect(ids).not.toContain(serviceId);
  });

  runDatabaseTest("leaves its keys out of the admin keys list", async () => {
    if (!database) return;
    const rows = (await subject().adminList(person, "keys")) as Array<{ id: string }>;
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(personKeyId);
    expect(ids).not.toContain(probeKeyId);
  });

  runDatabaseTest("leaves it out of every overview count", async () => {
    if (!database) return;
    type Overview = {
      totalUsers: number;
      activeUsers: number;
      totalKeys: number;
      activeKeys: number;
      onlineDevices: number;
      totalReceivedBytes: string;
      totalSentBytes: string;
      keysByProtocol: Record<string, number>;
      keysByProfile: Record<string, number>;
    };
    const { flagged, unflagged } = await withAndWithoutFlag(
      async () => (await subject().getAdminOverview()) as Overview,
    );
    expect(unflagged.totalUsers).toBe(flagged.totalUsers + 1);
    expect(unflagged.activeUsers).toBe(flagged.activeUsers + 1);
    expect(unflagged.totalKeys).toBe(flagged.totalKeys + 1);
    expect(unflagged.activeKeys).toBe(flagged.activeKeys + 1);
    expect(unflagged.keysByProtocol.awg3).toBe(
      (flagged.keysByProtocol.awg3 ?? 0) + 1,
    );
    expect(unflagged.keysByProfile.full_tunnel).toBe(
      (flagged.keysByProfile.full_tunnel ?? 0) + 1,
    );
    expect(unflagged.onlineDevices).toBe(flagged.onlineDevices + 1);
    expect(BigInt(unflagged.totalReceivedBytes)).toBe(
      BigInt(flagged.totalReceivedBytes) + PROBE_RECEIVED,
    );
    expect(BigInt(unflagged.totalSentBytes)).toBe(
      BigInt(flagged.totalSentBytes) + PROBE_SENT,
    );
  });

  runDatabaseTest("leaves its traffic out of the admin traffic series", async () => {
    if (!database) return;
    const today = new Date().toISOString().slice(0, 10);
    const todayOf = (
      rows: Array<{ date: string; receivedBytes: string; sentBytes: string }>,
    ) => rows.find((row) => row.date === today);
    const { flagged, unflagged } = await withAndWithoutFlag(async () =>
      todayOf(await subject().trafficSeries({ days: 1 })),
    );
    expect(BigInt(unflagged?.receivedBytes ?? "0")).toBe(
      BigInt(flagged?.receivedBytes ?? "0") + PROBE_RECEIVED,
    );
    expect(BigInt(unflagged?.sentBytes ?? "0")).toBe(
      BigInt(flagged?.sentBytes ?? "0") + PROBE_SENT,
    );
  });

  runDatabaseTest("leaves its traffic out of the node traffic periods", async () => {
    if (!database) return;
    const rows = await subject().nodeTrafficPeriods({});
    const row = rows.find((entry) => entry.nodeId === nodeId);
    const personOnly = {
      receivedBytes: PERSON_RECEIVED.toString(),
      sentBytes: PERSON_SENT.toString(),
    };
    expect(row?.today).toEqual(personOnly);
    expect(row?.month).toEqual(personOnly);
  });

  runDatabaseTest(
    "ignores its handshake in the endpoint status but counts its peer slot",
    async () => {
      if (!database) return;
      const rows = (await subject().adminList(person, "nodes")) as Array<{
        id: string;
        endpoint: { status: string };
        peerCount: number;
        probeKeyCount: number;
        traffic: { today: { receivedBytes: string } };
      }>;
      const node = rows.find((row) => row.id === nodeId);
      // Only the person's ten-minute-old handshake counts.
      expect(node?.endpoint.status).toBe("stale");
      expect(node?.peerCount).toBe(2);
      expect(node?.probeKeyCount).toBe(1);
      expect(node?.traffic.today.receivedBytes).toBe(PERSON_RECEIVED.toString());
    },
  );

  runDatabaseTest("refuses every admin user action on the service account", async () => {
    if (!database) return;
    const actions = [
      "offboard",
      "set-limit",
      "set-policy",
      "set-custom-routes",
      "reset-notices",
      "reinstate",
      "delete",
      "set-role",
      "create-key",
      "purge",
    ];
    for (const action of actions) {
      const failure = await failureOf(
        subject().adminAction(person, "users", serviceId, action, {}),
      );
      expect({ action, statusCode: failure?.statusCode, code: failure?.code }).toEqual({
        action,
        statusCode: 409,
        code: "SERVICE_ACCOUNT",
      });
    }
    const [row] = await database.db
      .select({ status: users.status, role: users.role })
      .from(users)
      .where(eq(users.id, serviceId));
    expect(row).toEqual({ status: "active", role: "user" });
    const [keys] = await database.db
      .select({ value: count() })
      .from(vpnKeys)
      .where(eq(vpnKeys.ownerId, serviceId));
    expect(keys?.value).toBe(1);
  });

  runDatabaseTest("refuses every admin key action on a service-account key", async () => {
    if (!database) return;
    for (const action of ["disable", "enable", "revoke", "purge", "set-internal-name"]) {
      const failure = await failureOf(
        subject().adminAction(person, "keys", probeKeyId, action, { internalName: "x" }),
      );
      expect({ action, statusCode: failure?.statusCode, code: failure?.code }).toEqual({
        action,
        statusCode: 409,
        code: "SERVICE_ACCOUNT",
      });
    }
    const [row] = await database.db
      .select({ state: vpnKeys.state })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, probeKeyId));
    expect(row?.state).toBe("active");
  });

  runDatabaseTest("deletes a node holding a probe key like any other node", async () => {
    if (!database) return;
    const nodeB = await seedNode("node-b");
    await seedKey(person.id, nodeB);
    await seedKey(serviceId, nodeB);

    const refused = await failureOf(subject().deleteNode(person, nodeB));
    expect(refused?.code).toBe("NODE_HAS_KEYS");

    const result = (await subject().deleteNode(person, nodeB, {
      deleteKeys: true,
    })) as { deleted: boolean; deletedKeys: number };
    expect(result).toMatchObject({ deleted: true, deletedKeys: 2 });
    const [left] = await database.db
      .select({ value: count() })
      .from(nodes)
      .where(eq(nodes.id, nodeB));
    expect(left?.value).toBe(0);
  });

  runDatabaseTest("never hands out a service-account key's config", async () => {
    if (!database) return;
    const config = encryptSecret("vpn://secret", keyring, 1);
    await database.db
      .update(vpnKeys)
      .set({
        configCiphertext: config.ciphertext,
        configNonce: config.nonce,
        configAuthTag: config.authTag,
        configKeyVersion: config.keyVersion,
      })
      .where(eq(vpnKeys.id, probeKeyId));
    await expect(subject().findKeyConfig(probeKeyId)).resolves.toBeNull();
  });

  runDatabaseTest("refuses the reserved address to people and to sign-in", async () => {
    if (!database) return;
    const created = await failureOf(
      subject().createUser(person, { email: SERVICE_EMAIL, role: "user" } as never),
    );
    expect(created?.code).toBe("SERVICE_ACCOUNT");
    const login = await failureOf(
      subject().resolveIdentity({
        email: SERVICE_EMAIL,
        provider: "google",
        subject: "probe-subject",
      }),
    );
    expect(login?.code).toBe("USER_DISABLED");
  });

  runDatabaseTest("deleting the probe revokes every service-account key", async () => {
    if (!database) return;
    await database.db.delete(reachabilityProbe);
    await subject().upsertReachabilityProbe(person, {
      label: "Testland",
      apiBaseUrl: "http://probe.test:4002",
      apiKey: "k".repeat(32),
      controlUrl: "https://example.com/",
    });
    await subject().deleteReachabilityProbe(person);
    const [probeKey] = await database.db
      .select({ state: vpnKeys.state })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, probeKeyId));
    expect(probeKey?.state).toBe("revoking");
    const [personKey] = await database.db
      .select({ state: vpnKeys.state })
      .from(vpnKeys)
      .where(eq(vpnKeys.id, personKeyId));
    expect(personKey?.state).toBe("active");
    const jobs = await database.db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.type, "vpn-key.revoke"));
    expect(jobs.some((job) => (job.payload as { keyId?: string }).keyId === probeKeyId)).toBe(true);
  });
});

describe("PostgresControlRepository AWG 3.1 config refresh", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const createdNodeIds: string[] = [];
  const createdUserIds: string[] = [];
  let nodeId: string;

  const seedNode = async (protocol: "awg2" | "awg3" = "awg3"): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret(randomBytes(32).toString("base64"), keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: `refresh-node-${randomBytes(4).toString("hex")}`,
        apiBaseUrl: "http://192.0.2.20:4001",
        protocol,
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    createdNodeIds.push(node.id);
    return node.id;
  };

  beforeAll(async () => {
    if (!database) return;
    await database.db.delete(portalPolicy);
    await database.db.insert(portalPolicy).values({});
    nodeId = await seedNode();
  });

  afterAll(async () => {
    if (!database) return;
    // FK RESTRICT order: keys, then nodes, then users.
    if (createdNodeIds.length > 0) {
      await database.db.delete(vpnKeys).where(inArray(vpnKeys.nodeId, createdNodeIds));
      await database.db.delete(nodes).where(inArray(nodes.id, createdNodeIds));
    }
    if (createdUserIds.length > 0) {
      await database.db.delete(vpnKeys).where(inArray(vpnKeys.ownerId, createdUserIds));
      await database.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await database.client.end();
  });

  const repository = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };
  const service = () => createDefaultControlApiService({ repository: repository(), keyring });

  const seedOwner = async (role: "user" | "admin" = "user"): Promise<Actor> => {
    if (!database) throw new Error("No database");
    const [user] = await database.db
      .insert(users)
      .values({ email: `refresh-${randomBytes(6).toString("hex")}@example.com`, role })
      .returning();
    if (!user) throw new Error("Failed to seed owner");
    createdUserIds.push(user.id);
    return { id: user.id, email: user.email, displayName: null, role, status: "active" };
  };

  const seedKey = async (
    ownerId: string,
    overrides: {
      link?: string;
      state?: "active" | "provisioning" | "revoking";
      onNode?: string;
      routeProfile?: "full_tunnel" | "ru_blacklist";
    } = {},
  ): Promise<string> => {
    if (!database) throw new Error("No database");
    const config = encryptSecret(overrides.link ?? awg31Link(), keyring, 1);
    const suffix = randomBytes(6).toString("hex");
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId,
        nodeId: overrides.onNode ?? nodeId,
        publicKey: `pk-${suffix}`,
        nodeLabel: `ap_refresh_${suffix}`,
        protocol: "awg3",
        state: overrides.state ?? "active",
        routeProfile: overrides.routeProfile ?? "full_tunnel",
        configCiphertext: config.ciphertext,
        configNonce: config.nonce,
        configAuthTag: config.authTag,
        configKeyVersion: config.keyVersion,
      })
      .returning({ id: vpnKeys.id });
    if (!key) throw new Error("Failed to seed key");
    return key.id;
  };

  const row = async (keyId: string) => {
    if (!database) throw new Error("No database");
    const [key] = await database.db.select().from(vpnKeys).where(eq(vpnKeys.id, keyId));
    if (!key) throw new Error("Key is gone");
    return key;
  };
  const refreshAudits = async (keyId: string) => {
    if (!database) throw new Error("No database");
    return database.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.targetId, keyId),
          eq(auditEvents.action, "vpn_key.config_profile_refreshed"),
        ),
      );
  };
  const jobsFor = async (keyId: string) => {
    if (!database) throw new Error("No database");
    return database.db
      .select({ id: jobOutbox.id })
      .from(jobOutbox)
      .where(sql`${jobOutbox.payload} ->> 'keyId' = ${keyId}`);
  };
  const tokenOf = async (actor: Actor, keyId: string): Promise<string> => {
    const status = await service().getConfigRefresh(actor, keyId);
    if (!status.eligible) throw new Error("Not eligible");
    return status.refreshToken;
  };

  runDatabaseTest("gives a new awg3 key its own profile once, and an awg2 key none", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const awg3 = await repository().createProvisioningKey(owner, {
      nodeId,
      protocol: "awg3",
      deviceType: "other",
      deviceLabel: "refresh-new",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    });
    const saved = (await row(awg3.id)).awgClientProfile;
    expect(awgClientProfileV1Schema.parse(saved)).toMatchObject({ version: 1, revision: 1 });

    const awg2Node = await seedNode("awg2");
    await database.db
      .update(users)
      .set({ policyOverride: { allowedProtocols: ["awg3", "awg2"] } })
      .where(eq(users.id, owner.id));
    const awg2 = await repository().createProvisioningKey(owner, {
      nodeId: awg2Node,
      protocol: "awg2",
      deviceType: "other",
      deviceLabel: "refresh-old",
      routeProfile: "full_tunnel",
      nameDisplay: defaultKeyNameDisplay,
    });
    expect((await row(awg2.id)).awgClientProfile).toBeNull();
  });

  runDatabaseTest("exports stable node profiles with address overrides and nullable inheritance", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const actor = await seedOwner("admin");
    const profileNode = await seedNode();
    const keyId = await seedKey(owner.id, { onNode: profileNode });
    const [primary, secondary] = await database.db.insert(nodeVpnEndpoints).values([
      { nodeId: profileNode, ordinal: 1, address: "203.0.113.70", name: "Primary" },
      { nodeId: profileNode, ordinal: 2, address: "203.0.113.71", name: "Secondary" },
    ]).returning();
    if (!primary || !secondary) throw new Error("Address fixture was not created");
    const preset = awgGeneratorPresets().find((item) => item.id === "dns_response");
    if (!preset) throw new Error("DNS response preset missing");
    // One fixed set for every key, so a refresh has nothing to change.
    preset.settings.randomizeKeys = false;
    const written = await repository().updateNode(actor, profileNode, { awgGenerator: preset.settings });
    expect(written).toMatchObject({ awgGenerator: preset.settings });
    expect((await repository().findKeyConfig(keyId))?.awgGenerator).toEqual(preset.settings);
    const exported = await service().getKeyConfig(owner, keyId, "vpn", false);
    const firstExportAt = (await row(keyId)).configUpdatedAt;
    expect(firstExportAt).toBeInstanceOf(Date);
    const repeated = await service().getKeyConfig(owner, keyId, "vpn", false);
    expect(repeated.body).toEqual(exported.body);
    expect((await row(keyId)).configUpdatedAt).toEqual(firstExportAt);
    await expect(service().getConfigRefresh(owner, keyId)).resolves.toEqual({ eligible: false });
    const fixed = await row(keyId);
    await expect(service().refreshOwnConfig(
      owner, keyId, configRefreshToken(keyId, fixed.configNonce ?? "", 0, preset.settings),
    )).rejects.toMatchObject({ code: "CONFIG_REFRESH_UNAVAILABLE" });
    expect((await row(keyId)).configUpdatedAt).toEqual(firstExportAt);
    if (typeof exported.body !== "string") throw new Error("Expected a text artifact");
    const inherited = readCopies(exported.body, decodeVpnLink);
    expect(inherited.line("Jc")).toBe("4");
    expect(inherited.line("I2")).toBeNull();
    expect(inherited.line("MTU")).toBe("1280");
    const override = { ...preset.settings, mtu: 1300 };
    await repository().updateNode(actor, profileNode, {
      publicEndpoint: { action: "update", id: secondary.id, awgGenerator: override },
    });
    await database.db.update(vpnKeys).set({ endpointId: secondary.id }).where(eq(vpnKeys.id, keyId));
    expect((await repository().findKeyConfig(keyId))?.awgGenerator).toEqual(override);
    const custom = await service().getKeyConfig(owner, keyId, "vpn", false);
    if (typeof custom.body !== "string") throw new Error("Expected a text artifact");
    expect(readCopies(custom.body, decodeVpnLink).line("MTU")).toBe("1300");
    await repository().updateNode(actor, profileNode, {
      publicEndpoint: { action: "update", id: secondary.id, awgGenerator: null },
    });
    expect((await repository().findKeyConfig(keyId))?.awgGenerator).toEqual(preset.settings);
    await repository().updateNode(actor, profileNode, { awgGenerator: null });
    expect((await repository().findKeyConfig(keyId))?.awgGenerator).toBeNull();
  });

  const settingsOf = (id: AwgGeneratorPreset) => {
    const found = awgGeneratorPresets().find((item) => item.id === id);
    if (!found) throw new Error(`Preset ${id} missing`);
    return { ...found.settings, randomizeKeys: false };
  };
  const exportedLines = async (owner: Actor, keyId: string) => {
    const exported = await service().getKeyConfig(owner, keyId, "vpn", false);
    if (typeof exported.body !== "string") throw new Error("Expected a text artifact");
    return readCopies(exported.body, decodeVpnLink).line;
  };
  const STUN_PACKET = /^<b 0x0001[0-9a-f]{4}2112a442>/;
  const DNS_RESPONSE_PACKET = /^<r 2><b 0x8580/;

  runDatabaseTest("exports the key's own MTU over the address profile", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("dns_response"), awgMtu: 1400 })
      .where(eq(nodes.id, node));
    await database.db.insert(nodeVpnEndpoints).values({ nodeId: node, ordinal: 1, address: "203.0.113.72", name: "Primary" });
    const keyId = await seedKey(owner.id, { onNode: node });
    expect((await exportedLines(owner, keyId))("MTU")).toBe("1400");

    await database.db.update(vpnKeys).set({ awgMtu: 1360 }).where(eq(vpnKeys.id, keyId));
    const line = await exportedLines(owner, keyId);
    expect(line("MTU")).toBe("1360");
    expect(line("Jc")).toBe("4");
    expect(line("I1")).toMatch(DNS_RESPONSE_PACKET);
  });

  runDatabaseTest("exports the user's profile on every node, over an iOS rule", async () => {
    if (!database) return;
    const owner = await seedOwner();
    await database.db.update(users).set({ awgGenerator: settingsOf("stun") }).where(eq(users.id, owner.id));
    const ruled = await seedNode();
    const bare = await seedNode();
    await database.db.insert(nodeVpnEndpoints).values([
      {
        nodeId: ruled, ordinal: 1, address: "203.0.113.73", name: "Ruled",
        awgDeviceRules: { ios: { awgGenerator: settingsOf("dns_response"), awgMtu: 1340 } },
      },
      { nodeId: bare, ordinal: 1, address: "203.0.113.74", name: "Bare" },
    ]);
    for (const node of [ruled, bare]) {
      const keyId = await seedKey(owner.id, { onNode: node });
      await database.db.update(vpnKeys).set({ deviceType: "ios" }).where(eq(vpnKeys.id, keyId));
      const line = await exportedLines(owner, keyId);
      expect(line("I1")).toMatch(STUN_PACKET);
      // The user sets no MTU, so the iOS rule's MTU still applies on its address.
      expect(line("MTU")).toBe(node === ruled ? "1340" : "1280");
    }
  });

  runDatabaseTest("exports the address's iOS rule only to iOS keys", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const node = await seedNode();
    await database.db.insert(nodeVpnEndpoints).values({
      nodeId: node, ordinal: 1, address: "203.0.113.75", name: "Ruled",
      awgDeviceRules: { ios: { awgGenerator: settingsOf("dns_response"), awgMtu: 1340 } },
    });
    const ios = await seedKey(owner.id, { onNode: node });
    const android = await seedKey(owner.id, { onNode: node });
    await database.db.update(vpnKeys).set({ deviceType: "ios" }).where(eq(vpnKeys.id, ios));
    await database.db.update(vpnKeys).set({ deviceType: "android" }).where(eq(vpnKeys.id, android));

    const onIos = await exportedLines(owner, ios);
    expect([onIos("MTU"), onIos("Jc")]).toEqual(["1340", "4"]);
    expect(onIos("I1")).toMatch(DNS_RESPONSE_PACKET);
    const onAndroid = await exportedLines(owner, android);
    expect(onAndroid("MTU")).toBe("1280");
    expect(onAndroid("I1") ?? "").not.toMatch(DNS_RESPONSE_PACKET);
  });

  runDatabaseTest("changes the refresh token when the effective MTU changes", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const before = await tokenOf(owner, keyId);
    await database.db.update(users).set({ awgMtu: 1400 }).where(eq(users.id, owner.id));
    const after = await tokenOf(owner, keyId);
    expect(after).not.toBe(before);
    await expect(service().refreshOwnConfig(owner, keyId, before))
      .rejects.toMatchObject({ code: "CONFIG_REFRESH_STALE" });
    await expect(service().refreshOwnConfig(owner, keyId, after)).resolves.toMatchObject({ revision: 1 });
  });

  runDatabaseTest("keeps exporting AWG 2.0 keys as issued with user settings present", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    await database.db.update(vpnKeys).set({ protocol: "awg2" }).where(eq(vpnKeys.id, keyId));
    const issued = await service().getKeyConfig(owner, keyId, "vpn", false);
    await database.db.update(users).set({ awgGenerator: settingsOf("stun"), awgMtu: 1400 })
      .where(eq(users.id, owner.id));
    expect((await service().getKeyConfig(owner, keyId, "vpn", false)).body).toEqual(issued.body);
  });

  const keyRequest = (node: string, extra: Record<string, unknown> = {}) => createKeyRequestSchema.parse({
    nodeId: node, protocol: "awg3", deviceType: "ios", deviceLabel: "settings", ...extra,
  });
  const userRow = async (id: string) => {
    if (!database) throw new Error("No database");
    const [user] = await database.db.select().from(users).where(eq(users.id, id));
    return user;
  };
  const auditsOf = async (action: string, targetId: string) => {
    if (!database) throw new Error("No database");
    return database.db.select({ metadata: auditEvents.metadata }).from(auditEvents)
      .where(and(eq(auditEvents.action, action), eq(auditEvents.targetId, targetId)));
  };
  const seedServiceAccount = async () => {
    if (!database) throw new Error("No database");
    const [user] = await database.db.insert(users)
      .values({ email: `probe-${randomBytes(6).toString("hex")}@service.invalid`, serviceAccount: true })
      .returning();
    if (!user) throw new Error("Failed to seed service account");
    createdUserIds.push(user.id);
    return user;
  };

  runDatabaseTest("sets and clears a user's settings", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    await repository().adminAction(admin, "users", owner.id, "set-config", {
      awgGenerator: settingsOf("stun"), awgMtu: 1360,
    });
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: settingsOf("stun"), awgMtu: 1360 });
    await repository().adminAction(admin, "users", owner.id, "set-config", { awgMtu: null });
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: settingsOf("stun"), awgMtu: null });
    const settingsAudits = (await auditsOf("admin.users.set-config", owner.id)).map(({ metadata }) => metadata);
    expect(settingsAudits).toHaveLength(2);
    // The audit list has no ordering contract; verify every exact event once.
    expect(settingsAudits).toEqual(expect.arrayContaining([
      { preset: "stun", awgMtu: 1360 },
      { preset: "stun", awgMtu: null },
    ]));
    const probe = await seedServiceAccount();
    await expect(repository().adminAction(admin, "users", probe.id, "set-config", { awgMtu: 1300 }))
      .rejects.toMatchObject({ code: "SERVICE_ACCOUNT" });
    await expect(repository().adminAction(admin, "users", owner.id, "set-config", { awgMtu: 1500 }))
      .rejects.toThrow();
  });

  runDatabaseTest("sets a key's settings and refuses it on AWG 2.0 and probe keys", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    await repository().adminAction(admin, "keys", keyId, "set-config", { awgGenerator: settingsOf("stun"), awgMtu: 1320 });
    expect(await row(keyId)).toMatchObject({ awgGenerator: settingsOf("stun"), awgMtu: 1320 });
    await repository().adminAction(admin, "keys", keyId, "set-config", { awgGenerator: null });
    expect(await row(keyId)).toMatchObject({ awgGenerator: null, awgMtu: 1320 });
    expect((await auditsOf("vpn_key.config_set", keyId)).map(({ metadata }) => metadata)).toEqual([
      { preset: "stun", awgMtu: 1320 },
      { preset: null, awgMtu: 1320 },
    ]);

    const legacy = await seedKey(owner.id);
    await database.db.update(vpnKeys).set({ protocol: "awg2" }).where(eq(vpnKeys.id, legacy));
    await expect(repository().adminAction(admin, "keys", legacy, "set-config", { awgMtu: 1300 }))
      .rejects.toMatchObject({ code: "AWG_GENERATOR_UNSUPPORTED" });
    const probeKey = await seedKey((await seedServiceAccount()).id);
    await expect(repository().adminAction(admin, "keys", probeKey, "set-config", { awgMtu: 1300 }))
      .rejects.toMatchObject({ code: "SERVICE_ACCOUNT" });
  });

  runDatabaseTest("issues a key with its own profile and MTU from the admin panel and the cabinet", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const forUser = await repository().adminAction(admin, "users", owner.id, "create-key",
      keyRequest(nodeId, { awgGenerator: settingsOf("stun"), awgMtu: 1340 })) as { id: string };
    expect(await row(forUser.id)).toMatchObject({ ownerId: owner.id, awgGenerator: settingsOf("stun"), awgMtu: 1340 });
    expect((await auditsOf("admin.users.create-key", owner.id)).at(-1)?.metadata)
      .toMatchObject({ keyId: forUser.id, preset: "stun", awgMtu: 1340 });

    const own = await service().requestKey(admin, keyRequest(nodeId, { awgMtu: 1300 }));
    expect(await row(own.id)).toMatchObject({ ownerId: admin.id, awgGenerator: null, awgMtu: 1300 });
    await expect(repository().adminAction(admin, "users", owner.id, "create-key",
      keyRequest(nodeId, { protocol: "awg2", endpointId: undefined, awgMtu: 1300 })))
      .rejects.toMatchObject({ code: "AWG_GENERATOR_UNSUPPORTED" });
  });

  runDatabaseTest("refuses the settings from a non-admin on key creation", async () => {
    const owner = await seedOwner();
    for (const extra of [{ awgMtu: 1300 }, { awgGenerator: settingsOf("stun") }]) {
      await expect(service().requestKey(owner, keyRequest(nodeId, extra)))
        .rejects.toMatchObject({ statusCode: 403, code: "POLICY_DENIED" });
    }
  });

  runDatabaseTest("lists each key's effective settings and where they come from", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("dns_response"), awgMtu: 1400 })
      .where(eq(nodes.id, node));
    await database.db.insert(nodeVpnEndpoints).values({
      nodeId: node, ordinal: 1, address: "203.0.113.76", name: "Primary",
      awgDeviceRules: { ios: { awgGenerator: null, awgMtu: 1340 } },
    });
    const plain = await seedKey(owner.id, { onNode: node });
    const ios = await seedKey(owner.id, { onNode: node });
    const own = await seedKey(owner.id, { onNode: node });
    await database.db.update(vpnKeys).set({ deviceType: "ios" }).where(eq(vpnKeys.id, ios));
    await database.db.update(vpnKeys).set({ awgGenerator: settingsOf("stun") }).where(eq(vpnKeys.id, own));
    const listed = await repository().adminList(admin, "keys") as Array<{ id: string; config: unknown }>;
    const configOf = (id: string) => listed.find((entry) => entry.id === id)?.config;
    expect(configOf(plain)).toMatchObject({
      awgGenerator: settingsOf("dns_response"), profileFrom: "node", mtu: 1400, mtuFrom: "node", probeChecked: true,
    });
    expect(configOf(ios)).toMatchObject({ profileFrom: "node", mtu: 1340, mtuFrom: "device", probeChecked: false });
    expect(configOf(own)).toMatchObject({ profileFrom: "key", mtu: 1400, mtuFrom: "node", probeChecked: false });
    // What the key would get without its own settings, for the admin's editor.
    expect(configOf(own)).toMatchObject({
      inherited: { awgGenerator: settingsOf("dns_response"), profileFrom: "node", mtu: 1400, mtuFrom: "node" },
    });
  });

  const setDeviceType = async (keyId: string, deviceType: "ios" | "android" | "unspecified") => {
    if (!database) throw new Error("No database");
    await database.db.update(vpnKeys).set({ deviceType }).where(eq(vpnKeys.id, keyId));
  };

  runDatabaseTest("exports a key with the owner's device rule for its type", async () => {
    if (!database) return;
    const owner = await seedOwner();
    await database.db.update(users).set({
      awgGenerator: settingsOf("dns_response"),
      awgDeviceRules: { ios: { awgGenerator: settingsOf("stun"), awgMtu: 1340 } },
    }).where(eq(users.id, owner.id));
    const node = await seedNode();
    await database.db.insert(nodeVpnEndpoints).values({
      nodeId: node, ordinal: 1, address: "203.0.113.77", name: "Ruled",
      awgDeviceRules: { ios: { awgGenerator: settingsOf("dns_response"), awgMtu: 1360 } },
    });
    const ios = await seedKey(owner.id, { onNode: node });
    const android = await seedKey(owner.id, { onNode: node });
    await setDeviceType(ios, "ios");
    await setDeviceType(android, "android");

    const onIos = await exportedLines(owner, ios);
    expect(onIos("I1")).toMatch(STUN_PACKET);
    expect(onIos("MTU")).toBe("1340");
    expect(await repository().findKeyConfig(ios)).toMatchObject({
      deviceType: "ios",
      awgGenerator: settingsOf("stun"),
      awgMtu: 1340,
      awgSettingsFrom: { profileFrom: "userDevice", mtuFrom: "userDevice" },
    });
    const onAndroid = await exportedLines(owner, android);
    expect(onAndroid("I1")).toMatch(DNS_RESPONSE_PACKET);
    expect(onAndroid("MTU")).toBe("1280");

    // The refresh path resolves the same rule, so its token matches the status.
    const refreshing = await seedOwner();
    await database.db.update(users).set({ awgDeviceRules: { ios: { awgGenerator: null, awgMtu: 1340 } } })
      .where(eq(users.id, refreshing.id));
    const keyId = await seedKey(refreshing.id);
    await setDeviceType(keyId, "ios");
    const token = await tokenOf(refreshing, keyId);
    await expect(service().refreshOwnConfig(refreshing, keyId, token)).resolves.toMatchObject({ revision: 1 });
  });

  runDatabaseTest("the admin key list reports userDevice and not probe-checked", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    await database.db.update(users).set({ awgDeviceRules: { ios: { awgGenerator: null, awgMtu: 1340 } } })
      .where(eq(users.id, owner.id));
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("dns_response"), awgMtu: 1400 })
      .where(eq(nodes.id, node));
    await database.db.insert(nodeVpnEndpoints).values({ nodeId: node, ordinal: 1, address: "203.0.113.78", name: "Primary" });
    const ios = await seedKey(owner.id, { onNode: node });
    const android = await seedKey(owner.id, { onNode: node });
    const own = await seedKey(owner.id, { onNode: node });
    await setDeviceType(ios, "ios");
    await setDeviceType(android, "android");
    await setDeviceType(own, "ios");
    await database.db.update(vpnKeys).set({ awgGenerator: settingsOf("stun"), awgMtu: 1300 }).where(eq(vpnKeys.id, own));
    const listed = await repository().adminList(admin, "keys") as Array<{ id: string; config: unknown }>;
    const configOf = (id: string) => listed.find((entry) => entry.id === id)?.config;
    expect(configOf(ios)).toMatchObject({ profileFrom: "node", mtu: 1340, mtuFrom: "userDevice", probeChecked: false });
    expect(configOf(android)).toMatchObject({ profileFrom: "node", mtu: 1400, mtuFrom: "node", probeChecked: true });
    expect(configOf(own)).toMatchObject({
      profileFrom: "key", mtu: 1300, mtuFrom: "key",
      inherited: { profileFrom: "node", mtu: 1340, mtuFrom: "userDevice" },
    });
  });

  runDatabaseTest("set-config stores and clears a user's device rules", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const rules = {
      ios: { awgGenerator: settingsOf("stun"), awgMtu: 1340 },
      android: { awgGenerator: null, awgMtu: 1300 },
    };
    await repository().adminAction(admin, "users", owner.id, "set-config", {
      awgGenerator: settingsOf("dns_response"), awgDeviceRules: rules,
    });
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: settingsOf("dns_response"), awgDeviceRules: rules });
    const listed = await repository().adminList(admin, "users") as Array<{ id: string; awgDeviceRules: unknown }>;
    expect(listed.find((user) => user.id === owner.id)).toMatchObject({
      awgGenerator: settingsOf("dns_response"), awgMtu: null, awgDeviceRules: rules,
    });

    // An object replaces the whole map.
    await repository().adminAction(admin, "users", owner.id, "set-config", {
      awgDeviceRules: { android: { awgMtu: 1320 } },
    });
    expect((await userRow(owner.id))?.awgDeviceRules).toEqual({ android: { awgGenerator: null, awgMtu: 1320 } });
    await repository().adminAction(admin, "users", owner.id, "set-config", { awgDeviceRules: null });
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: settingsOf("dns_response"), awgDeviceRules: null });
    await repository().adminAction(admin, "users", owner.id, "set-config", { awgMtu: 1360 });
    const settingsAudits = (await auditsOf("admin.users.set-config", owner.id)).map(({ metadata }) => metadata);
    expect(settingsAudits).toHaveLength(4);
    expect(settingsAudits).toEqual(expect.arrayContaining([
      { preset: "dns_response", awgMtu: null, deviceRules: ["android", "ios"] },
      { preset: "dns_response", awgMtu: null, deviceRules: ["android"] },
      { preset: "dns_response", awgMtu: null, deviceRules: [] },
      { preset: "dns_response", awgMtu: 1360 },
    ]));

    await expect(repository().adminAction(admin, "users", owner.id, "set-config", {
      awgDeviceRules: { unspecified: { awgMtu: 1300 } },
    })).rejects.toMatchObject({ name: "ZodError" });
    const keyId = await seedKey(owner.id);
    await expect(repository().adminAction(admin, "keys", keyId, "set-config", {
      awgDeviceRules: { ios: { awgMtu: 1300 } },
    })).rejects.toMatchObject({ name: "ZodError" });
  });

  const pin = (admin: Actor, keyId: string, target: "user" | "device") =>
    repository().adminAction(admin, "keys", keyId, "pin-config", { target });

  runDatabaseTest("pin waits for the owner before locking the key", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    let releaseOwner!: () => void;
    let ownerLocked!: () => void;
    const release = new Promise<void>((resolve) => { releaseOwner = resolve; });
    const acquired = new Promise<void>((resolve) => { ownerLocked = resolve; });
    const holder = database.db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, owner.id)).for("update");
      ownerLocked();
      await release;
    });
    await acquired;
    const pending = pin(admin, keyId, "user");
    // Observe the actual lock wait rather than relying on scheduler timing.
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
        const waiting = await database.db.execute(sql`
          select pid from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and lower(query) like '%for%update%' and lower(query) like '%users%'
        `);
        blocked = waiting.length > 0;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      // Offboarding can now lock/revoke keys without a key -> owner cycle.
      await database.db.transaction(async (tx) => {
        await tx.execute(sql`select id from vpn_keys where id = ${keyId} for update nowait`);
      });
    } finally {
      releaseOwner();
      await holder;
      await pending;
    }
  });

  runDatabaseTest.each(["pin-config", "set-config", "disable", "enable", "revoke"])(
    "rejects a malformed key id before %s reaches PostgreSQL", async (action) => {
      const admin = await seedOwner("admin");
      const payload = action === "pin-config" ? { target: "user" } : { awgMtu: 1320 };
      await expect(repository().adminAction(admin, "keys", "not-a-uuid", action, payload))
        .rejects.toMatchObject({ statusCode: 400, code: "BAD_REQUEST" });
    },
  );

  runDatabaseTest.each(["pin-config", "offboard", "set-role"])(
    "%s does not conflict with audit foreign-key locks on administrators", async (action) => {
      if (!database) return;
      const admin = await seedOwner("admin");
      const owner = await seedOwner("admin");
      const keyId = await seedKey(owner.id);
      let releaseLocks!: () => void;
      let locksReady!: () => void;
      const gate = new Promise<void>((resolve) => { releaseLocks = resolve; });
      const ready = new Promise<void>((resolve) => { locksReady = resolve; });
      const holder = database.db.transaction(async (tx) => {
        await tx.select({ id: users.id }).from(users).where(inArray(users.id, [admin.id, owner.id])).for("key share");
        locksReady();
        await gate;
      });
      await ready;
      let settled = false;
      const pending = (action === "pin-config"
        ? pin(admin, keyId, "user")
        : repository().adminAction(admin, "users", owner.id, action, { role: "user" }))
        .finally(() => { settled = true; });
      try {
        let blocked = false;
        for (let attempt = 0; attempt < 250 && !settled && !blocked; attempt += 1) {
          const waiting = await database.db.execute(sql`
            select pid from pg_stat_activity where datname = current_database()
              and wait_event_type = 'Lock' and lower(query) like '%users%'
          `);
          blocked = waiting.length > 0;
          if (!blocked && !settled) await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(blocked, "Non-key edits must coexist with the audit FK's KEY SHARE locks").toBe(false);
        expect(settled).toBe(true);
      } finally {
        releaseLocks();
        await holder;
        await pending;
      }
    },
  );

  runDatabaseTest("samples the service key and address settings from one database snapshot", async () => {
    if (!database) return;
    const node = await seedNode();
    await database.db.update(nodes).set({ awgMtu: 1280 }).where(eq(nodes.id, node));
    const [address] = await database.db.insert(nodeVpnEndpoints).values({
      nodeId: node, ordinal: 1, address: "203.0.113.81", name: "Primary", awgMtu: 1300,
    }).returning();
    if (!address) throw new Error("Address fixture missing");
    const keyId = await seedKey((await seedServiceAccount()).id, { onNode: node });
    let allowUpdate!: () => void;
    let nodeLocked!: () => void;
    const gate = new Promise<void>((resolve) => { allowUpdate = resolve; });
    const ready = new Promise<void>((resolve) => { nodeLocked = resolve; });
    const writer = database.db.transaction(async (tx) => {
      await tx.execute(sql`lock table nodes in access exclusive mode`);
      nodeLocked();
      await gate;
      await tx.update(nodes).set({ awgMtu: 1400 }).where(eq(nodes.id, node));
      await tx.update(nodeVpnEndpoints).set({ awgMtu: null }).where(eq(nodeVpnEndpoints.id, address.id));
      await tx.update(vpnKeys).set({ state: "revoked" }).where(eq(vpnKeys.id, keyId));
    });
    await ready;
    const pending = repository().findServiceKeyConfig(node, address.id);
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 250 && !blocked; attempt += 1) {
        const waiting = await database.db.execute(sql`
          select pid from pg_stat_activity where datname = current_database()
            and wait_event_type = 'Lock' and lower(query) like '%"nodes"%'
        `);
        blocked = waiting.length > 0;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked, "The sample read must reach the locked node table").toBe(true);
    } finally {
      allowUpdate();
      await writer;
    }
    const sample = await pending;
    expect(sample?.keyId).toBe(keyId);
    expect(sample?.settings.mtu).toBe(1300);
    expect(await repository().findServiceKeyConfig(node, address.id)).toBeNull();
  });

  runDatabaseTest("pins a key's effective profile and MTU to the owner", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const androidRule = { android: { awgGenerator: null, awgMtu: 1300 } };
    await database.db.update(users).set({ awgMtu: 1320, awgDeviceRules: androidRule }).where(eq(users.id, owner.id));
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("dns_response"), awgMtu: 1400 })
      .where(eq(nodes.id, node));
    await database.db.insert(nodeVpnEndpoints).values({ nodeId: node, ordinal: 1, address: "203.0.113.79", name: "Primary" });
    const keyId = await seedKey(owner.id, { onNode: node });
    // The key's own MTU is copied too: the owner's keys get what this key gets.
    await database.db.update(vpnKeys).set({ awgMtu: 1360 }).where(eq(vpnKeys.id, keyId));

    await expect(pin(admin, keyId, "user")).resolves.toMatchObject({
      keyId, ownerId: owner.id, target: "user", awgGenerator: settingsOf("dns_response"), awgMtu: 1360, changed: true,
    });
    expect(await userRow(owner.id)).toMatchObject({
      awgGenerator: settingsOf("dns_response"), awgMtu: 1360, awgDeviceRules: androidRule,
    });
    expect(await row(keyId)).toMatchObject({ awgGenerator: null, awgMtu: 1360 });
    expect((await auditsOf("admin.keys.pin-config", keyId)).map(({ metadata }) => metadata)).toEqual([
      { target: "user", ownerId: owner.id, preset: "dns_response", awgMtu: 1360 },
    ]);

    // A later node edit no longer reaches the owner's other keys.
    await database.db.update(nodes).set({ awgGenerator: settingsOf("stun"), awgMtu: 1420 }).where(eq(nodes.id, node));
    const other = await seedKey(owner.id, { onNode: node });
    const line = await exportedLines(owner, other);
    expect(line("I1")).toMatch(DNS_RESPONSE_PACKET);
    expect(line("MTU")).toBe("1360");
  });

  runDatabaseTest("pins to the owner's rule for the key's type and keeps other types", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    await database.db.update(users).set({ awgDeviceRules: { android: { awgGenerator: null, awgMtu: 1300 } } })
      .where(eq(users.id, owner.id));
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("stun"), awgMtu: 1400 }).where(eq(nodes.id, node));
    const keyId = await seedKey(owner.id, { onNode: node });
    await setDeviceType(keyId, "ios");

    await expect(pin(admin, keyId, "device")).resolves.toMatchObject({
      target: "device", deviceType: "ios", awgGenerator: settingsOf("stun"), awgMtu: 1400, changed: true,
    });
    expect(await userRow(owner.id)).toMatchObject({
      awgGenerator: null,
      awgMtu: null,
      awgDeviceRules: {
        android: { awgGenerator: null, awgMtu: 1300 },
        ios: { awgGenerator: settingsOf("stun"), awgMtu: 1400 },
      },
    });
    const before = (await userRow(owner.id))?.updatedAt;
    // The rule already holds these values: nothing is written again.
    await expect(pin(admin, keyId, "device")).resolves.toMatchObject({ changed: false });
    expect((await userRow(owner.id))?.updatedAt).toEqual(before);
    expect((await auditsOf("admin.keys.pin-config", keyId)).map(({ metadata }) => metadata)).toEqual([
      { target: "device", ownerId: owner.id, deviceType: "ios", preset: "stun", awgMtu: 1400 },
    ]);
  });

  runDatabaseTest("pins the issued preset and the default MTU as concrete values", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const bare = await seedNode();
    const keyId = await seedKey(owner.id, { onNode: bare });
    const issued = awgGeneratorPresets().find((item) => item.id === "issued")?.settings;
    if (!issued) throw new Error("Issued preset missing");
    await pin(admin, keyId, "user");
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: issued, awgMtu: 1280 });

    // An MTU that only the profile carries pins as that number.
    const second = await seedOwner();
    const profiled = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: { ...settingsOf("stun"), mtu: 1320 } })
      .where(eq(nodes.id, profiled));
    const ios = await seedKey(second.id, { onNode: profiled });
    await setDeviceType(ios, "ios");
    await pin(admin, ios, "device");
    expect((await userRow(second.id))?.awgDeviceRules).toEqual({
      ios: { awgGenerator: { ...settingsOf("stun"), mtu: 1320 }, awgMtu: 1320 },
    });
  });

  runDatabaseTest("refuses a pin for an unspecified device type and for a 2.0 key", async () => {
    if (!database) return;
    const admin = await seedOwner("admin");
    const owner = await seedOwner();
    const unspecified = await seedKey(owner.id);
    await setDeviceType(unspecified, "unspecified");
    await expect(pin(admin, unspecified, "device"))
      .rejects.toMatchObject({ statusCode: 409, code: "PIN_UNAVAILABLE" });
    const legacy = await seedKey(owner.id);
    await database.db.update(vpnKeys).set({ protocol: "awg2" }).where(eq(vpnKeys.id, legacy));
    for (const target of ["user", "device"] as const) {
      await expect(pin(admin, legacy, target)).rejects.toMatchObject({ statusCode: 409, code: "PIN_UNAVAILABLE" });
    }
    const probeKey = await seedKey((await seedServiceAccount()).id);
    await setDeviceType(probeKey, "ios");
    await expect(pin(admin, probeKey, "user")).rejects.toMatchObject({ statusCode: 409, code: "PIN_UNAVAILABLE" });
    await expect(pin(admin, randomUUID(), "user")).rejects.toMatchObject({ statusCode: 404, code: "KEY_NOT_FOUND" });
    await expect(repository().adminAction(admin, "keys", unspecified, "pin-config", { target: "node" }))
      .rejects.toMatchObject({ name: "ZodError" });
    expect(await userRow(owner.id)).toMatchObject({ awgGenerator: null, awgMtu: null, awgDeviceRules: null });
    expect(await auditsOf("admin.keys.pin-config", unspecified)).toEqual([]);
  });

  runDatabaseTest("finds the node's service key with address settings", async () => {
    if (!database) return;
    const node = await seedNode();
    await database.db.update(nodes).set({ awgGenerator: settingsOf("dns_response"), awgMtu: 1400 })
      .where(eq(nodes.id, node));
    const [address] = await database.db.insert(nodeVpnEndpoints).values({
      nodeId: node, ordinal: 1, address: "203.0.113.80", name: "Primary", awgMtu: 1360,
      // Device rules are not applied: the probe measures the address and node levels.
      awgDeviceRules: { ios: { awgGenerator: settingsOf("stun"), awgMtu: 1340 } },
    }).returning();
    if (!address) throw new Error("Address fixture was not created");
    await expect(repository().findServiceKeyConfig(node, null)).resolves.toBeNull();

    const probe = await seedServiceAccount();
    await database.db.update(users).set({ awgGenerator: settingsOf("stun"), awgMtu: 1300 }).where(eq(users.id, probe.id));
    const older = await seedKey(probe.id, { onNode: node });
    const serviceKey = await seedKey(probe.id, { onNode: node });
    await database.db.update(vpnKeys).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(vpnKeys.id, older));
    await setDeviceType(serviceKey, "ios");
    await database.db.update(vpnKeys).set({ awgMtu: 1320 }).where(eq(vpnKeys.id, serviceKey));
    const revoked = await seedKey(probe.id, { onNode: node });
    await database.db.update(vpnKeys).set({ state: "revoked" }).where(eq(vpnKeys.id, revoked));
    // A person's key on the node is never the sample.
    await seedKey((await seedOwner()).id, { onNode: node });

    const forNode = await repository().findServiceKeyConfig(node, null);
    expect(forNode).toMatchObject({
      keyId: serviceKey,
      protocol: "awg3",
      settings: { awgGenerator: settingsOf("dns_response"), profileFrom: "node", mtu: 1400, mtuFrom: "node" },
    });
    expect(forNode?.encrypted).toMatchObject({ keyVersion: 1 });
    await expect(repository().findServiceKeyConfig(node, address.id)).resolves.toMatchObject({
      keyId: serviceKey,
      settings: { awgGenerator: settingsOf("dns_response"), profileFrom: "node", mtu: 1360, mtuFrom: "address" },
    });
    await expect(repository().findServiceKeyConfig(node, randomUUID())).resolves.toBeNull();
    await expect(repository().findServiceKeyConfig(await seedNode(), null)).resolves.toBeNull();
  });

  runDatabaseTest("leaves owner-facing key and me responses without the settings", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    await database.db.update(vpnKeys).set({ awgGenerator: settingsOf("stun"), awgMtu: 1300 }).where(eq(vpnKeys.id, keyId));
    await database.db.update(users).set({ awgGenerator: settingsOf("stun"), awgMtu: 1300 }).where(eq(users.id, owner.id));
    for (const response of [await service().listKeys(owner), await service().getMe(owner)]) {
      expect(JSON.stringify(response)).not.toMatch(/awgGenerator|awgMtu|awgDeviceRules|"stun"/);
    }
  });

  runDatabaseTest("records an explicit config refresh timestamp without changing creation time", async () => {
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const before = await row(keyId);
    expect(before.configUpdatedAt).toBeNull();
    await service().refreshOwnConfig(owner, keyId, await tokenOf(owner, keyId));
    const after = await row(keyId);
    expect(after.configUpdatedAt).toBeInstanceOf(Date);
    expect(after.createdAt).toEqual(before.createdAt);
  });

  runDatabaseTest("rejects a late export snapshot after refresh without overwriting newer metadata", async () => {
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const repo = repository();
    const old = await repo.findKeyConfig(keyId);
    if (!old) throw new Error("Key snapshot missing");
    await service().refreshOwnConfig(owner, keyId, await tokenOf(owner, keyId));
    const current = await repo.findKeyConfig(keyId);
    if (!current) throw new Error("Refreshed snapshot missing");
    await expect(repo.recordConfigExport(keyId, "vpn", "new-export", {
      key: current, globalRoutes: null, markRuleVersion: true,
    })).resolves.toBe(true);
    const recorded = await row(keyId);
    await expect(repo.recordConfigExport(keyId, "vpn", "old-export", {
      key: old, globalRoutes: null, markRuleVersion: true,
    })).resolves.toBe(false);
    const after = await row(keyId);
    expect(after.configExportHashes).toEqual(recorded.configExportHashes);
    expect(after.configUpdatedAt).toEqual(recorded.configUpdatedAt);
  });

  runDatabaseTest("serializes identical concurrent exports without changing their recorded timestamp", async () => {
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const repo = repository();
    const key = await repo.findKeyConfig(keyId);
    if (!key) throw new Error("Key snapshot missing");
    const context = { key, globalRoutes: null, markRuleVersion: true };
    await expect(Promise.all([
      repo.recordConfigExport(keyId, "vpn", "same-export", context),
      repo.recordConfigExport(keyId, "vpn", "same-export", context),
    ])).resolves.toEqual([true, true]);
    const recorded = await row(keyId);
    await repo.recordConfigExport(keyId, "vpn", "same-export", context);
    expect((await row(keyId)).configUpdatedAt).toEqual(recorded.configUpdatedAt);
  });

  runDatabaseTest.each(["node", "address"] as const)(
    "rejects stale export accounting after a %s generator change",
    async (scope) => {
      if (!database) return;
      const owner = await seedOwner();
      const actor = await seedOwner("admin");
      const profileNode = await seedNode();
      const keyId = await seedKey(owner.id, { onNode: profileNode });
      const [endpoint] = await database.db.insert(nodeVpnEndpoints).values({
        nodeId: profileNode, ordinal: 1, address: "203.0.113.75", name: "Primary",
      }).returning();
      if (!endpoint) throw new Error("Address fixture missing");
      const repo = repository();
      const previous = await repo.findKeyConfig(keyId);
      if (!previous) throw new Error("Initial export snapshot missing");
      const preset = awgGeneratorPresets().find((item) => item.id === "dns_response_random_ttl");
      if (!preset) throw new Error("TTL preset missing");
      await repo.updateNode(actor, profileNode, scope === "node"
        ? { awgGenerator: preset.settings }
        : { publicEndpoint: { action: "update", id: endpoint.id, awgGenerator: preset.settings } });
      const current = await repo.findKeyConfig(keyId);
      if (!current) throw new Error("Current export snapshot missing");
      await repo.recordConfigExport(keyId, "vpn", "current-profile", {
        key: current, globalRoutes: null, markRuleVersion: true,
      });
      const recorded = await row(keyId);
      await expect(repo.recordConfigExport(keyId, "vpn", "outdated-profile", {
        key: previous, globalRoutes: null, markRuleVersion: true,
      })).resolves.toBe(false);
      expect((await row(keyId)).configExportHashes).toEqual(recorded.configExportHashes);
      expect((await row(keyId)).configUpdatedAt).toEqual(recorded.configUpdatedAt);
    },
  );

  runDatabaseTest("keeps export timestamps monotonic after waiting behind a row lock", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const repo = repository();
    const key = await repo.findKeyConfig(keyId);
    if (!key) throw new Error("Key snapshot missing");
    let unlock: () => void = () => { throw new Error("Lock gate missing"); };
    let announce: () => void = () => { throw new Error("Lock announcement missing"); };
    const gate = new Promise<void>((resolve) => { unlock = resolve; });
    const acquired = new Promise<void>((resolve) => { announce = resolve; });
    const future = new Date("2090-01-01T00:00:00Z");
    const holder = database.db.transaction(async (tx) => {
      await tx.select({ id: vpnKeys.id }).from(vpnKeys)
        .where(eq(vpnKeys.id, keyId)).for("update");
      announce();
      await gate;
      await tx.update(vpnKeys).set({ configUpdatedAt: future }).where(eq(vpnKeys.id, keyId));
    });
    await acquired;
    const pending = repo.recordConfigExport(keyId, "vpn", "blocked-export", {
      key, globalRoutes: null, markRuleVersion: true,
    });
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
        const waiting = await database.db.execute(sql`
          select pid from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and lower(query) like '%for update%'
        `);
        blocked = waiting.length > 0;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
    } finally {
      unlock();
    }
    await holder;
    await expect(pending).resolves.toBe(true);
    expect((await row(keyId)).configUpdatedAt).toEqual(future);
  });

  runDatabaseTest("rejects a refresh token when the effective node generator changes", async () => {
    const owner = await seedOwner();
    const actor = await seedOwner("admin");
    const profileNode = await seedNode();
    const keyId = await seedKey(owner.id, { onNode: profileNode });
    const token = await tokenOf(owner, keyId);
    const preset = awgGeneratorPresets().find((item) => item.id === "dns_response_random_ttl");
    if (!preset) throw new Error("TTL preset missing");
    await repository().updateNode(actor, profileNode, { awgGenerator: preset.settings });
    await expect(service().refreshOwnConfig(owner, keyId, token))
      .rejects.toMatchObject({ code: "CONFIG_REFRESH_STALE" });
    expect((await row(keyId)).awgClientProfile).toBeNull();
  });

  runDatabaseTest("invalidates measurements only for addresses affected by a generator change", async () => {
    if (!database) return;
    const actor = await seedOwner("admin");
    const profileNode = await seedNode();
    const presets = awgGeneratorPresets();
    const dns = presets.find((item) => item.id === "dns_response");
    const ttl = presets.find((item) => item.id === "dns_response_random_ttl");
    if (!dns || !ttl) throw new Error("DNS presets missing");
    const repo = repository();
    await repo.updateNode(actor, profileNode, { awgGenerator: dns.settings });
    const measuredAt = new Date();
    const [inherited, explicit] = await database.db.insert(nodeVpnEndpoints).values([
      {
        nodeId: profileNode, ordinal: 1, address: "203.0.113.76", name: "Inherited",
        probeStatus: "ok", probeCheckedAt: measuredAt,
      },
      {
        nodeId: profileNode, ordinal: 2, address: "203.0.113.77", name: "Explicit",
        awgGenerator: dns.settings, probeStatus: "ok", probeCheckedAt: measuredAt,
      },
    ]).returning();
    if (!inherited || !explicit) throw new Error("Endpoint fixtures missing");
    await database.db.insert(nodeReachabilityResults).values(
      (["awg2", "awg3"] as const).map((protocol) => ({
        nodeId: profileNode, protocol, status: "ok" as const,
        levels: {}, runId: randomUUID(), checkedAt: measuredAt,
      })),
    );
    await database.db.insert(nodeReachabilityState).values({
      nodeId: profileNode, status: "ok", checkedAt: measuredAt,
    });
    await repo.updateNode(actor, profileNode, { awgGenerator: ttl.settings });
    const endpoints = await database.db.select().from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.nodeId, profileNode)).orderBy(nodeVpnEndpoints.ordinal);
    expect(endpoints[0]?.probeStatus).toBeNull();
    expect(endpoints[1]?.probeStatus).toBe("ok");
    const results = await database.db.select().from(nodeReachabilityResults)
      .where(eq(nodeReachabilityResults.nodeId, profileNode));
    expect(results.map((result) => result.protocol)).toEqual(["awg2"]);
    const [summary] = await database.db.select().from(nodeReachabilityState)
      .where(eq(nodeReachabilityState.nodeId, profileNode));
    expect(summary?.status).toBe("error");
    await repo.updateNode(actor, profileNode, {
      publicEndpoint: { action: "update", id: explicit.id, awgGenerator: null },
    });
    const [updated] = await database.db.select().from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.id, explicit.id));
    expect(updated?.probeStatus).toBeNull();
  });

  runDatabaseTest(
    "commits one revision and one audit event per token, same ciphertext, same peer, no job",
    async () => {
      if (!database) return;
      const owner = await seedOwner();
      const keyId = await seedKey(owner.id);
      const before = await row(keyId);
      expect(before.awgClientProfile).toBeNull();
      const token = await tokenOf(owner, keyId);
      expect(token).toBe(configRefreshToken(keyId, before.configNonce ?? "", 0));

      // Two tabs, or a retried request, with the same token.
      const results = await Promise.allSettled([
        service().refreshOwnConfig(owner, keyId, token),
        service().refreshOwnConfig(owner, keyId, token),
      ]);
      const accepted = results.filter((result) => result.status === "fulfilled");
      const refused = results.filter((result) => result.status === "rejected");
      expect(accepted).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "CONFIG_REFRESH_STALE",
      });

      const after = await row(keyId);
      const profile = awgClientProfileV1Schema.parse(after.awgClientProfile);
      expect(profile.revision).toBe(1);
      expect(profile.jc).not.toBe(8);
      expect(await refreshAudits(keyId)).toEqual([{ metadata: { revision: 1 } }]);
      expect(after.configCiphertext).toBe(before.configCiphertext);
      expect(after.configNonce).toBe(before.configNonce);
      expect(after.publicKey).toBe(before.publicKey);
      expect(after.state).toBe("active");
      expect(after.routeRuleVersionId).toBe(before.routeRuleVersionId);
      expect(await jobsFor(keyId)).toHaveLength(0);

      // The next check sees the new revision; the export carries the profile.
      expect(await service().getConfigRefresh(owner, keyId)).toMatchObject({ revision: 1 });
      const vpn = await service().getKeyConfig(owner, keyId, "vpn", false);
      const awg = decodeVpnLink(String(vpn.body)).containers?.[0]?.awg;
      expect(awg?.Jc).toBe(String(profile.jc));
      expect(awg?.Jmax).toBe(String(profile.jmax));
    },
  );

  runDatabaseTest("a rotation that lands between check and refresh makes the token stale", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const token = await tokenOf(owner, keyId);
    // What completeProvision writes: the same kind of config, freshly encrypted.
    const reissued = encryptSecret(awg31Link(), keyring, 1);
    await database.db
      .update(vpnKeys)
      .set({
        configCiphertext: reissued.ciphertext,
        configNonce: reissued.nonce,
        configAuthTag: reissued.authTag,
      })
      .where(eq(vpnKeys.id, keyId));
    await expect(service().refreshOwnConfig(owner, keyId, token)).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFIG_REFRESH_STALE",
    });
    expect((await row(keyId)).awgClientProfile).toBeNull();
    expect(await refreshAudits(keyId)).toHaveLength(0);
  });

  runDatabaseTest("keeps the profile through a later credential reissue", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    await service().refreshOwnConfig(owner, keyId, await tokenOf(owner, keyId));
    const saved = (await row(keyId)).awgClientProfile;
    const reissued = encryptSecret(awg31Link(), keyring, 1);
    await database.db
      .update(vpnKeys)
      .set({ configCiphertext: reissued.ciphertext, configNonce: reissued.nonce, configAuthTag: reissued.authTag })
      .where(eq(vpnKeys.id, keyId));
    expect((await row(keyId)).awgClientProfile).toEqual(saved);
    expect(await service().getConfigRefresh(owner, keyId)).toMatchObject({ eligible: true, revision: 1 });
  });

  runDatabaseTest("refuses a key being rotated or revoked, and a 2.0 artifact", async () => {
    if (!database) return;
    const owner = await seedOwner();
    for (const options of [
      { state: "provisioning" as const },
      { state: "revoking" as const },
      { link: awg31Link({ protocolVersion: "2" }) },
    ]) {
      const keyId = await seedKey(owner.id, options);
      expect(await service().getConfigRefresh(owner, keyId)).toEqual({ eligible: false });
      const key = await row(keyId);
      const token = configRefreshToken(keyId, key.configNonce ?? "", 0);
      await expect(service().refreshOwnConfig(owner, keyId, token)).rejects.toMatchObject({
        statusCode: 409,
        code: "CONFIG_REFRESH_UNAVAILABLE",
      });
      expect((await row(keyId)).awgClientProfile).toBeNull();
      expect(await refreshAudits(keyId)).toHaveLength(0);
    }
  });

  runDatabaseTest("still refreshes a key on a server closed for new keys", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const closed = await seedNode();
    const keyId = await seedKey(owner.id, { onNode: closed });
    await database.db.update(nodes).set({ enabled: false }).where(eq(nodes.id, closed));
    await expect(
      service().refreshOwnConfig(owner, keyId, await tokenOf(owner, keyId)),
    ).resolves.toEqual({ revision: 1 });
  });

  runDatabaseTest("rolls back when preparing the profile fails", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const keyId = await seedKey(owner.id);
    const token = await tokenOf(owner, keyId);
    await expect(
      repository().refreshOwnConfigProfile(owner, keyId, token, () => {
        throw new Error("prepare failed");
      }),
    ).rejects.toThrow("prepare failed");
    expect((await row(keyId)).awgClientProfile).toBeNull();
    expect(await refreshAudits(keyId)).toHaveLength(0);
    // The same token still works afterwards.
    await expect(
      repository().refreshOwnConfigProfile(owner, keyId, token, (snapshot) =>
        selectAwgClientProfile(snapshot.revision + 1),
      ),
    ).resolves.toEqual({ revision: 1 });
  });

  runDatabaseTest("answers 404 to anyone but the owner and 403 without redownload", async () => {
    if (!database) return;
    const owner = await seedOwner();
    const stranger = await seedOwner();
    const admin = await seedOwner("admin");
    const keyId = await seedKey(owner.id);
    const token = await tokenOf(owner, keyId);
    for (const actor of [stranger, admin]) {
      await expect(service().getConfigRefresh(actor, keyId)).rejects.toMatchObject({ statusCode: 404 });
      await expect(service().refreshOwnConfig(actor, keyId, token)).rejects.toMatchObject({
        statusCode: 404,
      });
    }
    await database.db
      .update(users)
      .set({ policyOverride: { allowConfigRedownload: false } })
      .where(eq(users.id, owner.id));
    await expect(service().getConfigRefresh(owner, keyId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service().refreshOwnConfig(owner, keyId, token)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect((await row(keyId)).awgClientProfile).toBeNull();
  });
});

describe("PostgresControlRepository probe re-check after a configuration change", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const createdNodeIds: string[] = [];
  const createdUserIds: string[] = [];
  const lastRunStart = new Date(Date.now() - 30 * 60_000);
  let admin: Actor;

  const repository = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedNode = async (over: Partial<typeof nodes.$inferInsert> = {}): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret(randomBytes(32).toString("base64"), keyring, 1);
    const [node] = await database.db.insert(nodes).values({
      name: `recheck-node-${randomBytes(4).toString("hex")}`,
      apiBaseUrl: "http://192.0.2.30:4001",
      protocol: "awg3",
      publicIp: "203.0.113.90",
      credentialsCiphertext: credentials.ciphertext,
      credentialsNonce: credentials.nonce,
      credentialsAuthTag: credentials.authTag,
      credentialsKeyVersion: credentials.keyVersion,
      labelSecretCiphertext: label.ciphertext,
      labelSecretNonce: label.nonce,
      labelSecretAuthTag: label.authTag,
      labelSecretKeyVersion: label.keyVersion,
      ...over,
    }).returning();
    if (!node) throw new Error("Failed to seed node");
    createdNodeIds.push(node.id);
    return node.id;
  };

  const seedProbe = async (over: Partial<typeof reachabilityProbe.$inferInsert> = {}) => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("probe-api-key", keyring, 1);
    await database.db.delete(reachabilityProbe);
    await database.db.insert(reachabilityProbe).values({
      label: "Vantage",
      apiBaseUrl: "http://probe-host.invalid:4002",
      credentialsCiphertext: credentials.ciphertext,
      credentialsNonce: credentials.nonce,
      credentialsAuthTag: credentials.authTag,
      credentialsKeyVersion: credentials.keyVersion,
      controlUrl: "https://control.invalid/",
      currentRunStartedAt: lastRunStart,
      lastResultAt: lastRunStart,
      enabledAt: new Date(Date.now() - 86_400_000),
      timeZone: "Europe/Belgrade",
      ...over,
    });
  };

  const requestedAt = async (): Promise<Date | null> => {
    if (!database) throw new Error("No database");
    const [probe] = await database.db.select({ at: reachabilityProbe.runRequestedAt }).from(reachabilityProbe);
    return probe?.at ?? null;
  };

  const preset = (id: "dns_query" | "stun") => {
    const found = awgGeneratorPresets().find((entry) => entry.id === id);
    if (!found) throw new Error(`Preset ${id} missing`);
    return found.settings;
  };

  const addressOf = async (nodeId: string, address: string) => {
    const added = await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "add", address },
    }) as { publicEndpoint: { id: string } };
    return added.publicEndpoint.id;
  };

  beforeAll(async () => {
    if (!database) return;
    const [user] = await database.db.insert(users)
      .values({ email: `recheck-${randomBytes(6).toString("hex")}@example.com`, role: "admin" })
      .returning();
    if (!user) throw new Error("Failed to seed admin");
    createdUserIds.push(user.id);
    admin = { id: user.id, email: user.email, displayName: null, role: "admin", status: "active" };
  });

  beforeEach(async () => {
    if (!database) return;
    await seedProbe();
  });

  afterAll(async () => {
    if (!database) return;
    await database.db.delete(reachabilityProbe);
    if (createdNodeIds.length > 0) {
      await database.db.delete(nodeVpnEndpoints).where(inArray(nodeVpnEndpoints.nodeId, createdNodeIds));
      await database.db.delete(nodes).where(inArray(nodes.id, createdNodeIds));
    }
    if (createdUserIds.length > 0) {
      await database.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await database.client.end();
  });

  runDatabaseTest("queues a run when the node's generator profile changes", async () => {
    const nodeId = await seedNode();
    const before = Date.now();
    await repository().updateNode(admin, nodeId, { awgGenerator: preset("dns_query") });
    const at = await requestedAt();
    expect(at).not.toBeNull();
    expect(at!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  });

  runDatabaseTest("queues nothing when the saved profile is the same or only the name changes", async () => {
    const nodeId = await seedNode({ awgGenerator: preset("stun") });
    await repository().updateNode(admin, nodeId, { awgGenerator: preset("stun") });
    await repository().updateNode(admin, nodeId, { name: `renamed-${randomBytes(3).toString("hex")}` });
    expect(await requestedAt()).toBeNull();
  });

  runDatabaseTest("queues a run when an address is added and when its profile, bridge mode or enabled flag change", async () => {
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.91");
    expect(await requestedAt()).not.toBeNull();

    const changes = [
      { awgGenerator: preset("dns_query") },
      { bridgeMode: "direct" as const },
      { enabled: false },
    ];
    for (const change of changes) {
      await seedProbe();
      await repository().updateNode(admin, nodeId, {
        publicEndpoint: { action: "update", id: second, ...change },
      });
      expect(await requestedAt(), JSON.stringify(change)).not.toBeNull();
    }

    await seedProbe();
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, name: "Renamed" },
    });
    expect(await requestedAt()).toBeNull();
  });

  runDatabaseTest("queues a run when checks are turned back on, not when they are turned off", async () => {
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.92");
    await seedProbe();
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, reachabilityEnabled: false },
    });
    await repository().updateNode(admin, nodeId, { reachabilityEnabled: false });
    expect(await requestedAt()).toBeNull();

    await repository().updateNode(admin, nodeId, { reachabilityEnabled: true });
    expect(await requestedAt()).not.toBeNull();
    await seedProbe();
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, reachabilityEnabled: true },
    });
    expect(await requestedAt()).not.toBeNull();
  });

  runDatabaseTest("queues nothing for a node without checks or while the probe is off", async () => {
    const unchecked = await seedNode({ reachabilityEnabled: false });
    await repository().updateNode(admin, unchecked, { awgGenerator: preset("dns_query") });
    expect(await requestedAt()).toBeNull();

    await seedProbe({ enabled: false });
    const checked = await seedNode();
    await repository().updateNode(admin, checked, { awgGenerator: preset("dns_query") });
    expect(await requestedAt()).toBeNull();
  });

  runDatabaseTest("queues nothing for an address that is disabled or has checks off", async () => {
    const nodeId = await seedNode();
    const unchecked = await addressOf(nodeId, "203.0.113.93");
    const disabled = await addressOf(nodeId, "203.0.113.94");
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: unchecked, reachabilityEnabled: false },
    });
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: disabled, enabled: false },
    });
    await seedProbe();
    for (const id of [unchecked, disabled]) {
      await repository().updateNode(admin, nodeId, {
        publicEndpoint: { action: "update", id, awgGenerator: preset("dns_query"), bridgeMode: "direct" },
      });
    }
    expect(await requestedAt()).toBeNull();
  });

  runDatabaseTest("queues nothing when the edit is refused", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.95");
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, enabled: false },
    });
    const [primary] = await database.db.select({ id: nodeVpnEndpoints.id }).from(nodeVpnEndpoints)
      .where(and(eq(nodeVpnEndpoints.nodeId, nodeId), eq(nodeVpnEndpoints.ordinal, 1)));
    if (!primary) throw new Error("Primary address missing");
    await seedProbe();
    await expect(repository().updateNode(admin, nodeId, {
      awgGenerator: preset("dns_query"),
      publicEndpoint: { action: "update", id: primary.id, enabled: false },
    })).rejects.toMatchObject({ code: "LAST_ENABLED_ENDPOINT_REQUIRED" });
    expect(await requestedAt()).toBeNull();
  });

  runDatabaseTest("queues a run when the portal's bridge default flips, not when it is saved unchanged", async () => {
    if (!database) throw new Error("No database");
    const [saved] = await database.db.select({ useBridge: portalPolicy.useBridge }).from(portalPolicy);
    const original = saved?.useBridge ?? false;
    try {
      await repository().adminAction(admin, "portal-policy", "global", "update", { useBridge: original });
      expect(await requestedAt()).toBeNull();
      await repository().adminAction(admin, "portal-policy", "global", "update", { useBridge: !original });
      expect(await requestedAt()).not.toBeNull();
    } finally {
      await repository().adminAction(admin, "portal-policy", "global", "update", { useBridge: original });
    }
  });

  runDatabaseTest("keeps an open address incident across a profile or bridge mode change and restarts its streak", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.96");
    const openedAt = new Date(Date.now() - 3_600_000);
    const incident = {
      probeStatus: "failed" as const, probeCheckedAt: new Date(), probeConsecutiveFailures: 3,
      probeFailingSince: openedAt, probeAlertedAt: openedAt, probeAlertKind: "node" as const,
    };
    const rowOf = async () => (await database.db.select().from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.id, second)))[0];
    for (const change of [{ awgGenerator: preset("dns_query") }, { bridgeMode: "direct" as const }]) {
      await database.db.update(nodeVpnEndpoints).set(incident).where(eq(nodeVpnEndpoints.id, second));
      await repository().updateNode(admin, nodeId, { publicEndpoint: { action: "update", id: second, ...change } });
      expect(await rowOf(), JSON.stringify(change)).toMatchObject({
        probeStatus: null, probeConsecutiveFailures: 0, probeFailingSince: null,
        probeAlertedAt: openedAt, probeAlertKind: "node",
      });
    }
  });

  runDatabaseTest("restarts the streak of addresses that follow the bridge default when it flips", async () => {
    if (!database) throw new Error("No database");
    const bridgedNode = await seedNode();
    const directNode = await seedNode();
    const inherits = await addressOf(bridgedNode, "203.0.113.98");
    const pinned = await addressOf(bridgedNode, "203.0.113.99");
    await repository().updateNode(admin, bridgedNode, {
      publicEndpoint: { action: "update", id: pinned, bridgeMode: "direct" },
    });
    const unrouted = await addressOf(directNode, "203.0.113.100");
    const [bridge] = await database.db.insert(vpnBridges).values({
      name: `default-flip-${randomBytes(3).toString("hex")}`,
      publicIpv4: `47.${randomBytes(1)[0]}.${randomBytes(1)[0]}.12`,
    }).returning();
    if (!bridge) throw new Error("Failed to seed bridge");
    const routeId = randomUUID();
    await database.db.insert(vpnBridgeRoutes).values({
      id: routeId, nodeId: bridgedNode, bridgeId: bridge.id, publicUdpPort: 41000,
      state: "active", frpProxyName: `awg-route-${routeId}`,
    });
    const openedAt = new Date(Date.now() - 3_600_000);
    const incident = {
      probeStatus: "failed" as const, probeCheckedAt: new Date(), probeConsecutiveFailures: 3,
      probeFailingSince: openedAt, probeAlertedAt: openedAt, probeAlertKind: "node" as const,
    };
    const ids = [inherits, pinned, unrouted];
    await database.db.update(nodeVpnEndpoints).set(incident).where(inArray(nodeVpnEndpoints.id, ids));
    const before = new Map((await database.db.select().from(nodeVpnEndpoints)
      .where(inArray(nodeVpnEndpoints.id, ids))).map((row) => [row.id, row]));
    const [saved] = await database.db.select({ useBridge: portalPolicy.useBridge }).from(portalPolicy);
    const original = saved?.useBridge ?? false;
    try {
      await repository().adminAction(admin, "portal-policy", "global", "update", { useBridge: !original });
      const after = new Map((await database.db.select().from(nodeVpnEndpoints)
        .where(inArray(nodeVpnEndpoints.id, ids))).map((row) => [row.id, row]));
      expect(after.get(inherits)).toMatchObject({
        probeStatus: null, probeConsecutiveFailures: 0, probeFailingSince: null,
        probeAlertedAt: openedAt, probeAlertKind: "node",
        revision: (before.get(inherits)?.revision ?? 0) + 1,
      });
      // Pinned to a route, or on a node without an active route: unmoved.
      for (const id of [pinned, unrouted]) {
        expect(after.get(id)).toMatchObject({
          probeStatus: "failed", probeConsecutiveFailures: 3, revision: before.get(id)?.revision,
        });
      }
    } finally {
      await repository().adminAction(admin, "portal-policy", "global", "update", { useBridge: original });
      await database.db.delete(vpnBridgeRoutes).where(eq(vpnBridgeRoutes.id, routeId));
      await database.db.delete(vpnBridges).where(eq(vpnBridges.id, bridge.id));
    }
  });

  const endpointsOf = async (nodeId: string) => {
    if (!database) throw new Error("No database");
    return database.db.select().from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.nodeId, nodeId)).orderBy(nodeVpnEndpoints.ordinal);
  };

  runDatabaseTest("saves a node MTU, resets inheriting addresses and queues a run", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const own = await addressOf(nodeId, "203.0.113.101");
    await repository().updateNode(admin, nodeId, { publicEndpoint: { action: "update", id: own, awgMtu: 1300 } });
    await database.db.update(nodeVpnEndpoints).set({ probeStatus: "ok", probeCheckedAt: new Date() })
      .where(eq(nodeVpnEndpoints.nodeId, nodeId));
    await seedProbe();

    expect(await repository().updateNode(admin, nodeId, { awgMtu: 1380 })).toMatchObject({ awgMtu: 1380 });
    expect(await requestedAt()).not.toBeNull();
    expect((await endpointsOf(nodeId)).map((row) => [row.awgMtu, row.probeStatus])).toEqual([
      [null, null],
      [1300, "ok"],
    ]);

    await seedProbe();
    await repository().updateNode(admin, nodeId, { awgMtu: 1380 });
    expect(await requestedAt()).toBeNull();
    await expect(repository().updateNode(admin, await seedNode({ protocol: "awg2" }), { awgMtu: 1380 }))
      .rejects.toMatchObject({ code: "AWG_GENERATOR_UNSUPPORTED" });
  });

  runDatabaseTest("saves an address MTU like an address profile change", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.102");
    const [, before] = await endpointsOf(nodeId);
    await database.db.update(nodeVpnEndpoints).set({ probeStatus: "ok", probeCheckedAt: new Date() })
      .where(eq(nodeVpnEndpoints.id, second));
    await seedProbe();

    const saved = await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, awgMtu: 1300 },
    }) as { publicEndpoint: { awgMtu: number | null } };
    expect(saved.publicEndpoint.awgMtu).toBe(1300);
    expect((await endpointsOf(nodeId))[1]).toMatchObject({
      awgMtu: 1300, probeStatus: null, revision: (before?.revision ?? 0) + 1,
    });
    expect(await requestedAt()).not.toBeNull();
  });

  runDatabaseTest("stores device rules without queueing a run", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.103");
    const [, before] = await endpointsOf(nodeId);
    await database.db.update(nodeVpnEndpoints).set({ probeStatus: "ok", probeCheckedAt: new Date() })
      .where(eq(nodeVpnEndpoints.id, second));
    await seedProbe();
    const rules = { ios: { awgGenerator: preset("stun"), awgMtu: 1340 }, android: { awgGenerator: null, awgMtu: 1360 } };

    const saved = await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, awgDeviceRules: rules },
    }) as { publicEndpoint: { awgDeviceRules: unknown } };
    expect(saved.publicEndpoint.awgDeviceRules).toEqual(rules);
    expect((await endpointsOf(nodeId))[1]).toMatchObject({
      awgDeviceRules: rules, probeStatus: "ok", revision: before?.revision,
    });
    expect(await requestedAt()).toBeNull();

    await repository().updateNode(admin, nodeId, { publicEndpoint: { action: "update", id: second, awgDeviceRules: null } });
    expect((await endpointsOf(nodeId))[1]?.awgDeviceRules).toBeNull();
  });

  runDatabaseTest("closes an address incident silently when the address or its checks are turned off", async () => {
    if (!database) throw new Error("No database");
    const nodeId = await seedNode();
    const second = await addressOf(nodeId, "203.0.113.97");
    const openedAt = new Date(Date.now() - 3_600_000);
    const incident = {
      probeStatus: "failed" as const, probeConsecutiveFailures: 3, probeFailingSince: openedAt,
      probeAlertedAt: openedAt, probeAlertKind: "node" as const,
    };
    const rowsOf = async () => database.db.select().from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.nodeId, nodeId)).orderBy(nodeVpnEndpoints.ordinal);
    const closed = { probeAlertedAt: null, probeAlertKind: null, probeConsecutiveFailures: 0, probeFailingSince: null };

    await database.db.update(nodeVpnEndpoints).set(incident).where(eq(nodeVpnEndpoints.id, second));
    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: second, reachabilityEnabled: false },
    });
    expect((await rowsOf())[1]).toMatchObject(closed);

    await database.db.update(nodeVpnEndpoints).set({ ...incident, reachabilityEnabled: true })
      .where(eq(nodeVpnEndpoints.id, second));
    await repository().updateNode(admin, nodeId, { publicEndpoint: { action: "update", id: second, enabled: false } });
    expect((await rowsOf())[1]).toMatchObject(closed);

    await database.db.update(nodeVpnEndpoints).set(incident).where(eq(nodeVpnEndpoints.nodeId, nodeId));
    await repository().updateNode(admin, nodeId, { reachabilityEnabled: false });
    for (const row of await rowsOf()) expect(row).toMatchObject(closed);
  });

  runDatabaseTest("shows a run request only until a run starts after it", async () => {
    await seedProbe({ runRequestedAt: new Date(lastRunStart.getTime() - 60_000) });
    const started = (await repository().getReachability(admin)).probe;
    expect(started?.runRequestedAt).toBeNull();

    const pendingAt = new Date(lastRunStart.getTime() + 60_000);
    await seedProbe({ runRequestedAt: pendingAt });
    const pending = (await repository().getReachability(admin)).probe;
    expect(pending?.runRequestedAt).toBe(pendingAt.toISOString());
  });
});

describe("PostgresControlRepository egress management (Milestone B)", () => {
  const database = databaseUrl ? createDatabase(databaseUrl) : null;
  const keyring = { 1: randomBytes(32) };
  const createdNodeIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdCheckIds: string[] = [];
  let admin: Actor;

  const repository = (): PostgresControlRepository => {
    if (!database) throw new Error("No database");
    return new PostgresControlRepository({ db: database.db, keyring });
  };

  const seedNode = async (over: Partial<typeof nodes.$inferInsert> = {}): Promise<string> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("api-key", keyring, 1);
    const label = encryptSecret(randomBytes(32).toString("base64"), keyring, 1);
    const [node] = await database.db
      .insert(nodes)
      .values({
        name: `egress-mb-${randomBytes(4).toString("hex")}`,
        apiBaseUrl: "http://192.0.2.40:4001",
        protocol: "awg3",
        capabilities: { awg3: true, awg2: true },
        publicIp: "203.0.113.10",
        credentialsCiphertext: credentials.ciphertext,
        credentialsNonce: credentials.nonce,
        credentialsAuthTag: credentials.authTag,
        credentialsKeyVersion: credentials.keyVersion,
        labelSecretCiphertext: label.ciphertext,
        labelSecretNonce: label.nonce,
        labelSecretAuthTag: label.authTag,
        labelSecretKeyVersion: label.keyVersion,
        ...over,
      })
      .returning();
    if (!node) throw new Error("Failed to seed node");
    createdNodeIds.push(node.id);
    return node.id;
  };

  const seedUser = async (
    over: Partial<typeof users.$inferInsert> = {},
  ): Promise<typeof users.$inferSelect> => {
    if (!database) throw new Error("No database");
    const [user] = await database.db
      .insert(users)
      .values({
        email: `egress-mb-${randomBytes(6).toString("hex")}@example.com`,
        role: "user",
        ...over,
      })
      .returning();
    if (!user) throw new Error("Failed to seed user");
    createdUserIds.push(user.id);
    return user;
  };

  const seedKey = async (
    ownerId: string,
    nodeId: string,
    over: Partial<typeof vpnKeys.$inferInsert> = {},
  ): Promise<typeof vpnKeys.$inferSelect> => {
    if (!database) throw new Error("No database");
    const credentials = encryptSecret("cfg", keyring, 1);
    const [key] = await database.db
      .insert(vpnKeys)
      .values({
        ownerId,
        nodeId,
        nodeLabel: `lbl_${randomBytes(4).toString("hex")}`,
        protocol: "awg3",
        state: "active",
        routeProfile: "full_tunnel",
        configCiphertext: credentials.ciphertext,
        configNonce: credentials.nonce,
        configAuthTag: credentials.authTag,
        configKeyVersion: credentials.keyVersion,
        ...over,
      })
      .returning();
    if (!key) throw new Error("Failed to seed key");
    return key;
  };

  beforeAll(async () => {
    if (!database) return;
    const user = await seedUser({ role: "admin" });
    admin = { id: user.id, email: user.email, displayName: null, role: "admin", status: "active" };
  });

  afterAll(async () => {
    if (!database) return;
    if (createdNodeIds.length > 0) {
      await database.db.delete(jobOutbox).where(
        sql`${jobOutbox.payload}->>'nodeId' IN (${sql.join(createdNodeIds.map((id) => sql`${id}`), sql`, `)})`,
      );
      await database.db.delete(vpnKeys).where(inArray(vpnKeys.nodeId, createdNodeIds));
      await database.db.delete(nodeVpnEndpoints).where(inArray(nodeVpnEndpoints.nodeId, createdNodeIds));
      await database.db.delete(nodeEgressIps).where(inArray(nodeEgressIps.nodeId, createdNodeIds));
      await database.db.delete(nodes).where(inArray(nodes.id, createdNodeIds));
    }
    if (createdCheckIds.length > 0) {
      await database.db.delete(nodeServiceChecks).where(inArray(nodeServiceChecks.id, createdCheckIds));
    }
    if (createdUserIds.length > 0) {
      await database.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await database.client.end();
  });

  runDatabaseTest(
    "resolves routed implicit self-exit IPv4 and attributes AWG 2.0 keys to masquerade",
    async () => {
      if (!database) return;
      const nodeId = await seedNode({
        publicIp: "203.0.113.10",
        egressMode: "routed",
        egressDefaultIpId: null,
      });
      const [epIpv4] = await database.db
        .insert(nodeVpnEndpoints)
        .values({
          nodeId,
          ordinal: 1,
          name: "SelfExit",
          address: "203.0.113.20",
          enabled: true,
          egressIpId: null,
        })
        .returning();
      const [epHost] = await database.db
        .insert(nodeVpnEndpoints)
        .values({
          nodeId,
          ordinal: 2,
          name: "HostEntry",
          address: "vpn.example.test",
          enabled: true,
          egressIpId: null,
        })
        .returning();
      if (!epIpv4 || !epHost) throw new Error("Failed to seed endpoints");

      const awg3Self = await seedKey(admin.id, nodeId, { protocol: "awg3", endpointId: epIpv4.id });
      const awg3Host = await seedKey(admin.id, nodeId, { protocol: "awg3", endpointId: epHost.id });
      const awg2Key = await seedKey(admin.id, nodeId, { protocol: "awg2", endpointId: epIpv4.id });

      const adminNodes = (await repository().adminList(admin, "nodes")) as Array<{
        id: string;
        publicEndpoints: Array<{ id: string; effectiveEgressIp: string | null }>;
      }>;
      const adminNode = adminNodes.find((n) => n.id === nodeId);
      expect(adminNode?.publicEndpoints.find((e) => e.id === epIpv4.id)?.effectiveEgressIp).toBe(
        "203.0.113.20",
      );
      expect(adminNode?.publicEndpoints.find((e) => e.id === epHost.id)?.effectiveEgressIp).toBe(
        "203.0.113.10",
      );

      const ownerKeys = await repository().listKeys(admin);
      expect(ownerKeys.find((k) => k.id === awg3Self.id)?.egress).toMatchObject({
        effectiveExitIp: "203.0.113.20",
        mode: "routed",
      });
      expect(ownerKeys.find((k) => k.id === awg3Host.id)?.egress).toMatchObject({
        effectiveExitIp: "203.0.113.10",
        mode: "routed",
      });
      expect(ownerKeys.find((k) => k.id === awg2Key.id)?.egress).toMatchObject({
        effectiveExitIp: "203.0.113.10",
        mode: "masquerade",
      });

      const adminKeys = (await repository().adminList(admin, "keys")) as Array<{
        id: string;
        egress?: { effectiveExitIp: string | null; mode: string };
      }>;
      expect(adminKeys.find((k) => k.id === awg3Self.id)?.egress).toMatchObject({
        effectiveExitIp: "203.0.113.20",
        mode: "routed",
      });
      expect(adminKeys.find((k) => k.id === awg2Key.id)?.egress).toMatchObject({
        effectiveExitIp: "203.0.113.10",
        mode: "masquerade",
      });
    },
  );

  runDatabaseTest("refuses reassignKeyEndpoint on service account keys", async () => {
    if (!database) return;
    const nodeId = await seedNode();
    const [ep1, ep2] = await database.db
      .insert(nodeVpnEndpoints)
      .values([
        { nodeId, ordinal: 1, name: "E1", address: "203.0.113.31", enabled: true },
        { nodeId, ordinal: 2, name: "E2", address: "203.0.113.32", enabled: true },
      ])
      .returning();
    if (!ep1 || !ep2) throw new Error("Failed to seed endpoints");
    const svcUser = await seedUser({ serviceAccount: true });
    const svcKey = await seedKey(svcUser.id, nodeId, { protocol: "awg3", endpointId: ep1.id });
    const person = await seedUser({ serviceAccount: false });
    const personKey = await seedKey(person.id, nodeId, { protocol: "awg3", endpointId: ep1.id });

    await expect(
      repository().reassignKeyEndpoint(admin, svcKey.id, { endpointId: ep2.id }),
    ).rejects.toMatchObject({ statusCode: 409, code: "SERVICE_ACCOUNT" });

    await expect(
      repository().reassignKeyEndpoint(admin, personKey.id, { endpointId: ep2.id }),
    ).resolves.toMatchObject({
      id: personKey.id,
      endpointId: ep2.id,
      previousEndpointId: ep1.id,
    });
  });

  runDatabaseTest("rejects deleting a bound exit IP and deletes an unused default exit IP", async () => {
    if (!database) return;
    const nodeId = await seedNode();
    const [exitIp] = await database.db
      .insert(nodeEgressIps)
      .values({ nodeId, ipv4: "198.51.100.40", routingTableId: 200 })
      .returning();
    if (!exitIp) throw new Error("Failed to seed exit IP");
    await database.db
      .update(nodes)
      .set({ egressDefaultIpId: exitIp.id })
      .where(eq(nodes.id, nodeId));
    const [ep] = await database.db
      .insert(nodeVpnEndpoints)
      .values({
        nodeId,
        ordinal: 1,
        name: "Bound",
        address: "203.0.113.40",
        enabled: true,
        egressIpId: exitIp.id,
      })
      .returning();
    if (!ep) throw new Error("Failed to seed endpoint");

    await expect(
      repository().deleteNodeEgressIp(admin, nodeId, exitIp.id),
    ).rejects.toMatchObject({ statusCode: 409, code: "EGRESS_IP_IN_USE" });

    await database.db
      .update(nodeVpnEndpoints)
      .set({ egressIpId: null })
      .where(eq(nodeVpnEndpoints.id, ep.id));

    await expect(repository().deleteNodeEgressIp(admin, nodeId, exitIp.id)).resolves.toEqual({
      id: exitIp.id,
      deleted: true,
      affectedEndpoints: 0,
    });
    const [nodeRow] = await database.db
      .select({ egressDefaultIpId: nodes.egressDefaultIpId })
      .from(nodes)
      .where(eq(nodes.id, nodeId));
    expect(nodeRow?.egressDefaultIpId).toBeNull();
  });

  runDatabaseTest("keeps nodes.egressMode unchanged while switching and blocks concurrent switches", async () => {
    if (!database) return;
    const nodeId = await seedNode({
      egressMode: "masquerade",
      egressModeState: "idle",
      egressDaemonState: "masquerade_ready",
    });
    await database.db
      .insert(nodeEgressIps)
      .values({ nodeId, ipv4: "198.51.100.50", routingTableId: 200, enabled: true });

    const queued = await repository().setNodeEgressMode(admin, nodeId, { mode: "routed" });
    expect(queued).toEqual({ nodeId, mode: "routed", state: "switching", queued: true });

    const [nodeRow] = await database.db
      .select({ egressMode: nodes.egressMode, egressModeState: nodes.egressModeState })
      .from(nodes)
      .where(eq(nodes.id, nodeId));
    expect(nodeRow).toEqual({ egressMode: "masquerade", egressModeState: "switching" });

    const jobs = await database.db
      .select({ payload: jobOutbox.payload })
      .from(jobOutbox)
      .where(sql`${jobOutbox.payload}->>'nodeId' = ${nodeId}`);
    expect(jobs[0]?.payload).toMatchObject({
      nodeId,
      mode: "routed",
      previousMode: "masquerade",
    });

    await expect(
      repository().setNodeEgressMode(admin, nodeId, { mode: "masquerade" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "EGRESS_MODE_SWITCHING" });
  });

  runDatabaseTest("removing the primary address moves its implicit AWG 3.1 keys and no AWG 2.0 key", async () => {
    if (!database) return;
    const nodeId = await seedNode();
    const [primary, next] = await database.db
      .insert(nodeVpnEndpoints)
      .values([
        { nodeId, ordinal: 1, name: "Old", address: "203.0.113.70" },
        { nodeId, ordinal: 2, name: "New", address: "203.0.113.71" },
      ])
      .returning();
    if (!primary || !next) throw new Error("Failed to seed endpoints");
    const implicit = await seedKey(admin.id, nodeId);
    const explicit = await seedKey(admin.id, nodeId, { endpointId: primary.id });
    const awg2 = await seedKey(admin.id, nodeId, { protocol: "awg2" });

    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "remove", id: primary.id },
    });

    const rows = await database.db.select().from(vpnKeys).where(eq(vpnKeys.nodeId, nodeId));
    const endpointOf = (id: string) => rows.find((row) => row.id === id)?.endpointId;
    expect(endpointOf(implicit.id)).toBe(next.id);
    expect(endpointOf(explicit.id)).toBe(next.id);
    expect(endpointOf(awg2.id)).toBeNull();
  });

  runDatabaseTest.each([["routed"], ["masquerade"]] as const)(
    "a default exit change keeps open incidents and resets evidence only where it applies (%s)",
    async (egressMode) => {
      if (!database) return;
      const nodeId = await seedNode({ egressMode });
      const [exitIp] = await database.db
        .insert(nodeEgressIps)
        .values({ nodeId, ipv4: "198.51.100.80" })
        .returning();
      const openedAt = new Date(Date.now() - 60_000);
      const [endpoint] = await database.db
        .insert(nodeVpnEndpoints)
        .values({
          nodeId,
          ordinal: 1,
          name: "Alerted",
          address: "203.0.113.80",
          probeStatus: "failed",
          probeConsecutiveFailures: 4,
          probeFailingSince: openedAt,
          probeAlertedAt: openedAt,
          probeAlertKind: "node",
        })
        .returning();
      if (!exitIp || !endpoint) throw new Error("Failed to seed exit IP or endpoint");

      await repository().updateNode(admin, nodeId, { egressDefaultIpId: exitIp.id });

      const [after] = await database.db
        .select()
        .from(nodeVpnEndpoints)
        .where(eq(nodeVpnEndpoints.id, endpoint.id));
      expect(after).toMatchObject({
        probeAlertedAt: openedAt,
        probeAlertKind: "node",
        ...(egressMode === "routed"
          ? { probeStatus: null, probeConsecutiveFailures: 0, revision: endpoint.revision + 1 }
          : { probeStatus: "failed", probeConsecutiveFailures: 4, revision: endpoint.revision }),
      });
    },
  );

  runDatabaseTest("swapNodeEgressIp clears stale check results and resets endpoint probe state", async () => {
    if (!database) return;
    const nodeId = await seedNode();
    const [exitIp] = await database.db
      .insert(nodeEgressIps)
      .values({
        nodeId,
        ipv4: "198.51.100.60",
        label: "Clean Exit",
        interfaceName: "eth0",
        gatewayIpv4: "198.51.100.1",
        routingTableId: 200,
      })
      .returning();
    const [check] = await database.db
      .insert(nodeServiceChecks)
      .values({
        name: `swap-check-${randomBytes(4).toString("hex")}`,
        probe: { kind: "http", url: "https://example.com/", method: "GET", timeoutMs: 5000 },
        assertions: [{ type: "statusIn", statuses: [200] }],
        intervalSec: 3600,
        enabled: true,
      })
      .returning();
    if (!exitIp || !check) throw new Error("Failed to seed exit IP or check");
    createdCheckIds.push(check.id);

    await database.db.insert(nodeEgressServiceCheckResults).values({
      egressIpId: exitIp.id,
      checkId: check.id,
      status: "ok",
      checkedAt: new Date(),
    });
    const openedAt = new Date(Date.now() - 60_000);
    const [ep] = await database.db
      .insert(nodeVpnEndpoints)
      .values({
        nodeId,
        ordinal: 1,
        name: "Swapped",
        address: "203.0.113.60",
        enabled: true,
        egressIpId: exitIp.id,
        probeStatus: "failed",
        probeLevels: { ping: true },
        probeCheckedAt: openedAt,
        probeConsecutiveFailures: 4,
        probeFailingSince: openedAt,
        probeDetail: "old mismatch",
        probeAlertedAt: openedAt,
        probeAlertKind: "node",
        probeObservedEgressIp: "198.51.100.60",
        probeEgressMatch: false,
      })
      .returning();
    if (!ep) throw new Error("Failed to seed endpoint");

    const swapped = await repository().swapNodeEgressIp(admin, nodeId, exitIp.id, { ipv4: "198.51.100.61" });
    expect(swapped.ip).toMatchObject({
      ipv4: "198.51.100.61",
      label: "Clean Exit",
      interfaceName: null,
      gatewayIpv4: null,
      routingTableId: 200,
    });

    const nodeUpdated = await repository().updateNode(admin, nodeId, {
      egressBlockSmtp: false,
      egressIsolatePrivate: false,
      egressDefaultIpId: exitIp.id,
    });
    expect(nodeUpdated).toMatchObject({
      egressBlockSmtp: false,
      egressIsolatePrivate: false,
      egressDefaultIpId: exitIp.id,
    });

    const remainingChecks = await database.db
      .select()
      .from(nodeEgressServiceCheckResults)
      .where(eq(nodeEgressServiceCheckResults.egressIpId, exitIp.id));
    expect(remainingChecks).toHaveLength(0);

    const [updatedEp] = await database.db
      .select()
      .from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.id, ep.id));
    expect(updatedEp).toMatchObject({
      probeStatus: null,
      probeLevels: null,
      probeCheckedAt: null,
      probeConsecutiveFailures: 0,
      probeFailingSince: null,
      probeDetail: null,
      // An open incident stays, so it still ends with one recovery message.
      probeAlertedAt: openedAt,
      probeAlertKind: "node",
      probeObservedEgressIp: null,
      probeEgressMatch: null,
      revision: ep.revision + 1,
    });
  });

  runDatabaseTest("enqueues node.sync-egress on endpoint add without egressIpId and on endpoint enable toggle", async () => {
    if (!database) throw new Error("No database");
    const admin = await seedUser({ role: "admin" });
    const nodeId = await seedNode({ egressMode: "routed" });

    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "add", address: "198.51.100.77", name: "Implicit Self-Exit" },
    });

    const addJobs = await database.db
      .select({ type: jobOutbox.type, status: jobOutbox.status })
      .from(jobOutbox)
      .where(
        and(
          eq(jobOutbox.type, "node.sync-egress"),
          sql`${jobOutbox.payload}->>'nodeId' = ${nodeId}`,
        ),
      );
    expect(addJobs.length).toBeGreaterThanOrEqual(1);

    const [addedEp] = await database.db
      .select({ id: nodeVpnEndpoints.id })
      .from(nodeVpnEndpoints)
      .where(
        and(
          eq(nodeVpnEndpoints.nodeId, nodeId),
          eq(nodeVpnEndpoints.address, "198.51.100.77"),
        ),
      );
    if (!addedEp) throw new Error("Expected added endpoint row");

    await database.db
      .delete(jobOutbox)
      .where(sql`${jobOutbox.payload}->>'nodeId' = ${nodeId}`);

    await repository().updateNode(admin, nodeId, {
      publicEndpoint: { action: "update", id: addedEp.id, enabled: false },
    });

    const toggleJobs = await database.db
      .select({ type: jobOutbox.type, status: jobOutbox.status })
      .from(jobOutbox)
      .where(
        and(
          eq(jobOutbox.type, "node.sync-egress"),
          sql`${jobOutbox.payload}->>'nodeId' = ${nodeId}`,
        ),
      );
    expect(toggleJobs.length).toBe(1);
  });

  runDatabaseTest("deletes node with 2+ variants on same Entry IP without 23505, guards exit disable/delete, clears egress checks, and respects renameEntryGroup=false", async () => {
    if (!database) throw new Error("No database");
    const admin = await seedUser({ role: "admin" });
    const nodeId = await seedNode({
      egressMode: "routed",
      egressDaemonState: "unavailable",
      hostNetworkReport: {
        daemonVersion: "1.0.0",
        observedMode: "masquerade",
        egressState: "masquerade_ready",
        bridgeName: "br-awg-egress",
        bridgePresent: true,
        tunnelSubnetConflict: false,
        ipv4Addresses: [],
        exits: [],
        observedAt: new Date().toISOString(),
      },
    });

    await expect(
      repository().setNodeEgressMode(admin, nodeId, { mode: "routed" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "EGRESS_DAEMON_UNAVAILABLE" });

    const [exitA] = await database.db
      .insert(nodeEgressIps)
      .values({ nodeId, ipv4: "198.51.100.81", routingTableId: 200, enabled: true })
      .returning();
    const [exitB] = await database.db
      .insert(nodeEgressIps)
      .values({ nodeId, ipv4: "198.51.100.82", routingTableId: 201, enabled: true })
      .returning();
    if (!exitA || !exitB) throw new Error("Expected exits");

    const [ep1, ep2] = await database.db
      .insert(nodeVpnEndpoints)
      .values([
        {
          nodeId,
          ordinal: 1,
          address: "203.0.113.80",
          entryName: "Shared Entry",
          name: "Shared Entry · v1",
          variantOrdinal: 1,
          egressIpId: exitA.id,
          enabled: true,
        },
        {
          nodeId,
          ordinal: 2,
          address: "203.0.113.80",
          entryName: "Shared Entry",
          name: "Shared Entry · v2",
          variantOrdinal: 2,
          egressIpId: exitB.id,
          enabled: true,
        },
      ])
      .returning();
    if (!ep1 || !ep2) throw new Error("Expected sibling variants");

    await expect(
      repository().updateNodeEgressIp(admin, nodeId, exitA.id, { enabled: false }),
    ).rejects.toMatchObject({ statusCode: 409, code: "EGRESS_IP_IN_USE" });

    await repository().updateNode(admin, nodeId, {
      publicEndpoint: {
        action: "update",
        id: ep2.id,
        entryName: "Only Ep2 Renamed",
        renameEntryGroup: false,
      },
    });
    const [ep1After] = await database.db
      .select({ entryName: nodeVpnEndpoints.entryName })
      .from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.id, ep1.id));
    const [ep2After] = await database.db
      .select({ entryName: nodeVpnEndpoints.entryName })
      .from(nodeVpnEndpoints)
      .where(eq(nodeVpnEndpoints.id, ep2.id));
    expect(ep1After?.entryName).toBe("Shared Entry");
    expect(ep2After?.entryName).toBe("Only Ep2 Renamed");

    const [check] = await database.db
      .insert(nodeServiceChecks)
      .values({
        name: `reset-egress-${randomBytes(4).toString("hex")}`,
        probe: { kind: "http", url: "https://example.com/", method: "GET", timeoutMs: 5000 },
        assertions: [{ type: "statusIn", statuses: [200] }],
        intervalSec: 3600,
        enabled: true,
      })
      .returning();
    if (!check) throw new Error("Expected check");
    createdCheckIds.push(check.id);
    await database.db.insert(nodeEgressServiceCheckResults).values({
      egressIpId: exitA.id,
      checkId: check.id,
      status: "ok",
      checkedAt: new Date(),
    });
    const resetRes = (await repository().resetServiceCheckResults(admin, check.id)) as { cleared: number };
    expect(resetRes.cleared).toBe(1);

    await repository().deleteNode(admin, nodeId);
    const remainingNodes = await database.db.select({ id: nodes.id }).from(nodes).where(eq(nodes.id, nodeId));
    expect(remainingNodes).toHaveLength(0);
  });
});
