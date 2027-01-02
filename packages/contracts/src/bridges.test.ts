import { describe, expect, it } from "vitest";
import {
  bridgeFrpProxyName,
  bridgePanelDnsHostnameSchema,
  bridgeRouteCandidateCheckPayloadSchema,
  bridgeRouteTelemetrySchema,
  decodeRegistrationMarkerHeader,
  decodeWytunnelHandshakeBase64Length,
  encodeRegistrationMarkerHeader,
  isWytunnelVersionOutdated,
  normalizeWytunnelTransportConfig,
  parseWytunnelReleaseRepo,
  parseWytunnelReleaseVersion,
  PROBE_CAPABILITY_MAX_AGE_MS,
  PROBE_CAPABILITY_REFRESH_MS,
  probeCapabilitiesDue,
  probeCapabilitiesResponseSchema,
  probeRunTargetSchema,
  probeCapabilityInputOf,
  probeSupportsBridgeMeasurement,
  verifyBridgeRouteRequestSchema,
  classifyPublicIpv4,
  createBridgeRequestSchema,
  infrastructureItemSchema,
  parseBridgeJobsEnabled,
  parseBridgeAgentImageRepository,
  parseBridgeObservationStaleMs,
  prepareBridgeRouteRequestSchema,
  publicIpv4Schema,
  updateBridgeRequestSchema,
  updateBridgeRouteTransportRequestSchema,
  updateNodeRequestSchema,
  DEFAULT_WYPIE_TRANSPORT_CONFIG,
  BRIDGE_AGENT_WYPIE_V21_CAPABILITY,
  WYPIE_BIDIRECTIONAL_CAPABILITY,
  WYPIE_BIDIRECTIONAL_MIN_VERSION,
  WYPIE_L35_PROTOS,
  WYPIE_V14_CAPABILITY,
  WYPIE_V14_MIN_VERSION,
  WYPIE_V21_CAPABILITY,
  WYPIE_V21_L35_PROTOS,
  WYPIE_V21_MIN_VERSION,
  WYTUNNEL_DEFAULT_REPO,
  bridgeAgentTransportApplyWypieRequestSchema,
  extractWypieSocketHost,
  normalizeWypieTransportConfig,
  wypieAltTlsCarrierEnabled,
  wypieAnyTlsCarrierEnabled,
  wypieCdnWsCarrierEnabled,
  wypieConfigHasV21Features,
  wypieConfigNeedsReversePort,
  wypieQuicCarrierEnabled,
  wypieSpkiPinSchema,
  wypieSrtpCarrierEnabled,
  wypieSshCarrierEnabled,
  wypieTlsCarrierEnabled,
  wypieTransportConfigSchema,
  wypieTurnCarrierEnabled,
  wytunnelReleaseSchema,
  wytunnelTransportConfigSchema,
} from "./index.js";

const nonpublic = [
  "0.0.0.0",
  "0.255.255.255",
  "10.0.0.1",
  "10.255.255.255",
  "100.64.0.1",
  "100.127.255.255",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "172.31.255.255",
  "192.0.0.8",
  "192.0.2.10",
  "192.168.1.1",
  "198.18.0.1",
  "198.19.255.255",
  "198.51.100.7",
  "203.0.113.9",
  "224.0.0.1",
  "239.255.255.255",
  "240.0.0.1",
  "255.255.255.255",
];

describe("bridgePanelDnsHostnameSchema", () => {
  it.each(["1.2", "0x7f.1", "0177.1", "panel.123", "127.0.0.1"])("rejects numeric URL host %s", (host) => {
    expect(bridgePanelDnsHostnameSchema.safeParse(host).success).toBe(false);
  });

  it("normalizes a DNS name", () => {
    expect(bridgePanelDnsHostnameSchema.parse(" Panel.Example.COM ")).toBe("panel.example.com");
  });
});

describe("classifyPublicIpv4", () => {
  it.each(nonpublic)("rejects %s", (ip) => {
    expect(classifyPublicIpv4(ip).ok).toBe(false);
  });

  it.each(["8.8.8.8", "45.10.20.30", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "198.20.0.1", "223.255.255.255"])(
    "accepts %s",
    (ip) => {
      expect(classifyPublicIpv4(ip)).toEqual({ ok: true, address: ip });
    },
  );

  it.each([
    "example.com",
    "1.2.3.4:5",
    "http://1.2.3.4",
    "::1",
    "2001:db8::1",
    "010.1.1.1",
    "1.2.3.04",
    "1.2.3",
    "1.2.3.4.5",
    "256.1.1.1",
    " 1.2.3.4",
    "1.2.3.4 ",
    "1.2.3.4/32",
    "",
  ])("rejects malformed %j", (ip) => {
    expect(classifyPublicIpv4(ip).ok).toBe(false);
  });

  it("is exposed as a zod schema", () => {
    expect(publicIpv4Schema.safeParse("8.8.8.8").success).toBe(true);
    expect(publicIpv4Schema.safeParse("10.0.0.1").success).toBe(false);
  });
});

describe("createBridgeRequestSchema", () => {
  it("applies the default ports", () => {
    expect(
      createBridgeRequestSchema.parse({ name: " Edge ", publicIpv4: "45.10.20.30" }),
    ).toEqual({
      name: "Edge",
      publicIpv4: "45.10.20.30",
      controlTcpPort: 7000,
      udpPortStart: 41000,
      udpPortEnd: 41031,
    });
  });

  it.each([
    { controlTcpPort: 0 },
    { controlTcpPort: 65_536 },
    { udpPortStart: 0 },
    { udpPortEnd: 65_536 },
    { udpPortStart: 1.5 },
  ])("rejects out-of-bounds ports %j", (ports) => {
    expect(
      createBridgeRequestSchema.safeParse({
        name: "b",
        publicIpv4: "45.10.20.30",
        ...ports,
      }).success,
    ).toBe(false);
  });

  it("requires start <= end but allows a one-port pool", () => {
    const base = { name: "b", publicIpv4: "45.10.20.30" };
    expect(
      createBridgeRequestSchema.safeParse({ ...base, udpPortStart: 5, udpPortEnd: 4 })
        .success,
    ).toBe(false);
    expect(
      createBridgeRequestSchema.safeParse({ ...base, udpPortStart: 5, udpPortEnd: 5 })
        .success,
    ).toBe(true);
  });

  it("rejects an empty name and a private address", () => {
    expect(
      createBridgeRequestSchema.safeParse({ name: " ", publicIpv4: "45.10.20.30" }).success,
    ).toBe(false);
    expect(
      createBridgeRequestSchema.safeParse({ name: "b", publicIpv4: "192.168.0.1" }).success,
    ).toBe(false);
  });
});

