import { describe, expect, it, vi } from "vitest";
import { BRIDGE_AGENT_TRANSPORT_CAPABILITY } from "@amnezia/contracts";
import { encryptSecret, type Database, type EncryptionKeyring } from "@amnezia/db";
import { BridgeTransportController } from "./bridgeTransportController.js";
import type { Actor } from "./service.js";

const keyring: EncryptionKeyring = {
  1: Buffer.alloc(32, 7),
};

const admin: Actor = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "admin@example.com",
  displayName: "Admin",
  role: "admin",
  status: "active",
};

const routeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const bridgeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const nodeId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function makeEncrypted(plaintext: string) {
  return encryptSecret(plaintext, keyring, 1);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function parseJsonBody(init?: RequestInit): Record<string, unknown> {
  return typeof init?.body === "string"
    ? (JSON.parse(init.body) as Record<string, unknown>)
    : {};
}

type FakeRow = {
  routeId: string;
  nodeId: string;
  bridgeId: string;
  publicUdpPort: number;
  routeTransport: "frp_tcp" | "wytunnel";
  transportPort: number | null;
  transportConfigJson: unknown;
  bridgeName: string;
  bridgePublicIpv4: string;
  udpPortStart: number;
  frpsEnabled: boolean;
  defaultTransport?: "frp_tcp" | "wytunnel";
  managementApiUrl: string | null;
  managementCredentialCiphertext: string | null;
  managementCredentialNonce: string | null;
  managementCredentialAuthTag: string | null;
  managementCredentialKeyVersion: number | null;
  managementEnrolledAt: Date | null;
  nodeName: string;
  nodePublicHost: string | null;
  nodeApiBaseUrl: string;
  nodeCredCiphertext: string;
  nodeCredNonce: string;
  nodeCredAuthTag: string;
  nodeCredKeyVersion: number;
};

function makeFakeDb(options: {
  routeRow?: FakeRow;
  bridgeTxRow?: Record<string, unknown>;
  frpRoutesExist?: boolean;
  activeWytunnelRoutes?: Array<{ id: string; publicUdpPort: number }>;
}) {
  const bridgeCred = makeEncrypted("bridge-secret-token");
  const nodeCred = makeEncrypted("node-secret-token");
  const baseRow: FakeRow = options.routeRow ?? {
    routeId,
    nodeId,
    bridgeId,
    publicUdpPort: 41000,
    routeTransport: "wytunnel",
    transportPort: 14100,
    transportConfigJson: {
      poolSize: 10,
      keepaliveSec: 25,
      handshakeMode: "tls_client_hello",
      handshakeSni: "cdn.example.com",
      ebpfEnabled: false,
      nodeTargetIp: "45.10.20.40",
    },
    bridgeName: "ru-bridge-test",
    bridgePublicIpv4: "45.10.20.10",
    udpPortStart: 41000,
    frpsEnabled: true,
    managementApiUrl: "http://host.docker.internal:7605",
    managementCredentialCiphertext: bridgeCred.ciphertext,
    managementCredentialNonce: bridgeCred.nonce,
    managementCredentialAuthTag: bridgeCred.authTag,
    managementCredentialKeyVersion: bridgeCred.keyVersion,
    managementEnrolledAt: new Date("2026-11-29T00:00:00Z"),
    nodeName: "Node Test",
    nodePublicHost: "45.10.20.40",
    nodeApiBaseUrl: "http://127.0.0.1:7500",
    nodeCredCiphertext: nodeCred.ciphertext,
    nodeCredNonce: nodeCred.nonce,
    nodeCredAuthTag: nodeCred.authTag,
    nodeCredKeyVersion: nodeCred.keyVersion,
  };

  const auditInserts: Array<Record<string, unknown>> = [];
  const bridgeUpdates: Array<Record<string, unknown>> = [];

  const selectChain = (rows: unknown[]) => ({
    from: () => ({
      innerJoin: () => ({
        innerJoin: () => ({
          where: () => ({
            limit: () => Promise.resolve(rows),
          }),
        }),
      }),
      where: () => ({
        for: () => Promise.resolve(rows),
        limit: () => Promise.resolve(rows),
      }),
    }),
  });

  let txCallCount = 0;
  const db = {
    select: () => selectChain([baseRow]),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => {
          bridgeUpdates.push(values);
          return Promise.resolve();
        },
      }),
    }),
    insert: () => ({
      values: (val: Record<string, unknown>) => {
        auditInserts.push(val);
        return Promise.resolve();
      },
    }),
    transaction: <T>(fn: (tx: Record<string, unknown>) => Promise<T>) => {
      txCallCount += 1;
      const callIdx = txCallCount;
      let txSelectIdx = 0;
      const tx = {
        select: () => {
          txSelectIdx += 1;
          if (callIdx === 1 && options.bridgeTxRow) {
            if (txSelectIdx === 1) {
              return selectChain([
                {
                  id: bridgeId,
                  name: "ru-bridge-test",
                  publicIpv4: "45.10.20.10",
                  udpPortStart: 41000,
                  defaultTransport: "wytunnel",
                  frpsEnabled: true,
                  managementApiUrl: "http://host.docker.internal:7605",
                  managementCredentialCiphertext: bridgeCred.ciphertext,
                  managementCredentialNonce: bridgeCred.nonce,
                  managementCredentialAuthTag: bridgeCred.authTag,
                  managementCredentialKeyVersion: bridgeCred.keyVersion,
                  managementEnrolledAt: new Date("2026-11-29T00:00:00Z"),
                  ...options.bridgeTxRow,
                },
              ]);
            }
            if (txSelectIdx === 2) {
              return selectChain(options.frpRoutesExist ? [{ id: routeId }] : []);
            }
            return selectChain(options.activeWytunnelRoutes ?? []);
          }
          return selectChain([]);
        },
        update: () => ({
          set: () => ({
            where: () => Promise.resolve(),
          }),
        }),
      };
      return fn(tx);
    },
  } as unknown as Database;

  return { db, baseRow, auditInserts, bridgeUpdates };
}

