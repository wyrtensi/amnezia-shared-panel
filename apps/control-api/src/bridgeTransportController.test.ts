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
  routeTransport: "frp_tcp" | "wytunnel" | "wypie";
  transportPort: number | null;
  reverseTransportPort?: number | null;
  transportConfigJson: unknown;
  observedTelemetry?: unknown;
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

  it("gates reverse/auto on wytunnel.bidirectional.v1 and >= 0.3.0, stages both binaries first, and rolls back to wytunnel on existing wytunnel route", async () => {
    // 1. Rejects reverse/auto when bridge or node lacks capability or version < 0.3.0
    const oldSetup = makeFakeDb({});
    oldSetup.baseRow.transportConfigJson = { connectMode: "auto", poolSize: 10 };
    const oldFetch = vi.fn((input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith("/server/transport")) {
        return Promise.resolve(
          new Response(JSON.stringify({ available: true, capabilities: [] }), { status: 200 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.2.1",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const oldCtrl = new BridgeTransportController({
      db: oldSetup.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.3.0",
          version: "0.3.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.3.0",
          publishedAt: null,
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl: oldFetch,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(oldCtrl.applyRouteTransport(admin, routeId, { mode: "apply" })).rejects.toMatchObject({
      code: "BRIDGE_TRANSPORT_UNSUPPORTED",
    });

    // 2. Two-phase staging + WyTunnel rollback (no start_frpc!) on WyTunnel-only bridge when bridge.apply_wytunnel fails
    const wtOnly = makeFakeDb({});
    wtOnly.baseRow.frpsEnabled = false;
    wtOnly.baseRow.observedTelemetry = {
      mode: "pool",
      connectMode: "reverse",
      activeDirection: "reverse",
      healthyStreams: 10,
      targetStreams: 10,
    };
    wtOnly.baseRow.transportConfigJson = {
      connectMode: "auto",
      poolSize: 10,
      autoPreferredDirection: "forward",
      autoFailoverDelaySec: 15,
      autoFailback: true,
      autoFailbackProbeSec: 120,
      reverseTransportPort: 14114,
      nodeTargetIp: "45.10.20.40",
    };
    const nodeActions: string[] = [];
    const nodePayloads: Array<Record<string, unknown>> = [];
    let bridgeOp = "";
    let lastBridgeAction = "";
    const modernFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1"],
              id: "op-n",
              state: "succeeded",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        const body = parseJsonBody(init);
        nodeActions.push(String(body.action));
        nodePayloads.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: "op-n", accepted: true }), { status: 202 }));
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.3.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1", "wytunnel.bidirectional.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        bridgeOp = String(body.operationId);
        lastBridgeAction = String(body.action);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: bridgeOp }), { status: 202 }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        const state = lastBridgeAction === "apply_wytunnel" ? "failed" : "succeeded";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state,
              operationId: bridgeOp,
              action: lastBridgeAction,
              message: state === "failed" ? "reverse port busy" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const modernCtrl = new BridgeTransportController({
      db: wtOnly.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.3.0",
          version: "0.3.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.3.0",
          publishedAt: null,
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl: modernFetch,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    const res = await modernCtrl.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(false);
    expect(res.rolledBack).toBe(true);
    expect(res.steps.map((s) => `${s.target}:${s.action}`)).toEqual([
      "bridge:stage_wytunnel",
      "node:download_wytunnel",
      "node:stage_wytunnel",
      "bridge:apply_wytunnel",
      "node:rollback_wytunnel",
    ]);
    expect(nodeActions).not.toContain("start_frpc");
    // Every node transport POST (including download_wytunnel) must include routeId
    expect(nodePayloads).toHaveLength(3);
    for (const payload of nodePayloads) {
      expect(payload.routeId).toBe(routeId);
    }
    expect(nodePayloads[0]).toMatchObject({ action: "download_wytunnel", routeId, version: "v0.3.0" });
    // Rollback preserves prior observed reverse mode (including poolMode: true) instead of downgrading to forward-only
    expect(nodePayloads[2]).toMatchObject({
      action: "stage_wytunnel",
      routeId,
      poolMode: true,
      connectMode: "reverse",
      poolSize: 10,
      reverseTransportPort: 14114,
    });

    // 2b. Switching from live reverse route to forward direct (poolSize: 0) still rolls back with poolMode: true
    const directFallbackDb = makeFakeDb({});
    directFallbackDb.baseRow.frpsEnabled = false;
    directFallbackDb.baseRow.observedTelemetry = {
      mode: "pool",
      connectMode: "reverse",
      activeDirection: "reverse",
      healthyStreams: 8,
      targetStreams: 8,
    };
    directFallbackDb.baseRow.transportConfigJson = {
      connectMode: "forward",
      poolSize: 0,
      nodeTargetIp: "45.10.20.40",
    };
    nodePayloads.length = 0;
    const directFallbackCtrl = new BridgeTransportController({
      db: directFallbackDb.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.3.0",
          version: "0.3.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.3.0",
          publishedAt: null,
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl: modernFetch,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    const directRes = await directFallbackCtrl.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(directRes.ok).toBe(false);
    expect(directRes.rolledBack).toBe(true);
    expect(nodePayloads[2]).toMatchObject({
      action: "stage_wytunnel",
      routeId,
      poolMode: true,
      connectMode: "reverse",
      poolSize: 8,
    });

    // 3. Rejects reverse/auto when wytunnel release is older than 0.3.0
    const oldWtReleaseCtrl = new BridgeTransportController({
      db: wtOnly.db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.2.1",
          version: "0.2.1",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.2.1",
          publishedAt: null,
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl: modernFetch,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(
      oldWtReleaseCtrl.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({
      code: "WYTUNNEL_VERSION_UNSUPPORTED",
    });

    // 4. Maps reverse port unique index conflict to 409 BRIDGE_REVERSE_PORT_CONFLICT
    const { mapBridgeConstraintError } = await import("./bridgeRepository.js");
    const mapped = mapBridgeConstraintError({
      cause: { code: "23505", constraint_name: "vpn_bridge_routes_bridge_reverse_port_uidx" },
    });
    expect(mapped).toMatchObject({
      statusCode: 409,
      code: "BRIDGE_REVERSE_PORT_CONFLICT",
    });
  });

  it("falls back to rollback_wytunnel when rollback_start_frpc reports FRPC_UNIT_NOT_INSTALLED", async () => {
    const { db, baseRow } = makeFakeDb({});
    baseRow.frpsEnabled = true;
    baseRow.observedTelemetry = null;
    baseRow.transportConfigJson = {
      connectMode: "forward",
      poolSize: 10,
      nodeTargetIp: "45.10.20.40",
    };

    const nodeActions: string[] = [];
    let lastNodeAction = "";
    let currentBridgeOpId = "";
    let lastBridgeAction = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        const failedFrpc = lastNodeAction === "start_frpc";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1"],
              id: "op-node-fb",
              state: failedFrpc ? "failed" : "succeeded",
              message: failedFrpc ? "FRPC_UNIT_NOT_INSTALLED" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        const body = parseJsonBody(init);
        lastNodeAction = typeof body.action === "string" ? body.action : "";
        nodeActions.push(lastNodeAction);
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-fb", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.3.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1", "wytunnel.bidirectional.v1"],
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
              message: state === "failed" ? "bridge apply failed" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const ctrl = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    const res = await ctrl.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(false);
    expect(res.rolledBack).toBe(true);
    expect(nodeActions).toEqual([
      "download_wytunnel",
      "stage_wytunnel",
      "stop_frpc",
      "start_frpc",
      "stage_wytunnel",
    ]);
    expect(res.steps.map((s) => `${s.target}:${s.action}:${s.ok}`)).toEqual([
      "bridge:stage_wytunnel:true",
      "node:download_wytunnel:true",
      "node:stage_wytunnel:true",
      "node:stop_frpc:true",
      "bridge:apply_wytunnel:false",
      "node:rollback_start_frpc:false",
      "node:rollback_wytunnel:true",
    ]);
  });

  it("mirrors TX/RX wire transports between bridge and node, delivers PSK without auditing it, and reports connected for pure raw poolSize 0", async () => {
    const pskHex = "a".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const { db, baseRow, auditInserts } = makeFakeDb({});
    Object.assign(baseRow, {
      transportPskCiphertext: encPsk.ciphertext,
      transportPskNonce: encPsk.nonce,
      transportPskAuthTag: encPsk.authTag,
      transportPskKeyVersion: encPsk.keyVersion,
      transportConfigJson: {
        poolSize: 0,
        txTransport: "esp",
        rxTransport: "l2tpv3",
        fallbackTxTransports: ["l2tpv3"],
        fallbackRxTransports: ["esp"],
        fallbackDelaySec: 8,
        fallbackFailback: false,
        fallbackProbeSec: 45,
        cipher: "none",
        nodeTargetIp: "45.10.20.40",
      },
    });

    const nodePayloads: Array<Record<string, unknown>> = [];
    const bridgePayloads: Array<Record<string, unknown>> = [];
    let currentBridgeOpId = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1", "wytunnel.raw_transports.v1"],
              id: "op-node-raw",
              state: "succeeded",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        nodePayloads.push(parseJsonBody(init));
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-raw", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.4.0",
              apiVersion: 1,
              capabilities: [
                "status.v1",
                "transport.v1",
                "wytunnel.bidirectional.v1",
                "wytunnel.raw_transports.v1",
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        bridgePayloads.push(body);
        currentBridgeOpId = String(body.operationId);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
            status: 202,
          }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: "succeeded",
              operationId: currentBridgeOpId,
              action: "apply_wytunnel",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/status")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.4.0",
              apiVersion: 1,
              observedAt: "2026-12-08T00:00:00Z",
              frps: { enabled: true, reachable: true, version: "0.60.0" },
              applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
              proxies: [],
              wytunnel: [
                {
                  routeId,
                  remotePort: 41000,
                  online: true,
                  registrationMarker: null,
                  telemetry: {
                    version: "0.4.0",
                    mode: "pool",
                    txTransport: "esp",
                    rxTransport: "l2tpv3",
                    activeTxTransport: "esp",
                    activeRxTransport: "l2tpv3",
                    targetStreams: 1,
                    healthyStreams: 1,
                  },
                },
              ],
              errors: [],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch ${method} ${url}`));
    }) as unknown as typeof fetch;

    const ctrl = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.4.0",
          version: "0.4.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.4.0",
          publishedAt: "2026-12-08T00:00:00Z",
          source: "github" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });

    const result = await ctrl.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(result.ok).toBe(true);
    expect(result.connected).toBe(true);

    const nodeStage = nodePayloads.find((p) => p.action === "stage_wytunnel");
    const bridgeApply = bridgePayloads.find((p) => p.action === "apply_wytunnel");
    expect(nodeStage).toMatchObject({
      txTransport: "l2tpv3",
      rxTransport: "esp",
      fallbackTxTransports: ["esp"],
      fallbackRxTransports: ["l2tpv3"],
      fallbackDelaySec: 8,
      fallbackFailback: false,
      fallbackProbeSec: 45,
      cipher: "none",
      psk: pskHex,
    });
    expect(bridgeApply).toMatchObject({
      txTransport: "esp",
      rxTransport: "l2tpv3",
      fallbackTxTransports: ["l2tpv3"],
      fallbackRxTransports: ["esp"],
      fallbackDelaySec: 8,
      fallbackFailback: false,
      fallbackProbeSec: 45,
      cipher: "none",
      psk: pskHex,
    });
    expect(JSON.stringify(auditInserts)).not.toContain(pskHex);
  });

  it("gates ESP/L2TPv3 routes on wytunnel.raw_transports.v1 capability and WyTunnel >= v0.4.0", async () => {
    const { db, baseRow } = makeFakeDb({});
    baseRow.transportConfigJson = {
      txTransport: "esp",
      rxTransport: "esp",
      poolSize: 0,
      nodeTargetIp: "45.10.20.40",
    };

    const makeFetch = (bridgeCaps: string[], nodeCaps: string[]) =>
      vi.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input);
        if (url.endsWith("/server/transport")) {
          return Promise.resolve(
            new Response(JSON.stringify({ available: true, capabilities: nodeCaps }), {
              status: 200,
            }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.3.0",
                apiVersion: 1,
                capabilities: bridgeCaps,
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch ${url}`));
      }) as unknown as typeof fetch;

    const ctrlNoBridgeCap = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: makeFetch(
        ["status.v1", "transport.v1", "wytunnel.bidirectional.v1"],
        ["wytunnel.bidirectional.v1", "wytunnel.raw_transports.v1"],
      ),
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(
      ctrlNoBridgeCap.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "BRIDGE_TRANSPORT_UNSUPPORTED" });

    const ctrlOldVersion = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wytunnelRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wytunnel",
          tag: "v0.3.0",
          version: "0.3.0",
          htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.3.0",
          publishedAt: null,
          source: "fallback" as const,
          assets: { amd64: null, arm64: null },
        }),
      fetchImpl: makeFetch(
        ["status.v1", "transport.v1", "wytunnel.raw_transports.v1"],
        ["wytunnel.raw_transports.v1"],
      ),
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    await expect(
      ctrlOldVersion.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "WYTUNNEL_VERSION_UNSUPPORTED" });
  });

  it("preserves prior raw/asymmetric wire config and PSK when rolling back node after bridge apply failure", async () => {
    const pskHex = "c".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const { db, baseRow } = makeFakeDb({});
    Object.assign(baseRow, {
      frpsEnabled: false,
      transportPskCiphertext: encPsk.ciphertext,
      transportPskNonce: encPsk.nonce,
      transportPskAuthTag: encPsk.authTag,
      transportPskKeyVersion: encPsk.keyVersion,
      observedTelemetry: {
        mode: "pool",
        healthyStreams: 1,
        targetStreams: 1,
        txTransport: "esp",
        rxTransport: "l2tpv3",
        fallbackTxTransports: ["l2tpv3"],
        fallbackRxTransports: ["esp"],
        activeTxTransport: "esp",
        activeRxTransport: "l2tpv3",
        cipher: "none",
      },
      // Operator tries switching from ESP/L2TPv3 back to pure FakeTCP, but bridge apply fails.
      transportConfigJson: {
        txTransport: "faketcp",
        rxTransport: "faketcp",
        poolSize: 10,
        nodeTargetIp: "45.10.20.40",
      },
    });

    const nodePayloads: Array<Record<string, unknown>> = [];
    let currentBridgeOpId = "";
    let lastBridgeAction = "";
    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1", "wytunnel.raw_transports.v1"],
              id: "op-node-rb",
              state: "succeeded",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        nodePayloads.push(parseJsonBody(init));
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-rb", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.4.0",
              apiVersion: 1,
              capabilities: [
                "status.v1",
                "transport.v1",
                "wytunnel.bidirectional.v1",
                "wytunnel.raw_transports.v1",
              ],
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
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
            status: 202,
          }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        const failed = lastBridgeAction === "apply_wytunnel";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: failed ? "failed" : "succeeded",
              operationId: currentBridgeOpId,
              action: lastBridgeAction,
              message: failed ? "bridge apply error" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const ctrl = new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    });
    const res = await ctrl.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(false);
    expect(res.rolledBack).toBe(true);
    const rollbackCall = nodePayloads.at(-1);
    expect(rollbackCall).toMatchObject({
      action: "stage_wytunnel",
      routeId,
      txTransport: "l2tpv3",
      rxTransport: "esp",
      fallbackTxTransports: ["esp"],
      fallbackRxTransports: ["l2tpv3"],
      cipher: "none",
      psk: pskHex,
    });
  });

  it("restores frpc when apply_wypie fails on bridge and marks rolledBack false if restore fails", async () => {
    const pskHex = "d".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const makeFetch = (startFrpcOk: boolean) => {
      const nodeActions: string[] = [];
      let currentBridgeOpId = "";
      let lastBridgeAction = "";
      let lastNodeAction = "";
      const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/server/transport") && method === "GET") {
          const failed = lastNodeAction === "start_frpc" && !startFrpcOk;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                available: true,
                capabilities: ["wypie.v1", "wytunnel.bidirectional.v1"],
                id: "op-wp-node",
                state: failed ? "failed" : "succeeded",
                message: failed ? "frpc restore failed" : "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/server/transport") && method === "POST") {
          const body = parseJsonBody(init);
          lastNodeAction = typeof body.action === "string" ? body.action : "";
          nodeActions.push(lastNodeAction);
          return Promise.resolve(
            new Response(JSON.stringify({ id: "op-wp-node", accepted: true }), { status: 202 }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.4.0",
                apiVersion: 1,
                capabilities: ["status.v1", "transport.v1", "wypie.v1"],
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
            new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
              status: 202,
            }),
          );
        }
        if (url.includes("/v1/transport?operationId=")) {
          const failed = lastBridgeAction === "apply_wypie";
          return Promise.resolve(
            new Response(
              JSON.stringify({
                state: failed ? "failed" : "succeeded",
                operationId: currentBridgeOpId,
                action: lastBridgeAction,
                message: failed ? "bridge vypie failed" : "ok",
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response("{}", { status: 503 }));
      }) as unknown as typeof fetch;
      return { fetchImpl, nodeActions };
    };

    const setupDb = () => {
      const { db, baseRow } = makeFakeDb({});
      Object.assign(baseRow, {
        routeTransport: "wypie",
        frpsEnabled: true,
        transportPskCiphertext: encPsk.ciphertext,
        transportPskNonce: encPsk.nonce,
        transportPskAuthTag: encPsk.authTag,
        transportPskKeyVersion: encPsk.keyVersion,
        transportConfigJson: { nodeTargetIp: "203.0.113.10" },
      });
      return db;
    };

    const okRun = makeFetch(true);
    const resOk = await new BridgeTransportController({
      db: setupDb(),
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: okRun.fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    }).applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(resOk.ok).toBe(false);
    expect(resOk.rolledBack).toBe(true);
    expect(okRun.nodeActions.slice(-2)).toEqual(["stop_wypie", "start_frpc"]);

    const failRun = makeFetch(false);
    const resFail = await new BridgeTransportController({
      db: setupDb(),
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl: failRun.fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    }).applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(resFail.ok).toBe(false);
    expect(resFail.rolledBack).toBeFalsy();
  });

  it("aborts wypie -> wytunnel cutover if stop_wypie fails on bridge", async () => {
    const pskHex = "e".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const { db, baseRow } = makeFakeDb({});
    Object.assign(baseRow, {
      transport: "wytunnel",
      frpsEnabled: false,
      transportPskCiphertext: encPsk.ciphertext,
      transportPskNonce: encPsk.nonce,
      transportPskAuthTag: encPsk.authTag,
      transportPskKeyVersion: encPsk.keyVersion,
      transportConfigJson: { poolSize: 10, nodeTargetIp: "203.0.113.10" },
    });
    const bridgeActions: string[] = [];
    let currentBridgeOpId = "";
    let lastBridgeAction = "";
    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1", "wypie.v1"],
              id: "op-node-ok",
              state: "succeeded",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-ok", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.4.0",
              apiVersion: 1,
              capabilities: ["status.v1", "transport.v1", "wytunnel.bidirectional.v1", "wypie.v1"],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        currentBridgeOpId = String(body.operationId);
        lastBridgeAction = typeof body.action === "string" ? body.action : "";
        bridgeActions.push(lastBridgeAction);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
            status: 202,
          }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        const failed = lastBridgeAction === "stop_wypie";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: failed ? "failed" : "succeeded",
              operationId: currentBridgeOpId,
              action: lastBridgeAction,
              message: failed ? "cannot stop wypie" : "ok",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const res = await new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    }).applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(false);
    expect(bridgeActions).toContain("stop_wypie");
    expect(bridgeActions).not.toContain("apply_wytunnel");
  });

  it("propagates HMAC downloadBaseUrl, downloadToken, and arch SHA-256s on WyPie apply without leaking token to audit", async () => {
    const pskHex = "1".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const shaAmd64 = "a".repeat(64);
    const shaArm64 = "b".repeat(64);
    const { db, baseRow, auditInserts } = makeFakeDb({});
    Object.assign(baseRow, {
      routeTransport: "wypie",
      transportPort: 15100,
      frpsEnabled: true,
      transportPskCiphertext: encPsk.ciphertext,
      transportPskNonce: encPsk.nonce,
      transportPskAuthTag: encPsk.authTag,
      transportPskKeyVersion: encPsk.keyVersion,
      transportConfigJson: { enableEsp: true, nodeTargetIp: "45.10.20.99" },
    });

    const bridgePayloads: Array<Record<string, unknown>> = [];
    const nodePayloads: Array<Record<string, unknown>> = [];
    let currentBridgeOpId = "";
    let lastBridgeAction = "";

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/server/transport") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              capabilities: ["wytunnel.bidirectional.v1", "wytunnel.raw_transports.v1", "wypie.v1"],
              id: "op-node-wp",
              state: "succeeded",
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/server/transport") && method === "POST") {
        nodePayloads.push(parseJsonBody(init));
        return Promise.resolve(
          new Response(JSON.stringify({ id: "op-node-wp", accepted: true }), { status: 202 }),
        );
      }
      if (url.endsWith("/v1/identity")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.5.0",
              apiVersion: 1,
              capabilities: [
                "status.v1",
                "transport.v1",
                "wytunnel.bidirectional.v1",
                "wytunnel.raw_transports.v1",
                "wypie.v1",
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/transport") && method === "POST") {
        const body = parseJsonBody(init);
        currentBridgeOpId = String(body.operationId);
        lastBridgeAction = String(body.action);
        bridgePayloads.push(body);
        return Promise.resolve(
          new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
            status: 202,
          }),
        );
      }
      if (url.includes("/v1/transport?operationId=")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: "succeeded",
              operationId: currentBridgeOpId,
              action: lastBridgeAction,
              message: "ok",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/v1/status")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              bridgeId,
              agentVersion: "0.5.0",
              apiVersion: 1,
              observedAt: "2026-12-30T00:00:00Z",
              frps: { enabled: true, reachable: true, version: "0.60.0" },
              applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
              proxies: [],
              wypie: [
                {
                  routeId,
                  remotePort: 41000,
                  online: true,
                  registrationMarker: "wp-reg-1",
                },
              ],
              errors: [],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 503 }));
    }) as unknown as typeof fetch;

    const fakeToken = "1.eyJ0YWciOiJ2MS4wLjEifQ.fake_hmac_sig_0123456789";
    const res = await new BridgeTransportController({
      db,
      keyring,
      managementHosts: ["host.docker.internal"],
      wypieRelease: () =>
        Promise.resolve({
          repository: "wyrtensi/wypie",
          tag: "v1.0.1",
          version: "1.0.1",
          htmlUrl: "https://github.com/wyrtensi/wypie/releases/tag/v1.0.1",
          publishedAt: null,
          source: "local_dir" as const,
          isPrivate: true,
          assets: {
            amd64: {
              name: "wypie-linux-amd64-musl.tar.gz",
              url: "https://github.com/wyrtensi/wypie/releases/tag/v1.0.1",
              size: 1024,
              sha256: shaAmd64,
            },
            arm64: {
              name: "wypie-linux-arm64-musl.tar.gz",
              url: "https://github.com/wyrtensi/wypie/releases/tag/v1.0.1",
              size: 1024,
              sha256: shaArm64,
            },
          },
        }),
      wypieArtifacts: {
        isAvailable: () => true,
        artifactBaseUrl: "https://direct.example.test",
        mintToken: () => fakeToken,
        verifyToken: () => true,
        loadArtifact: () => Promise.resolve(null),
        createDownloadGrant: () =>
          Promise.resolve({
            downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
            downloadToken: fakeToken,
            sha256Amd64: shaAmd64,
            sha256Arm64: shaArm64,
          }),
      },
      fetchImpl,
      pollIntervalMs: 0,
      postApplyPollDelayMs: 0,
    }).applyRouteTransport(admin, routeId, { mode: "apply" });

    expect(res.ok).toBe(true);
    expect(res.connected).toBe(true);
    expect(bridgePayloads.find((p) => p.action === "stage_wypie")).toMatchObject({
      action: "stage_wypie",
      version: "v1.0.1",
      downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
      downloadToken: fakeToken,
      sha256Amd64: shaAmd64,
      sha256Arm64: shaArm64,
    });
    expect(nodePayloads.find((p) => p.action === "download_wypie")).toMatchObject({
      action: "download_wypie",
      version: "v1.0.1",
      downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
      downloadToken: fakeToken,
      sha256Amd64: shaAmd64,
      sha256Arm64: shaArm64,
    });
    expect(nodePayloads.find((p) => p.action === "stage_wypie")).toMatchObject({
      action: "stage_wypie",
      nodePrimaryIp: "45.10.20.99",
    });
    // Legacy bridge-agent without wypie.bidirectional.v1 must NOT receive bridgeIp (strict schema compat).
    expect(bridgePayloads.find((p) => p.action === "apply_wypie")).not.toHaveProperty("bridgeIp");
    // Competing transports stopped cleanly before bridge apply_wypie.
    expect(bridgePayloads.map((p) => p.action)).toEqual([
      "stage_wypie",
      "stop_wytunnel",
      "apply_wypie",
    ]);
    expect(nodePayloads.map((p) => p.action)).toEqual([
      "download_wypie",
      "stage_wypie",
      "stop_wytunnel",
      "stop_frpc",
    ]);
    expect(JSON.stringify(auditInserts)).not.toContain(fakeToken);
    expect(JSON.stringify(auditInserts)).not.toContain(pskHex);
  });

  it("handles all 6 transport cutovers, stop + re-apply, frpsEnabled=false rollback, and applyBridgeFrps with WyPie", async () => {
    const pskHex = "2".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const runScenario = async (opts: {
      target: "frp_tcp" | "wytunnel" | "wypie";
      mode?: "apply" | "stop";
      frpsEnabled: boolean;
      failBridgeAction?: string;
    }) => {
      const { db, baseRow } = makeFakeDb({});
      Object.assign(baseRow, {
        routeTransport: opts.target,
        transportPort: opts.target === "wypie" ? 15100 : opts.target === "wytunnel" ? 14100 : null,
        frpsEnabled: opts.frpsEnabled,
        transportPskCiphertext: encPsk.ciphertext,
        transportPskNonce: encPsk.nonce,
        transportPskAuthTag: encPsk.authTag,
        transportPskKeyVersion: encPsk.keyVersion,
        transportConfigJson:
          opts.target === "wypie"
            ? { nodeTargetIp: "203.0.113.10" }
            : opts.target === "wytunnel"
              ? { poolSize: 10, nodeTargetIp: "203.0.113.10" }
              : {},
      });
      const bridgeActions: Array<Record<string, unknown>> = [];
      const nodeActions: Array<Record<string, unknown>> = [];
      let currentBridgeOpId = "";
      let lastBridgeAction = "";
      const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/server/transport") && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                available: true,
                capabilities: ["wytunnel.bidirectional.v1", "wytunnel.raw_transports.v1", "wypie.v1"],
                id: "op-n",
                state: "succeeded",
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/server/transport") && method === "POST") {
          nodeActions.push(parseJsonBody(init));
          return Promise.resolve(
            new Response(JSON.stringify({ id: "op-n", accepted: true }), { status: 202 }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.5.0",
                apiVersion: 1,
                capabilities: [
                  "status.v1",
                  "transport.v1",
                  "wytunnel.bidirectional.v1",
                  "wytunnel.raw_transports.v1",
                  "wypie.v1",
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/transport") && method === "POST") {
          const body = parseJsonBody(init);
          currentBridgeOpId = String(body.operationId);
          lastBridgeAction = String(body.action);
          bridgeActions.push(body);
          return Promise.resolve(
            new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
              status: 202,
            }),
          );
        }
        if (url.includes("/v1/transport?operationId=")) {
          const failed = opts.failBridgeAction === lastBridgeAction;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                state: failed ? "failed" : "succeeded",
                operationId: currentBridgeOpId,
                action: lastBridgeAction,
                message: failed ? "forced failure" : "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/status")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.5.0",
                apiVersion: 1,
                observedAt: "2026-12-30T00:00:00Z",
                frps: { enabled: opts.frpsEnabled, reachable: opts.frpsEnabled, version: "0.60.0" },
                applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
                proxies: [],
                wytunnel:
                  opts.target === "wytunnel" && opts.mode !== "stop"
                    ? [{ routeId, remotePort: 41000, online: true, registrationMarker: "wt-1" }]
                    : [],
                wypie:
                  opts.target === "wypie" && opts.mode !== "stop"
                    ? [{ routeId, remotePort: 41000, online: true, registrationMarker: "wp-1" }]
                    : [],
                errors: [],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response("{}", { status: 503 }));
      }) as unknown as typeof fetch;

      const ctrl = new BridgeTransportController({
        db,
        keyring,
        managementHosts: ["host.docker.internal"],
        fetchImpl,
        pollIntervalMs: 0,
        postApplyPollDelayMs: 0,
      });
      const result = await ctrl.applyRouteTransport(admin, routeId, {
        mode: opts.mode ?? "apply",
      });
      return { result, bridgeActions, nodeActions };
    };

    // 1. Cutover to frp_tcp when frpsEnabled=false auto-enables frps and removes both wytunnel & wypie.
    const toFrpFromOff = await runScenario({ target: "frp_tcp", frpsEnabled: false });
    expect(toFrpFromOff.result.ok).toBe(true);
    expect(toFrpFromOff.bridgeActions.map((a) => a.action)).toEqual([
      "stop_wytunnel",
      "stop_wypie",
      "set_frps",
    ]);
    expect(toFrpFromOff.nodeActions).toContainEqual(
      expect.objectContaining({
        action: "start_frpc",
        removeWytunnel: true,
        removeWypie: true,
      }),
    );

    // 2. Cutover to frp_tcp when frpsEnabled=true skips set_frps.
    const toFrpFromOn = await runScenario({ target: "frp_tcp", frpsEnabled: true });
    expect(toFrpFromOn.result.ok).toBe(true);
    expect(toFrpFromOn.bridgeActions.map((a) => a.action)).toEqual([
      "stop_wytunnel",
      "stop_wypie",
    ]);

    // 3. Cutover to wytunnel stops wypie cleanly on both hosts before applying wytunnel.
    const toWt = await runScenario({ target: "wytunnel", frpsEnabled: false });
    expect(toWt.result.ok).toBe(true);
    expect(toWt.result.connected).toBe(true);
    expect(toWt.bridgeActions.map((a) => a.action)).toContain("stop_wypie");
    expect(toWt.nodeActions.map((a) => a.action)).toContain("stop_wypie");

    // 4. mode="stop" stops wytunnel + wypie on bridge and stop_all on node; subsequent re-apply succeeds.
    const stopped = await runScenario({ target: "wypie", mode: "stop", frpsEnabled: false });
    expect(stopped.result.ok).toBe(true);
    expect(stopped.bridgeActions.map((a) => a.action)).toEqual(["stop_wytunnel", "stop_wypie"]);
    expect(stopped.nodeActions.map((a) => a.action)).toEqual(["stop_all"]);

    const reapplied = await runScenario({ target: "wypie", mode: "apply", frpsEnabled: false });
    expect(reapplied.result.ok).toBe(true);
    expect(reapplied.result.connected).toBe(true);

    // 5. apply_wypie rollback when frpsEnabled=false stops node wypie, does NOT start_frpc, rolledBack falsy.
    const rbNoFrps = await runScenario({
      target: "wypie",
      frpsEnabled: false,
      failBridgeAction: "apply_wypie",
    });
    expect(rbNoFrps.result.ok).toBe(false);
    expect(rbNoFrps.result.rolledBack).toBeFalsy();
    expect(rbNoFrps.nodeActions.map((a) => a.action)).toContain("stop_wypie");
    expect(rbNoFrps.nodeActions.map((a) => a.action)).not.toContain("start_frpc");

    // 6. applyBridgeFrps(false) succeeds when active route is online via WyPie and fails when offline.
    const route = { id: routeId, publicUdpPort: 41000 };
    const { db: dbWpOn } = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wypie", frpsEnabled: true },
      activeWytunnelRoutes: [route],
    });
    const wpOnlineStatus = {
      ...agentStatus({}),
      wypie: [{ routeId, remotePort: 41000, online: true, registrationMarker: "wp-ok" }],
    };
    const { fetchImpl: wpOnFetch, bridgeActions: wpOnActions } = agentsFetch(wpOnlineStatus);
    expect(
      (await controllerFor(dbWpOn, wpOnFetch).applyBridgeFrps(admin, bridgeId, false)).ok,
    ).toBe(true);
    expect(wpOnActions).toEqual(["set_frps"]);

    const { db: dbWpOff } = makeFakeDb({
      bridgeTxRow: { defaultTransport: "wypie", frpsEnabled: true },
      activeWytunnelRoutes: [route],
    });
    const wpOfflineStatus = {
      ...agentStatus({}),
      wypie: [{ routeId, remotePort: 41000, online: false, registrationMarker: null }],
    };
    const { fetchImpl: wpOffFetch } = agentsFetch(wpOfflineStatus);
    await expect(
      controllerFor(dbWpOff, wpOffFetch).applyBridgeFrps(admin, bridgeId, false),
    ).rejects.toMatchObject({ statusCode: 409, code: "BRIDGE_FRPS_IN_USE" });
  });

  it("gates WyPie reverse/auto on wypie.bidirectional.v1 and >= v1.3.0, and forwards bidirectional fields to node & bridge", async () => {
    const pskHex = "3".repeat(64);
    const encPsk = makeEncrypted(pskHex);

    const makeSetup = (opts: {
      bridgeCaps: string[];
      nodeCaps: string[];
      wypieTag: string;
    }) => {
      const { db, baseRow } = makeFakeDb({});
      Object.assign(baseRow, {
        routeTransport: "wypie",
        transportPort: 15104,
        reverseTransportPort: 15204,
        frpsEnabled: false,
        transportPskCiphertext: encPsk.ciphertext,
        transportPskNonce: encPsk.nonce,
        transportPskAuthTag: encPsk.authTag,
        transportPskKeyVersion: encPsk.keyVersion,
        transportConfigJson: {
          nodeTargetIp: "45.10.20.99",
          connectMode: "auto",
          autoPreferredDirection: "reverse",
          autoFailoverDelaySec: 25,
          autoFailback: false,
          autoFailbackProbeSec: 240,
          reverseTransportPort: 15204,
        },
      });
      const bridgePayloads: Array<Record<string, unknown>> = [];
      const nodePayloads: Array<Record<string, unknown>> = [];
      let currentBridgeOpId = "";
      let lastBridgeAction = "";
      const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/server/transport") && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                available: true,
                capabilities: opts.nodeCaps,
                id: "op-node-bidir",
                state: "succeeded",
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/server/transport") && method === "POST") {
          nodePayloads.push(parseJsonBody(init));
          return Promise.resolve(
            new Response(JSON.stringify({ id: "op-node-bidir", accepted: true }), { status: 202 }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.6.0",
                apiVersion: 1,
                capabilities: opts.bridgeCaps,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/transport") && method === "POST") {
          const body = parseJsonBody(init);
          currentBridgeOpId = String(body.operationId);
          lastBridgeAction = String(body.action);
          bridgePayloads.push(body);
          return Promise.resolve(
            new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
              status: 202,
            }),
          );
        }
        if (url.includes("/v1/transport?operationId=")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                state: "succeeded",
                operationId: currentBridgeOpId,
                action: lastBridgeAction,
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/status")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.6.0",
                apiVersion: 1,
                observedAt: "2026-12-30T00:00:00Z",
                frps: { enabled: false, reachable: false, version: null },
                applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
                proxies: [],
                wypie: [
                  {
                    routeId,
                    remotePort: 41000,
                    online: true,
                    registrationMarker: "wp-bidir-1",
                    telemetry: {
                      version: "1.3.0",
                      mode: "udp_relay",
                      connectMode: "auto",
                      activeDirection: "reverse",
                      failoversTotal: 1,
                      failbacksTotal: 0,
                    },
                  },
                ],
                errors: [],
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
        wypieRelease: () =>
          Promise.resolve({
            repository: "wyrtensi/wypie",
            tag: opts.wypieTag,
            version: opts.wypieTag.replace(/^v/, ""),
            htmlUrl: `https://github.com/wyrtensi/wypie/releases/tag/${opts.wypieTag}`,
            publishedAt: null,
            source: "local_dir" as const,
            isPrivate: true,
            assets: { amd64: null, arm64: null },
          }),
        fetchImpl,
        pollIntervalMs: 0,
        postApplyPollDelayMs: 0,
      });
      return { controller, bridgePayloads, nodePayloads };
    };

    const noBridgeBidir = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1"],
      wypieTag: "v1.3.0",
    });
    await expect(
      noBridgeBidir.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "BRIDGE_TRANSPORT_UNSUPPORTED" });

    const noNodeBidir = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1"],
      nodeCaps: ["wypie.v1"],
      wypieTag: "v1.3.0",
    });
    await expect(
      noNodeBidir.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "NODE_TRANSPORT_UNSUPPORTED" });

    const oldVersion = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1"],
      wypieTag: "v1.2.0",
    });
    await expect(
      oldVersion.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "WYPIE_VERSION_UNSUPPORTED" });

    const okSetup = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1"],
      wypieTag: "v1.3.0",
    });
    const res = await okSetup.controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(true);
    expect(res.connected).toBe(true);
    expect(okSetup.nodePayloads.find((p) => p.action === "stage_wypie")).toMatchObject({
      action: "stage_wypie",
      nodePrimaryIp: "45.10.20.99",
      connectMode: "auto",
      reverseTransportPort: 15204,
      autoPreferredDirection: "reverse",
      autoFailoverDelaySec: 25,
      autoFailback: false,
      autoFailbackProbeSec: 240,
    });
    expect(okSetup.bridgePayloads.find((p) => p.action === "apply_wypie")).toMatchObject({
      action: "apply_wypie",
      nodeIp: "45.10.20.99",
      bridgeIp: "45.10.20.10",
      connectMode: "auto",
      reverseTransportPort: 15204,
      autoPreferredDirection: "reverse",
      autoFailoverDelaySec: 25,
      autoFailback: false,
      autoFailbackProbeSec: 240,
    });
  });

  it("gates WyPie v1.4+ on wypie.synapse.v1 before stopping active routes and assigns :443 endpoints correctly under auto+reverse", async () => {
    const pskHex = "4".repeat(64);
    const encPsk = makeEncrypted(pskHex);

    const makeSetup = (opts: {
      bridgeCaps: string[];
      nodeCaps: string[];
      wypieTag: string;
    }) => {
      const { db, baseRow } = makeFakeDb({});
      Object.assign(baseRow, {
        routeTransport: "wypie",
        transportPort: 15104,
        reverseTransportPort: 15204,
        frpsEnabled: false,
        transportPskCiphertext: encPsk.ciphertext,
        transportPskNonce: encPsk.nonce,
        transportPskAuthTag: encPsk.authTag,
        transportPskKeyVersion: encPsk.keyVersion,
        transportConfigJson: {
          nodeTargetIp: "45.10.20.99",
          connectMode: "auto",
          autoPreferredDirection: "reverse",
          reverseTransportPort: 15204,
          enableSynapse: true,
          l35Protos: ["gre", "sctp"],
          tlsListen: "0.0.0.0:443",
          tlsRemote: "45.10.20.10:443",
          tlsDecoy: "127.0.0.1:8443",
          tlsSni: "cdn.example.com",
          quicBind: "0.0.0.0:443",
          quicRemote: "45.10.20.10:443",
          quicDecoy: "127.0.0.1:8443",
        },
      });
      const bridgePayloads: Array<Record<string, unknown>> = [];
      const nodePayloads: Array<Record<string, unknown>> = [];
      let currentBridgeOpId = "";
      let lastBridgeAction = "";
      const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/server/transport") && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                available: true,
                capabilities: opts.nodeCaps,
                id: "op-node-v14",
                state: "succeeded",
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/server/transport") && method === "POST") {
          nodePayloads.push(parseJsonBody(init));
          return Promise.resolve(
            new Response(JSON.stringify({ id: "op-node-v14", accepted: true }), { status: 202 }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.7.0",
                apiVersion: 1,
                capabilities: opts.bridgeCaps,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/transport") && method === "POST") {
          const body = parseJsonBody(init);
          currentBridgeOpId = String(body.operationId);
          lastBridgeAction = String(body.action);
          bridgePayloads.push(body);
          return Promise.resolve(
            new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
              status: 202,
            }),
          );
        }
        if (url.includes("/v1/transport?operationId=")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                state: "succeeded",
                operationId: currentBridgeOpId,
                action: lastBridgeAction,
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/status")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.7.0",
                apiVersion: 1,
                observedAt: "2027-01-01T00:00:00Z",
                frps: { enabled: false, reachable: false, version: null },
                applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
                proxies: [],
                wypie: [
                  {
                    routeId,
                    remotePort: 41000,
                    online: true,
                    registrationMarker: "wp-v14-1",
                    telemetry: {
                      version: "1.4.0",
                      mode: "udp_relay",
                      synapsePhase: "VerifiedOnline",
                    },
                  },
                ],
                errors: [],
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
        wypieRelease: () =>
          Promise.resolve({
            repository: "wyrtensi/wypie",
            tag: opts.wypieTag,
            version: opts.wypieTag.replace(/^v/, ""),
            htmlUrl: `https://github.com/wyrtensi/wypie/releases/tag/${opts.wypieTag}`,
            publishedAt: null,
            source: "local_dir" as const,
            isPrivate: true,
            assets: { amd64: null, arm64: null },
          }),
        fetchImpl,
        pollIntervalMs: 0,
        postApplyPollDelayMs: 0,
      });
      return { controller, bridgePayloads, nodePayloads };
    };

    // Rolling upgrade: bridge-agent lacks wypie.synapse.v1 -> must reject BEFORE any POST (zero traffic disruption).
    const noBridgeV14 = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      wypieTag: "v1.4.0",
    });
    await expect(
      noBridgeV14.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "BRIDGE_TRANSPORT_UNSUPPORTED" });
    expect(noBridgeV14.bridgePayloads).toEqual([]);
    expect(noBridgeV14.nodePayloads).toEqual([]);

    // Rolling upgrade: node-agent lacks wypie.synapse.v1 -> must reject BEFORE any POST.
    const noNodeV14 = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1"],
      wypieTag: "v1.4.0",
    });
    await expect(
      noNodeV14.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "NODE_TRANSPORT_UNSUPPORTED" });
    expect(noNodeV14.bridgePayloads).toEqual([]);
    expect(noNodeV14.nodePayloads).toEqual([]);

    // Old WyPie binary (< v1.4.0) -> rejected cleanly before any POST.
    const oldBinary = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      wypieTag: "v1.3.0",
    });
    await expect(
      oldBinary.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "WYPIE_VERSION_UNSUPPORTED" });
    expect(oldBinary.bridgePayloads).toEqual([]);
    expect(oldBinary.nodePayloads).toEqual([]);

    // Both agents capable + v1.4.0 + auto/reverse: Bridge listens on :443, Node dials Bridge's :443.
    const okSetup = makeSetup({
      bridgeCaps: ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      nodeCaps: ["wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"],
      wypieTag: "v1.4.0",
    });
    const res = await okSetup.controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(true);
    const bridgeApply = okSetup.bridgePayloads.find((p) => p.action === "apply_wypie");
    const nodeStage = okSetup.nodePayloads.find((p) => p.action === "stage_wypie");
    expect(bridgeApply).toMatchObject({
      tlsListen: "0.0.0.0:443",
      tlsDecoy: "127.0.0.1:8443",
      quicBind: "0.0.0.0:443",
      quicDecoy: "127.0.0.1:8443",
      tlsSni: "cdn.example.com",
    });
    expect(bridgeApply).not.toHaveProperty("tlsRemote");
    expect(bridgeApply).not.toHaveProperty("quicRemote");
    expect(nodeStage).toMatchObject({
      tlsRemote: "45.10.20.10:443",
      quicRemote: "45.10.20.10:443",
      tlsSni: "cdn.example.com",
    });
    expect(nodeStage).not.toHaveProperty("tlsListen");
    expect(nodeStage).not.toHaveProperty("tlsDecoy");
    expect(nodeStage).not.toHaveProperty("quicBind");
    expect(nodeStage).not.toHaveProperty("quicDecoy");

    // Backward compatibility: v1.4 config without wypie.v21.v1 emits ZERO v2.1 keys.
    const v21Keys = [
      "altTlsListen",
      "altTlsRemote",
      "srtpBind",
      "srtpRemote",
      "sshListen",
      "sshRemote",
      "sshDecoy",
      "tcp2Mode",
      "carrierListenerSide",
      "cdnWsListen",
      "cdnWsRemote",
      "cdnWsHost",
      "cdnWsPath",
      "cdnWsTls",
      "cdnWsSpkiPin",
      "turnBind",
      "turnRelay",
      "turnChannel",
      "ipv6AnyipPrefix",
      "ipv6AnyipPeerPrefix",
      "ipv6AnyipPeerAddr",
      "ipv6AnyipZeroHeader",
      "chiralBipartiteAf",
      "pqHybrid",
      "tlsPqClientHello",
      "tlsStreamQuantumBytes",
      "adaptProbeSecs",
      "mirageMode",
      "morphProfile",
      "parasiteProfile",
      "firewallPeerIpv6",
      "firewallTurnRelayIp",
    ];
    for (const key of v21Keys) {
      expect(bridgeApply).not.toHaveProperty(key);
      expect(nodeStage).not.toHaveProperty(key);
    }
  });

  it("gates WyPie v2.1 on wypie.v21.v1 before stopping active routes, honors carrierListenerSide, and inverts IPv6 AnyIP fields", async () => {
    const pskHex = "5".repeat(64);
    const encPsk = makeEncrypted(pskHex);
    const spkiPin = "f".repeat(64);

    const makeSetup = (opts: {
      bridgeCaps: string[];
      nodeCaps: string[];
      wypieTag: string;
      config: Record<string, unknown>;
    }) => {
      const { db, baseRow } = makeFakeDb({});
      Object.assign(baseRow, {
        routeTransport: "wypie",
        transportPort: 15104,
        reverseTransportPort: 15204,
        frpsEnabled: false,
        transportPskCiphertext: encPsk.ciphertext,
        transportPskNonce: encPsk.nonce,
        transportPskAuthTag: encPsk.authTag,
        transportPskKeyVersion: encPsk.keyVersion,
        transportConfigJson: {
          nodeTargetIp: "45.10.20.99",
          ...opts.config,
        },
      });
      const bridgePayloads: Array<Record<string, unknown>> = [];
      const nodePayloads: Array<Record<string, unknown>> = [];
      let currentBridgeOpId = "";
      let lastBridgeAction = "";
      const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/server/transport") && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                available: true,
                capabilities: opts.nodeCaps,
                id: "op-node-v21",
                state: "succeeded",
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/server/transport") && method === "POST") {
          nodePayloads.push(parseJsonBody(init));
          return Promise.resolve(
            new Response(JSON.stringify({ id: "op-node-v21", accepted: true }), { status: 202 }),
          );
        }
        if (url.endsWith("/v1/identity")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.8.0",
                apiVersion: 1,
                capabilities: opts.bridgeCaps,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/transport") && method === "POST") {
          const body = parseJsonBody(init);
          currentBridgeOpId = String(body.operationId);
          lastBridgeAction = String(body.action);
          bridgePayloads.push(body);
          return Promise.resolve(
            new Response(JSON.stringify({ accepted: true, operationId: currentBridgeOpId }), {
              status: 202,
            }),
          );
        }
        if (url.includes("/v1/transport?operationId=")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                state: "succeeded",
                operationId: currentBridgeOpId,
                action: lastBridgeAction,
                message: "ok",
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/v1/status")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bridgeId,
                agentVersion: "0.8.0",
                apiVersion: 1,
                observedAt: "2027-01-02T00:00:00Z",
                frps: { enabled: false, reachable: false, version: null },
                applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
                proxies: [],
                wypie: [
                  {
                    routeId,
                    remotePort: 41000,
                    online: true,
                    registrationMarker: "wp-v21-1",
                    telemetry: {
                      version: "2.1.0",
                      mode: "udp_relay",
                      synapsePhase: "VerifiedOnline",
                      activeMorphProfile: "quic",
                    },
                  },
                ],
                errors: [],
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
        wypieRelease: () =>
          Promise.resolve({
            repository: "wyrtensi/wypie",
            tag: opts.wypieTag,
            version: opts.wypieTag.replace(/^v/, ""),
            htmlUrl: `https://github.com/wyrtensi/wypie/releases/tag/${opts.wypieTag}`,
            publishedAt: null,
            source: "local_dir" as const,
            isPrivate: true,
            assets: { amd64: null, arm64: null },
          }),
        fetchImpl,
        pollIntervalMs: 0,
        postApplyPollDelayMs: 0,
      });
      return { controller, bridgePayloads, nodePayloads };
    };

    const fullV21Config = {
      connectMode: "reverse",
      reverseTransportPort: 15204,
      carrierListenerSide: "node",
      enableSynapse: true,
      enableTcp2: true,
      tcp2Mode: "half-chiral",
      l35Protos: ["gre", "ipcomp", "dccp"],
      altTlsListen: "0.0.0.0:8443",
      altTlsRemote: "45.10.20.99:8443",
      tlsDecoy: "127.0.0.1:9443",
      tlsSni: "alt.example.com",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 1_048_576,
      srtpBind: "0.0.0.0:5004",
      srtpRemote: "45.10.20.99:5004",
      sshListen: "0.0.0.0:2222",
      sshRemote: "45.10.20.99:2222",
      sshDecoy: "127.0.0.1:22",
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "45.10.20.99:8443",
      cdnWsHost: "edge.example.com",
      cdnWsPath: "/ws/v2",
      cdnWsTls: true,
      cdnWsSpkiPin: spkiPin,
      turnBind: "0.0.0.0:3478",
      turnRelay: "45.10.20.99:3478",
      turnChannel: 20_000,
      bridgeIpv6AnyipPrefix: "2001:db8:1::/64",
      nodeIpv6AnyipPrefix: "2001:db8:2::/48",
      bridgeIpv6AnyipAddr: "2001:db8:1::10",
      nodeIpv6AnyipAddr: "2001:db8:2::20",
      ipv6AnyipZeroHeader: true,
      chiralBipartiteAf: true,
      pqHybrid: true,
      adaptProbeSecs: 45,
      mirageMode: "full",
      morphProfile: "quic",
      parasiteProfile: "openssh-git",
    };

    const allBridgeV14 = ["status.v1", "transport.v1", "wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"];
    const allNodeV14 = ["wypie.v1", "wypie.bidirectional.v1", "wypie.synapse.v1"];

    // Missing wypie.v21.v1 on bridge rejects BEFORE any POST.
    const noBridgeV21 = makeSetup({
      bridgeCaps: allBridgeV14,
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.1.0",
      config: fullV21Config,
    });
    await expect(
      noBridgeV21.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "BRIDGE_TRANSPORT_UNSUPPORTED" });
    expect(noBridgeV21.bridgePayloads).toEqual([]);
    expect(noBridgeV21.nodePayloads).toEqual([]);

    // Missing wypie.v21.v1 on node rejects BEFORE any POST.
    const noNodeV21 = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: allNodeV14,
      wypieTag: "v2.1.0",
      config: fullV21Config,
    });
    await expect(
      noNodeV21.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "NODE_TRANSPORT_UNSUPPORTED" });
    expect(noNodeV21.bridgePayloads).toEqual([]);
    expect(noNodeV21.nodePayloads).toEqual([]);

    // Version < 2.1.0 rejects BEFORE any POST.
    const oldBinary = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.0.9",
      config: fullV21Config,
    });
    await expect(
      oldBinary.controller.applyRouteTransport(admin, routeId, { mode: "apply" }),
    ).rejects.toMatchObject({ statusCode: 409, code: "WYPIE_VERSION_UNSUPPORTED" });
    expect(oldBinary.bridgePayloads).toEqual([]);
    expect(oldBinary.nodePayloads).toEqual([]);

    // carrierListenerSide="node" under connectMode="reverse": node gets listeners, bridge gets dialers,
    // Alt-TLS carries tlsDecoy/tlsSni/tlsPqClientHello/tlsStreamQuantumBytes, and IPv6 AnyIP is inverted cleanly.
    const okSetup = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.1.0",
      config: fullV21Config,
    });
    const res = await okSetup.controller.applyRouteTransport(admin, routeId, { mode: "apply" });
    expect(res.ok).toBe(true);
    const nodeStage = okSetup.nodePayloads.find((p) => p.action === "stage_wypie");
    const bridgeApply = okSetup.bridgePayloads.find((p) => p.action === "apply_wypie");

    expect(nodeStage).toMatchObject({
      l35Protos: ["gre", "ipcomp", "dccp"],
      tcp2Mode: "half-chiral",
      altTlsListen: "0.0.0.0:8443",
      tlsDecoy: "127.0.0.1:9443",
      tlsSni: "alt.example.com",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 1_048_576,
      srtpBind: "0.0.0.0:5004",
      sshListen: "0.0.0.0:2222",
      sshDecoy: "127.0.0.1:22",
      cdnWsListen: "0.0.0.0:8080",
      cdnWsHost: "edge.example.com",
      cdnWsPath: "/ws/v2",
      turnBind: "0.0.0.0:3478",
      turnChannel: 20_000,
      firewallTurnRelayIp: "45.10.20.99",
      ipv6AnyipPrefix: "2001:db8:2::/48",
      ipv6AnyipPeerPrefix: "2001:db8:1::/64",
      ipv6AnyipPeerAddr: "2001:db8:1::10",
      ipv6AnyipZeroHeader: true,
      chiralBipartiteAf: true,
      pqHybrid: true,
      adaptProbeSecs: 45,
      mirageMode: "full",
      morphProfile: "quic",
      parasiteProfile: "openssh-git",
    });
    expect(nodeStage).not.toHaveProperty("altTlsRemote");
    expect(nodeStage).not.toHaveProperty("srtpRemote");
    expect(nodeStage).not.toHaveProperty("sshRemote");
    expect(nodeStage).not.toHaveProperty("cdnWsRemote");
    expect(nodeStage).not.toHaveProperty("cdnWsTls");
    expect(nodeStage).not.toHaveProperty("cdnWsSpkiPin");
    expect(nodeStage).not.toHaveProperty("turnRelay");
    expect(nodeStage).not.toHaveProperty("firewallPeerIpv6");

    expect(bridgeApply).toMatchObject({
      l35Protos: ["gre", "ipcomp", "dccp"],
      tcp2Mode: "half-chiral",
      altTlsRemote: "45.10.20.99:8443",
      tlsSni: "alt.example.com",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 1_048_576,
      srtpRemote: "45.10.20.99:5004",
      sshRemote: "45.10.20.99:2222",
      cdnWsRemote: "45.10.20.99:8443",
      cdnWsHost: "edge.example.com",
      cdnWsPath: "/ws/v2",
      cdnWsTls: true,
      cdnWsSpkiPin: spkiPin,
      turnRelay: "45.10.20.99:3478",
      turnChannel: 20_000,
      ipv6AnyipPrefix: "2001:db8:1::/64",
      ipv6AnyipPeerPrefix: "2001:db8:2::/48",
      ipv6AnyipPeerAddr: "2001:db8:2::20",
      ipv6AnyipZeroHeader: true,
      chiralBipartiteAf: true,
      pqHybrid: true,
      adaptProbeSecs: 45,
      mirageMode: "full",
      morphProfile: "quic",
      parasiteProfile: "openssh-git",
    });
    expect(bridgeApply).not.toHaveProperty("altTlsListen");
    expect(bridgeApply).not.toHaveProperty("tlsDecoy");
    expect(bridgeApply).not.toHaveProperty("srtpBind");
    expect(bridgeApply).not.toHaveProperty("sshListen");
    expect(bridgeApply).not.toHaveProperty("sshDecoy");
    expect(bridgeApply).not.toHaveProperty("cdnWsListen");
    expect(bridgeApply).not.toHaveProperty("turnBind");
    expect(bridgeApply).not.toHaveProperty("firewallTurnRelayIp");
    expect(bridgeApply).not.toHaveProperty("firewallPeerIpv6");
    expect(bridgeApply).not.toHaveProperty("carrierListenerSide");
    expect(nodeStage).not.toHaveProperty("carrierListenerSide");

    // Listener firewall scoping: IPv6 listener + TURN relay on node-listener side (IPv6 TURN relay).
    const ipv6NodeListener = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.1.0",
      config: {
        connectMode: "forward",
        enableSynapse: true,
        altTlsListen: "[::]:8443",
        altTlsRemote: "[2001:db8:2::20]:8443",
        turnBind: "0.0.0.0:3478",
        turnRelay: "[2001:db8:9::5]:3478",
        bridgeIpv6AnyipAddr: "2001:db8:1::10",
        nodeIpv6AnyipAddr: "2001:db8:2::20",
      },
    });
    expect(
      (await ipv6NodeListener.controller.applyRouteTransport(admin, routeId, { mode: "apply" })).ok,
    ).toBe(true);
    const nodeListenerStage = ipv6NodeListener.nodePayloads.find((p) => p.action === "stage_wypie");
    const bridgeDialerApply = ipv6NodeListener.bridgePayloads.find((p) => p.action === "apply_wypie");
    expect(nodeListenerStage).toMatchObject({
      firewallPeerIpv6: "2001:db8:1::10",
      firewallTurnRelayIp: "2001:db8:9::5",
    });
    expect(bridgeDialerApply).not.toHaveProperty("firewallPeerIpv6");
    expect(bridgeDialerApply).not.toHaveProperty("firewallTurnRelayIp");

    // Listener firewall scoping: bridge-listener side gets nodeIpv6AnyipAddr and IPv4 TURN relay host.
    const ipv6BridgeListener = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.1.0",
      config: {
        connectMode: "forward",
        carrierListenerSide: "bridge",
        enableSynapse: true,
        srtpBind: "[::]:5004",
        srtpRemote: "[2001:db8:1::10]:5004",
        turnBind: "0.0.0.0:3478",
        turnRelay: "198.51.100.42:3478",
        bridgeIpv6AnyipAddr: "2001:db8:1::10",
        nodeIpv6AnyipAddr: "2001:db8:2::20",
      },
    });
    expect(
      (await ipv6BridgeListener.controller.applyRouteTransport(admin, routeId, { mode: "apply" }))
        .ok,
    ).toBe(true);
    const bridgeListenerApply = ipv6BridgeListener.bridgePayloads.find(
      (p) => p.action === "apply_wypie",
    );
    const nodeDialerStage = ipv6BridgeListener.nodePayloads.find((p) => p.action === "stage_wypie");
    expect(bridgeListenerApply).toMatchObject({
      firewallPeerIpv6: "2001:db8:2::20",
      firewallTurnRelayIp: "198.51.100.42",
    });
    expect(nodeDialerStage).not.toHaveProperty("firewallPeerIpv6");
    expect(nodeDialerStage).not.toHaveProperty("firewallTurnRelayIp");

    // IPv6 listener without opposite host's IPv6 address known omits firewallPeerIpv6 on both sides.
    const missingPeerIpv6 = makeSetup({
      bridgeCaps: [...allBridgeV14, "wypie.v21.v1"],
      nodeCaps: [...allNodeV14, "wypie.v21.v1"],
      wypieTag: "v2.1.0",
      config: {
        connectMode: "forward",
        enableSynapse: true,
        altTlsListen: "[::]:8443",
        altTlsRemote: "[2001:db8:2::20]:8443",
        nodeIpv6AnyipAddr: "2001:db8:2::20",
      },
    });
    expect(
      (await missingPeerIpv6.controller.applyRouteTransport(admin, routeId, { mode: "apply" })).ok,
    ).toBe(true);
    expect(
      missingPeerIpv6.nodePayloads.find((p) => p.action === "stage_wypie"),
    ).not.toHaveProperty("firewallPeerIpv6");
    expect(
      missingPeerIpv6.bridgePayloads.find((p) => p.action === "apply_wypie"),
    ).not.toHaveProperty("firewallPeerIpv6");

    // Pure v1.4 config (wypieConfigHasV21Features === false) with IPv6 tlsListen emits neither firewall field.
    const v14Ipv6Only = makeSetup({
      bridgeCaps: allBridgeV14,
      nodeCaps: allNodeV14,
      wypieTag: "v1.4.0",
      config: {
        connectMode: "forward",
        enableSynapse: true,
        tlsListen: "[::]:443",
        tlsRemote: "[2001:db8:2::20]:443",
      },
    });
    expect(
      (await v14Ipv6Only.controller.applyRouteTransport(admin, routeId, { mode: "apply" })).ok,
    ).toBe(true);
    for (const payload of [
      v14Ipv6Only.nodePayloads.find((p) => p.action === "stage_wypie"),
      v14Ipv6Only.bridgePayloads.find((p) => p.action === "apply_wypie"),
    ]) {
      expect(payload).not.toHaveProperty("firewallPeerIpv6");
      expect(payload).not.toHaveProperty("firewallTurnRelayIp");
    }
  });
});
