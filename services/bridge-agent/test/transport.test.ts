import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  isTransportReady,
  readTransport,
  submitTransport,
  TRANSPORT_READY_MARKER,
} from "../src/transport.js";
import { identity } from "../src/status.js";
import { createServer } from "../src/server.js";

const OP_1 = "11111111-2222-4333-8444-555555555555";
const OP_2 = "22222222-2222-4333-8444-555555555555";
const ROUTE_1 = "33333333-2222-4333-8444-555555555555";

describe("bridge-agent transport spool", () => {
  it("queues request atomically, enforces conflict/busy, and reads host result", () => {
    const dir = mkdtempSync(join(tmpdir(), "bridge-transport-"));
    const requestsDir = join(dir, "requests");
    const resultsDir = join(dir, "results");
    mkdirSync(requestsDir);
    mkdirSync(resultsDir);
    try {
      const spool = { requestsDir, resultsDir };
      const now = new Date("2026-11-29T00:00:00.000Z");
      const first = submitTransport(
        spool,
        { operationId: OP_1, action: "stage_wytunnel", version: "v0.1.0" },
        now,
      );
      expect(first.kind).toBe("accepted");
      if (first.kind === "accepted") {
        expect(first.created).toBe(true);
        expect(first.status.state).toBe("queued");
      }

      const replay = submitTransport(
        spool,
        { operationId: OP_1, action: "stage_wytunnel", version: "v0.1.0" },
        now,
      );
      expect(replay.kind).toBe("accepted");
      if (replay.kind === "accepted") expect(replay.created).toBe(false);

      const conflict = submitTransport(
        spool,
        { operationId: OP_1, action: "stop_wytunnel", routeId: ROUTE_1 },
        now,
      );
      expect(conflict.kind).toBe("conflict");

      const busy = submitTransport(
        spool,
        { operationId: OP_2, action: "stop_wytunnel", routeId: ROUTE_1 },
        now,
      );
      expect(busy.kind).toBe("busy");

      writeFileSync(
        join(resultsDir, `${OP_1}.json`),
        JSON.stringify({
          operationId: OP_1,
          action: "stage_wytunnel",
          state: "succeeded",
          ok: true,
          message: "staged v0.1.0",
          finishedAt: "2026-11-29T00:00:03Z",
        }),
      );

      const done = readTransport(spool, OP_1);
      expect(done?.state).toBe("succeeded");
      expect(done?.ok).toBe(true);
      expect(done?.message).toBe("staged v0.1.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts bidirectional apply_wytunnel payloads and rejects reverse/auto with poolSize=0", async () => {
    const { applyWytunnelSchema } = await import("../src/transport.js");
    const base = {
      operationId: OP_1,
      action: "apply_wytunnel" as const,
      routeId: ROUTE_1,
      remotePort: 41004,
      nodeIp: "198.51.100.20",
      transportPort: 14104,
      udpPoolStart: 41000,
      poolSize: 10,
      poolRotateIntervalSec: 2700,
      poolRotateDrainSec: 5,
      keepaliveSec: 25,
      handshakeMode: "none" as const,
    };
    expect(applyWytunnelSchema.safeParse(base).success).toBe(true);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        connectMode: "auto",
        reverseTransportPort: 14114,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: true,
        autoFailbackProbeSec: 180,
      }).success,
    ).toBe(true);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        poolSize: 0,
        connectMode: "reverse",
      }).success,
    ).toBe(false);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        poolSize: 0,
        connectMode: "auto",
      }).success,
    ).toBe(false);

    const psk = "a".repeat(64);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        poolSize: 0,
        txTransport: "esp",
        rxTransport: "l2tpv3",
        fallbackTxTransports: ["l2tpv3"],
        fallbackRxTransports: ["esp"],
        fallbackDelaySec: 10,
        fallbackFailback: true,
        fallbackProbeSec: 60,
        cipher: "chacha20poly1305",
        psk,
      }).success,
    ).toBe(true);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        txTransport: "esp",
        rxTransport: "esp",
        psk: "not-valid-psk",
      }).success,
    ).toBe(false);
    expect(
      applyWytunnelSchema.safeParse({
        ...base,
        txTransport: "esp",
        rxTransport: "esp",
        fallbackTxTransports: ["esp"],
        psk,
      }).success,
    ).toBe(false);
  });

  it("gates transport.v1 / wytunnel.bidirectional.v1 and /v1/transport on host applier readiness marker", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bridge-transport-ready-"));
    const requestsDir = join(dir, "requests");
    const resultsDir = join(dir, "results");
    mkdirSync(requestsDir);
    mkdirSync(resultsDir);
    const spool = { requestsDir, resultsDir };
    const token = "t".repeat(48);
    const ctx = {
      bridgeId: ROUTE_1,
      agentVersion: "0.2.1",
      applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
      frps: null,
      transport: spool,
      isTransportReady: () => isTransportReady(spool),
    };
    const server = createServer({ apiToken: token, context: ctx });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected tcp address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
      expect(isTransportReady(spool)).toBe(false);
      expect(identity(ctx).capabilities).not.toContain("transport.v1");
      expect(identity(ctx).capabilities).not.toContain("wytunnel.bidirectional.v1");

      const beforeRes = await fetch(`${baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ operationId: OP_1, action: "stage_wytunnel", version: "v0.3.0" }),
      });
      expect(beforeRes.status).toBe(404);

      writeFileSync(join(resultsDir, TRANSPORT_READY_MARKER), "ready\n");
      expect(isTransportReady(spool)).toBe(true);
      expect(identity(ctx).capabilities).toContain("transport.v1");
      expect(identity(ctx).capabilities).toContain("wytunnel.bidirectional.v1");

      const afterRes = await fetch(`${baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ operationId: OP_1, action: "stage_wytunnel", version: "v0.3.0" }),
      });
      expect(afterRes.status).toBe(202);

      // Mark OP_1 complete so the spool accepts the next stage_wypie operation.
      writeFileSync(
        join(resultsDir, `${OP_1}.json`),
        JSON.stringify({ operationId: OP_1, action: "stage_wytunnel", state: "succeeded", ok: true }),
      );

      const sha = "a".repeat(64);
      const wpStageRes = await fetch(`${baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          operationId: "22222222-2222-4222-8222-222222222222",
          action: "stage_wypie",
          version: "v1.0.1",
          downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
          downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
          sha256Amd64: sha,
        }),
      });
      expect(wpStageRes.status).toBe(202);

      const badUrlRes = await fetch(`${baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          operationId: "33333333-3333-4333-8333-333333333333",
          action: "stage_wypie",
          version: "v1.0.1",
          downloadBaseUrl: "http://insecure.example.test/api/wypie/artifacts/v1.0.1",
          downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
          sha256Amd64: sha,
        }),
      });
      expect(badUrlRes.status).toBe(400);

      const missingShaRes = await fetch(`${baseUrl}/v1/transport`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          operationId: "44444444-4444-4444-8444-444444444444",
          action: "stage_wypie",
          version: "v1.0.1",
          downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
          downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
        }),
      });
      expect(missingShaRes.status).toBe(400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
