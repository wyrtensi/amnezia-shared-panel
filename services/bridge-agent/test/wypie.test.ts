import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { parseWypieTelemetry, readWypieInstances } from "../src/wypie.js";
import { identity } from "../src/status.js";
import { transportRequestSchema } from "../src/transport.js";

const ROUTE_ID = "11111111-2222-4333-8444-555555555555";
const OP_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("wypie status reader & transport schema", () => {
  const dirs: string[] = [];
  const servers: Server[] = [];

  afterEach(async () => {
    for (const srv of servers.splice(0)) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns undefined when runDir does not exist", async () => {
    const out = await readWypieInstances(join(tmpdir(), `wypie-missing-${Date.now()}`));
    expect(out).toBeUndefined();
  });

  it("parses online WyPie UDP relay socket with metadata", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wypie-test-"));
    dirs.push(dir);
    writeFileSync(
      join(dir, `bridge-${ROUTE_ID}.meta.json`),
      JSON.stringify({ remotePort: 41004, startedAt: "2026-12-29T18:00:00Z" }),
    );
    const sockPath = join(dir, `bridge-${ROUTE_ID}.sock`);
    const srv = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          version: "1.0.0",
          mode: "udp_relay",
          role: "bridge",
          uptimeSec: 42,
          handshakeComplete: true,
          activeSessions: 3,
          weatherMode: "Calm",
          citadelAlive: 4,
          workhorseAlive: 16,
          quarantinedSlots: 0,
          activeEpoch: 2,
          ratchetCount: 1,
          gf256Recoveries: 5,
          chiralShifts: 0,
          txPackets: 100,
          rxPackets: 99,
          peers: [
            {
              handshakeComplete: true,
              carriers: {
                datagram: { up: 1.0, down: 1.0 },
                rawEsp: { up: 0.0, down: 0.0 },
                statefulTcpV2: { up: 0.0, down: 0.0 },
              },
            },
          ],
        }),
      );
    });
    servers.push(srv);
    await new Promise<void>((resolve) => srv.listen(sockPath, resolve));

    const instances = await readWypieInstances(dir, 1000);
    expect(instances).toHaveLength(1);
    const inst = instances![0]!;
    expect(inst.routeId).toBe(ROUTE_ID);
    expect(inst.remotePort).toBe(41004);
    expect(inst.online).toBe(true);
    expect(inst.registrationMarker).toMatch(/^[0-9a-f]{32}$/);
    expect(inst.telemetry?.weatherMode).toBe("Calm");
    expect(inst.telemetry?.citadelAlive).toBe(4);
    expect(inst.telemetry?.activeEpoch).toBe(2);
    expect(inst.telemetry?.carriers?.datagram).toEqual({ up: 1, down: 1 });
  });

  it("fails closed when handshakeComplete is false", () => {
    const t = parseWypieTelemetry({
      mode: "udp_relay",
      handshakeComplete: false,
      citadelAlive: 4,
    });
    expect(t.handshakeComplete).toBe(false);
    expect(t.citadelAlive).toBe(4);
  });

  it("accepts stage_wypie, apply_wypie, and stop_wypie requests", () => {
    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "stage_wypie",
        version: "v1.0.0",
        repo: "wyrtensi/wypie",
      }).success,
    ).toBe(true);
    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        enableEsp: true,
        citadelSlots: 4,
        workhorseSlots: 16,
      }).success,
    ).toBe(true);
    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "stop_wypie",
        routeId: ROUTE_ID,
      }).success,
    ).toBe(true);
    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        tcp2PortStart: 42000,
        tcp2PortEnd: 41000,
      }).success,
    ).toBe(false);
  });

  it("omits wypie.v1 capability when wypieRunDir is unavailable", () => {
    const baseCtx = {
      bridgeId: "33333333-3333-4333-8333-333333333333",
      agentVersion: "0.4.0",
      applied: { controlTcpPort: 7000, udpPortStart: 41000, udpPortEnd: 41031 },
      frps: null,
      transport: { requestsDir: "/tmp/req", resultsDir: "/tmp/res" },
      isTransportReady: () => true,
      sampleWypie: async () => undefined,
      hasWypieRunDir: () => false,
    };
    expect(identity(baseCtx).capabilities).not.toContain("wypie.v1");
    expect(identity(baseCtx).capabilities).not.toContain("wypie.bidirectional.v1");
    expect(identity(baseCtx).capabilities).not.toContain("wypie.synapse.v1");
    const readyCaps = identity({ ...baseCtx, hasWypieRunDir: () => true }).capabilities;
    expect(readyCaps).toContain("wypie.v1");
    expect(readyCaps).toContain("wypie.bidirectional.v1");
    expect(readyCaps).toContain("wypie.synapse.v1");
  });

  it("parses bidirectional WyPie telemetry and validates bidirectional apply_wypie fields", () => {
    const t = parseWypieTelemetry({
      version: "1.3.0",
      mode: "udp_relay",
      connectMode: "auto",
      activeDirection: "reverse",
      handshakeComplete: true,
      citadelAlive: 4,
      workhorseAlive: 16,
      failoversTotal: 2,
      failbacksTotal: 1,
    });
    expect(t.connectMode).toBe("auto");
    expect(t.activeDirection).toBe("reverse");
    expect(t.failoversTotal).toBe(2);
    expect(t.failbacksTotal).toBe(1);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        bridgeIp: "203.0.113.7",
        transportPort: 15104,
        psk: "a".repeat(64),
        connectMode: "auto",
        reverseTransportPort: 15204,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: false,
        autoFailbackProbeSec: 180,
      }).success,
    ).toBe(true);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        bridgeIp: "not-an-ip",
        transportPort: 15104,
        psk: "a".repeat(64),
      }).success,
    ).toBe(false);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        connectMode: "auto",
        autoFailoverDelaySec: 2,
      }).success,
    ).toBe(false);
  });

  it("parses WyPie v1.4+ Synapse/L3.5/TLS telemetry and validates v1.4+ apply_wypie fields", () => {
    const t = parseWypieTelemetry({
      version: "1.4.0",
      mode: "udp_relay",
      handshakeComplete: true,
      citadelAlive: 4,
      workhorseAlive: 16,
      halfOpenHandshakes: 2,
      tlsStreamRotations: 5,
      quarantineTransitionsTotal: 3,
      activeUplinkCarrier: "DirectUdp",
      activeDownlinkCarrier: "RawEsp",
      aliveCarriersMask: 0b1011,
      carrierSwitchesTotal: 4,
      lastSwitchReason: "probing_loss",
      antiFlapCooldownMs: 12000,
      zeroHeaderFallbackActive: true,
      peers: [
        {
          synapsePhase: "VerifiedOnline",
          localRxCarrierMask: 3,
          peerRxCarrierMask: 7,
          pathDecision: "DirectBidirectional",
          bidirectionalDirect: true,
        },
      ],
    });
    expect(t.synapsePhase).toBe("VerifiedOnline");
    expect(t.localRxCarrierMask).toBe(3);
    expect(t.peerRxCarrierMask).toBe(7);
    expect(t.pathDecision).toBe("DirectBidirectional");
    expect(t.bidirectionalDirect).toBe(true);
    expect(t.halfOpenHandshakes).toBe(2);
    expect(t.tlsStreamRotations).toBe(5);
    expect(t.quarantineTransitionsTotal).toBe(3);
    expect(t.activeUplinkCarrier).toBe("DirectUdp");
    expect(t.activeDownlinkCarrier).toBe("RawEsp");
    expect(t.aliveCarriersMask).toBe(0b1011);
    expect(t.carrierSwitchesTotal).toBe(4);
    expect(t.lastSwitchReason).toBe("probing_loss");
    expect(t.antiFlapCooldownMs).toBe(12000);
    expect(t.zeroHeaderFallbackActive).toBe(true);

    // Peer-nested AdaptiveCarrierEngine fields are also supported, and v1.3.0 omits all 7 cleanly.
    const tPeer = parseWypieTelemetry({
      version: "1.4.0",
      mode: "udp_relay",
      peers: [
        {
          activeUplinkCarrier: "L35Gre",
          activeDownlinkCarrier: "KernelTls443",
          aliveCarriersMask: 5,
          carrierSwitchesTotal: 1,
          lastSwitchReason: "cooldown_clear",
          antiFlapCooldownMs: 0,
          zeroHeaderFallbackActive: false,
        },
      ],
    });
    expect(tPeer.activeUplinkCarrier).toBe("L35Gre");
    expect(tPeer.activeDownlinkCarrier).toBe("KernelTls443");
    expect(tPeer.aliveCarriersMask).toBe(5);
    expect(tPeer.carrierSwitchesTotal).toBe(1);
    expect(tPeer.lastSwitchReason).toBe("cooldown_clear");
    expect(tPeer.antiFlapCooldownMs).toBe(0);
    expect(tPeer.zeroHeaderFallbackActive).toBe(false);

    const t130 = parseWypieTelemetry({
      version: "1.3.0",
      mode: "udp_relay",
      handshakeComplete: true,
      citadelAlive: 4,
    });
    expect(t130.activeUplinkCarrier).toBeUndefined();
    expect(t130.activeDownlinkCarrier).toBeUndefined();
    expect(t130.aliveCarriersMask).toBeUndefined();
    expect(t130.carrierSwitchesTotal).toBeUndefined();
    expect(t130.lastSwitchReason).toBeUndefined();
    expect(t130.antiFlapCooldownMs).toBeUndefined();
    expect(t130.zeroHeaderFallbackActive).toBeUndefined();

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        enableSynapse: true,
        l35Protos: ["esp", "gre", "ipip", "sctp"],
        enableIcmpReply: true,
        enableStunMorph: true,
        tlsListen: "0.0.0.0:443",
        tlsRemote: "198.51.100.10:443",
        tlsDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
        quicBind: "0.0.0.0:443",
        quicRemote: "198.51.100.10:443",
        quicDecoy: "127.0.0.1:8443",
      }).success,
    ).toBe(true);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        l35Protos: ["bogus"],
      }).success,
    ).toBe(false);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        l35Protos: ["gre", "gre"],
      }).success,
    ).toBe(false);

    expect(
      transportRequestSchema.safeParse({
        operationId: OP_ID,
        action: "apply_wypie",
        routeId: ROUTE_ID,
        remotePort: 41004,
        nodeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "a".repeat(64),
        tlsListen: "[:::]:443",
      }).success,
    ).toBe(false);
  });
});
