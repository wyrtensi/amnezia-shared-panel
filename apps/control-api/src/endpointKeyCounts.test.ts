import { describe, expect, it } from "vitest";
import { countEndpointKeys } from "./endpointKeyCounts.js";

describe("countEndpointKeys", () => {
  const primary = { id: "primary" };
  const second = { id: "second" };
  const byId = new Map([primary, second].map((endpoint) => [endpoint.id, endpoint]));
  const primaryByNode = new Map([["node", primary]]);
  const key = (over: { protocol?: string; endpointId?: string | null; state?: string } = {}) => ({
    nodeId: "node",
    endpointId: null,
    protocol: "awg3",
    state: "active",
    ...over,
  });

  it("counts AWG 3.1 keys on their endpoint, or on the primary without one", () => {
    const counts = countEndpointKeys(
      [key(), key({ endpointId: "second" }), key({ state: "disabled" })],
      byId,
      primaryByNode,
    );
    expect([...counts.assigned]).toEqual([["primary", 2], ["second", 1]]);
    expect([...counts.active]).toEqual([["primary", 1], ["second", 1]]);
  });

  it("does not count keys whose protocol has no endpoints", () => {
    const counts = countEndpointKeys([key({ protocol: "awg2" })], byId, primaryByNode);
    expect(counts.assigned.size).toBe(0);
    expect(counts.active.size).toBe(0);
  });
});
