import { describe, expect, it } from "vitest";
import { selectEndpointToPromote } from "./primaryEndpoint.js";

const variant = (variantOrdinal: number, enabled: boolean, address = "192.0.2.20") => ({
  address,
  enabled,
  variantOrdinal,
});

describe("selectEndpointToPromote", () => {
  it("prefers an enabled variant over a disabled one, whatever their order", () => {
    const enabled = variant(2, true);
    const disabled = variant(1, false);
    expect(selectEndpointToPromote([disabled, enabled], "192.0.2.20")).toBe(enabled);
    expect(selectEndpointToPromote([enabled, disabled], "192.0.2.20")).toBe(enabled);
  });

  it("takes the lowest variant among equals, even when all are disabled", () => {
    const first = variant(1, true);
    expect(selectEndpointToPromote([variant(3, true), first], "192.0.2.20")).toBe(first);
    const disabled = variant(1, false);
    expect(selectEndpointToPromote([variant(2, false), disabled], "192.0.2.20")).toBe(disabled);
  });

  it("ignores other addresses", () => {
    expect(selectEndpointToPromote([variant(1, true, "192.0.2.10")], "192.0.2.20")).toBeUndefined();
  });
});