describe("updateBridgeRequestSchema", () => {
  it("accepts a rename and rejects an empty patch", () => {
    expect(updateBridgeRequestSchema.safeParse({ name: "New" }).success).toBe(true);
    expect(updateBridgeRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("prepareBridgeRouteRequestSchema", () => {
  const bridgeId = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
  it("takes an optional port within bounds", () => {
    expect(prepareBridgeRouteRequestSchema.safeParse({ bridgeId }).success).toBe(true);
    expect(
      prepareBridgeRouteRequestSchema.safeParse({ bridgeId, publicUdpPort: 41000 }).success,
    ).toBe(true);
    expect(
      prepareBridgeRouteRequestSchema.safeParse({ bridgeId, publicUdpPort: 0 }).success,
    ).toBe(false);
    expect(prepareBridgeRouteRequestSchema.safeParse({ bridgeId: "x" }).success).toBe(
      false,
    );
  });
});

describe("updateNodeRequestSchema bridge assignment", () => {
  const routeId = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

  it("requires the expected revision with a route id or null", () => {
    expect(updateNodeRequestSchema.safeParse({ vpnBridgeRouteId: routeId }).success).toBe(
      false,
    );
    expect(updateNodeRequestSchema.safeParse({ vpnBridgeRouteId: null }).success).toBe(
      false,
    );
    expect(
      updateNodeRequestSchema.safeParse({
        vpnBridgeRouteId: routeId,
        expectedVpnEndpointRevision: 3,
      }).success,
    ).toBe(true);
    expect(
      updateNodeRequestSchema.safeParse({
        vpnBridgeRouteId: null,
        expectedVpnEndpointRevision: 0,
      }).success,
    ).toBe(true);
    expect(
      updateNodeRequestSchema.safeParse({
        vpnBridgeRouteId: routeId,
        expectedVpnEndpointRevision: 3,
        forceBridgeActivation: true,
      }).success,
    ).toBe(true);
    expect(
      updateNodeRequestSchema.safeParse({
        vpnBridgeRouteId: null,
        expectedVpnEndpointRevision: 0,
        forceBridgeActivation: true,
      }).success,
    ).toBe(false);
    expect(
      updateNodeRequestSchema.safeParse({
        forceBridgeActivation: true,
      }).success,
    ).toBe(false);
  });

  it("leaves ordinary patches untouched and omits the assignment", () => {
    const parsed = updateNodeRequestSchema.parse({ name: "n" });
    expect(parsed).toEqual({ name: "n" });
    expect("vpnBridgeRouteId" in parsed).toBe(false);
  });
});

describe("infrastructureItemSchema", () => {
  it("discriminates on kind", () => {
    const now = "2026-11-13T00:00:00.000Z";
    const id = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
    expect(
      infrastructureItemSchema.safeParse({
        kind: "vpn",
        id,
        name: "n",
        enabled: true,
        activeRoute: null,
        vpnEndpointRevision: 0,
      }).success,
    ).toBe(true);
    expect(
      infrastructureItemSchema.safeParse({
        kind: "bridge",
        id,
        name: "b",
        publicIpv4: "45.10.20.30",
        controlTcpPort: 7000,
        udpPortStart: 41000,
        udpPortEnd: 41031,
        capacity: 32,
        heldPorts: 0,
        managementStatus: "pending_enrollment",
        lastObservedAt: null,
        routes: [],
        createdAt: now,
        updatedAt: now,
      }).success,
    ).toBe(true);
    expect(infrastructureItemSchema.safeParse({ kind: "other" }).success).toBe(false);
  });
});

describe("bridgeFrpProxyName", () => {
  it("derives the proxy name from the route id", () => {
    expect(bridgeFrpProxyName("abc")).toBe("awg-route-abc");
  });
});

describe("bridge environment parsers", () => {
  it("enables bridge jobs only for the exact value true", () => {
    expect(parseBridgeJobsEnabled(undefined)).toBe(false);
    expect(parseBridgeJobsEnabled("")).toBe(false);
    expect(parseBridgeJobsEnabled("yes")).toBe(false);
    expect(parseBridgeJobsEnabled("true")).toBe(true);
    expect(parseBridgeJobsEnabled(" true ")).toBe(true);
  });

  it("defaults the stale window to five minutes and refuses non-positive values", () => {
    expect(parseBridgeObservationStaleMs(undefined)).toBe(300_000);
    expect(parseBridgeObservationStaleMs("")).toBe(300_000);
    expect(parseBridgeObservationStaleMs("1000")).toBe(1_000);
    expect(() => parseBridgeObservationStaleMs("0")).toThrow();
    expect(() => parseBridgeObservationStaleMs("abc")).toThrow();
  });
});

describe("candidate validation contracts", () => {
  it("accepts a probe request or a confirmed operator attestation only", () => {
    expect(verifyBridgeRouteRequestSchema.safeParse({ method: "probe" }).success).toBe(true);
    expect(
      verifyBridgeRouteRequestSchema.safeParse({
        method: "operator",
        registrationMarker: "client-1 06-13 10:20:30",
        confirmHandshakeAndHttp: true,
      }).success,
    ).toBe(true);
    for (const bad of [
      { method: "operator", registrationMarker: "m-1" },
      { method: "operator", registrationMarker: "m-1", confirmHandshakeAndHttp: false },
      { method: "operator", registrationMarker: "", confirmHandshakeAndHttp: true },
      { method: "operator", registrationMarker: "a".repeat(201), confirmHandshakeAndHttp: true },
      { method: "operator", registrationMarker: "m\r\n1", confirmHandshakeAndHttp: true },
      { method: "probe", extra: 1 },
      { method: "manual" },
    ]) {
      expect(verifyBridgeRouteRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("round-trips a marker through the header encoding", () => {
    const marker = "client-1 06-13 10:20:30 ü";
    const header = encodeRegistrationMarkerHeader(marker);
    expect(header).toMatch(/^[\x21-\x7e]+$/);
    expect(decodeRegistrationMarkerHeader(header)).toBe(marker);
    expect(decodeRegistrationMarkerHeader(undefined)).toBeNull();
    expect(decodeRegistrationMarkerHeader("")).toBeNull();
    expect(decodeRegistrationMarkerHeader("%E0%A4%A")).toBeNull();
    expect(decodeRegistrationMarkerHeader("%0A")).toBeNull();
  });

  it("keeps the candidate check payload to IDs and the marker", () => {
    const payload = {
      routeId: "0d9e8f7a-6b5c-4d3e-9f2a-1b0c9d8e7f6a",
      nodeId: "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f",
      registrationMarker: "m-1",
      requestedAt: "2026-11-13T00:00:00.000Z",
    };
    expect(bridgeRouteCandidateCheckPayloadSchema.parse(payload)).toEqual(payload);
    expect(
      bridgeRouteCandidateCheckPayloadSchema.safeParse({ ...payload, registrationMarker: null }).success,
    ).toBe(false);
  });

  it("supports bridge measurement only for a fresh record that lists it", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    const fresh = new Date(now.getTime() - 60_000);
    const stale = new Date(now.getTime() - PROBE_CAPABILITY_MAX_AGE_MS - 1);
    const list = ["bridge-measurement"];
    expect(probeSupportsBridgeMeasurement({ capabilities: null, checkedAt: fresh }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: [], checkedAt: fresh }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: ["other"], checkedAt: fresh }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: list }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: list, checkedAt: null }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: list, checkedAt: stale }, now)).toBe(false);
    expect(probeSupportsBridgeMeasurement({ capabilities: list, checkedAt: fresh }, now)).toBe(true);
  });

  it("knows when the capability record is due for a refresh", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    expect(probeCapabilitiesDue(null, now)).toBe(true);
    expect(probeCapabilitiesDue(new Date(now.getTime() - PROBE_CAPABILITY_REFRESH_MS), now)).toBe(true);
    expect(probeCapabilitiesDue(new Date(now.getTime() - 1_000), now)).toBe(false);
  });

  it("reads the stored capability column as unknown unless it is a string list", () => {
    expect(probeCapabilityInputOf(null)).toEqual({ capabilities: null, checkedAt: null });
    expect(probeCapabilityInputOf({ bridge: true })).toEqual({ capabilities: null, checkedAt: null });
    expect(probeCapabilityInputOf(["bridge-measurement", 1]).capabilities).toBeNull();
    const checkedAt = new Date();
    expect(
      probeSupportsBridgeMeasurement(probeCapabilityInputOf(["bridge-measurement"], checkedAt)),
    ).toBe(true);
  });

  it("parses the probe capability response and a nullable egress target", () => {
    expect(
      probeCapabilitiesResponseSchema.parse({ apiVersion: 1, capabilities: ["bridge-measurement"] }),
    ).toEqual({ apiVersion: 1, capabilities: ["bridge-measurement"] });
    expect(probeCapabilitiesResponseSchema.safeParse({ capabilities: [] }).success).toBe(false);
    const target = { targetId: "t", protocol: "awg3", config: "c" };
    expect(probeRunTargetSchema.parse({ ...target, expectedEgressIp: null }).expectedEgressIp).toBeNull();
    expect(probeRunTargetSchema.parse(target)).not.toHaveProperty("expectedEgressIp");
  });
});

describe("parseBridgeAgentImageRepository", () => {
  it("accepts ghcr.io/<path>/bridge-agent and treats empty as unset", () => {
    expect(parseBridgeAgentImageRepository(" ghcr.io/o/r/bridge-agent ")).toEqual({ repository: "ghcr.io/o/r/bridge-agent" });
    expect(parseBridgeAgentImageRepository(undefined)).toEqual({ repository: undefined });
    expect(parseBridgeAgentImageRepository("  ")).toEqual({ repository: undefined });
  });

  it("refuses another shape or the node-agent repository, with a reason", () => {
    for (const value of ["ghcr.io/o/r/node-agent", "docker.io/o/bridge-agent", "ghcr.io/bridge-agent"]) {
      expect(parseBridgeAgentImageRepository(value)).toMatchObject({ repository: undefined, error: expect.stringContaining("bridge-agent") as unknown });
    }
    expect(parseBridgeAgentImageRepository("ghcr.io/o/r/bridge-agent", "ghcr.io/o/r/bridge-agent")).toMatchObject({
      repository: undefined,
      error: expect.stringContaining("differ from NODE_AGENT_UPDATE_REPO") as unknown,
    });
  });
});

describe("wytunnelTransportConfigSchema handshake mimicry", () => {
  it("accepts none, tls_client_hello (with/without SNI), http_ws_upgrade, and valid custom Base64", () => {
    expect(normalizeWytunnelTransportConfig({}).handshakeMode).toBe("none");

    const tlsNoSni = wytunnelTransportConfigSchema.parse({ handshakeMode: "tls_client_hello" });
    expect(tlsNoSni.handshakeMode).toBe("tls_client_hello");
    expect(tlsNoSni.handshakeSni).toBeUndefined();

    const tlsWithSni = wytunnelTransportConfigSchema.parse({
      handshakeMode: "tls_client_hello",
      handshakeSni: "edge.example.org",
    });
    expect(tlsWithSni.handshakeSni).toBe("edge.example.org");

    const ws = wytunnelTransportConfigSchema.parse({
      handshakeMode: "http_ws_upgrade",
      handshakeSni: "ws.example.org",
      handshakePath: "/ws/v1",
    });
    expect(ws.handshakeMode).toBe("http_ws_upgrade");
    expect(ws.handshakePath).toBe("/ws/v1");

    const custom = wytunnelTransportConfigSchema.parse({
      handshakeMode: "custom",
      handshakePacketData: "FgMBAAUAAAAAAQ==",
    });
    expect(custom.handshakePacketData).toBe("FgMBAAUAAAAAAQ==");
    expect(decodeWytunnelHandshakeBase64Length("FgMBAAUAAAAAAQ==")).toBe(10);
  });

  it("rejects custom mode without payload, oversized Base64, and malformed SNI or path", () => {
    expect(
      wytunnelTransportConfigSchema.safeParse({ handshakeMode: "custom" }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        handshakeMode: "custom",
        handshakePacketData: "QUFB".repeat(201), // 603 decoded bytes > 600 limit
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        handshakeMode: "tls_client_hello",
        handshakeSni: "bad host/slash",
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        handshakeMode: "http_ws_upgrade",
        handshakePath: "missing-leading-slash",
      }).success,
    ).toBe(false);
  });
});

describe("WyTunnel settings in requests", () => {
  const saved = wytunnelTransportConfigSchema.parse({
    poolSize: 20,
    poolRotateIntervalSec: 600,
    poolRotateDrainSec: 9,
    keepaliveSec: 40,
    fec: { k: 20, m: 1 },
    handshakeMode: "custom",
    handshakePacketData: "AAAA",
    ebpfEnabled: false,
  });

  it("does not materialize defaults in a partial update or prepare request", () => {
    expect(
      updateBridgeRouteTransportRequestSchema.parse({ transportConfig: { keepaliveSec: 30 } }),
    ).toEqual({ transportConfig: { keepaliveSec: 30 } });
    expect(
      prepareBridgeRouteRequestSchema.parse({
        bridgeId: "11111111-1111-4111-8111-111111111111",
        transportConfig: { keepaliveSec: 30 },
      }).transportConfig,
    ).toEqual({ keepaliveSec: 30 });
  });

  it("changes only the named setting when merged into the saved config", () => {
    const { transportConfig } = updateBridgeRouteTransportRequestSchema.parse({
      transportConfig: { keepaliveSec: 30 },
    });
    expect(wytunnelTransportConfigSchema.parse({ ...saved, ...transportConfig })).toEqual({
      ...saved,
      keepaliveSec: 30,
    });
  });

  it("still lets a request turn FEC off", () => {
    expect(
      updateBridgeRouteTransportRequestSchema.parse({ transportConfig: { fec: null } }),
    ).toEqual({ transportConfig: { fec: null } });
  });

  it("accepts only FEC values both hosts support in new requests", () => {
    const accepts = (k: number, m: number) =>
      updateBridgeRouteTransportRequestSchema.safeParse({ transportConfig: { fec: { k, m } } })
        .success;
    expect(accepts(64, 16)).toBe(true);
    expect(accepts(65, 16)).toBe(false);
    expect(accepts(64, 17)).toBe(false);
  });

  it("keeps the whole saved config when its FEC is above the request limits", () => {
    const old = { ...saved, fec: { k: 100, m: 20 } };
    expect(normalizeWytunnelTransportConfig(old)).toEqual(old);
  });
});

describe("wytunnel release metadata and semver comparison", () => {
  it("parses WYTUNNEL_RELEASE_REPO and WYTUNNEL_RELEASE_VERSION safely", () => {
    expect(parseWytunnelReleaseRepo(undefined)).toBe(WYTUNNEL_DEFAULT_REPO);
    expect(parseWytunnelReleaseRepo("bad repo name")).toBe(WYTUNNEL_DEFAULT_REPO);
    expect(parseWytunnelReleaseRepo(" my-org/wytunnel-fork ")).toBe("my-org/wytunnel-fork");

    expect(parseWytunnelReleaseVersion(undefined)).toBeUndefined();
    expect(parseWytunnelReleaseVersion("not-a-ver")).toBeUndefined();
    expect(parseWytunnelReleaseVersion("0.2.0")).toBe("v0.2.0");
    expect(parseWytunnelReleaseVersion(" v1.2.3-rc.1 ")).toBe("v1.2.3-rc.1");
  });

  it("compares installed WyTunnel version against offered release", () => {
    expect(isWytunnelVersionOutdated("0.1.0", "v0.2.0")).toBe(true);
    expect(isWytunnelVersionOutdated("0.1.0", "0.1.1")).toBe(true);
    expect(isWytunnelVersionOutdated("0.2.0-rc.1", "0.2.0")).toBe(true);
    expect(isWytunnelVersionOutdated("0.2.0", "v0.2.0")).toBe(false);
    expect(isWytunnelVersionOutdated("0.3.0", "0.2.0")).toBe(false);
    expect(isWytunnelVersionOutdated(null, "0.2.0")).toBe(false);
  });

  it("validates wytunnelReleaseSchema payloads", () => {
    const parsed = wytunnelReleaseSchema.parse({
      repository: "wyrtensi/wytunnel",
      tag: "v0.1.0",
      version: "0.1.0",
      htmlUrl: "https://github.com/wyrtensi/wytunnel/releases/tag/v0.1.0",
      publishedAt: null,
      source: "fallback",
      assets: { amd64: null, arm64: null },
    });
    expect(parsed.tag).toBe("v0.1.0");
  });
});

describe("bidirectional wytunnel and bridge panel door contracts", () => {
  it("defaults connectMode to forward and validates reverse/auto poolSize >= 1", () => {
    const def = normalizeWytunnelTransportConfig({});
    expect(def.connectMode).toBe("forward");
    expect(def.autoPreferredDirection).toBe("forward");
    expect(def.autoFailoverDelaySec).toBe(15);
    expect(def.autoFailback).toBe(true);
    expect(def.autoFailbackProbeSec).toBe(120);
    expect(def.reverseTransportPort).toBeUndefined();

    expect(
      wytunnelTransportConfigSchema.safeParse({ connectMode: "reverse", poolSize: 0 }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({ connectMode: "auto", poolSize: 0 }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        connectMode: "auto",
        poolSize: 10,
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: false,
        autoFailbackProbeSec: 180,
        reverseTransportPort: 14115,
      }).success,
    ).toBe(true);
    expect(
      wytunnelTransportConfigSchema.safeParse({ autoFailoverDelaySec: 4 }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({ autoFailbackProbeSec: 20 }).success,
    ).toBe(false);
  });

  it("parses bidirectional telemetry and bridge panel door settings", () => {
    const tel = bridgeRouteTelemetrySchema.parse({
      version: "0.3.0",
      connectMode: "auto",
      activeDirection: "mixed",
      healthyStreams: 10,
      forwardHealthyStreams: 7,
      reverseHealthyStreams: 3,
      failbacksTotal: 2,
    });
    expect(tel.activeDirection).toBe("mixed");
    expect(tel.forwardHealthyStreams).toBe(7);
    expect(tel.reverseHealthyStreams).toBe(3);

    expect(
      updateBridgeRequestSchema.safeParse({
        panelDoorMode: "auto",
        panelDoorLocalPort: 14443,
      }).success,
    ).toBe(true);
    expect(
      updateBridgeRequestSchema.safeParse({
        panelDoorMode: "invalid",
      }).success,
    ).toBe(false);
    expect(
      updateBridgeRequestSchema.safeParse({
        panelDoorLocalPort: 80,
      }).success,
    ).toBe(false);
  });
});

describe("wytunnel ESP/L2TPv3 wire transport and fallback contracts", () => {
  it("defaults v0.3.0 configs to symmetric faketcp with no fallbacks and chacha20poly1305", () => {
    const def = normalizeWytunnelTransportConfig({});
    expect(def.txTransport).toBe("faketcp");
    expect(def.rxTransport).toBe("faketcp");
    expect(def.fallbackTxTransports).toEqual([]);
    expect(def.fallbackRxTransports).toEqual([]);
    expect(def.fallbackDelaySec).toBe(10);
    expect(def.fallbackFailback).toBe(true);
    expect(def.fallbackProbeSec).toBe(60);
    expect(def.cipher).toBe("chacha20poly1305");
  });

  it("accepts pure raw esp/l2tpv3 with poolSize 0 and asymmetric mixes", () => {
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "esp",
        rxTransport: "esp",
        poolSize: 0,
        cipher: "none",
      }).success,
    ).toBe(true);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "faketcp",
        rxTransport: "esp",
        fallbackTxTransports: ["esp", "l2tpv3"],
        fallbackRxTransports: ["l2tpv3"],
        poolSize: 0,
      }).success,
    ).toBe(true);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "faketcp",
        rxTransport: "faketcp",
        fallbackTxTransports: ["esp"],
        fallbackRxTransports: ["esp"],
        poolSize: 4,
      }).success,
    ).toBe(true);
  });

  it("rejects duplicate/self fallbacks, symmetric faketcp+fallback with poolSize 0, and out-of-range timers", () => {
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "esp",
        rxTransport: "esp",
        fallbackTxTransports: ["esp"],
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "esp",
        rxTransport: "esp",
        fallbackTxTransports: ["l2tpv3", "l2tpv3"],
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "faketcp",
        rxTransport: "faketcp",
        fallbackTxTransports: ["esp"],
        fallbackRxTransports: ["esp"],
        poolSize: 0,
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "esp",
        rxTransport: "esp",
        fallbackDelaySec: 2,
      }).success,
    ).toBe(false);
    expect(
      wytunnelTransportConfigSchema.safeParse({
        txTransport: "esp",
        rxTransport: "esp",
        fallbackProbeSec: 4,
      }).success,
    ).toBe(false);
  });

  it("parses wire transport telemetry fields", () => {
    const tel = bridgeRouteTelemetrySchema.parse({
      version: "0.4.0",
      mode: "pool",
      txTransport: "esp",
      rxTransport: "l2tpv3",
      activeTxTransport: "esp",
      activeRxTransport: "l2tpv3",
      fallbackTxTransports: ["l2tpv3"],
      fallbackRxTransports: ["esp"],
      cipher: "chacha20poly1305",
      transportFailoversTotal: 2,
      transportFailbacksTotal: 1,
      targetStreams: 1,
      healthyStreams: 1,
    });
    expect(tel.activeTxTransport).toBe("esp");
    expect(tel.activeRxTransport).toBe("l2tpv3");
    expect(tel.transportFailoversTotal).toBe(2);
    expect(tel.transportFailbacksTotal).toBe(1);
  });
});

