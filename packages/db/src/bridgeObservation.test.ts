import { describe, expect, it } from "vitest";
import type { BridgeAgentPollOutcome } from "@amnezia/contracts";
import { applyBridgePollResult } from "./bridgeObservation.js";

const bridgeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const routeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const nodeId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const enrolledAt = new Date("2026-12-01T00:00:00.000Z");
const startedAt = new Date("2026-12-01T00:05:00.000Z");

function makeMockTx(routeOverrides: Record<string, unknown> = {}) {
  const bridgeUpdates: Array<Record<string, unknown>> = [];
  const routeUpdates: Array<Record<string, unknown>> = [];
  let selectCall = 0;

  const bridgeRow = {
    id: bridgeId,
    name: "Test Bridge",
    publicIpv4: "198.51.100.10",
    frpsEnabled: false,
    reachabilityEnabled: false,
    managementEnrolledAt: enrolledAt,
    lastPollAttemptAt: new Date("2026-12-01T00:04:00.000Z"),
  };
  const routeRow = {
    id: routeId,
    nodeId,
    bridgeId,
    publicUdpPort: 41004,
    state: "draft",
    transport: "wypie",
    frpProxyName: `awg-route-${routeId}`,
    observedOnline: null,
    observedRegistrationMarker: null,
    observedAt: null,
    verificationMethod: null,
    verifiedRegistrationMarker: null,
    verifiedAt: null,
    verificationResult: null,
    verificationError: null,
    alertConsecutiveFailures: 0,
    alertFailingSince: null,
    alertedAt: null,
    ...routeOverrides,
  };

  let updateCall = 0;
  const tx = {
    select: () => {
      selectCall += 1;
      if (selectCall === 1) {
        return {
          from: () => ({
            where: () => ({
              for: () => Promise.resolve([bridgeRow]),
            }),
          }),
        };
      }
      return {
        from: () => ({
          where: () => ({
            orderBy: () => ({
              for: () => Promise.resolve([routeRow]),
            }),
          }),
        }),
      };
    },
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => {
          updateCall += 1;
          if ("observedOnline" in values) {
            routeUpdates.push(values);
          } else {
            bridgeUpdates.push(values);
          }
          return Promise.resolve();
        },
      }),
    }),
  } as unknown as Parameters<typeof applyBridgePollResult>[0];

  return { tx, bridgeUpdates, routeUpdates };
}

const okOutcome = (
  over: Partial<Extract<BridgeAgentPollOutcome, { kind: "ok" }>> = {},
): Extract<BridgeAgentPollOutcome, { kind: "ok" }> => ({
  kind: "ok",
  agentVersion: "0.5.0",
  agentApiVersion: 1,
  frpsEnabled: false,
  frpsReachable: false,
  frpsVersion: null,
  proxies: [],
  unreadableProxyIds: [],
  wytunnelInstances: [],
  unreadableWytunnelRouteIds: [],
  wypieInstances: [],
  unreadableWypieRouteIds: [],
  errorCode: null,
  ...over,
});

describe("applyBridgePollResult — WyPie observation lifecycle", () => {
  it("records online WyPie route with registrationMarker and telemetry for activation guard", async () => {
    const { tx, routeUpdates, bridgeUpdates } = makeMockTx();
    const res = await applyBridgePollResult(tx, {
      bridgeId,
      enrolledAt,
      startedAt,
      outcome: okOutcome({
        wypieInstances: [
          {
            routeId,
            remotePort: 41004,
            online: true,
            registrationMarker: "wp-marker-1",
            telemetry: {
              version: "1.0.1",
              citadelAlive: 4,
              workhorseAlive: 16,
              weatherMode: "Calm",
              activeEpoch: 3,
            },
          },
        ],
      }),
    });
    expect(res).toBe("written");
    expect(routeUpdates).toHaveLength(1);
    expect(routeUpdates[0]).toMatchObject({
      observedOnline: true,
      observedRegistrationMarker: "wp-marker-1",
      observedAt: startedAt,
      observedTelemetry: {
        version: "1.0.1",
        citadelAlive: 4,
        workhorseAlive: 16,
        weatherMode: "Calm",
        activeEpoch: 3,
      },
    });
    expect(bridgeUpdates.at(-1)).toMatchObject({
      managementStatus: "ok",
      lastObservedAt: startedAt,
      lastErrorCode: null,
    });
  });

  it("marks WyPie route offline when absent from wypieInstances so release guard allows cleanup", async () => {
    const { tx, routeUpdates } = makeMockTx({
      state: "retiring",
      observedOnline: true,
      observedRegistrationMarker: "wp-marker-old",
    });
    const res = await applyBridgePollResult(tx, {
      bridgeId,
      enrolledAt,
      startedAt,
      outcome: okOutcome({ wypieInstances: [] }),
    });
    expect(res).toBe("written");
    expect(routeUpdates).toHaveLength(1);
    expect(routeUpdates[0]).toMatchObject({
      observedOnline: false,
      observedRegistrationMarker: null,
      observedAt: startedAt,
      observedTelemetry: null,
    });
  });

  it("flags ROUTE_PORT_MISMATCH and marks route offline when WyPie listens on wrong remotePort", async () => {
    const { tx, routeUpdates, bridgeUpdates } = makeMockTx();
    const res = await applyBridgePollResult(tx, {
      bridgeId,
      enrolledAt,
      startedAt,
      outcome: okOutcome({
        wypieInstances: [
          {
            routeId,
            remotePort: 41099,
            online: true,
            registrationMarker: "wp-marker-wrong-port",
          },
        ],
      }),
    });
    expect(res).toBe("written");
    expect(routeUpdates[0]).toMatchObject({
      observedOnline: false,
      observedRegistrationMarker: null,
    });
    expect(bridgeUpdates.at(-1)).toMatchObject({
      lastErrorCode: "ROUTE_PORT_MISMATCH",
    });
  });

  it("leaves WyPie route untouched (unknown) when bridge-agent omits wypieInstances", async () => {
    const { tx, routeUpdates } = makeMockTx();
    const res = await applyBridgePollResult(tx, {
      bridgeId,
      enrolledAt,
      startedAt,
      outcome: okOutcome({ wypieInstances: undefined }),
    });
    expect(res).toBe("written");
    expect(routeUpdates).toHaveLength(0);
  });
});
