import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WYPIE_TRANSPORT_CONFIG,
  DEFAULT_WYTUNNEL_TRANSPORT_CONFIG,
  type Bridge,
  type NodeBridgeRoute,
  type UpdateBridgeRouteTransportRequest,
} from "@amnezia/contracts";
import { messages, type Lang } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/format";
import { BridgeCardView, BridgeDetailDialog } from "./bridges-tab";
import {
  BridgeRouteTransportStrip,
  getWypieSectionDefaults,
  submitWypieTransportUpdate,
  toggleWypieL35Proto,
  validateAndBuildWypieConfig,
  wypieFormStateFromConfig,
} from "./bridge-transport-dialog";
import { OverviewBridgesBlock } from "./overview-bridges";
import { BridgeRouteFacts } from "./bridge-route-view";
import { agentUpdateTone } from "@/lib/bridge-ui";

const tFor =
  (lang: Lang) =>
  (key: string, vars?: Record<string, string | number>): string =>
    ((messages[lang] as Record<string, string>)[key] ?? key).replace(
      /\{(\w+)\}/g,
      (match, name: string) => (vars && name in vars ? String(vars[name]) : match),
    );

const NODE = "00000000-0000-4000-8000-0000000000aa";
const bridge: Bridge = {
  id: "00000000-0000-4000-8000-0000000000b1",
  name: "Amsterdam bridge",
  publicIpv4: "198.51.100.10",
  controlTcpPort: 7000,
  udpPortStart: 41000,
  udpPortEnd: 41031,
  capacity: 32,
  heldPorts: 2,
  managementStatus: "stale",
  lastObservedAt: "2026-11-13T09:00:00.000Z",
  routes: [
    {
      id: "r1",
      nodeId: NODE,
      nodeName: "Node A",
      publicUdpPort: 41000,
      state: "active",
      transport: "frp_tcp",
      // The bridge is stale, so the API reads its routes as unknown.
      registration: { status: "unknown", marker: null, observedAt: "2026-11-13T09:00:00.000Z" },
      verification: { kind: "awg_path", status: "unknown", checkedAt: null },
    },
    {
      id: "r2",
      nodeId: NODE,
      nodeName: "Node B",
      publicUdpPort: 41001,
      state: "draft",
      transport: "frp_tcp",
      registration: { status: "unknown", marker: null, observedAt: null },
      verification: { kind: "candidate", status: "none", method: null, verifiedAt: null, error: null },
    },
  ],
  setupCommands: {
    install: "sudo sh /opt/amnezia-bridge/install-frps.sh --bridge-id x",
    dryRun: "sudo sh /opt/amnezia-bridge/install-frps.sh --bridge-id x --dry-run",
  },
  createdAt: "2026-11-13T10:00:00.000Z",
  updatedAt: "2026-11-13T10:00:00.000Z",
};

const render = (value: Bridge, lang: Lang = "en") =>
  renderToStaticMarkup(
    <BridgeCardView
      bridge={value}
      t={tFor(lang)}
      lang={lang}
      onRename={() => undefined}
      onDelete={() => undefined}
    />,
  );