describe("bidirectional wypie contracts", () => {
  it("exports capability and min version constants and defaults connectMode to forward", () => {
    expect(WYPIE_BIDIRECTIONAL_CAPABILITY).toBe("wypie.bidirectional.v1");
    expect(WYPIE_BIDIRECTIONAL_MIN_VERSION).toBe("1.3.0");
    const def = normalizeWypieTransportConfig({});
    expect(def.connectMode).toBe("forward");
    expect(def.autoPreferredDirection).toBe("forward");
    expect(def.autoFailoverDelaySec).toBe(15);
    expect(def.autoFailback).toBe(true);
    expect(def.autoFailbackProbeSec).toBe(120);
    expect(def.reverseTransportPort).toBeUndefined();
    expect(wypieConfigNeedsReversePort(def)).toBe(false);
    expect(wypieConfigNeedsReversePort({ connectMode: "reverse" })).toBe(true);
    expect(wypieConfigNeedsReversePort({ connectMode: "auto" })).toBe(true);
  });

  it("validates bidirectional WyPie config fields and telemetry", () => {
    expect(
      wypieTransportConfigSchema.safeParse({
        connectMode: "auto",
        autoPreferredDirection: "reverse",
        autoFailoverDelaySec: 20,
        autoFailback: false,
        autoFailbackProbeSec: 180,
        reverseTransportPort: 15210,
      }).success,
    ).toBe(true);
    expect(
      wypieTransportConfigSchema.safeParse({ autoFailoverDelaySec: 4 }).success,
    ).toBe(false);
    expect(
      wypieTransportConfigSchema.safeParse({ autoFailbackProbeSec: 29 }).success,
    ).toBe(false);
    expect(
      wypieTransportConfigSchema.safeParse({ reverseTransportPort: 70000 }).success,
    ).toBe(false);

    const tel = bridgeRouteTelemetrySchema.parse({
      version: "1.3.0",
      mode: "udp_relay",
      connectMode: "auto",
      activeDirection: "reverse",
      failoversTotal: 3,
      failbacksTotal: 1,
      citadelAlive: 4,
      workhorseAlive: 16,
    });
    expect(tel.connectMode).toBe("auto");
    expect(tel.activeDirection).toBe("reverse");
    expect(tel.failoversTotal).toBe(3);
    expect(tel.failbacksTotal).toBe(1);
  });

  it("validates WyPie v1.4+ Synapse, L3.5, ICMP, STUN, and :443 carrier config and telemetry", () => {
    expect(WYPIE_V14_CAPABILITY).toBe("wypie.synapse.v1");
    expect(WYPIE_V14_MIN_VERSION).toBe("1.4.0");
    // Defaults stay non-443-first.
    expect(wypieTlsCarrierEnabled(DEFAULT_WYPIE_TRANSPORT_CONFIG)).toBe(false);
    expect(wypieQuicCarrierEnabled(DEFAULT_WYPIE_TRANSPORT_CONFIG)).toBe(false);

    const def = normalizeWypieTransportConfig({});
    expect(def.enableSynapse).toBe(false);
    expect(def.l35Protos).toEqual([]);
    expect(def.enableIcmpReply).toBe(false);
    expect(def.enableStunMorph).toBe(false);
    expect(def.tlsListen).toBeUndefined();
    expect(def.tlsSni).toBeUndefined();

    expect(
      wypieTransportConfigSchema.safeParse({
        enableSynapse: true,
        l35Protos: ["esp", "gre", "l2tpv3", "mpls", "sit", "ipip", "udplite", "sctp"],
        enableIcmpReply: true,
        enableStunMorph: true,
        tlsListen: "0.0.0.0:443",
        tlsRemote: "[2001:db8::1]:443",
        tlsDecoy: "127.0.0.1:8443",
        tlsSni: "cdn.example.com",
        quicBind: "0.0.0.0:443",
        quicRemote: "203.0.113.2:443",
        quicDecoy: "127.0.0.1:8443",
      }).success,
    ).toBe(true);

    // Reject v1.4+ carriers when enableSynapse is false (prevents handshake deadlock).
    for (const cfg of [
      { enableSynapse: false, l35Protos: ["gre"] },
      { enableSynapse: false, enableIcmpReply: true },
      { enableSynapse: false, enableStunMorph: true },
      { enableSynapse: false, tlsListen: "0.0.0.0:443", tlsRemote: "203.0.113.2:443" },
      { enableSynapse: false, quicBind: "0.0.0.0:443", quicRemote: "203.0.113.2:443" },
    ]) {
      const parsed = wypieTransportConfigSchema.safeParse(cfg);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.some((i) => i.path.includes("enableSynapse"))).toBe(true);
      }
    }

    // Reject half-configured TLS/QUIC endpoint pairs.
    const tlsListenOnly = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      tlsListen: "0.0.0.0:443",
    });
    expect(tlsListenOnly.success).toBe(false);
    if (!tlsListenOnly.success) {
      expect(tlsListenOnly.error.issues.some((i) => i.path.includes("tlsRemote"))).toBe(true);
    }
    const tlsRemoteOnly = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      tlsRemote: "203.0.113.2:443",
    });
    expect(tlsRemoteOnly.success).toBe(false);
    if (!tlsRemoteOnly.success) {
      expect(tlsRemoteOnly.error.issues.some((i) => i.path.includes("tlsListen"))).toBe(true);
    }
    const quicBindOnly = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      quicBind: "0.0.0.0:443",
    });
    expect(quicBindOnly.success).toBe(false);
    if (!quicBindOnly.success) {
      expect(quicBindOnly.error.issues.some((i) => i.path.includes("quicRemote"))).toBe(true);
    }
    const quicRemoteOnly = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      quicRemote: "203.0.113.2:443",
    });
    expect(quicRemoteOnly.success).toBe(false);
    if (!quicRemoteOnly.success) {
      expect(quicRemoteOnly.error.issues.some((i) => i.path.includes("quicBind"))).toBe(true);
    }

    expect(wypieTransportConfigSchema.safeParse({ enableSynapse: true, l35Protos: ["tcp"] }).success).toBe(false);
    expect(wypieTransportConfigSchema.safeParse({ enableSynapse: true, l35Protos: ["gre", "gre"] }).success).toBe(false);
    expect(wypieTransportConfigSchema.safeParse({ enableSynapse: true, tlsListen: "not-a-sock", tlsRemote: "203.0.113.2:443" }).success).toBe(false);
    expect(wypieTransportConfigSchema.safeParse({ enableSynapse: true, tlsListen: "[:::]:443", tlsRemote: "203.0.113.2:443" }).success).toBe(false);
    expect(wypieTransportConfigSchema.safeParse({ enableSynapse: true, tlsSni: "bad host!" }).success).toBe(false);

    const v14Tel = bridgeRouteTelemetrySchema.parse({
      version: "1.4.0",
      mode: "udp_relay",
      synapsePhase: "VerifiedOnline",
      localRxCarrierMask: 5,
      peerRxCarrierMask: 7,
      pathDecision: "DirectBidirectional",
      bidirectionalDirect: true,
      halfOpenHandshakes: 1,
      tlsStreamRotations: 4,
      quarantineTransitionsTotal: 2,
      activeUplinkCarrier: "DirectUdp",
      activeDownlinkCarrier: "RawEsp",
      aliveCarriersMask: 0b1011,
      carrierSwitchesTotal: 3,
      lastSwitchReason: "loss_threshold_exceeded",
      antiFlapCooldownMs: 15000,
      zeroHeaderFallbackActive: false,
    });
    expect(v14Tel.synapsePhase).toBe("VerifiedOnline");
    expect(v14Tel.localRxCarrierMask).toBe(5);
    expect(v14Tel.peerRxCarrierMask).toBe(7);
    expect(v14Tel.pathDecision).toBe("DirectBidirectional");
    expect(v14Tel.bidirectionalDirect).toBe(true);
    expect(v14Tel.halfOpenHandshakes).toBe(1);
    expect(v14Tel.tlsStreamRotations).toBe(4);
    expect(v14Tel.quarantineTransitionsTotal).toBe(2);
    expect(v14Tel.activeUplinkCarrier).toBe("DirectUdp");
    expect(v14Tel.activeDownlinkCarrier).toBe("RawEsp");
    expect(v14Tel.aliveCarriersMask).toBe(0b1011);
    expect(v14Tel.carrierSwitchesTotal).toBe(3);
    expect(v14Tel.lastSwitchReason).toBe("loss_threshold_exceeded");
    expect(v14Tel.antiFlapCooldownMs).toBe(15000);
    expect(v14Tel.zeroHeaderFallbackActive).toBe(false);

    const nullableTel = bridgeRouteTelemetrySchema.parse({
      version: "1.3.0",
      synapsePhase: null,
      localRxCarrierMask: null,
      peerRxCarrierMask: null,
      pathDecision: null,
      bidirectionalDirect: null,
      halfOpenHandshakes: null,
      tlsStreamRotations: null,
      quarantineTransitionsTotal: null,
      activeUplinkCarrier: null,
      activeDownlinkCarrier: null,
      aliveCarriersMask: null,
      carrierSwitchesTotal: null,
      lastSwitchReason: null,
      antiFlapCooldownMs: null,
      zeroHeaderFallbackActive: null,
    });
    expect(nullableTel.synapsePhase).toBeNull();
    expect(nullableTel.activeUplinkCarrier).toBeNull();
    expect(nullableTel.zeroHeaderFallbackActive).toBeNull();
  });

  it("exports WyPie v2.1 constants, expands L3.5 protos to 16, and detects v2.1 features accurately", () => {
    expect(WYPIE_V21_CAPABILITY).toBe("wypie.v21.v1");
    expect(BRIDGE_AGENT_WYPIE_V21_CAPABILITY).toBe("wypie.v21.v1");
    expect(WYPIE_V21_MIN_VERSION).toBe("2.1.0");
    expect(WYPIE_V21_L35_PROTOS).toEqual([
      "ipcomp",
      "rohc",
      "wesp",
      "dccp",
      "ah",
      "etherip",
      "hip",
      "shim6",
    ]);
    expect(WYPIE_L35_PROTOS).toHaveLength(16);

    // Defaults and pure v1.4 configs must NOT trigger v2.1 gate.
    const def = normalizeWypieTransportConfig({});
    expect(wypieConfigHasV21Features(def)).toBe(false);
    expect(wypieConfigHasV21Features(DEFAULT_WYPIE_TRANSPORT_CONFIG)).toBe(false);
    const v14Only = wypieTransportConfigSchema.parse({
      enableSynapse: true,
      enableEsp: true,
      enableTcp2: true,
      l35Protos: ["esp", "gre", "l2tpv3", "mpls", "sit", "ipip", "udplite", "sctp"],
      enableIcmpReply: true,
      enableStunMorph: true,
      tlsListen: "0.0.0.0:443",
      tlsRemote: "203.0.113.2:443",
      tlsDecoy: "127.0.0.1:8443",
      tlsSni: "cdn.example.com",
      quicBind: "0.0.0.0:443",
      quicRemote: "203.0.113.2:443",
      quicDecoy: "127.0.0.1:8443",
    });
    expect(wypieConfigHasV21Features(v14Only)).toBe(false);
    // tcp2Mode non-stateful without enableTcp2 does not trigger v2.1 gate.
    expect(
      wypieConfigHasV21Features({ ...def, enableTcp2: false, tcp2Mode: "phantom" }),
    ).toBe(false);

    // Every single v2.1 trigger field individually sets wypieConfigHasV21Features to true.
    const v21Triggers: Array<Partial<typeof def>> = [
      ...WYPIE_V21_L35_PROTOS.map((p) => ({ l35Protos: [p] })),
      { altTlsListen: "0.0.0.0:8443" },
      { altTlsRemote: "203.0.113.2:8443" },
      { srtpBind: "0.0.0.0:5004" },
      { srtpRemote: "203.0.113.2:5004" },
      { sshListen: "0.0.0.0:2222" },
      { sshRemote: "203.0.113.2:2222" },
      { sshDecoy: "127.0.0.1:22" },
      { enableTcp2: true, tcp2Mode: "phantom" },
      { enableTcp2: true, tcp2Mode: "half-chiral" },
      { carrierListenerSide: "node" },
      { carrierListenerSide: "bridge" },
      { cdnWsListen: "0.0.0.0:8080" },
      { cdnWsRemote: "203.0.113.2:8080" },
      { cdnWsHost: "ws.example.com" },
      { cdnWsPath: "/stream" },
      { cdnWsSpkiPin: "a".repeat(64) },
      { cdnWsTls: true },
      { turnBind: "0.0.0.0:3478" },
      { turnRelay: "203.0.113.9:3478" },
      { turnChannel: 16386 },
      { bridgeIpv6AnyipPrefix: "2001:db8:1::/64" },
      { nodeIpv6AnyipPrefix: "2001:db8:2::/48" },
      { bridgeIpv6AnyipAddr: "2001:db8:1::10" },
      { nodeIpv6AnyipAddr: "2001:db8:2::20" },
      { ipv6AnyipZeroHeader: true },
      { chiralBipartiteAf: true },
      { pqHybrid: true },
      { tlsPqClientHello: true },
      { tlsStreamQuantumBytes: 65_536 },
      { adaptProbeSecs: 15 },
      { mirageMode: "citadel" },
      { morphProfile: "quic" },
      { parasiteProfile: "openssh-git" },
    ];
    for (const patch of v21Triggers) {
      expect(
        wypieConfigHasV21Features({ ...def, ...patch }),
        JSON.stringify(patch),
      ).toBe(true);
    }

    // Carrier helpers.
    expect(wypieAltTlsCarrierEnabled(def)).toBe(false);
    expect(wypieAnyTlsCarrierEnabled(def)).toBe(false);
    expect(wypieSshCarrierEnabled(def)).toBe(false);
    expect(wypieSrtpCarrierEnabled(def)).toBe(false);
    expect(wypieCdnWsCarrierEnabled(def)).toBe(false);
    expect(wypieTurnCarrierEnabled(def)).toBe(false);
    expect(
      wypieAnyTlsCarrierEnabled({
        ...def,
        altTlsListen: "0.0.0.0:8443",
        altTlsRemote: "203.0.113.2:8443",
      }),
    ).toBe(true);
    expect(
      wypieAltTlsCarrierEnabled({
        ...def,
        altTlsListen: "0.0.0.0:8443",
        altTlsRemote: "203.0.113.2:8443",
      }),
    ).toBe(true);
    expect(
      wypieSshCarrierEnabled({ ...def, sshListen: "0.0.0.0:2222", sshRemote: "203.0.113.2:2222" }),
    ).toBe(true);
    expect(
      wypieSrtpCarrierEnabled({ ...def, srtpBind: "0.0.0.0:5004", srtpRemote: "203.0.113.2:5004" }),
    ).toBe(true);
    expect(
      wypieCdnWsCarrierEnabled({
        ...def,
        cdnWsListen: "0.0.0.0:8080",
        cdnWsRemote: "203.0.113.2:8080",
      }),
    ).toBe(true);
    expect(
      wypieTurnCarrierEnabled({ ...def, turnBind: "0.0.0.0:3478", turnRelay: "203.0.113.2:3478" }),
    ).toBe(true);
  });

  it("validates WyPie v2.1 fields, cdnWsTls<->cdnWsSpkiPin, ipv6AnyipZeroHeader, wire schema, and telemetry", () => {
    const hexPin = "0123456789abcdef".repeat(4);
    const b64Pin = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

    const full = wypieTransportConfigSchema.parse({
      enableSynapse: true,
      enableTcp2: true,
      tcp2Mode: "half-chiral",
      carrierListenerSide: "node",
      l35Protos: [...WYPIE_L35_PROTOS],
      altTlsListen: "0.0.0.0:8443",
      altTlsRemote: "203.0.113.2:8443",
      tlsDecoy: "127.0.0.1:9443",
      tlsSni: "alt.example.com",
      tlsPqClientHello: true,
      tlsStreamQuantumBytes: 1_048_576,
      srtpBind: "0.0.0.0:5004",
      srtpRemote: "203.0.113.2:5004",
      sshListen: "0.0.0.0:2222",
      sshRemote: "203.0.113.2:2222",
      sshDecoy: "127.0.0.1:22",
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:443",
      cdnWsHost: "edge.example.com",
      cdnWsPath: "/ws/v2",
      cdnWsTls: true,
      cdnWsSpkiPin: hexPin,
      turnBind: "0.0.0.0:3478",
      turnRelay: "203.0.113.9:3478",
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
      morphProfile: "dns-edns0",
      parasiteProfile: "dot-853",
    });
    expect(full.l35Protos).toHaveLength(16);
    expect(full.cdnWsSpkiPin).toBe(hexPin);

    // Base64 SPKI pins: accept exact 32-byte (64-hex, 43-char unpadded, 43-char + '='), reject 33-byte (44-char + '==') & malformed.
    const b64UnpaddedPin = "A".repeat(43);
    const b64UrlSafePin = `${"A".repeat(41)}-_`;
    const b64Padded33BytePin = `${"A".repeat(44)}==`;
    const b64Unpadded44Pin = "A".repeat(44);
    const b64DoubleEq43Pin = `${"A".repeat(43)}==`;
    for (const validPin of [hexPin, b64Pin, b64UnpaddedPin, b64UrlSafePin]) {
      expect(wypieSpkiPinSchema.safeParse(validPin).success, validPin).toBe(true);
      expect(
        wypieTransportConfigSchema.safeParse({
          enableSynapse: true,
          cdnWsListen: "0.0.0.0:8080",
          cdnWsRemote: "203.0.113.2:443",
          cdnWsTls: true,
          cdnWsSpkiPin: validPin,
        }).success,
        validPin,
      ).toBe(true);
    }
    for (const badPin of [b64Padded33BytePin, b64Unpadded44Pin, b64DoubleEq43Pin, "A".repeat(42)]) {
      expect(wypieSpkiPinSchema.safeParse(badPin).success, badPin).toBe(false);
      expect(
        wypieTransportConfigSchema.safeParse({
          enableSynapse: true,
          cdnWsListen: "0.0.0.0:8080",
          cdnWsRemote: "203.0.113.2:443",
          cdnWsTls: true,
          cdnWsSpkiPin: badPin,
        }).success,
        badPin,
      ).toBe(false);
    }

    // Socket host extraction helper strips brackets and :port cleanly.
    expect(extractWypieSocketHost("45.10.20.99:3478")).toBe("45.10.20.99");
    expect(extractWypieSocketHost("[2001:db8:9::5]:3478")).toBe("2001:db8:9::5");
    expect(extractWypieSocketHost(" [::1]:443 ")).toBe("::1");
    expect(extractWypieSocketHost("45.10.20.99")).toBeNull();
    expect(extractWypieSocketHost("[:::]:443")).toBeNull();
    expect(extractWypieSocketHost("not-a-socket")).toBeNull();
    expect(extractWypieSocketHost(null)).toBeNull();
    expect(extractWypieSocketHost(undefined)).toBeNull();

    // cdnWsTls <-> cdnWsSpkiPin mutual requirement.
    const tlsWithoutPin = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:443",
      cdnWsTls: true,
    });
    expect(tlsWithoutPin.success).toBe(false);
    if (!tlsWithoutPin.success) {
      expect(tlsWithoutPin.error.issues.some((i) => i.path.includes("cdnWsSpkiPin"))).toBe(true);
    }
    const pinWithoutTls = wypieTransportConfigSchema.safeParse({
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:443",
      cdnWsTls: false,
      cdnWsSpkiPin: hexPin,
    });
    expect(pinWithoutTls.success).toBe(false);
    if (!pinWithoutTls.success) {
      expect(pinWithoutTls.error.issues.some((i) => i.path.includes("cdnWsTls"))).toBe(true);
    }

    // ipv6AnyipZeroHeader requires BOTH bridgeIpv6AnyipPrefix and nodeIpv6AnyipPrefix.
    for (const badZero of [
      { ipv6AnyipZeroHeader: true },
      { ipv6AnyipZeroHeader: true, bridgeIpv6AnyipPrefix: "2001:db8:1::/64" },
      { ipv6AnyipZeroHeader: true, nodeIpv6AnyipPrefix: "2001:db8:2::/64" },
    ]) {
      expect(
        wypieTransportConfigSchema.safeParse(badZero).success,
        JSON.stringify(badZero),
      ).toBe(false);
    }

    // Invalid formats and bounds.
    for (const bad of [
      { cdnWsPath: "no-leading-slash" },
      { cdnWsTls: true, cdnWsSpkiPin: "short" },
      { turnChannel: 16_383 },
      { turnChannel: 32_768 },
      { bridgeIpv6AnyipPrefix: "2001:db8::/56" },
      { bridgeIpv6AnyipPrefix: "2001:db8::/128" },
      { nodeIpv6AnyipPrefix: "192.0.2.0/64" },
      { bridgeIpv6AnyipAddr: "192.0.2.1" },
      { nodeIpv6AnyipAddr: "2001:db8::1/64" },
      { tlsStreamQuantumBytes: 1 },
      { tlsStreamQuantumBytes: 65_535 },
      { tlsStreamQuantumBytes: 134_217_729 },
      { adaptProbeSecs: 4 },
      { adaptProbeSecs: 3_601 },
      { enableSynapse: true, altTlsListen: "0.0.0.0:8443" },
      { enableSynapse: true, srtpBind: "0.0.0.0:5004" },
      { enableSynapse: true, sshListen: "0.0.0.0:2222" },
      { enableSynapse: true, cdnWsListen: "0.0.0.0:8080" },
      { enableSynapse: true, turnBind: "0.0.0.0:3478" },
      { enableSynapse: false, altTlsListen: "0.0.0.0:8443", altTlsRemote: "203.0.113.2:8443" },
    ]) {
      expect(
        wypieTransportConfigSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }

    // Partial patch does NOT materialize v2.1 defaults.
    expect(
      updateBridgeRouteTransportRequestSchema.parse({ wypieConfig: { pqHybrid: true } }),
    ).toEqual({ wypieConfig: { pqHybrid: true } });

    // Agent wire schema accepts v2.1 fields and strictly rejects cdnWsInsecure.
    const wireBase = {
      operationId: "11111111-1111-4111-8111-111111111111",
      action: "apply_wypie" as const,
      routeId: "22222222-2222-4222-8222-222222222222",
      remotePort: 41000,
      nodeIp: "45.10.20.40",
      transportPort: 15100,
      psk: "a".repeat(64),
      l35Protos: [...WYPIE_L35_PROTOS],
      altTlsListen: "0.0.0.0:8443",
      tcp2Mode: "phantom" as const,
      cdnWsTls: true,
      cdnWsSpkiPin: hexPin,
      ipv6AnyipPrefix: "2001:db8:1::/64",
      ipv6AnyipPeerPrefix: "2001:db8:2::/48",
      ipv6AnyipPeerAddr: "2001:db8:2::20",
      pqHybrid: true,
      mirageMode: "citadel" as const,
      morphProfile: "srtp" as const,
      parasiteProfile: "webrtc-720p" as const,
    };
    expect(bridgeAgentTransportApplyWypieRequestSchema.safeParse(wireBase).success).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        cdnWsSpkiPin: b64UnpaddedPin,
      }).success,
    ).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        cdnWsSpkiPin: b64Pin,
      }).success,
    ).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        cdnWsSpkiPin: b64Padded33BytePin,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallPeerIpv6: "2001:db8:1::10",
        firewallTurnRelayIp: "203.0.113.9",
      }).success,
    ).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallTurnRelayIp: "2001:db8:9::5",
      }).success,
    ).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallPeerIpv6: "203.0.113.9",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallPeerIpv6: "[2001:db8:1::10]",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallTurnRelayIp: "203.0.113.9:3478",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        firewallTurnRelayIp: "relay.example.com",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireBase,
        cdnWsInsecure: true,
      }).success,
    ).toBe(false);

    // Cross-field guards on bridgeAgentTransportApplyWypieRequestSchema.
    const wireMinimal = {
      operationId: "11111111-1111-4111-8111-111111111111",
      action: "apply_wypie" as const,
      routeId: "22222222-2222-4222-8222-222222222222",
      remotePort: 41000,
      nodeIp: "45.10.20.40",
      transportPort: 15100,
      psk: "a".repeat(64),
    };
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        tcp2PortStart: 41110,
        tcp2PortEnd: 41100,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        tcp2PortStart: 41100,
        tcp2PortEnd: 41100,
      }).success,
    ).toBe(true);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        l35Protos: ["gre", "gre"],
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        cdnWsTls: true,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        cdnWsSpkiPin: hexPin,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        cdnWsTls: false,
        cdnWsSpkiPin: hexPin,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        ipv6AnyipZeroHeader: true,
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        ipv6AnyipZeroHeader: true,
        ipv6AnyipPrefix: "2001:db8:1::/64",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        ipv6AnyipZeroHeader: true,
        ipv6AnyipPeerPrefix: "2001:db8:2::/48",
      }).success,
    ).toBe(false);
    expect(
      bridgeAgentTransportApplyWypieRequestSchema.safeParse({
        ...wireMinimal,
        ipv6AnyipZeroHeader: true,
        ipv6AnyipPrefix: "2001:db8:1::/64",
        ipv6AnyipPeerPrefix: "2001:db8:2::/48",
      }).success,
    ).toBe(true);

    // v2.1 telemetry fields.
    const v21Tel = bridgeRouteTelemetrySchema.parse({
      version: "2.1.0",
      activeMorphProfile: "quic",
      effectiveInnerMtu: 1280,
      uplinkPlane: "plane3_tls",
      downlinkPlane: "plane2_esp",
      spoofedSrcDrops: 4,
      decoySplicesTotal: 12,
      quicRxFrames: 100,
      tlsRxFrames: 250,
      wsRxFrames: 50,
      turnRxFrames: 10,
    });
    expect(v21Tel.activeMorphProfile).toBe("quic");
    expect(v21Tel.effectiveInnerMtu).toBe(1280);
    expect(v21Tel.uplinkPlane).toBe("plane3_tls");
    expect(v21Tel.downlinkPlane).toBe("plane2_esp");
    expect(v21Tel.spoofedSrcDrops).toBe(4);
    expect(v21Tel.decoySplicesTotal).toBe(12);
    expect(v21Tel.quicRxFrames).toBe(100);
    expect(v21Tel.tlsRxFrames).toBe(250);
    expect(v21Tel.wsRxFrames).toBe(50);
    expect(v21Tel.turnRxFrames).toBe(10);

    const v21NullTel = bridgeRouteTelemetrySchema.parse({
      activeMorphProfile: null,
      effectiveInnerMtu: null,
      uplinkPlane: null,
      downlinkPlane: null,
      spoofedSrcDrops: null,
      decoySplicesTotal: null,
      quicRxFrames: null,
      tlsRxFrames: null,
      wsRxFrames: null,
      turnRxFrames: null,
    });
    expect(v21NullTel.activeMorphProfile).toBeNull();
    expect(v21NullTel.turnRxFrames).toBeNull();
  });
});
