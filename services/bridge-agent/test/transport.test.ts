import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readTransport, submitTransport } from "../src/transport.js";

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
});
