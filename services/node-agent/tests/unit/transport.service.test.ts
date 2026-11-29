import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TransportService } from "@/services/server/transport.service";
import { APIError } from "@/utils/APIError";

const ROUTE_ID = "11111111-2222-4333-8444-555555555555";

describe("TransportService", () => {
  let spoolDir: string;

  beforeEach(async () => {
    spoolDir = await fs.mkdtemp(path.join(os.tmpdir(), "node-transport-"));
  });

  afterEach(async () => {
    await fs.rm(spoolDir, { recursive: true, force: true });
  });

  it("reports unavailable when spoolDir is unset", async () => {
    const svc = new TransportService({ spoolDir: "" });
    expect(svc.isAvailable()).toBe(false);
    await expect(
      svc.requestTransport({ action: "stop_frpc", routeId: ROUTE_ID }),
    ).rejects.toBeInstanceOf(APIError);
  });

  it("writes pending & request files, blocks concurrent in-flight requests, and reads host result", async () => {
    const svc = new TransportService({ spoolDir });
    expect(svc.isAvailable()).toBe(true);

    const { id, action } = await svc.requestTransport({
      action: "stage_wytunnel",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      nodePrimaryIp: "203.0.113.20",
      remotePort: 41000,
      transportPort: 14100,
      udpPoolStart: 41000,
      poolMode: true,
      keepaliveSec: 25,
      handshakeMode: "tls_client_hello",
      handshakeSni: "cdn.example.org",
      version: "v0.1.0",
    });
    expect(action).toBe("stage_wytunnel");
    expect((await svc.getStatus()).state).toBe("requested");

    await expect(
      svc.requestTransport({ action: "stop_frpc", routeId: ROUTE_ID }),
    ).rejects.toBeInstanceOf(APIError);

    await fs.unlink(path.join(spoolDir, "request.json"));
    expect((await svc.getStatus()).state).toBe("running");

    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({
        id,
        action: "stage_wytunnel",
        finishedAt: "2026-11-29T00:00:02Z",
        ok: true,
        message: "WyTunnel node server staged on port 14100",
      }),
    );

    const done = await svc.getStatus();
    expect(done.state).toBe("succeeded");
    expect(done.id).toBe(id);
    expect(done.message).toContain("staged on port 14100");
  });
});
