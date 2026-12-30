import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages, type Lang } from "@/lib/i18n/messages";
import {
  BridgeRouteTransportStrip,
  normalizePoolSizeForConnectMode,
} from "./bridge-transport-dialog";

const tFor =
  (lang: Lang) =>
  (key: string, vars?: Record<string, string | number>): string =>
    ((messages[lang] as Record<string, string>)[key] ?? key).replace(
      /\{(\w+)\}/g,
      (match, name: string) => (vars && name in vars ? String(vars[name]) : match),
    );

describe("BridgeRouteTransportStrip & bidirectional helpers", () => {
  it("renders auto mode badge, directional counts (7→ 3←), and reserve-direction warning", () => {
    const html = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wytunnel"
        transportPort={14107}
        transportConfig={{
          connectMode: "auto",
          autoPreferredDirection: "forward",
          autoFailoverDelaySec: 15,
          autoFailback: true,
          autoFailbackProbeSec: 120,
          poolSize: 10,
          poolRotateIntervalSec: 2700,
          poolRotateDrainSec: 5,
          keepaliveSec: 25,
          fec: null,
          handshakeMode: "none",
          ebpfEnabled: true,
        }}
        telemetry={{
          mode: "pool",
          connectMode: "auto",
          activeDirection: "reverse",
          healthyStreams: 10,
          forwardHealthyStreams: 0,
          reverseHealthyStreams: 10,
          targetStreams: 10,
          poolRttMs: 41,
        }}
        t={tFor("en")}
      />,
    );
    expect(html).toContain("auto");
    expect(html).toContain("10←");
    expect(html).toContain("reserve");

    const mixedHtml = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wytunnel"
        transportPort={14107}
        transportConfig={{
          connectMode: "auto",
          autoPreferredDirection: "forward",
          autoFailoverDelaySec: 15,
          autoFailback: true,
          autoFailbackProbeSec: 120,
          poolSize: 10,
          poolRotateIntervalSec: 2700,
          poolRotateDrainSec: 5,
          keepaliveSec: 25,
          fec: null,
          handshakeMode: "none",
          ebpfEnabled: true,
        }}
        telemetry={{
          mode: "pool",
          connectMode: "auto",
          activeDirection: "mixed",
          healthyStreams: 10,
          forwardHealthyStreams: 7,
          reverseHealthyStreams: 3,
          targetStreams: 10,
        }}
        t={tFor("en")}
      />,
    );
    expect(mixedHtml).toContain("7→ 3←");
  });

  it("forces poolSize >= 10 when switching to reverse/auto from direct (0)", () => {
    expect(normalizePoolSizeForConnectMode("reverse", 0)).toBe(10);
    expect(normalizePoolSizeForConnectMode("auto", 0)).toBe(10);
    expect(normalizePoolSizeForConnectMode("auto", 6)).toBe(6);
    expect(normalizePoolSizeForConnectMode("forward", 0)).toBe(0);
  });

  it("renders asymmetric ESP/L2TPv3 wire transports and failover counters on the transport strip", () => {
    const html = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wytunnel"
        transportPort={14107}
        transportConfig={{
          connectMode: "forward",
          autoPreferredDirection: "forward",
          autoFailoverDelaySec: 15,
          autoFailback: true,
          autoFailbackProbeSec: 120,
          poolSize: 0,
          poolRotateIntervalSec: 2700,
          poolRotateDrainSec: 5,
          keepaliveSec: 25,
          fec: null,
          handshakeMode: "none",
          ebpfEnabled: false,
          txTransport: "esp",
          rxTransport: "l2tpv3",
          fallbackTxTransports: ["l2tpv3"],
          fallbackRxTransports: ["esp"],
          fallbackDelaySec: 10,
          fallbackFailback: true,
          fallbackProbeSec: 60,
          cipher: "chacha20poly1305",
        }}
        telemetry={{
          version: "0.4.0",
          mode: "pool",
          txTransport: "esp",
          rxTransport: "l2tpv3",
          activeTxTransport: "l2tpv3",
          activeRxTransport: "l2tpv3",
          targetStreams: 1,
          healthyStreams: 1,
          poolRttMs: 32,
          transportFailoversTotal: 2,
          transportFailbacksTotal: 1,
        }}
        t={tFor("en")}
      />,
    );
    expect(html).toContain("L2TPv3");
    expect(html).toContain("ESP");
    expect(html).toContain("fallback");
    expect(html).toContain("32 ms");
  });

  it("renders WyPie telemetry strip with slots, weather, epoch, carriers, and version update badge", () => {
    const html = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wypie"
        transportPort={15104}
        wypieConfig={{
          enableEsp: true,
          enableTcp2: true,
          citadelSlots: 4,
          workhorseSlots: 16,
        }}
        telemetry={{
          version: "1.0.0",
          citadelAlive: 4,
          workhorseAlive: 14,
          weatherMode: "SiegeLock",
          activeEpoch: 7,
        }}
        latestWypieVersion="1.0.1"
        t={tFor("en")}
      />,
    );
    expect(html).toContain("WyPie");
    expect(html).toContain(":15104");
    expect(html).toContain("C4/W14");
    expect(html).toContain("SiegeLock");
    expect(html).toContain("E7");
    expect(html).toContain("ESP");
    expect(html).toContain("TCP2");
    expect(html).toContain("v1.0.0 → v1.0.1");
  });

  it("renders WyPie bidirectional direction, reserve warning, and failover/failback counters", () => {
    const html = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wypie"
        transportPort={15104}
        wypieConfig={{
          connectMode: "auto",
          autoPreferredDirection: "forward",
          reverseTransportPort: 15204,
          citadelSlots: 4,
          workhorseSlots: 16,
        }}
        telemetry={{
          version: "1.3.0",
          connectMode: "auto",
          activeDirection: "reverse",
          citadelAlive: 4,
          workhorseAlive: 16,
          weatherMode: "Calm",
          failoversTotal: 2,
          failbacksTotal: 1,
        }}
        t={tFor("en")}
      />,
    );
    expect(html).toContain("auto");
    expect(html).toContain("←");
    expect(html).toContain("reserve");
    expect(html).toContain("fo 2");
    expect(html).toContain("fb 1");

    const dialogSrc = readFileSync(
      fileURLToPath(new URL("./bridge-transport-dialog.tsx", import.meta.url)),
      "utf8",
    );
    expect(dialogSrc).toContain("setWpConnectMode");
    expect(dialogSrc).toContain('t("bridge.wypie.connectMode")');
    expect(dialogSrc).toContain('t("bridge.wypie.reversePort")');
  });

  it("exposes all three distinct transports (wypie, wytunnel, frp_tcp) across transport dialog, bridges tab, and node routes editor", () => {
    const dialogSrc = readFileSync(
      fileURLToPath(new URL("./bridge-transport-dialog.tsx", import.meta.url)),
      "utf8",
    );
    expect(dialogSrc).toContain('setTransport("wypie")');
    expect(dialogSrc).toContain('setTransport("wytunnel")');
    expect(dialogSrc).toContain('setTransport("frp_tcp")');
    expect(dialogSrc).toContain('t("bridge.transport.wypie")');

    const bridgesSrc = readFileSync(
      fileURLToPath(new URL("./bridges-tab.tsx", import.meta.url)),
      "utf8",
    );
    expect(bridgesSrc).toContain('value="wypie"');
    expect(bridgesSrc).toContain('bridge.transport.wypie');

    const routesSrc = readFileSync(
      fileURLToPath(new URL("./node-routes-editor.tsx", import.meta.url)),
      "utf8",
    );
    expect(routesSrc).toContain('value="wypie"');
    expect(routesSrc).toContain('bridge.transport.wypie');
  });
});
