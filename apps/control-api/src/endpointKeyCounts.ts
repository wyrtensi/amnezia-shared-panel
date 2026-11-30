import { protocolSupportsEndpoints } from "@amnezia/contracts";

type CountedKey = {
  nodeId: string;
  endpointId: string | null;
  protocol: string;
  state: string;
};

/**
 * Keys per endpoint. A key without an endpoint belongs to its node's primary
 * one, unless its protocol has no endpoints at all.
 */
export const countEndpointKeys = (
  keys: readonly CountedKey[],
  endpointById: ReadonlyMap<string, { id: string }>,
  primaryEndpointByNode: ReadonlyMap<string, { id: string }>,
): { assigned: Map<string, number>; active: Map<string, number> } => {
  const assigned = new Map<string, number>();
  const active = new Map<string, number>();
  for (const key of keys) {
    if (!protocolSupportsEndpoints(key.protocol)) continue;
    const endpoint =
      (key.endpointId ? endpointById.get(key.endpointId) : undefined) ??
      primaryEndpointByNode.get(key.nodeId);
    if (!endpoint) continue;
    assigned.set(endpoint.id, (assigned.get(endpoint.id) ?? 0) + 1);
    if (key.state === "active") {
      active.set(endpoint.id, (active.get(endpoint.id) ?? 0) + 1);
    }
  }
  return { assigned, active };
};