type AgentStatusOptions = {
  frps?: { enabled?: boolean; reachable: boolean };
  proxies?: unknown[];
  wytunnel?: unknown[];
};

const agentStatus = (over: AgentStatusOptions = {}) => ({
  bridgeId,
  agentVersion: "0.2.0",
  apiVersion: 1,
  observedAt: "2026-11-29T00:00:00Z",
  frps: { enabled: true, reachable: true, version: "0.60.0", ...over.frps },
  applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
  proxies: over.proxies ?? [],
  ...(over.wytunnel ? { wytunnel: over.wytunnel } : {}),
  errors: [],
});

const wytunnelInstance = (online: boolean, remotePort = 41000) => ({
  routeId,
  remotePort,
  online,
  registrationMarker: online ? "a".repeat(32) : null,
});

/** Both agents accept and finish every operation; `status` answers /v1/status. */
function agentsFetch(status: unknown, beforeOperation?: () => Promise<void>) {
  const bridgeActions: unknown[] = [];
  let operationId = "";
  let action: unknown = "";
  const reply = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    if (url.endsWith("/server/transport")) {
      return init?.method === "POST"
        ? reply({ id: "op-n", accepted: true }, 202)
        : reply({ available: true, id: "op-n", state: "succeeded", message: "ok" });
    }
    if (url.endsWith("/v1/identity")) {
      return reply({
        bridgeId,
        agentVersion: "0.2.0",
        apiVersion: 1,
        capabilities: ["status.v1", BRIDGE_AGENT_TRANSPORT_CAPABILITY],
      });
    }
    if (url.endsWith("/v1/transport") && init?.method === "POST") {
      await beforeOperation?.();
      const body = parseJsonBody(init);
      operationId = String(body.operationId);
      action = body.action;
      bridgeActions.push(action);
      return reply({ accepted: true, operationId }, 202);
    }
    if (url.includes("/v1/transport?operationId=")) {
      return reply({ state: "succeeded", operationId, action, message: "ok" });
    }
    return status === null ? reply({}, 503) : reply(status);
  }) as typeof fetch;
  return { fetchImpl, bridgeActions };
}

const controllerFor = (db: Database, fetchImpl: typeof fetch) =>
  new BridgeTransportController({
    db,
    keyring,
    managementHosts: ["host.docker.internal"],
    fetchImpl,
    pollIntervalMs: 0,
    postApplyPollDelayMs: 0,
  });

