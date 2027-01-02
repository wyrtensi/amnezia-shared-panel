import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { requestServerTransportSchema } from "@/schemas/server/requestServerTransport.schema";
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

  it("advertises wytunnel.bidirectional.v1 capability, supports download_wytunnel, and validates bidirectional stage_wytunnel", async () => {
    const svc = new TransportService({ spoolDir });
    const st = await svc.getStatus();
    expect(st.capabilities).toContain("wytunnel.bidirectional.v1");

    const dl = await svc.requestTransport({
      action: "download_wytunnel",
      routeId: ROUTE_ID,
      version: "v0.3.0",
      repo: "wyrtensi/wytunnel",
    });
    expect(dl.action).toBe("download_wytunnel");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: dl.id, action: "download_wytunnel", ok: true, message: "staged" }),
    );

    await expect(
      svc.requestTransport({
        action: "stage_wytunnel",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        remotePort: 41000,
        transportPort: 14100,
        udpPoolStart: 41000,
        connectMode: "reverse",
        poolSize: 0,
      }),
    ).rejects.toBeInstanceOf(APIError);

    const staged = await svc.requestTransport({
      action: "stage_wytunnel",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      nodePrimaryIp: "203.0.113.20",
      remotePort: 41000,
      transportPort: 14100,
      udpPoolStart: 41000,
      poolMode: true,
      connectMode: "auto",
      reverseTransportPort: 14114,
      poolSize: 10,
      poolRotateIntervalSec: 2700,
      poolRotateDrainSec: 5,
      autoPreferredDirection: "forward",
      autoFailoverDelaySec: 15,
      autoFailback: true,
      autoFailbackProbeSec: 120,
      keepaliveSec: 25,
      handshakeMode: "none",
      version: "v0.3.0",
    });
    expect(staged.action).toBe("stage_wytunnel");
  });

  it("advertises wytunnel.raw_transports.v1 and validates ESP/L2TPv3 wire transport fields and PSK", async () => {
    const svc = new TransportService({ spoolDir });
    const st = await svc.getStatus();
    expect(st.capabilities).toContain("wytunnel.raw_transports.v1");

    const psk = "b".repeat(64);
    const staged = await svc.requestTransport({
      action: "stage_wytunnel",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      nodePrimaryIp: "203.0.113.20",
      remotePort: 41000,
      transportPort: 14100,
      udpPoolStart: 41000,
      poolMode: false,
      poolSize: 0,
      txTransport: "l2tpv3",
      rxTransport: "esp",
      fallbackTxTransports: ["esp"],
      fallbackRxTransports: ["l2tpv3"],
      fallbackDelaySec: 10,
      fallbackFailback: true,
      fallbackProbeSec: 60,
      cipher: "none",
      psk,
      version: "v0.4.0",
    });
    expect(staged.action).toBe("stage_wytunnel");
    const pendingContent = await fs.readFile(path.join(spoolDir, "pending.json"), "utf8");
    const requestContent = await fs.readFile(path.join(spoolDir, "request.json"), "utf8");
    expect(pendingContent).not.toContain(psk);
    expect(requestContent).toContain(psk);
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: staged.id, action: "stage_wytunnel", ok: true, message: "ok" }),
    );

    await expect(
      svc.requestTransport({
        action: "stage_wytunnel",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        remotePort: 41000,
        transportPort: 14100,
        udpPoolStart: 41000,
        txTransport: "esp",
        rxTransport: "esp",
        psk: "short-invalid",
      }),
    ).rejects.toBeInstanceOf(APIError);

    await expect(
      svc.requestTransport({
        action: "stage_wytunnel",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        remotePort: 41000,
        transportPort: 14100,
        udpPoolStart: 41000,
        poolMode: false,
        poolSize: 0,
        txTransport: "faketcp",
        rxTransport: "faketcp",
        fallbackTxTransports: ["esp"],
        fallbackRxTransports: ["esp"],
        psk,
      }),
    ).rejects.toBeInstanceOf(APIError);
  });

  it("advertises wypie.v1 and validates download_wypie, stage_wypie, and stop_wypie", async () => {
    const svc = new TransportService({ spoolDir });
    const st = await svc.getStatus();
    expect(st.capabilities).toContain("wypie.v1");

    const dl = await svc.requestTransport({
      action: "download_wypie",
      routeId: ROUTE_ID,
      version: "v1.0.1",
      repo: "wyrtensi/wypie",
      downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
      downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
      sha256Amd64: "a".repeat(64),
      sha256Arm64: "b".repeat(64),
    });
    expect(dl.action).toBe("download_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: dl.id, action: "download_wypie", ok: true, message: "ok" }),
    );

    // Reject non-HTTPS downloadBaseUrl or downloadBaseUrl without sha256.
    await expect(
      svc.requestTransport({
        action: "download_wypie",
        routeId: ROUTE_ID,
        version: "v1.0.1",
        downloadBaseUrl: "http://insecure.example.test/api/wypie/artifacts/v1.0.1",
        downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
        sha256Amd64: "a".repeat(64),
      }),
    ).rejects.toBeInstanceOf(APIError);
    await expect(
      svc.requestTransport({
        action: "download_wypie",
        routeId: ROUTE_ID,
        version: "v1.0.1",
        downloadBaseUrl: "https://direct.example.test/api/wypie/artifacts/v1.0.1",
        downloadToken: "1.eyJ0YWciOiJ2MS4wLjEifQ.sig_0123456789abcdef",
      }),
    ).rejects.toBeInstanceOf(APIError);

    const psk = "c".repeat(64);
    const staged = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      nodePrimaryIp: "203.0.113.20",
      remotePort: 41004,
      transportPort: 15104,
      psk,
      enableEsp: true,
      enableTcp2: true,
      tcp2PortStart: 41100,
      tcp2PortEnd: 41115,
      citadelSlots: 4,
      workhorseSlots: 16,
      version: "v1.0.0",
    });
    expect(staged.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: staged.id, action: "stage_wypie", ok: true, message: "ok" }),
    );

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        nodePrimaryIp: "not-an-ip",
        transportPort: 15104,
        psk,
      }),
    ).rejects.toBeInstanceOf(APIError);

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk: "bad",
      }),
    ).rejects.toBeInstanceOf(APIError);

    const stopped = await svc.requestTransport({
      action: "stop_wypie",
      routeId: ROUTE_ID,
    });
    expect(stopped.action).toBe("stop_wypie");
  });

  it("advertises wypie.bidirectional.v1 and wypie.synapse.v1 and validates bidirectional stage_wypie fields", async () => {
    const svc = new TransportService({ spoolDir });
    const st = await svc.getStatus();
    expect(st.capabilities).toContain("wypie.bidirectional.v1");
    expect(st.capabilities).toContain("wypie.synapse.v1");

    const psk = "d".repeat(64);
    const staged = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      nodePrimaryIp: "203.0.113.20",
      remotePort: 41004,
      transportPort: 15104,
      psk,
      connectMode: "auto",
      reverseTransportPort: 15204,
      autoPreferredDirection: "reverse",
      autoFailoverDelaySec: 20,
      autoFailback: false,
      autoFailbackProbeSec: 180,
      version: "v1.3.0",
    });
    expect(staged.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: staged.id, action: "stage_wypie", ok: true, message: "ok" }),
    );

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk,
        connectMode: "auto",
        autoFailoverDelaySec: 4,
      }),
    ).rejects.toBeInstanceOf(APIError);

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk,
        connectMode: "reverse",
        reverseTransportPort: 70000,
      }),
    ).rejects.toBeInstanceOf(APIError);
  });

  it("validates WyPie v1.4+ Synapse, L3.5, ICMP, STUN, and :443 stage_wypie fields", async () => {
    const svc = new TransportService({ spoolDir });
    const psk = "e".repeat(64);
    const staged = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      transportPort: 15104,
      psk,
      enableSynapse: true,
      l35Protos: ["esp", "gre", "ipip", "sctp"],
      enableIcmpReply: true,
      enableStunMorph: true,
      tlsListen: "0.0.0.0:443",
      tlsDecoy: "127.0.0.1:8443",
      tlsSni: "cdn.example.com",
      quicBind: "0.0.0.0:443",
      quicDecoy: "127.0.0.1:8443",
      version: "v1.4.0",
    });
    expect(staged.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: staged.id, action: "stage_wypie", ok: true, message: "ok" }),
    );

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk,
        l35Protos: ["gre", "gre"],
      }),
    ).rejects.toBeInstanceOf(APIError);

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk,
        tlsSni: "invalid sni!",
      }),
    ).rejects.toBeInstanceOf(APIError);

    await expect(
      svc.requestTransport({
        action: "stage_wypie",
        routeId: ROUTE_ID,
        bridgeIp: "198.51.100.10",
        transportPort: 15104,
        psk,
        quicBind: "bad-addr",
      }),
    ).rejects.toBeInstanceOf(APIError);
  });

  it("advertises wypie.v21.v1 and validates WyPie v2.1.0 stage_wypie fields", async () => {
    const svc = new TransportService({ spoolDir });
    const st = await svc.getStatus();
    expect(st.capabilities).toContain("wypie.v21.v1");

    const psk = "f".repeat(64);
    const hexPin = "a1".repeat(32);
    const b64Pin = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    const b64PinUnpadded = "A".repeat(43);

    const staged = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      transportPort: 15104,
      psk,
      enableSynapse: true,
      enableTcp2: true,
      tcp2Mode: "half-chiral",
      l35Protos: [
        "esp",
        "gre",
        "l2tpv3",
        "mpls",
        "sit",
        "ipip",
        "udplite",
        "sctp",
        "ipcomp",
        "rohc",
        "wesp",
        "dccp",
        "ah",
        "etherip",
        "hip",
        "shim6",
      ],
      altTlsListen: "0.0.0.0:8443",
      altTlsRemote: "198.51.100.10:8443",
      tlsDecoy: "127.0.0.1:9443",
      tlsSni: "alt.example.test",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 1_048_576,
      srtpBind: "0.0.0.0:3478",
      srtpRemote: "198.51.100.10:3478",
      sshListen: "[::]:2222",
      sshRemote: "[2001:db8::10]:2222",
      sshDecoy: "127.0.0.1:22",
      cdnWsListen: "127.0.0.1:8080",
      cdnWsRemote: "198.51.100.10:8080",
      cdnWsHost: "ws.example.test",
      cdnWsPath: "/v2/stream",
      cdnWsTls: true,
      cdnWsSpkiPin: hexPin,
      turnBind: "0.0.0.0:5349",
      turnRelay: "203.0.113.50:3478",
      turnChannel: 16_385,
      ipv6AnyipPrefix: "2001:db8:1::/48",
      ipv6AnyipPeerPrefix: "2001:db8:2::/64",
      ipv6AnyipPeerAddr: "2001:db8:2::1",
      ipv6AnyipZeroHeader: true,
      chiralBipartiteAf: true,
      pqHybrid: true,
      adaptProbeSecs: 45,
      mirageMode: "citadel",
      morphProfile: "dns-edns0",
      parasiteProfile: "openssh-git",
      firewallPeerIpv6: "2001:db8:2::1",
      firewallTurnRelayIp: "203.0.113.50",
      version: "v2.1.0",
    });
    expect(staged.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: staged.id, action: "stage_wypie", ok: true, message: "ok" }),
    );

    // Base64 SPKI pin (43-char + '=') + tlsStreamQuantumBytes = 0 + IPv6 firewallTurnRelayIp are also valid.
    const stagedB64 = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      transportPort: 15104,
      psk,
      cdnWsTls: true,
      cdnWsSpkiPin: b64Pin,
      tlsStreamQuantumBytes: 0,
      firewallTurnRelayIp: "2001:db8:5::1",
    });
    expect(stagedB64.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({ id: stagedB64.id, action: "stage_wypie", ok: true, message: "ok" }),
    );

    // Unpadded 43-char base64 SPKI pin is also valid.
    const stagedB64Unpadded = await svc.requestTransport({
      action: "stage_wypie",
      routeId: ROUTE_ID,
      bridgeIp: "198.51.100.10",
      transportPort: 15104,
      psk,
      cdnWsTls: true,
      cdnWsSpkiPin: b64PinUnpadded,
    });
    expect(stagedB64Unpadded.action).toBe("stage_wypie");
    await fs.unlink(path.join(spoolDir, "request.json"));
    await fs.writeFile(
      path.join(spoolDir, "result.json"),
      JSON.stringify({
        id: stagedB64Unpadded.id,
        action: "stage_wypie",
        ok: true,
        message: "ok",
      }),
    );

    // Fastify JSON schema pattern for cdnWsSpkiPin enforces exact 32-byte SHA-256 digest.
    const pinSchemaRe = new RegExp(
      requestServerTransportSchema.body.properties.cdnWsSpkiPin.pattern,
    );
    expect(pinSchemaRe.test(hexPin)).toBe(true);
    expect(pinSchemaRe.test(b64Pin)).toBe(true);
    expect(pinSchemaRe.test(b64PinUnpadded)).toBe(true);
    expect(pinSchemaRe.test(`${"A".repeat(44)}==`)).toBe(false);
    expect(pinSchemaRe.test("A".repeat(44))).toBe(false);
    expect(pinSchemaRe.test(`${"A".repeat(43)}==`)).toBe(false);

    const invalidCases: Array<Record<string, unknown>> = [
      // Mutual requirement: cdnWsTls <-> cdnWsSpkiPin
      { cdnWsTls: true },
      { cdnWsSpkiPin: hexPin },
      { cdnWsTls: false, cdnWsSpkiPin: hexPin },
      { cdnWsTls: true, cdnWsSpkiPin: "not-a-pin" },
      // Overlong / malformed SPKI pins (33-byte 44-char + '==', 44-char unpadded, 43-char + '==')
      { cdnWsTls: true, cdnWsSpkiPin: `${"A".repeat(44)}==` },
      { cdnWsTls: true, cdnWsSpkiPin: "A".repeat(44) },
      { cdnWsTls: true, cdnWsSpkiPin: `${"A".repeat(43)}==` },
      // Listener firewall scoping wire fields
      { firewallPeerIpv6: "198.51.100.10" },
      { firewallPeerIpv6: "2001:db8:2::/64" },
      { firewallPeerIpv6: "[2001:db8:2::1]" },
      { firewallPeerIpv6: "not-an-ip" },
      { firewallTurnRelayIp: "203.0.113.50:3478" },
      { firewallTurnRelayIp: "203.0.113.50/32" },
      { firewallTurnRelayIp: "[2001:db8:5::1]" },
      { firewallTurnRelayIp: "not-an-ip" },
      // CDN WS host / path
      { cdnWsHost: "bad host!" },
      { cdnWsPath: "missing-slash" },
      // TURN channel range
      { turnChannel: 16_383 },
      { turnChannel: 32_768 },
      // IPv6 AnyIP prefixes, addr, zero-header
      { ipv6AnyipPrefix: "2001:db8::/56" },
      { ipv6AnyipPeerPrefix: "198.51.100.0/24" },
      { ipv6AnyipPeerAddr: "2001:db8::/64" },
      { ipv6AnyipZeroHeader: true, ipv6AnyipPrefix: "2001:db8:1::/48" },
      { ipv6AnyipZeroHeader: true, ipv6AnyipPeerPrefix: "2001:db8:2::/64" },
      // TLS stream quantum & adapt probe ranges
      { tlsStreamQuantumBytes: 65_535 },
      { tlsStreamQuantumBytes: 134_217_729 },
      { adaptProbeSecs: 4 },
      { adaptProbeSecs: 3_601 },
      // Invalid enums & socket addrs
      { tcp2Mode: "invalid" },
      { mirageMode: "bogus" },
      { morphProfile: "bogus" },
      { parasiteProfile: "bogus" },
      { altTlsListen: "not-an-addr" },
      { srtpBind: "not-an-addr" },
      { sshListen: "not-an-addr" },
      { turnRelay: "not-an-addr" },
      { l35Protos: ["hip", "hip"] },
    ];

    for (const extra of invalidCases) {
      await expect(
        svc.requestTransport({
          action: "stage_wypie",
          routeId: ROUTE_ID,
          bridgeIp: "198.51.100.10",
          transportPort: 15104,
          psk,
          ...(extra as Record<string, never>),
        }),
      ).rejects.toBeInstanceOf(APIError);
    }
  });
});
