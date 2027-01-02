import { Protocol } from "@/types/shared";
import { ClientTableEntry } from "@/types/amnezia";
import { DesiredState, HostNetworkReport } from "@/types/egress";

export type AmneziaBackupData = {
  wgConfig: string;
  presharedKey: string;
  serverPublicKey: string;
  clients: ClientTableEntry[];
};

export type XrayBackupData = {
  serverConfig: string;
  uuid: string;
  publicKey: string;
  privateKey: string;
  shortId: string;
};

export type ServerLoadDiskStats = {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
};

export type ServerLoadNetworkStats = {
  rxBytes: number;
  txBytes: number;
};

export type ServerLoadDockerContainerStats = {
  name: string;
  cpuPercent: number | null;
  memUsageBytes: number | null;
  memLimitBytes: number | null;
  netRxBytes: number | null;
  netTxBytes: number | null;
  pids: number | null;
};

export type ServerLoadDockerStats = {
  containers: ServerLoadDockerContainerStats[];
};

/** One AWG interface as the agent sees it right now. */
export type AwgInterfaceState = {
  up: boolean;
  peers: number;
  listenPort: number | null;
};

export type ServerLoadPayload = {
  timestamp: string;
  uptimeSec: number;
  loadavg: [number, number, number];
  // Utilisation from /proc/stat, averaged over `windowSec`. Every figure is
  // null when /proc/stat could not be read; load average stays in `loadavg`.
  cpu: {
    cores: number;
    usedPercent: number | null;
    iowaitPercent: number | null;
    stealPercent: number | null;
    perCorePercent: number[] | null;
    windowSec: number | null;
  };
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    // What the kernel considers actually allocatable. Null on a host whose
    // /proc/meminfo could not be read; never substituted with freeBytes, which
    // is a much smaller and differently-meaning number.
    availableBytes: number | null;
  };
  // Null when the host reports no swap at all - which on a 1 GB node is itself
  // the finding, since swap is the first thing such a host should have.
  swap: { totalBytes: number; usedBytes: number | null } | null;
  agent: { pidsCurrent: number | null; pidsMax: number | null };
  awg: {
    amneziawg2: { up: boolean; peers: number } | null;
    amneziawg3: { up: boolean; peers: number } | null;
  };
  disk: ServerLoadDiskStats | null;
  network: ServerLoadNetworkStats | null;
  docker: ServerLoadDockerStats | null;
};

export type ServerBackupPayload = {
  generatedAt: string;
  serverId: string | null;
  protocols: Protocol[];
  amnezia?: AmneziaBackupData;
  amneziaWg2?: AmneziaBackupData;
  amneziaWg3?: AmneziaBackupData;
  xray?: XrayBackupData;
  egress?: DesiredState | null;
};

export type ImportBackupResult = {
  egressReconcileRequired?: boolean;
  egressWarnings?: string[];
};

/** Live and persisted status of the AWG 3.1 IPv6 active-reject stub. */
export type Ipv6RejectStubStatus = {
  supported: boolean;
  enabled: boolean;
  active: boolean;
  prefix: string;
  reason: string | null;
};

export type ServerStatusPayload = {
  id: string;
  region: string;
  weight: number;
  maxPeers: number;
  totalPeers: number;
  protocols: Protocol[];
  // SERVER_PUBLIC_HOST: the host written into every issued client config.
  publicHost: string;
  agentVersion: string;
  // The UDP ports this node actually listens on, read from the live interface
  // configs rather than from anything the panel assumes.
  listenPorts: number[];
  // What this agent can actually run as a service check. Reported so the panel
  // can tell "this node is too old for that rule" from "the service is down":
  // a check whose assertion type is absent here comes back as `error`, which
  // is "unknown" to a user, never "unavailable".
  checkCapabilities: {
    probeKinds: string[];
    assertionTypes: string[];
  };
  // Status of the optional per-node AWG 3.1 IPv6 active-reject stub (`prohibit 2000::/3`).
  // Null when amneziawg3 is not enabled or unreachable on this node.
  ipv6RejectStub: Ipv6RejectStubStatus | null;
  // Compact host egress report observed by amnezia-egressd (null when absent).
  egressReport?: HostNetworkReport | null;
};

// The lifecycle of an in-panel agent update, derived from the spool rather than
// from memory: the process answering a status call is usually not the process
// that made the request, because the update replaces it.
export type AgentUpdateState =
  | "idle"
  | "requested"
  | "running"
  | "succeeded"
  | "failed";

export type AgentUpdateStatus = {
  state: AgentUpdateState;
  image: string | null;
  log: string;
  updatedAt: string | null;
  message: string | null;
  // Additive. Whether the host updater took the request: `pending` (queued,
  // inside the deadline), `acknowledged` (trigger consumed or result written),
  // `unacknowledged` (still queued past the deadline; never retried). Same
  // vocabulary and `UPDATE_NOT_ACKNOWLEDGED` code as the panel and bridge-agent
  // updates. null when there is no unresolved request.
  acknowledgement: "pending" | "acknowledged" | "unacknowledged" | null;
  requestAgeSeconds: number | null;
  diagnosticHint: "UPDATE_NOT_ACKNOWLEDGED" | null;
};

