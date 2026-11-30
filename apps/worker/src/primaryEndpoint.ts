/**
 * The variant of `address` that becomes the node's primary endpoint: an enabled
 * one before any disabled one, then the lowest variant. A disabled variant is
 * returned only when the address has no enabled one, so the node keeps a primary.
 */
export const selectEndpointToPromote = <
  T extends { address: string; enabled: boolean; variantOrdinal: number },
>(
  endpoints: readonly T[],
  address: string,
): T | undefined =>
  endpoints
    .filter((endpoint) => endpoint.address === address)
    .sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) || a.variantOrdinal - b.variantOrdinal,
    )[0];