describe("BridgeTransportController frps shutdown", () => {
  const route = { id: routeId, publicUdpPort: 41000 };
  const onlineProxy = {
    proxyId: "awg-route-x",
    remotePort: 41000,
    online: true,
    registrationMarker: "b".repeat(32),
  };

  it.each([
    ["the status cannot be read", null, [], "BRIDGE_STATUS_UNAVAILABLE"],
    ["frps cannot be read", agentStatus({ frps: { reachable: false } }), [], "BRIDGE_STATUS_UNAVAILABLE"],
    ["a proxy entry cannot be read", agentStatus({ proxies: [{ proxyId: "x" }] }), [], "BRIDGE_STATUS_UNAVAILABLE"],
    ["an FRP proxy is online", agentStatus({ proxies: [onlineProxy] }), [], "BRIDGE_FRPS_IN_USE"],
    ["an active route has no WyTunnel client", agentStatus({ wytunnel: [] }), [route], "BRIDGE_FRPS_IN_USE"],
    ["WyTunnel is not reported", agentStatus(), [route], "BRIDGE_FRPS_IN_USE"],
    ["the WyTunnel client is offline", agentStatus({ wytunnel: [wytunnelInstance(false)] }), [route], "BRIDGE_FRPS_IN_USE"],
    ["it listens on another port", agentStatus({ wytunnel: [wytunnelInstance(true, 41001)] }), [route], "BRIDGE_FRPS_IN_USE"],
  ])("is refused when %s", async (_name, status, activeWytunnelRoutes, code) => {
    const { db } = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wytunnel" },
      activeWytunnelRoutes,
    });
    const { fetchImpl, bridgeActions } = agentsFetch(status);
    await expect(
      controllerFor(db, fetchImpl).applyBridgeFrps(admin, bridgeId, false),
    ).rejects.toMatchObject({ statusCode: 409, code });
    expect(bridgeActions).toEqual([]);
  });

  it("is allowed when every active route is online through WyTunnel", async () => {
    const { db } = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wytunnel" },
      activeWytunnelRoutes: [route],
    });
    const { fetchImpl, bridgeActions } = agentsFetch(
      agentStatus({ wytunnel: [wytunnelInstance(true)] }),
    );
    expect((await controllerFor(db, fetchImpl).applyBridgeFrps(admin, bridgeId, false)).ok).toBe(true);
    expect(bridgeActions).toEqual(["set_frps"]);
  });

  it("needs no live status to turn frps on", async () => {
    const { db } = makeFakeDb({ bridgeTxRow: { frpsEnabled: false } });
    const { fetchImpl } = agentsFetch(null);
    expect((await controllerFor(db, fetchImpl).applyBridgeFrps(admin, bridgeId, true)).ok).toBe(true);
  });

  it("is refused while another transport change runs on the bridge, and works afterwards", async () => {
    const { db } = makeFakeDb({ bridgeTxRow: { defaultTransport: "wytunnel" } });
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started = () => {};
    const running = new Promise<void>((resolve) => { started = resolve; });
    const { fetchImpl, bridgeActions } = agentsFetch(agentStatus(), () => {
      started();
      return gate;
    });
    const controller = controllerFor(db, fetchImpl);
    const apply = controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    await running;
    await expect(controller.applyBridgeFrps(admin, bridgeId, false)).rejects.toMatchObject({
      statusCode: 409,
      code: "BRIDGE_TRANSPORT_BUSY",
    });
    release();
    await apply;
    expect(bridgeActions).not.toContain("set_frps");
    await expect(
      controller.applyRouteTransport(admin, routeId, { mode: "stop" }),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("BridgeTransportController connected", () => {
  it.each([
    ["a healthy stream", agentStatus({ wytunnel: [wytunnelInstance(true)] }), 10, true],
    ["no healthy stream", agentStatus({ wytunnel: [wytunnelInstance(false)] }), 10, false],
    ["no client instance", agentStatus({ wytunnel: [] }), 10, false],
    ["no WyTunnel report", agentStatus(), 10, null],
    ["an unreadable status", null, 10, null],
    ["direct mode", agentStatus({ wytunnel: [wytunnelInstance(true)] }), 0, null],
  ])("with %s never changes the result itself", async (_name, status, poolSize, connected) => {
    const { db, baseRow } = makeFakeDb({});
    baseRow.transportConfigJson = {
      ...(baseRow.transportConfigJson as Record<string, unknown>),
      poolSize,
    };
    const result = await controllerFor(db, agentsFetch(status).fetchImpl)
      .applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(result.ok).toBe(true);
    expect(result.rolledBack).toBeUndefined();
    expect(result.connected).toBe(connected);
  });

  it("is left out when WyTunnel was not applied", async () => {
    const { db } = makeFakeDb({});
    const result = await controllerFor(db, agentsFetch(null).fetchImpl)
      .applyRouteTransport(admin, routeId, { mode: "stop" });
    expect(result).not.toHaveProperty("connected");
  });
});

describe("BridgeTransportController", () => {
  it("executes 4-step wytunnel cutover with explicit nodePrimaryIp and records audit event", async () => {
    const { db, auditInserts } = makeFakeDb({});
    const nodePayloads: Array<Record<string, unknown>> = [];
    const bridgePayloads: Array<Record<string, unknown>> = [];
    let currentBridgeOpId = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ available: true, id: "op-node-1", state: "succeeded", message: "node ok" }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        nodePayloads.push(parseJsonBody(init));
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-1", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.0",
              apiVersion: 1,
              capabilities: ["status.v1", BRIDGE_AGENT_TRANSPORT_CAPABILITY],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        currentBridgeOpId = String(body.operationId);
        bridgePayloads.push(body);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), { status: 202 }),
        );
      }
      if (url.includes("/v1/transport?operationId=") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: "succeeded",
              operationId: currentBridgeOpId,
              action: "apply_wytunnel",
              message: "bridge ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/status")) {
        return Promise.resolve(new Response("{}", { status: 503 }));
      }
      return Promise.reject(new Error(`Unexpected fetch ${method} ${url}`));
    }) as unknown as typeof fetch;

    const controller = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.1.0",
          version: "0.1.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.1.0",
          publishedAt: "2026-11-29T00:00:00Z",
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });

    const result = await controller.applyRouteTransport(admin, routeId, { mode: "apply" });

    expect(result.ok).toBe(true);
    expect(result.rolledBack).toBeUndefined();
    expect(result.nodeTargetIp).toBe("45.10.20.40");
    expect(result.steps.map((s) => `${s.target}:${s.action}`)).toEqual([
      "node:stage_wytunnel",
      "bridge:stage_wytunnel",
      "node:stop_frpc",
      "bridge:apply_wytunnel",
    ]);
    expect(nodePayloads[0]).toMatchObject({
      action: "stage_wytunnel",
      nodePrimaryIp: "45.10.20.40",
      handshakeMode: "tls_client_hello",
      handshakeSni: "cdn.example.com",
    });
    expect(bridgePayloads[1]).toMatchObject({
      action: "apply_wytunnel",
      nodeIp: "45.10.20.40",
      transportPort: 14100,
    });
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0]).toMatchObject({
      action: "admin.bridge-route.transport-apply",
      metadata: expect.objectContaining({ ok: true, rolledBack: false }) as Record<string, unknown>,
    });
  });

  it("refuses to apply a saved FEC value the hosts do not support, before changing them", async () => {
    const { db, baseRow, auditInserts } = makeFakeDb({});
    baseRow.transportConfigJson = {
      ...(baseRow.transportConfigJson as Record<string, unknown>),
      fec: { k: 100, m: 20 },
    };
    const posts: string[] = [];
    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (init?.method === "POST") posts.push(url);
      if (url.endsWith("/server/transport")) {
        return Promise.resolve(new Response(JSON.stringify({ available: true }), { status: 200 }));
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.0",
              apiVersion: 1,
              capabilities: ["status.v1", BRIDGE_AGENT_TRANSPORT_CAPABILITY],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch ${url}`));
    }) as unknown as typeof fetch;
    const controller = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });

    await expect(
      controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "WYTUNNEL_FEC_UNSUPPORTED" });
    expect(posts).toEqual([]);
    expect(auditInserts).toEqual([]);
  });

  it("rolls back to frpc when bridge apply_wytunnel fails after stop_frpc", async () => {
    const { db } = makeFakeDb({});
    const nodeActions: string[] = [];
    let currentBridgeOpId = "";
    let lastBridgeAction = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ available: true, id: "op-node-1", state: "succeeded", message: "ok" }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        const body = parseJsonBody(init);
        const action = typeof body.action === "string" ? body.action : "";
        nodeActions.push(action);
        if (action === "start_frpc") {
          expect(body.removeWytunnel).toBe(false);
        }
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-1", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        currentBridgeOpId = String(body.operationId);
        lastBridgeAction = typeof body.action === "string" ? body.action : "";
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), { status: 202 }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        const state = lastBridgeAction === "apply_wytunnel" ? "failed" : "succeeded";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state,
              operationId: currentBridgeOpId,
              action: lastBridgeAction,
              message: state === "failed" ? "port busy" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const controller = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });

    const result = await controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.steps.at(-1)).toMatchObject({
      target: "node",
      action: "rollback_start_frpc",
      ok: true,
    });
    expect(nodeActions).toEqual(["stage_wytunnel", "stop_frpc", "start_frpc"]);
  });

  it("cuts back to frp_tcp, auto-enabling frps if disabled, and stops even with hostname publicHost", async () => {
    const { db, baseRow, bridgeUpdates } = makeFakeDb({});
    baseRow.routeTransport = "frp_tcp";
    baseRow.frpsEnabled = false;
    baseRow.nodePublicHost = "node.example.com";
    baseRow.transportConfigJson = {};

    const nodePayloads: Array<Record<string, unknown>> = [];
    let currentBridgeOpId = "";
    let lastBridgeAction = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ available: true, id: "op-n", state: "succeeded", message: "ok" }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        nodePayloads.push(parseJsonBody(init));
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-n", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        currentBridgeOpId = String(body.operationId);
        lastBridgeAction = typeof body.action === "string" ? body.action : "";
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), { status: 202 }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ state: "succeeded", operationId: currentBridgeOpId, action: lastBridgeAction, message: "ok" }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const controller = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });

    const frpResult = await controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(frpResult.ok).toBe(true);
    expect(frpResult.steps.map((s) => `${s.target}:${s.action}`)).toEqual([
      "bridge:stop_wytunnel",
      "bridge:set_frps",
      "node:start_frpc",
    ]);
    expect(nodePayloads[0]).toMatchObject({ action: "start_frpc", removeWytunnel: true });
    expect(bridgeUpdates[0]).toMatchObject({ frpsEnabled: true });

    const stopResult = await controller.applyRouteTransport(admin, routeId, { mode: "stop" });
    expect(stopResult.ok).toBe(true);
    expect(stopResult.steps.map((s) => `${s.target}:${s.action}`)).toEqual([
      "bridge:stop_wytunnel",
      "node:stop_all",
    ]);
  });

  it("refuses disabling frps when frp_tcp default or FRP routes exist, and applies when clear", async () => {
    const conflictDefault = makeFakeDb({ bridgeTxRow: { defaultTransport: "frp_tcp" } });
    const fetchMock = vi.fn(() => Promise.resolve(new Response("{}", { status: 503 }))) as unknown as typeof fetch;
    const ctrl1 = new BridgeTransportController({
      db: conflictDefault.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: fetchMock,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(ctrl1.applyBridgeFrps(admin, bridgeId, false)).rejects.toMatchObject({
      statusCode: 409,
      code: "BRIDGE_FRPS_DISABLED_CONFLICT",
    });

    const conflictRoutes = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wytunnel" },
      frpRoutesExist: true,
    });
    const ctrl2 = new BridgeTransportController({
      db: conflictRoutes.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: fetchMock,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(ctrl2.applyBridgeFrps(admin, bridgeId, false)).rejects.toMatchObject({
      statusCode: 409,
      code: "BRIDGE_FRPS_ROUTES_EXIST",
    });

    const clean = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wytunnel", frpsEnabled: true },
      frpRoutesExist: false,
    });
    let opId = "";
    const okFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && init?.method === "POST") {
        const body = parseJsonBody(init);
        expect(body.enabled).toBe(false);
        opId = String(body.operationId);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: opId }), { status: 202 }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ state: "succeeded", operationId: opId, action: "set_frps", message: "disabled" }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/status")) {
        return Promise.resolve(new Response(JSON.stringify(agentStatus()), { status: 200 }));
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const ctrl3 = new BridgeTransportController({
      db: clean.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: okFetch,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    const res = await ctrl3.applyBridgeFrps(admin, bridgeId, false);
    expect(res).toEqual({
      ok: true,
      bridgeId,
      frpsEnabled: false,
      message: "disabled",
    });
    expect(clean.bridgeUpdates[0]).toMatchObject({ frpsEnabled: false });
  });
});