// The lifecycle of an in-panel capacity change. Same shape and same reasoning as
// AgentUpdateState: applying a change recreates the agent container, so the state
// lives in the spool on the host rather than in this process's memory.
export type CapacityState =
  | "idle"
  | "requested"
  | "running"
  | "succeeded"
  | "failed";

export type CapacityStatus = {
  state: CapacityState;
  requestedMaxPeers: number | null;
  log: string;
  updatedAt: string | null;
  message: string | null;
};

export type NodeTransportAction =
  | "download_wytunnel"
  | "stage_wytunnel"
  | "download_wypie"
  | "stage_wypie"
  | "stop_wypie"
  | "stop_frpc"
  | "start_frpc"
  | "stop_wytunnel"
  | "stop_all";

export type NodeTransportState =
  | "idle"
  | "requested"
  | "running"
  | "succeeded"
  | "failed";

export type NodeTransportRequestPayload = {
  action: NodeTransportAction;
  routeId: string;
  bridgeIp?: string;
  nodePrimaryIp?: string;
  remotePort?: number;
  transportPort?: number;
  udpPoolStart?: number;
  poolMode?: boolean;
  connectMode?: "forward" | "reverse" | "auto";
  reverseTransportPort?: number;
  poolSize?: number;
  poolRotateIntervalSec?: number;
  poolRotateDrainSec?: number;
  autoPreferredDirection?: "forward" | "reverse";
  autoFailoverDelaySec?: number;
  autoFailback?: boolean;
  autoFailbackProbeSec?: number;
  txTransport?: "faketcp" | "esp" | "l2tpv3";
  rxTransport?: "faketcp" | "esp" | "l2tpv3";
  fallbackTxTransports?: Array<"faketcp" | "esp" | "l2tpv3">;
  fallbackRxTransports?: Array<"faketcp" | "esp" | "l2tpv3">;
  fallbackDelaySec?: number;
  fallbackFailback?: boolean;
  fallbackProbeSec?: number;
  cipher?: "chacha20poly1305" | "none";
  psk?: string;
  keepaliveSec?: number;
  handshakeMode?: "none" | "tls_client_hello" | "http_ws_upgrade" | "custom";
  handshakeSni?: string;
  handshakePath?: string;
  handshakePacketData?: string;
  fec?: { k: number; m: number } | null;
  ebpfEnabled?: boolean;
  version?: string;
  repo?: string;
  downloadBaseUrl?: string;
  downloadToken?: string;
  sha256Amd64?: string;
  sha256Arm64?: string;
  removeWytunnel?: boolean;
  removeWypie?: boolean;
  enableEsp?: boolean;
  enableTcp2?: boolean;
  tcp2PortStart?: number;
  tcp2PortEnd?: number;
  citadelSlots?: number;
  workhorseSlots?: number;
  dutyQuantumBytes?: number;
  ratchetIntervalSecs?: number;
  enableCanary?: boolean;
  canaryIntervalMs?: number;
  grantPps?: number;
  enableSynapse?: boolean;
  l35Protos?: Array<
    | "esp"
    | "gre"
    | "l2tpv3"
    | "mpls"
    | "sit"
    | "ipip"
    | "udplite"
    | "sctp"
    | "ipcomp"
    | "rohc"
    | "wesp"
    | "dccp"
    | "ah"
    | "etherip"
    | "hip"
    | "shim6"
  >;
  enableIcmpReply?: boolean;
  enableStunMorph?: boolean;
  tlsListen?: string;
  tlsRemote?: string;
  tlsDecoy?: string;
  tlsSni?: string;
  quicBind?: string;
  quicRemote?: string;
  quicDecoy?: string;
  altTlsListen?: string;
  altTlsRemote?: string;
  srtpBind?: string;
  srtpRemote?: string;
  sshListen?: string;
  sshRemote?: string;
  sshDecoy?: string;
  tcp2Mode?: "stateful" | "phantom" | "half-chiral";
  cdnWsListen?: string;
  cdnWsRemote?: string;
  cdnWsHost?: string;
  cdnWsPath?: string;
  cdnWsTls?: boolean;
  cdnWsSpkiPin?: string;
  turnBind?: string;
  turnRelay?: string;
  turnChannel?: number;
  ipv6AnyipPrefix?: string;
  ipv6AnyipPeerPrefix?: string;
  ipv6AnyipPeerAddr?: string;
  ipv6AnyipZeroHeader?: boolean;
  chiralBipartiteAf?: boolean;
  pqHybrid?: boolean;
  tlsPqClientHello?: boolean;
  tlsStreamQuantumBytes?: number;
  adaptProbeSecs?: number;
  mirageMode?: "off" | "citadel" | "full";
  morphProfile?: "auto" | "uniform" | "srtp" | "quic" | "dns-edns0";
  parasiteProfile?: "off" | "openssh-git" | "webrtc-720p" | "dot-853";
  firewallPeerIpv6?: string;
  firewallTurnRelayIp?: string;
};

export type NodeTransportStatus = {
  id: string | null;
  action: NodeTransportAction | null;
  state: NodeTransportState;
  capabilities?: string[];
  log: string;
  updatedAt: string | null;
  message: string | null;
};