describe("BridgeCardView", () => {
  it("warns about a rejected TLS certificate independently of a reachable dashboard", () => {
    const current: Bridge = {
      ...bridge,
      managementStatus: "ok",
      metrics: { frpsTls: { state: "failed", reason: "expired" } },
    };
    expect(render(current)).toContain("Certificate expired");
    expect(render({ ...current, managementStatus: "stale" })).not.toContain("Certificate expired");
  });

  it("shows fresh bridge metrics and distinguishes zero traffic from a missing sample", () => {
    const current: Bridge = {
      ...bridge,
      managementStatus: "ok",
      metrics: {
        host: {
          cpuUsedPercent: 12,
          memoryFreeBytes: 1_024,
          memoryTotalBytes: 2_048,
          diskAvailableBytes: 2_048,
          diskUsedPercent: 85,
        },
        trafficToday: { inBytes: 0, outBytes: 2_048 },
        agentLatencyMs: 7,
      },
    };
    expect(render(current)).toContain("Host metrics");
    expect(render(current)).toContain("12%");
    expect(render(current)).toContain("7 ms");
    expect(render(current)).toContain("0 B");
    expect(render(current)).toContain("2 KB");
    expect(render({ ...current, metrics: undefined })).toContain("No recent metrics");
    expect(render({ ...current, managementStatus: "stale" })).not.toContain("7 ms");
  });

  it("shows address, ports, used vs free, status and each route", () => {
    const html = render(bridge);
    expect(html).toContain("Amsterdam bridge");
    expect(html).toContain("198.51.100.10");
    expect(html).toContain("7000/tcp");
    expect(html).toContain("41000–41031/udp");
    expect(html).toContain("2 of 32 used");
    expect(html).toContain("30 free");
    expect(html).toContain("No recent report");
    expect(html).toContain("Node A");
    expect(html).toContain(":41001");
    expect(html).toContain("Draft");
  });

  it("offers the registered IPv4 as the panel DNS target after HTTPS forwarding is set up", () => {
    const html = render({ ...bridge, publicIpv4: "203.0.113.25" });
    expect(html).toContain("IP for panel DNS");
    expect(html).toContain("DNS inactive");
    expect(html).toContain("203.0.113.25</code>");
    expect(html).toContain('aria-label="Копировать: IP for panel DNS"');
    expect(html).toContain("after setting up HTTPS forwarding on the bridge");
  });

  it("shows active and unreachable panel DNS states with the matched hostname", () => {
    const active = render({
      ...bridge,
      panelDns: {
        state: "active",
        hostname: "me.example.test",
        checkedAt: "2026-11-19T00:00:00.000Z",
      },
    });
    expect(active).toContain("DNS active");
    expect(active).toContain("me.example.test");
    expect(active).toContain("serves the panel over HTTPS");

    const unreachable = render({
      ...bridge,
      panelDns: {
        state: "https_unreachable",
        hostname: "me.example.test",
        checkedAt: "2026-11-19T00:00:00.000Z",
      },
    });
    expect(unreachable).toContain("HTTPS unreachable");
    expect(unreachable).toContain("HTTPS on port 443 is not responding");
  });

  it("links every route to its policy editor", () => {
    const html = render(bridge);
    expect(html.match(/href="\/admin\/policy\?node=[^"]+#node-routes"/g)).toHaveLength(2);
    expect(html).toContain(`href="#node-${NODE}"`);
  });

  it("offers the install and dry-run commands with copy buttons", () => {
    const html = render(bridge);
    expect(html).toContain("install-frps.sh --bridge-id x --dry-run");
    expect(html).toContain("install-frps.sh --bridge-id x</code>");
    // CommandBlock reads the language from context, which is Russian without
    // a provider (the app's first-paint default).
    expect(html).toContain('aria-label="Копировать: Dry run"');
    expect(html).toContain('aria-label="Копировать: Install"');
  });

  it("shows a stale bridge's routes as unknown, apart from management status", () => {
    const html = render(bridge);
    expect(html).toContain("Not enrolled");
    expect(html).toContain("No recent report");
    // Both routes read Unknown: never offline, never verified.
    expect(html.match(/frpc: Unknown/g)).toHaveLength(2);
    expect(html).toContain("AWG path: No current data");
    expect(html).toContain("AWG path: Not verified");
    expect(html).not.toContain("frpc: Not registered");
    expect(html).not.toContain("frpc: Online");
  });

  it("renders the API's evidence for a healthy bridge, with the evidence time visible", () => {
    const html = render({
      ...bridge,
      managementStatus: "ok",
      routes: [
        {
          ...bridge.routes[0]!,
          registration: { status: "online", marker: "m1", observedAt: "2026-11-13T10:00:00.000Z" },
          verification: { kind: "awg_path", status: "ok", checkedAt: "2026-11-13T10:05:00.000Z", downloadOk: false },
        },
        {
          ...bridge.routes[1]!,
          registration: { status: "online", marker: "m2", observedAt: "2026-11-13T10:00:00.000Z" },
          verification: {
            kind: "candidate",
            status: "expired",
            method: "probe",
            verifiedAt: "2026-11-13T08:00:00.000Z",
            error: null,
          },
        },
      ],
    });
    expect(html.match(/frpc: Online/g)).toHaveLength(2);
    expect(html).toContain("AWG path: Working");
    expect(html).toContain("HTTPS download: fail");
    expect(html).toContain("AWG path: Expired, verify again");
    // The times are rendered as text, not only in a title attribute.
    expect(html).toContain(formatDateTime("2026-11-13T10:05:00.000Z", "en"));
    expect(html).toContain(formatDateTime("2026-11-13T08:00:00.000Z", "en"));
  });

  it("shows agent and frps state of an enrolled bridge, never a credential", () => {
    const html = render({
      ...bridge,
      managementStatus: "down",
      lastObservedAt: "2026-11-13T09:00:00.000Z",
      management: {
        apiUrl: "http://host.docker.internal:17600",
        enrolled: true,
        enrolledAt: "2026-11-13T08:00:00.000Z",
        agentVersion: "0.1.0",
        agentApiVersion: 1,
        agentCapabilities: ["status.v1"],
        frpsVersion: "0.72.0",
        frpsReachable: true,
        lastErrorCode: "AGENT_TIMEOUT",
        lastPollAttemptAt: "2026-11-13T09:05:00.000Z",
      },
    });
    expect(html).toContain("0.1.0");
    expect(html).toContain("0.72.0, reachable");
    expect(html).toContain("AGENT_TIMEOUT");
    expect(html).toContain("Last successful poll");
    expect(html).toContain("Last poll attempt");
    expect(html).not.toContain("Not enrolled");
    expect(html).toContain("Unreachable");
  });

  it("says whether the setup command carries an approved agent image", () => {
    const image = `ghcr.io/o/r/bridge-agent@sha256:${"a".repeat(64)}`;
    const none = render({ ...bridge, setupCommands: { ...bridge.setupCommands!, agentImage: null } });
    expect(none).toContain("No approved bridge-agent image is available yet");
    const has = render({ ...bridge, setupCommands: { ...bridge.setupCommands!, agentImage: image } });
    expect(has).toContain("already carries the approved bridge-agent image");
    expect(has).toContain(image);
    expect(has).not.toContain("No approved bridge-agent image");
  });

  it("renders in Russian and without setup commands or routes", () => {
    const html = render({ ...bridge, routes: [], heldPorts: 0, setupCommands: undefined }, "ru");
    expect(html).toContain("Нет свежих данных");
    expect(html).toContain("Маршрутов нет");
    expect(html).not.toContain("install-frps.sh");
  });

  it("omits outer Card wrapper when embedded and handles BridgeDetailDialog null/open safely", () => {
    const standalone = render(bridge);
    expect(standalone).toContain("rounded-xl border bg-card");

    const embeddedHtml = renderToStaticMarkup(
      <BridgeCardView
        bridge={bridge}
        t={tFor("en")}
        lang="en"
        onRename={() => undefined}
        onDelete={() => undefined}
        embedded
      />,
    );
    expect(embeddedHtml).not.toContain(`id="bridge-${bridge.id}"`);
    expect(embeddedHtml).not.toContain('tabindex="-1"');
    expect(embeddedHtml).toContain("Amsterdam bridge");
    expect(embeddedHtml).toContain("7000/tcp");
    expect(embeddedHtml).not.toContain("rounded-xl border bg-card");

    const modalHtml = renderToStaticMarkup(
      <BridgeCardView
        bridge={bridge}
        t={tFor("en")}
        lang="en"
        onRename={() => undefined}
        onDelete={() => undefined}
        onOpenNode={() => undefined}
        embedded
      />,
    );
    expect(modalHtml).not.toContain(`href="#node-${NODE}"`);
    expect(modalHtml).toContain("<button");
    expect(modalHtml).toContain("Node A");

    const src = readFileSync(
      fileURLToPath(new URL("./bridges-tab.tsx", import.meta.url)),
      "utf8",
    );
    expect(src).toContain(
      "const hasSubDialog = renaming || deleting || updating || Boolean(editingRouteTransport);",
    );
    expect(src).toContain("if (!next && !hasSubDialog) onClose();");
    expect(src).toContain("onInteractOutside={(e) => {");
    expect(src).toContain("onEscapeKeyDown={(e) => {");

    const closedDialog = renderToStaticMarkup(
      <BridgeDetailDialog
        bridge={null}
        onClose={() => undefined}
        onDone={() => Promise.resolve()}
        request={() => Promise.resolve({} as never)}
      />,
    );
    expect(closedDialog).toBe("");

    expect(() =>
      renderToStaticMarkup(
        <BridgeDetailDialog
          bridge={bridge}
          onClose={() => undefined}
          onDone={() => Promise.resolve()}
          request={() => Promise.resolve({} as never)}
        />,
      ),
    ).not.toThrow();
  });

  it("renders WyTunnel pool telemetry and disabled frps badge without false FRP errors", () => {
    const html = render({
      ...bridge,
      defaultTransport: "wytunnel",
      frpsEnabled: false,
      managementStatus: "ok",
      management: {
        apiUrl: "http://host.docker.internal:17600",
        enrolled: true,
        enrolledAt: "2026-11-13T08:00:00.000Z",
        agentVersion: "0.2.0",
        agentApiVersion: 1,
        agentCapabilities: ["status.v1", "wytunnel.v1"],
        frpsVersion: null,
        frpsReachable: false,
        lastErrorCode: null,
        lastPollAttemptAt: "2026-11-13T10:00:00.000Z",
      },
      routes: [
        {
          ...bridge.routes[0]!,
          transport: "wytunnel",
          transportPort: 44300,
          transportConfig: {
            ...DEFAULT_WYTUNNEL_TRANSPORT_CONFIG,
            poolSize: 10,
            poolRotateIntervalSec: 1800,
            poolRotateDrainSec: 30,
            keepaliveSec: 10,
            fec: null,
            handshakeMode: "none",
            ebpfEnabled: false,
          },
          registration: { status: "online", marker: "wt-1", observedAt: "2026-11-13T10:00:00.000Z" },
          telemetry: {
            mode: "pool",
            healthyStreams: 10,
            targetStreams: 10,
            poolRttMs: 24,
            failoversTotal: 1,
            rotationsTotal: 3,
            activeSessions: 7,
          },
        },
      ],
    });
    expect(html).toContain("WyTunnel");
    expect(html).toContain("10/10");
    expect(html).toContain("24 ms");
    expect(html).toContain("frps");
  });
});

describe("BridgeCardView agent update", () => {
  const DIGEST = `sha256:${"a".repeat(64)}`;
  const operation = {
    operationId: "00000000-0000-4000-8000-0000000000c1",
    state: "succeeded" as const,
    requestedDigest: DIGEST,
    requestedVersion: "0.2.0",
    fromVersion: "0.1.0",
    requestedAt: "2026-11-13T10:00:00.000Z",
    sentAt: "2026-11-13T10:00:01.000Z",
    acknowledgedAt: "2026-11-13T10:00:05.000Z",
    lastCheckedAt: "2026-11-13T10:03:00.000Z",
    notAfter: "2026-11-13T10:02:00.000Z",
    acknowledgementOverdueSince: null,
    contactLostSince: null,
    errorCode: null,
    result: { finishedAt: "2026-11-13T10:03:00.000Z", errorCode: null },
  };
  const enrolled = (agentUpdate: Bridge["agentUpdate"]): Bridge => ({
    ...bridge,
    managementStatus: "ok",
    management: {
      apiUrl: "http://host.docker.internal:17600",
      enrolled: true,
      enrolledAt: "2026-11-13T08:00:00.000Z",
      agentVersion: "0.1.0",
      agentApiVersion: 1,
      agentCapabilities: ["status.v1", "update.v1"],
      frpsVersion: "0.72.0",
      frpsReachable: true,
      lastErrorCode: null,
      lastPollAttemptAt: "2026-11-13T09:05:00.000Z",
    },
    agentUpdate,
  });
  const offered = {
    image: `ghcr.io/o/r/bridge-agent@${DIGEST}`,
    repository: "ghcr.io/o/r/bridge-agent",
    version: "0.2.0",
    digest: DIGEST,
  };
  const renderWithUpdate = (value: Bridge, lang: Lang = "en") =>
    renderToStaticMarkup(
      <BridgeCardView
        bridge={value}
        t={tFor(lang)}
        lang={lang}
        onRename={() => undefined}
        onDelete={() => undefined}
        onUpdateAgent={() => undefined}
      />,
    );

  it("shows installed version, the offered image and the last result", () => {
    const html = renderWithUpdate(
      enrolled({ updateSupported: true, offered, operation }),
    );
    expect(html).toContain("Agent update");
    expect(html).toContain("Installed");
    expect(html).toContain("0.2.0");
    expect(html).toContain("updated");
    expect(html).toContain(formatDateTime("2026-11-13T10:03:00.000Z", "en"));
    expect(html).toContain("Update agent");
  });

  it("names a pickup timeout and tells the admin it is not retried", () => {
    const html = renderWithUpdate(
      enrolled({
        updateSupported: true,
        offered,
        operation: {
          ...operation,
          state: "pickup_timeout",
          errorCode: "UPDATE_NOT_ACKNOWLEDGED",
        },
      }),
    );
    expect(html).toContain("expired, not started");
    expect(html).toContain("will not be applied");
    expect(html).toContain("not retried automatically");
    expect(html).toContain("UPDATE_NOT_ACKNOWLEDGED");
  });

  it("shows lost contact as an observation on a running update, not a failure", () => {
    const html = renderWithUpdate(
      enrolled({
        updateSupported: true,
        offered,
        operation: {
          ...operation,
          state: "running",
          contactLostSince: "2026-11-13T10:01:00.000Z",
          result: null,
        },
      }),
    );
    expect(html).toContain("running");
    expect(html).toContain("Management contact lost since");
    expect(html).not.toContain("failed");
  });

  it("words lost contact differently before pickup and during replacement", () => {
    const lost = (state: "sent" | "running") =>
      renderWithUpdate(
        enrolled({
          updateSupported: true,
          offered,
          operation: { ...operation, state, contactLostSince: "2026-11-13T10:01:00.000Z", result: null },
        }),
      );
    expect(lost("running")).toContain("expected while the agent is replaced");
    const before = lost("sent");
    expect(before).toContain("before the host acknowledged the request");
    expect(before).not.toContain("expected while the agent is replaced");
  });

  it("shows an overdue acknowledgement as an observation on a still outstanding request", () => {
    const html = renderWithUpdate(
      enrolled({
        updateSupported: true,
        offered,
        operation: {
          ...operation,
          state: "sent",
          acknowledgementOverdueSince: "2026-11-13T10:05:00.000Z",
          result: null,
        },
      }),
    );
    expect(html).toContain("sent to the agent");
    expect(html).toContain("Acknowledgement overdue since");
    expect(html).toContain("stays outstanding");
  });

  it("separates a rollback from a failed rollback", () => {
    for (const [state, label] of [
      ["rolled_back", "rolled back"],
      ["rollback_failed", "rollback failed"],
    ] as const) {
      const html = renderWithUpdate(
        enrolled({
          updateSupported: true,
          offered,
          operation: { ...operation, state, errorCode: "HEALTH_GATE_FAILED" },
        }),
      );
      expect(html).toContain(label);
      expect(html).toContain("HEALTH_GATE_FAILED");
    }
    expect(agentUpdateTone("rolled_back")).toBe("warning");
    expect(agentUpdateTone("rollback_failed")).toBe("destructive");
    expect(agentUpdateTone("pickup_timeout")).toBe("warning");
    expect(agentUpdateTone("running")).toBe("outline");
  });

  it("says when nothing is offered or the agent cannot be updated, and hides the block when not enrolled", () => {
    const none = renderWithUpdate(enrolled({ updateSupported: false, offered: null, operation: null }));
    expect(none).toContain("no approved image");
    expect(none).toContain("never requested");
    expect(none).toContain("does not report update.v1");
    expect(renderWithUpdate(bridge)).not.toContain("Agent update");
  });

  it("renders in Russian", () => {
    const html = renderWithUpdate(enrolled({ updateSupported: true, offered, operation }), "ru");
    expect(html).toContain("Обновление агента");
    expect(html).toContain("Обновить агент");
  });
});

describe("BridgeRouteFacts", () => {
  const route = (overrides: Partial<NodeBridgeRoute> = {}): NodeBridgeRoute => ({
    id: "00000000-0000-4000-8000-000000000001",
    nodeId: NODE,
    bridgeId: bridge.id,
    publicUdpPort: 41001,
    state: "draft",
    transport: "frp_tcp",
    transportPort: null,
    frpProxyName: "awg-route-x",
    observedOnline: true,
    observedRegistrationMarker: "marker-1",
    observedAt: "2026-11-13T11:59:55.000Z",
    verificationMethod: null,
    verifiedRegistrationMarker: null,
    verifiedAt: null,
    verificationResult: null,
    verificationError: null,
    activatedAt: null,
    retiringSince: null,
    createdAt: "2026-11-13T11:59:00.000Z",
    bridgeName: "Amsterdam bridge",
    bridgePublicIpv4: "198.51.100.10",
    bridgeControlTcpPort: 7000,
    bridgeManagementStatus: "ok",
    bridgeLastObservedAt: "2026-11-13T11:59:55.000Z",
    registration: { status: "online", marker: "marker-1", observedAt: "2026-11-13T11:59:55.000Z" },
    verification: { kind: "candidate", status: "none", method: null, verifiedAt: null, error: null },
    ...overrides,
  });
  const view = (value: NodeBridgeRoute) =>
    renderToStaticMarkup(<BridgeRouteFacts route={value} t={tFor("en")} lang="en" />);

  it("shows the public entry, local target, marker and the API's online registration", () => {
    const html = view(route());
    expect(html).toContain("198.51.100.10:41001/udp");
    expect(html).toContain("127.0.0.1:51890/udp");
    expect(html).toContain("marker-1");
    expect(html).toContain("Online");
    expect(html).toContain("Not verified");
  });

  it("shows an Unknown registration as Unknown, never as online, and hides the marker", () => {
    const html = view(route({ registration: { status: "unknown", marker: null, observedAt: null } }));
    expect(html).not.toContain(">Online<");
    expect(html).toContain("Unknown");
    expect(html).not.toContain("marker-1");
  });

  it("shows a failed candidate verification with its code and a valid one as verified", () => {
    const failed = view(
      route({
        verification: {
          kind: "candidate",
          status: "failed",
          method: "probe",
          verifiedAt: "2026-11-13T11:59:59.000Z",
          error: "AWG_HANDSHAKE_FAILED",
        },
      }),
    );
    expect(failed).toContain("Failed");
    expect(failed).toContain("AWG_HANDSHAKE_FAILED");
    const ok = view(
      route({
        verification: {
          kind: "candidate",
          status: "valid",
          method: "operator",
          verifiedAt: "2026-11-13T11:59:59.000Z",
          error: null,
        },
      }),
    );
    expect(ok).toContain("Verified");
  });

  it("shows an active route's AWG path from the regular reachability result with its time", () => {
    const html = view(
      route({
        state: "active",
        verification: { kind: "awg_path", status: "failed", checkedAt: "2026-11-13T11:50:00.000Z" },
      }),
    );
    expect(html).toContain("Failing");
    expect(html).toContain(formatDateTime("2026-11-13T11:50:00.000Z", "en"));
  });

  it("labels retiring and active states", () => {
    expect(view(route({ state: "retiring" }))).toContain("Retiring");
    expect(view(route({ state: "active" }))).toContain("Active");
  });
});

describe("OverviewBridgesBlock", () => {
  const item = (overrides: Partial<{ id: string; name: string; managementStatus: Bridge["managementStatus"]; activeRoutes: number; verifiedActiveRoutes: number; awgPathOk: number; awgPathFailed: number; awgPathUnknown: number }> = {}) => ({
    id: "00000000-0000-4000-8000-0000000000b1",
    name: "Amsterdam bridge",
    managementStatus: "ok" as const,
    lastObservedAt: null,
    activeRoutes: 3,
    verifiedActiveRoutes: 1,
    awgPathOk: 1,
    awgPathFailed: 1,
    awgPathUnknown: 1,
    ...overrides,
  });
  const view = (bridges: Parameters<typeof OverviewBridgesBlock>[0]["bridges"], lang: Lang = "en") =>
    renderToStaticMarkup(<OverviewBridgesBlock bridges={bridges} t={tFor(lang)} />);

  it("renders nothing without bridges", () => {
    expect(view(undefined)).toBe("");
    expect(view(null)).toBe("");
    expect(view({ count: 0, items: [] })).toBe("");
  });

  it("links to the Bridges section and shows management and verified counts apart", () => {
    const html = view({
      count: 2,
      items: [
        item(),
        item({ id: "00000000-0000-4000-8000-0000000000b2", name: "Berlin", managementStatus: "stale", activeRoutes: 0, verifiedActiveRoutes: 0, awgPathOk: 0, awgPathFailed: 0, awgPathUnknown: 0 }),
      ],
    });
    expect(html).toContain('href="/admin/nodes#bridges"');
    expect(html).toContain("Amsterdam bridge");
    expect(html).toContain("Online");
    expect(html).toContain("active routes: 3");
    expect(html).toContain("AWG working: 1");
    expect(html).toContain("AWG failing: 1");
    expect(html).toContain("AWG unknown: 1");
    expect(html).toContain("No recent report");
    expect(html).toContain("no active routes");
  });

  it("shows unknown evidence distinctly and never as verified when management is not ok", () => {
    const html = view({
      count: 1,
      items: [item({ managementStatus: "down", verifiedActiveRoutes: 0, awgPathOk: 0, awgPathFailed: 0, awgPathUnknown: 3 })],
    });
    expect(html).toContain("AWG unknown: 3");
    expect(html).not.toContain("AWG working");
    expect(html).not.toContain("AWG failing");
  });

  it("renders in Russian", () => {
    const html = view({ count: 1, items: [item()] }, "ru");
    expect(html).toContain("Мосты");
    expect(html).toContain("активных маршрутов: 3");
    expect(html).toContain("AWG: нет данных: 1");
  });

  it("renders panelDoorSetup tunnel command and HAProxy snippet on bridge card when mode is auto/tunnel", () => {
    const withDoor: Bridge = {
      ...bridge,
      panelDnsHostname: "door.example.org",
      panelDoorMode: "auto",
      panelDoorLocalPort: 14443,
      panelDoorSetup: {
        mode: "auto",
        localPort: 14443,
        tunnelCommand:
          "sudo sh scripts/add-bridge-panel-door-tunnel.sh --bridge-id 00000000-0000-4000-8000-0000000000b1 --bridge-host 198.51.100.10 --door-port 14443 --panel-tls-target 127.0.0.1:443",
        haproxyBackendSnippet:
          "backend panel_host\n  mode tcp\n  server panel_tunnel 127.0.0.1:14443 check inter 5s fall 2 rise 2",
      },
    };
    const html = render(withDoor, "en");
    expect(html).toContain("add-bridge-panel-door-tunnel.sh");
    expect(html).toContain("server panel_tunnel 127.0.0.1:14443");
  });

  it("renders WyPie default transport and WyPie route badge & registration on bridge card", () => {
    const wypieBridge: Bridge = {
      ...bridge,
      defaultTransport: "wypie",
      managementStatus: "ok",
      routes: [
        {
          id: "r-wp",
          nodeId: NODE,
          nodeName: "Node WyPie",
          publicUdpPort: 41004,
          state: "active",
          transport: "wypie",
          transportPort: 15104,
          wypieConfig: {
            ...DEFAULT_WYPIE_TRANSPORT_CONFIG,
            enableEsp: true,
            enableTcp2: false,
            tcp2PortStart: 41100,
            tcp2PortEnd: 41131,
            citadelSlots: 4,
            workhorseSlots: 16,
            dutyQuantumBytes: 4194304,
            ratchetIntervalSecs: 600,
            enableCanary: true,
            canaryIntervalMs: 1000,
            grantPps: 20000,
            nodeTargetIp: null,
            connectMode: "forward",
            autoPreferredDirection: "forward",
            autoFailoverDelaySec: 15,
            autoFailback: true,
            autoFailbackProbeSec: 120,
            enableSynapse: false,
            l35Protos: [],
            enableIcmpReply: false,
            enableStunMorph: false,
          },
          telemetry: {
            version: "1.0.1",
            citadelAlive: 4,
            workhorseAlive: 16,
            weatherMode: "Calm",
            activeEpoch: 2,
          },
          registration: {
            status: "online",
            marker: "wp-m1",
            observedAt: "2026-11-13T10:00:00.000Z",
          },
          verification: {
            kind: "awg_path",
            status: "ok",
            checkedAt: "2026-11-13T10:05:00.000Z",
          },
        },
      ],
    };
    const html = render(wypieBridge, "en");
    expect(html).toContain("WyPie");
    expect(html).toContain(":15104");
    expect(html).toContain("C4/W16");
    expect(html).toContain("ESP");
    expect(html).toContain("Online");
  });
});

describe("WyPie v2.1 badges, telemetry, validation, and submission", () => {
  const spkiPin = "a".repeat(64);
  const fullV21Config = {
    ...DEFAULT_WYPIE_TRANSPORT_CONFIG,
    enableEsp: true,
    enableTcp2: true,
    tcp2Mode: "phantom" as const,
    enableSynapse: true,
    l35Protos: ["ipcomp", "rohc", "wesp"] as const satisfies readonly ("ipcomp" | "rohc" | "wesp")[],
    carrierListenerSide: "node" as const,
    altTlsListen: "0.0.0.0:8443",
    altTlsRemote: "203.0.113.2:8443",
    srtpBind: "0.0.0.0:5004",
    srtpRemote: "203.0.113.2:5004",
    sshListen: "0.0.0.0:2222",
    sshRemote: "203.0.113.2:2222",
    sshDecoy: "127.0.0.1:22",
    tlsPqClientHello: true,
    tlsStreamQuantumBytes: 131_072,
    cdnWsListen: "0.0.0.0:8080",
    cdnWsRemote: "203.0.113.2:8080",
    cdnWsHost: "edge.example.com",
    cdnWsPath: "/ws",
    cdnWsTls: true,
    cdnWsSpkiPin: spkiPin,
    turnBind: "0.0.0.0:3478",
    turnRelay: "203.0.113.2:3478",
    turnChannel: 20_000,
    bridgeIpv6AnyipPrefix: "2001:db8:1::/64",
    nodeIpv6AnyipPrefix: "2001:db8:2::/64",
    bridgeIpv6AnyipAddr: "2001:db8:1::1",
    nodeIpv6AnyipAddr: "2001:db8:2::1",
    ipv6AnyipZeroHeader: true,
    chiralBipartiteAf: true,
    pqHybrid: true,
    adaptProbeSecs: 45,
    mirageMode: "citadel" as const,
    morphProfile: "quic" as const,
    parasiteProfile: "webrtc-720p" as const,
  };

  it("renders all v2.1 carrier badges and telemetry fields on BridgeRouteTransportStrip and BridgeRouteFacts", () => {
    const stripHtml = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wypie"
        transportPort={15104}
        wypieConfig={{ ...fullV21Config, l35Protos: [...fullV21Config.l35Protos] }}
        telemetry={{
          version: "2.1.0",
          citadelAlive: 4,
          workhorseAlive: 16,
          weatherMode: "Calm",
          activeEpoch: 5,
          activeUplinkCarrier: "alt_tls",
          activeDownlinkCarrier: "cdn_ws",
          activeMorphProfile: "quic",
          effectiveInnerMtu: 1320,
          spoofedSrcDrops: 4,
          wsRxFrames: 120,
          turnRxFrames: 18,
        }}
        t={tFor("en")}
      />,
    );
    for (const badge of ["AltTLS", "SRTP", "SSH", "WSS", "TURN", "PQ", "AnyIP", "Mirage"]) {
      expect(stripHtml).toContain(`>${badge}<`);
    }
    expect(stripHtml).toContain("alt_tls→/cdn_ws←");
    expect(stripHtml).toContain("morph quic");
    expect(stripHtml).toContain("MTU 1320");
    expect(stripHtml).toContain("spoof 4");
    expect(stripHtml).toContain("ws 120");
    expect(stripHtml).toContain("turn 18");

    const quietUdpStrip = renderToStaticMarkup(
      <BridgeRouteTransportStrip
        transport="wypie"
        transportPort={15104}
        wypieConfig={DEFAULT_WYPIE_TRANSPORT_CONFIG}
        telemetry={{
          version: "2.1.0",
          activeUplinkCarrier: "direct_udp",
          activeDownlinkCarrier: "direct_udp",
          spoofedSrcDrops: 0,
          wsRxFrames: 0,
          turnRxFrames: 0,
        }}
        t={tFor("en")}
      />,
    );
    expect(quietUdpStrip).not.toContain("direct_udp");
    expect(quietUdpStrip).not.toContain("AltTLS");
    expect(quietUdpStrip).not.toContain("spoof");
    expect(quietUdpStrip).not.toContain("ws ");
    expect(quietUdpStrip).not.toContain("turn ");

    const v21Route: NodeBridgeRoute = {
      id: "00000000-0000-4000-8000-000000000009",
      nodeId: NODE,
      bridgeId: bridge.id,
      publicUdpPort: 41009,
      state: "active",
      transport: "wypie",
      transportPort: 15109,
      wypieConfig: { ...fullV21Config, l35Protos: [...fullV21Config.l35Protos] },
      telemetry: {
        version: "2.1.0",
        citadelAlive: 4,
        workhorseAlive: 16,
        activeUplinkCarrier: "direct_udp",
        activeDownlinkCarrier: "alt_tls",
        activeMorphProfile: "dns-edns0",
        effectiveInnerMtu: 1280,
        spoofedSrcDrops: 7,
        wsRxFrames: 55,
        turnRxFrames: 9,
      },
      frpProxyName: "awg-route-wp",
      observedOnline: true,
      observedRegistrationMarker: "wp-v21",
      observedAt: "2026-11-13T11:59:55.000Z",
      verificationMethod: null,
      verifiedRegistrationMarker: null,
      verifiedAt: null,
      verificationResult: null,
      verificationError: null,
      activatedAt: "2026-11-13T12:00:00.000Z",
      retiringSince: null,
      createdAt: "2026-11-13T11:59:00.000Z",
      bridgeName: "Amsterdam bridge",
      bridgePublicIpv4: "198.51.100.10",
      bridgeControlTcpPort: 7000,
      bridgeManagementStatus: "ok",
      bridgeLastObservedAt: "2026-11-13T11:59:55.000Z",
      registration: { status: "online", marker: "wp-v21", observedAt: "2026-11-13T11:59:55.000Z" },
      verification: { kind: "awg_path", status: "ok", checkedAt: "2026-11-13T12:00:00.000Z" },
    };
    const factsHtml = renderToStaticMarkup(
      <BridgeRouteFacts route={v21Route} t={tFor("en")} lang="en" />,
    );
    expect(factsHtml).toContain("listener=node");
    expect(factsHtml).toContain("TCP2(phantom)");
    expect(factsHtml).toContain("Active carriers: direct_udp→/alt_tls←");
    expect(factsHtml).toContain("Morph: dns-edns0");
    expect(factsHtml).toContain("Inner MTU: 1280");
    expect(factsHtml).toContain("Spoofed src drops: 7");
    expect(factsHtml).toContain("WS RX frames: 55");
    expect(factsHtml).toContain("TURN RX frames: 9");
  });

  it("auto-expands collapsible sections only when non-default and toggles proven v2.1 L3.5 chips", () => {
    expect(getWypieSectionDefaults(DEFAULT_WYPIE_TRANSPORT_CONFIG)).toEqual({
      non443: false,
      overlay: false,
      stealth: false,
    });
    expect(
      getWypieSectionDefaults({
        ...DEFAULT_WYPIE_TRANSPORT_CONFIG,
        carrierListenerSide: "node",
      }),
    ).toEqual({ non443: true, overlay: false, stealth: false });
    expect(
      getWypieSectionDefaults({
        ...DEFAULT_WYPIE_TRANSPORT_CONFIG,
        chiralBipartiteAf: true,
      }),
    ).toEqual({ non443: false, overlay: true, stealth: false });
    expect(
      getWypieSectionDefaults({
        ...DEFAULT_WYPIE_TRANSPORT_CONFIG,
        pqHybrid: true,
      }),
    ).toEqual({ non443: false, overlay: false, stealth: true });

    let csv = toggleWypieL35Proto("esp,gre", "ipcomp");
    expect(csv).toBe("esp,gre,ipcomp");
    csv = toggleWypieL35Proto(csv, "rohc");
    expect(csv).toBe("esp,gre,ipcomp,rohc");
    csv = toggleWypieL35Proto(csv, "ipcomp");
    expect(csv).toBe("esp,gre,rohc");
  });

  it("submits v2.1 options including carrierListenerSide='node' and preserves defaults cleanly without cdnWsInsecure", async () => {
    const calls: Array<{ path: string; body: UpdateBridgeRouteTransportRequest }> = [];
    const mockRequest = <T,>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({
        path,
        body: JSON.parse(
          typeof init?.body === "string" ? init.body : "{}",
        ) as UpdateBridgeRouteTransportRequest,
      });
      return Promise.resolve({} as T);
    };

    const form = wypieFormStateFromConfig({
      ...fullV21Config,
      l35Protos: [...fullV21Config.l35Protos],
    });
    const res = await submitWypieTransportUpdate(
      mockRequest,
      "route-v21",
      15104,
      form,
      "",
      tFor("en"),
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/api/admin/vpn-bridge-routes/route-v21/transport");
    const sent = calls[0]?.body.wypieConfig;
    expect(sent).toBeDefined();
    expect(sent?.carrierListenerSide).toBe("node");
    expect(sent?.tcp2Mode).toBe("phantom");
    expect(sent?.altTlsListen).toBe("0.0.0.0:8443");
    expect(sent?.srtpRemote).toBe("203.0.113.2:5004");
    expect(sent?.sshDecoy).toBe("127.0.0.1:22");
    expect(sent?.cdnWsTls).toBe(true);
    expect(sent?.cdnWsSpkiPin).toBe(spkiPin);
    expect(sent?.turnChannel).toBe(20_000);
    expect(sent?.ipv6AnyipZeroHeader).toBe(true);
    expect(sent?.chiralBipartiteAf).toBe(true);
    expect(sent?.pqHybrid).toBe(true);
    expect(sent?.tlsPqClientHello).toBe(true);
    expect(sent?.tlsStreamQuantumBytes).toBe(131_072);
    expect(sent?.adaptProbeSecs).toBe(45);
    expect(sent?.mirageMode).toBe("citadel");
    expect(sent?.morphProfile).toBe("quic");
    expect(sent?.parasiteProfile).toBe("webrtc-720p");
    expect("cdnWsInsecure" in (sent ?? {})).toBe(false);

    // Untouched defaults round-trip cleanly.
    const defaultRes = await submitWypieTransportUpdate(
      mockRequest,
      "route-default",
      null,
      wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      "",
      tFor("en"),
    );
    expect(defaultRes.ok).toBe(true);
    expect(calls[1]?.body.wypieConfig).toMatchObject({
      carrierListenerSide: "auto",
      tcp2Mode: "stateful",
      cdnWsTls: false,
      cdnWsSpkiPin: null,
      turnChannel: 16_385,
      ipv6AnyipZeroHeader: false,
      tlsStreamQuantumBytes: 0,
      adaptProbeSecs: 30,
      mirageMode: "off",
      morphProfile: "auto",
      parasiteProfile: "off",
    });
  });

  it("enforces v2.1 client-side validation rules (cdnWsTls <-> cdnWsSpkiPin, AnyIP zero-header, numeric bounds)", async () => {
    const t = tFor("en");
    let requestCalled = false;
    const mockRequest = <T,>(): Promise<T> => {
      requestCalled = true;
      return Promise.resolve({} as T);
    };

    const tlsWithoutPin = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:8080",
      cdnWsTls: true,
      cdnWsSpkiPin: "",
    };
    const r1 = await submitWypieTransportUpdate(mockRequest, "r1", null, tlsWithoutPin, "", t);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toContain("SPKI pin");
    expect(requestCalled).toBe(false);

    const pinWithoutTls = {
      ...tlsWithoutPin,
      cdnWsTls: false,
      cdnWsSpkiPin: spkiPin,
    };
    const r2 = validateAndBuildWypieConfig(pinWithoutTls, "", t);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toContain("TLS");

    const zeroHeaderMissingPrefix = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      bridgeIpv6AnyipPrefix: "2001:db8:1::/64",
      nodeIpv6AnyipPrefix: "",
      ipv6AnyipZeroHeader: true,
    };
    const r3 = validateAndBuildWypieConfig(zeroHeaderMissingPrefix, "", t);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.error).toContain("both bridge and node");

    const badTurnChannel = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      turnChannel: "16383",
    };
    const r4 = validateAndBuildWypieConfig(badTurnChannel, "", t);
    expect(r4.ok).toBe(false);
    if (!r4.ok) expect(r4.error).toContain("16384");

    const badQuantum = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      tlsStreamQuantumBytes: "1024",
    };
    const r5 = validateAndBuildWypieConfig(badQuantum, "", t);
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.error).toContain("65536");

    const badAdaptProbe = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      adaptProbeSecs: "4",
    };
    const r6 = validateAndBuildWypieConfig(badAdaptProbe, "", t);
    expect(r6.ok).toBe(false);
    if (!r6.ok) expect(r6.error).toContain("5 and 3600");
  });

  it("rejects schema format errors client-side without invoking updateRouteTransport", async () => {
    const t = tFor("en");
    let requestCalled = false;
    const mockRequest = <T,>(): Promise<T> => {
      requestCalled = true;
      return Promise.resolve({} as T);
    };

    const malformedCdnWsHost = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:8080",
      cdnWsHost: "edge host.example.com",
    };
    const hostRes = await submitWypieTransportUpdate(
      mockRequest,
      "r-bad-host",
      null,
      malformedCdnWsHost,
      "",
      t,
    );
    expect(hostRes.ok).toBe(false);
    if (!hostRes.ok) {
      expect(hostRes.error).toContain("cdnWsHost");
      expect(hostRes.error).toContain("hostname");
    }

    const pin33BytesBase64 = `${"A".repeat(44)}==`;
    const malformedSpkiPin = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:8080",
      cdnWsTls: true,
      cdnWsSpkiPin: pin33BytesBase64,
    };
    const pinRes = await submitWypieTransportUpdate(
      mockRequest,
      "r-bad-pin",
      null,
      malformedSpkiPin,
      "",
      t,
    );
    expect(pinRes.ok).toBe(false);
    if (!pinRes.ok) {
      expect(pinRes.error).toContain("cdnWsSpkiPin");
      expect(pinRes.error).toContain("SPKI pin");
    }

    const malformedCdnWsPath = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      enableSynapse: true,
      cdnWsListen: "0.0.0.0:8080",
      cdnWsRemote: "203.0.113.2:8080",
      cdnWsPath: "missing-slash",
    };
    const pathRes = await submitWypieTransportUpdate(
      mockRequest,
      "r-bad-path",
      null,
      malformedCdnWsPath,
      "",
      t,
    );
    expect(pathRes.ok).toBe(false);
    if (!pathRes.ok) {
      expect(pathRes.error).toContain("cdnWsPath");
    }

    const malformedSocketAddr = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      enableSynapse: true,
      altTlsListen: "not-a-socket",
      altTlsRemote: "203.0.113.2:8443",
    };
    const sockRes = await submitWypieTransportUpdate(
      mockRequest,
      "r-bad-sock",
      null,
      malformedSocketAddr,
      "",
      t,
    );
    expect(sockRes.ok).toBe(false);
    if (!sockRes.ok) {
      expect(sockRes.error).toContain("altTlsListen");
    }

    const malformedIpv6Prefix = {
      ...wypieFormStateFromConfig(DEFAULT_WYPIE_TRANSPORT_CONFIG),
      bridgeIpv6AnyipPrefix: "2001:db8::/32",
    };
    const prefixRes = await submitWypieTransportUpdate(
      mockRequest,
      "r-bad-prefix",
      null,
      malformedIpv6Prefix,
      "",
      t,
    );
    expect(prefixRes.ok).toBe(false);
    if (!prefixRes.ok) {
      expect(prefixRes.error).toContain("bridgeIpv6AnyipPrefix");
    }

    expect(requestCalled).toBe(false);
  });

  it("keeps EN and RU i18n keys 100% balanced and never exposes cdnWsInsecure", () => {
    const enKeys = Object.keys(messages.en).sort();
    const ruKeys = Object.keys(messages.ru).sort();
    expect(enKeys).toEqual(ruKeys);

    const dialogSrc = readFileSync(
      fileURLToPath(new URL("./bridge-transport-dialog.tsx", import.meta.url)),
      "utf8",
    );
    expect(dialogSrc).not.toContain("cdnWsInsecure");
    const messagesSrc = readFileSync(
      fileURLToPath(new URL("../../lib/i18n/messages.ts", import.meta.url)),
      "utf8",
    );
    expect(messagesSrc).not.toContain("cdnWsInsecure");
  });
});
