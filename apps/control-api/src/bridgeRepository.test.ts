import { describe, expect, it } from "vitest";
import { assertWypieReversePortOutsideUdpPool } from "./bridgeRepository.js";

describe("bridgeRepository WyPie reverse UDP port validation", () => {
  it("rejects WyPie reverseTransportPort inside [udpPortStart, udpPortEnd] with 409 BRIDGE_REVERSE_PORT_CONFLICT", () => {
    expect(() => assertWypieReversePortOutsideUdpPool(41000, 41000, 41031)).toThrowError(
      expect.objectContaining({ statusCode: 409, code: "BRIDGE_REVERSE_PORT_CONFLICT" }),
    );
    expect(() => assertWypieReversePortOutsideUdpPool(41015, 41000, 41031)).toThrowError(
      expect.objectContaining({ statusCode: 409, code: "BRIDGE_REVERSE_PORT_CONFLICT" }),
    );
    expect(() => assertWypieReversePortOutsideUdpPool(41031, 41000, 41031)).toThrowError(
      expect.objectContaining({ statusCode: 409, code: "BRIDGE_REVERSE_PORT_CONFLICT" }),
    );
  });

  it("allows WyPie reverseTransportPort outside [udpPortStart, udpPortEnd]", () => {
    expect(() => assertWypieReversePortOutsideUdpPool(15104, 41000, 41031)).not.toThrow();
    expect(() => assertWypieReversePortOutsideUdpPool(40999, 41000, 41031)).not.toThrow();
    expect(() => assertWypieReversePortOutsideUdpPool(41032, 41000, 41031)).not.toThrow();
  });
});
