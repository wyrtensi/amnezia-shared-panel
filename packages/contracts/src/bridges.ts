import { z } from "zod";

import { bridgeAgentUpdateSummarySchema } from "./bridgeUpdateModel.js";

/**
 * Optional AWG 3.1 node bridges: registry contracts.
 *
 * A bridge is a public host running `frps` plus `bridge-agent`. Routes tie one
 * VPN node to one bridge UDP port. This file holds the typed shapes shared by
 * the Control API, CLI and web client; persistence lives in `@amnezia/db`.
 */

const IPV4_DOTTED_QUAD = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;

// Special-purpose IPv4 ranges that are never a valid public bridge address.
// Each entry is [first address, prefix length].
const NONPUBLIC_IPV4_RANGES: ReadonlyArray<
  readonly [string, number, string]
> = [
  ["0.0.0.0", 8, "this network"],
  ["10.0.0.0", 8, "private"],
  ["100.64.0.0", 10, "shared address space"],
  ["127.0.0.0", 8, "loopback"],
  ["169.254.0.0", 16, "link-local"],
  ["172.16.0.0", 12, "private"],
  ["192.0.0.0", 24, "IETF protocol assignments"],
  ["192.0.2.0", 24, "documentation"],
  ["192.168.0.0", 16, "private"],
  ["198.18.0.0", 15, "benchmarking"],
  ["198.51.100.0", 24, "documentation"],
  ["203.0.113.0", 24, "documentation"],
  ["224.0.0.0", 4, "multicast"],
  ["240.0.0.0", 4, "reserved"],
];

const ipv4ToInt = (octets: readonly number[]): number =>
  ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0;

export type PublicIpv4Classification =
  | { ok: true; address: string }
  | { ok: false; reason: string };

/**
 * Classify a candidate bridge address.
 *
 * Only a strict dotted quad is accepted. Octets with leading zeros (such as
 * `010.1.1.1`) are rejected rather than normalized: some parsers read them as
 * octal, so accepting them would let one string mean two different hosts.
 * Hostnames, URIs, `ip:port`, IPv6 and whitespace-padded input are rejected.
 * The input is not trimmed here; callers that want trimming do it first.
 */
export const classifyPublicIpv4 = (input: string): PublicIpv4Classification => {
  if (!IPV4_DOTTED_QUAD.test(input)) {
    return { ok: false, reason: "Must be a plain dotted-quad IPv4 address" };
  }
  const octets = input.split(".").map(Number);
  if (octets.some((octet) => octet > 255)) {
    return { ok: false, reason: "Octet out of range" };
  }
  const value = ipv4ToInt(octets);
  for (const [base, prefix, label] of NONPUBLIC_IPV4_RANGES) {
    const baseValue = ipv4ToInt(base.split(".").map(Number));
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    if (((value & mask) >>> 0) === ((baseValue & mask) >>> 0)) {
      return { ok: false, reason: `Not a public address (${label})` };
    }
  }
  return { ok: true, address: input };
};

export const publicIpv4Schema = z.string().superRefine((value, ctx) => {
  const result = classifyPublicIpv4(value);
  if (!result.ok) ctx.addIssue({ code: "custom", message: result.reason });
});

export const BRIDGE_DEFAULT_CONTROL_TCP_PORT = 7000;
export const BRIDGE_DEFAULT_UDP_PORT_START = 41000;
export const BRIDGE_DEFAULT_UDP_PORT_END = 41031;

export const BRIDGE_ROUTE_TRANSPORTS = ["frp_tcp", "wytunnel", "wypie"] as const;
export const bridgeRouteTransportSchema = z.enum(BRIDGE_ROUTE_TRANSPORTS);
export type BridgeRouteTransport = z.infer<typeof bridgeRouteTransportSchema>;

export const BRIDGE_WYPIE_DEFAULT_PORT_BASE = 15100;
export const WYPIE_DEFAULT_REPO = "wyrtensi/wypie";
export const WYPIE_FALLBACK_TAG = "v2.1.0";
export const WYPIE_CAPABILITY = "wypie.v1";
export const WYPIE_BIDIRECTIONAL_CAPABILITY = "wypie.bidirectional.v1";
export const WYPIE_BIDIRECTIONAL_MIN_VERSION = "1.3.0";
export const WYPIE_V14_CAPABILITY = "wypie.synapse.v1" as const;
export const WYPIE_V14_MIN_VERSION = "1.4.0";
export const WYPIE_V21_CAPABILITY = "wypie.v21.v1" as const;
export const WYPIE_V21_MIN_VERSION = "2.1.0";
export const BRIDGE_WYPIE_DEFAULT_TURN_CHANNEL = 16_385;
export const BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS = 30;
export const BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START = 41100;
export const BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END = 41131;
export const BRIDGE_WYPIE_DEFAULT_CITADEL_SLOTS = 4;
export const BRIDGE_WYPIE_DEFAULT_WORKHORSE_SLOTS = 16;
export const BRIDGE_WYPIE_DEFAULT_DUTY_QUANTUM_BYTES = 4_194_304;
export const BRIDGE_WYPIE_DEFAULT_RATCHET_INTERVAL_SEC = 600;
export const BRIDGE_WYPIE_DEFAULT_CANARY_INTERVAL_MS = 1000;
export const BRIDGE_WYPIE_DEFAULT_GRANT_PPS = 20_000;
export const BRIDGE_WYPIE_DEFAULT_AUTO_FAILOVER_DELAY_SEC = 15;
export const BRIDGE_WYPIE_DEFAULT_AUTO_FAILBACK_PROBE_SEC = 120;

export const WYPIE_CONNECT_MODES = ["forward", "reverse", "auto"] as const;
export const wypieConnectModeSchema = z.enum(WYPIE_CONNECT_MODES);
export type WypieConnectMode = z.infer<typeof wypieConnectModeSchema>;

export const WYPIE_AUTO_DIRECTIONS = ["forward", "reverse"] as const;
export const wypieAutoDirectionSchema = z.enum(WYPIE_AUTO_DIRECTIONS);
export type WypieAutoDirection = z.infer<typeof wypieAutoDirectionSchema>;

export const WYPIE_ACTIVE_DIRECTIONS = ["forward", "reverse", "none"] as const;
export const wypieActiveDirectionSchema = z.enum(WYPIE_ACTIVE_DIRECTIONS);
export type WypieActiveDirection = z.infer<typeof wypieActiveDirectionSchema>;

export const WYPIE_V21_L35_PROTOS = [
  "ipcomp",
  "rohc",
  "wesp",
  "dccp",
  "ah",
  "etherip",
  "hip",
  "shim6",
] as const;
export type WypieV21L35Proto = (typeof WYPIE_V21_L35_PROTOS)[number];

export const WYPIE_L35_PROTOS = [
  "esp",
  "gre",
  "l2tpv3",
  "mpls",
  "sit",
  "ipip",
  "udplite",
  "sctp",
  ...WYPIE_V21_L35_PROTOS,
] as const;
export const wypieL35ProtoSchema = z.enum(WYPIE_L35_PROTOS);
export type WypieL35Proto = z.infer<typeof wypieL35ProtoSchema>;

export const WYPIE_TCP2_MODES = ["stateful", "phantom", "half-chiral"] as const;
export const wypieTcp2ModeSchema = z.enum(WYPIE_TCP2_MODES);
export type WypieTcp2Mode = z.infer<typeof wypieTcp2ModeSchema>;

export const WYPIE_CARRIER_LISTENER_SIDES = ["auto", "node", "bridge"] as const;
export const wypieCarrierListenerSideSchema = z.enum(WYPIE_CARRIER_LISTENER_SIDES);
export type WypieCarrierListenerSide = z.infer<typeof wypieCarrierListenerSideSchema>;

export const WYPIE_MIRAGE_MODES = ["off", "citadel", "full"] as const;
export const wypieMirageModeSchema = z.enum(WYPIE_MIRAGE_MODES);
export type WypieMirageMode = z.infer<typeof wypieMirageModeSchema>;

export const WYPIE_MORPH_PROFILES = [
  "auto",
  "uniform",
  "srtp",
  "quic",
  "dns-edns0",
] as const;
export const wypieMorphProfileSchema = z.enum(WYPIE_MORPH_PROFILES);
export type WypieMorphProfile = z.infer<typeof wypieMorphProfileSchema>;

export const WYPIE_PARASITE_PROFILES = [
  "off",
  "openssh-git",
  "webrtc-720p",
  "dot-853",
] as const;
export const wypieParasiteProfileSchema = z.enum(WYPIE_PARASITE_PROFILES);
export type WypieParasiteProfile = z.infer<typeof wypieParasiteProfileSchema>;

const WYPIE_CDN_WS_PATH_RE = /^\/[A-Za-z0-9._~:@+%,/-]{0,127}$/;
const WYPIE_SPKI_PIN_RE = /^(?:[0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{43}=?)$/;

const isValidIpv6Literal = (value: string): boolean => z.ipv6().safeParse(value).success;

const isValidWypieIpv6AnyipPrefix = (value: string): boolean => {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const addr = value.slice(0, slash);
  const prefixLen = value.slice(slash + 1);
  if (prefixLen !== "48" && prefixLen !== "64") return false;
  return isValidIpv6Literal(addr);
};

export const wypieCdnWsPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(WYPIE_CDN_WS_PATH_RE, "Must be a URL path starting with '/'");

export const wypieSpkiPinSchema = z
  .string()
  .trim()
  .regex(
    WYPIE_SPKI_PIN_RE,
    "Must be a 64-char hex or 43-char base64 SHA-256 SPKI pin",
  );

export const wypieIpv6AnyipPrefixSchema = z
  .string()
  .trim()
  .min(4)
  .max(48)
  .refine(isValidWypieIpv6AnyipPrefix, {
    message: "Must be a valid IPv6 /48 or /64 CIDR prefix",
  });

export const wypieIpv6AddrSchema = z
  .string()
  .trim()
  .min(2)
  .max(45)
  .refine(isValidIpv6Literal, {
    message: "Must be a valid plain IPv6 address",
  });

export const wypieTlsStreamQuantumBytesSchema = z
  .int()
  .refine((v) => v === 0 || (v >= 65_536 && v <= 134_217_728), {
    message: "tlsStreamQuantumBytes must be 0 (off) or between 65536 and 134217728",
  });

const WYPIE_TLS_SNI_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const WYPIE_SOCKET_ADDR_V4_RE =
  /^((?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}):([1-9]\d{0,4})$/;
const WYPIE_SOCKET_ADDR_V6_RE = /^\[([0-9A-Fa-f:]+)\]:([1-9]\d{0,4})$/;

const isValidWypieSocketAddr = (value: string): boolean => {
  const v4 = WYPIE_SOCKET_ADDR_V4_RE.exec(value);
  if (v4) {
    const octets = v4[1]!.split(".").map(Number);
    const port = Number(v4[2]);
    return octets.every((o) => o <= 255) && port >= 1 && port <= 65_535;
  }
  const v6 = WYPIE_SOCKET_ADDR_V6_RE.exec(value);
  if (v6) {
    const port = Number(v6[2]);
    if (!(port >= 1 && port <= 65_535)) return false;
    try {
      const parsed = new URL(`http://[${v6[1]!}]/`);
      return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
    } catch {
      return false;
    }
  }
  return false;
};

/**
 * Extract the bare IPv4 or IPv6 host literal from a WyPie socket address
 * (`IPv4:PORT` or `[IPv6]:PORT`, stripping brackets and `:PORT`).
 * Returns `null` when absent or malformed.
 */
export const extractWypieSocketHost = (
  addr: string | null | undefined,
): string | null => {
  const trimmed = addr?.trim() ?? "";
  if (!trimmed || !isValidWypieSocketAddr(trimmed)) return null;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end > 1 ? trimmed.slice(1, end) : null;
  }
  const colon = trimmed.lastIndexOf(":");
  return colon > 0 ? trimmed.slice(0, colon) : null;
};

export const wypieSocketAddrSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .refine(isValidWypieSocketAddr, {
    message: "Must be IPv4:PORT or [IPv6]:PORT with port 1..65535",
  });

export const wypieTlsSniSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(WYPIE_TLS_SNI_RE, "Must be a valid DNS hostname");

const portSchema = z.int().min(1).max(65_535);

export const WYPIE_WEATHER_MODES = [
  "Calm",
  "Turbulent",
  "SiegeLock",
  "FailOpenHarvest",
] as const;
export const wypieWeatherModeSchema = z.enum(WYPIE_WEATHER_MODES);
export type WypieWeatherMode = z.infer<typeof wypieWeatherModeSchema>;

export const wypieCarrierWeightsSchema = z.object({
  up: z.number().min(0).max(1),
  down: z.number().min(0).max(1),
});

export const wypieCarriersSchema = z.object({
  datagram: wypieCarrierWeightsSchema.optional(),
  rawEsp: wypieCarrierWeightsSchema.optional(),
  statefulTcpV2: wypieCarrierWeightsSchema.optional(),
});
export type WypieCarriers = z.infer<typeof wypieCarriersSchema>;

const WYPIE_RELEASE_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const WYPIE_RELEASE_VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)$/;

export const wypieReleaseAssetSchema = z.object({
  name: z.string().min(1).max(200),
  url: z.url(),
  size: z.int().nonnegative(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});
export type WypieReleaseAsset = z.infer<typeof wypieReleaseAssetSchema>;

export const wypieReleaseSchema = z.object({
  repository: z.string().min(1).max(200),
  tag: z.string().min(1).max(64),
  version: z.string().min(1).max(64),
  htmlUrl: z.url(),
  publishedAt: z.string().nullable(),
  source: z.enum(["github", "local_dir", "pinned_env", "fallback"]),
  isPrivate: z.boolean().optional(),
  assets: z.object({
    amd64: wypieReleaseAssetSchema.nullable(),
    arm64: wypieReleaseAssetSchema.nullable(),
  }),
});
export type WypieRelease = z.infer<typeof wypieReleaseSchema>;

/** Parse `WYPIE_RELEASE_REPO` (`<owner>/<repo>`); defaults to `wyrtensi/wypie`. */
export const parseWypieReleaseRepo = (raw: string | undefined): string => {
  const trimmed = raw?.trim() ?? "";
  return WYPIE_RELEASE_REPO_RE.test(trimmed) ? trimmed : WYPIE_DEFAULT_REPO;
};

/** Parse `WYPIE_RELEASE_VERSION` (normalizing a `v` prefix); undefined when unset/invalid. */
export const parseWypieReleaseVersion = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return undefined;
  const match = WYPIE_RELEASE_VERSION_RE.exec(trimmed);
  return match ? `v${match[1]}` : undefined;
};

const wypieTransportConfigFields = {
  /** Enable RawEsp (IP protocol 50) secondary carrier. */
  enableEsp: z.boolean(),
  /** Enable Zero-TUN StatefulTcpV2 (SOCK_RAW TCP + cBPF) secondary carrier. */
  enableTcp2: z.boolean(),
  /** Start of dedicated StatefulTcpV2 port range. */
  tcp2PortStart: z.int().min(1).max(65_500),
  /** End of dedicated StatefulTcpV2 port range. */
  tcp2PortEnd: z.int().min(1).max(65_535),
  /** Number of Citadel Ember slots (`1..=8`). */
  citadelSlots: z.int().min(1).max(8),
  /** Number of Workhorse Ember slots (`1..=24`). */
  workhorseSlots: z.int().min(1).max(24),
  /** Workhorse duty quantum bytes before CryoStasis cooling. */
  dutyQuantumBytes: z.int().min(16_384).max(67_108_864),
  /** Seconds between hitless in-band DH ratchets (`0` disables). */
  ratchetIntervalSecs: z.int().min(0).max(86_400),
  /** Enable SiegeLock Canary probing and Fail-Open SeedCoord harvesting. */
  enableCanary: z.boolean(),
  /** Canary probe interval in milliseconds (`200..=60000`). */
  canaryIntervalMs: z.int().min(200).max(60_000),
  /** Advertised inbound rate ceiling in packets per second. */
  grantPps: z.int().min(100).max(655_350),
  /** Optional node public IPv4 override for bridge -> node traffic. */
  nodeTargetIp: publicIpv4Schema.nullable().optional(),
  /** WyPie initiation mode: `forward` (bridge -> node), `reverse` (node -> bridge), or `auto` (bidirectional). */
  connectMode: wypieConnectModeSchema,
  /** Preferred initiation direction when `connectMode === "auto"`. */
  autoPreferredDirection: wypieAutoDirectionSchema,
  /** Seconds without peer RX before reserve direction initiates in `auto` mode (`5..300`). */
  autoFailoverDelaySec: z.int().min(5).max(300),
  /** Whether `auto` mode probes and fails back to the preferred direction. */
  autoFailback: z.boolean(),
  /** Interval in seconds between DirProbe failback checks in `auto` mode (`30..3600`). */
  autoFailbackProbeSec: z.int().min(30).max(3600),
  /** Optional inbound UDP port on the bridge for `reverse`/`auto` (`null`/`undefined` = same as `transportPort`). */
  reverseTransportPort: portSchema.nullable().optional(),
  /** Enable Chiral Rendezvous Protocol (64B Synapse multi-carrier handshake, WyPie v1.4+). */
  enableSynapse: z.boolean(),
  /** Plane 2 L3.5 carrier protocols (`esp` maps to `--enable-esp` on WyPie; others pass to `--l35-protos`). */
  l35Protos: z.array(wypieL35ProtoSchema).max(16),
  /** Enable stateless ICMP Echo Reply (Type 0 / Type 129) carrier (WyPie v1.4+). */
  enableIcmpReply: z.boolean(),
  /** Enable RFC 5389 STUN Binding morphing for UDP Synapse capsules (WyPie v1.4+). */
  enableStunMorph: z.boolean(),
  /** Optional passive TCP :443 listener address for KernelTlsCarrier. */
  tlsListen: wypieSocketAddrSchema.nullable().optional(),
  /** Optional remote TCP :443 endpoint for KernelTlsCarrier. */
  tlsRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional local HTTPS decoy backend address for KernelTlsCarrier (applies to TLS and Alt-TLS). */
  tlsDecoy: wypieSocketAddrSchema.nullable().optional(),
  /** Optional SNI hostname for KernelTlsCarrier (passed to both Bridge and Exit when TLS or Alt-TLS is enabled). */
  tlsSni: wypieTlsSniSchema.nullable().optional(),
  /** Optional UDP :443 bind address for QuicShortHeaderCarrier. */
  quicBind: wypieSocketAddrSchema.nullable().optional(),
  /** Optional remote UDP :443 endpoint for QuicShortHeaderCarrier. */
  quicRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional local UDP HTTP/3 decoy backend address for QuicShortHeaderCarrier. */
  quicDecoy: wypieSocketAddrSchema.nullable().optional(),
  /** Optional non-443 TLS listener address (WyPie v2.1+). */
  altTlsListen: wypieSocketAddrSchema.nullable().optional(),
  /** Optional non-443 TLS remote endpoint (WyPie v2.1+). */
  altTlsRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional SRTP UDP bind address (WyPie v2.1+). */
  srtpBind: wypieSocketAddrSchema.nullable().optional(),
  /** Optional SRTP UDP remote endpoint (WyPie v2.1+). */
  srtpRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional SSH carrier listener address (WyPie v2.1+). */
  sshListen: wypieSocketAddrSchema.nullable().optional(),
  /** Optional SSH carrier remote endpoint (WyPie v2.1+). */
  sshRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional local SSH decoy backend address (WyPie v2.1+). */
  sshDecoy: wypieSocketAddrSchema.nullable().optional(),
  /** TCP2 mode (`stateful` | `phantom` | `half-chiral`, WyPie v2.1+). */
  tcp2Mode: wypieTcp2ModeSchema,
  /** Explicit listener side override for Synapse carriers (`auto` | `node` | `bridge`, WyPie v2.1+). */
  carrierListenerSide: wypieCarrierListenerSideSchema,
  /** Optional CDN WebSocket listener address (WyPie v2.1+). */
  cdnWsListen: wypieSocketAddrSchema.nullable().optional(),
  /** Optional CDN WebSocket remote endpoint (WyPie v2.1+). */
  cdnWsRemote: wypieSocketAddrSchema.nullable().optional(),
  /** Optional CDN WebSocket Host header / SNI (WyPie v2.1+). */
  cdnWsHost: wypieTlsSniSchema.nullable().optional(),
  /** Optional CDN WebSocket request path (WyPie v2.1+). */
  cdnWsPath: wypieCdnWsPathSchema.nullable().optional(),
  /** Enable TLS on CDN WebSocket dialer (requires `cdnWsSpkiPin`, WyPie v2.1+). */
  cdnWsTls: z.boolean(),
  /** Required SHA-256 SPKI pin when `cdnWsTls === true` (WyPie v2.1+). */
  cdnWsSpkiPin: wypieSpkiPinSchema.nullable().optional(),
  /** Optional TURN carrier UDP bind address (WyPie v2.1+). */
  turnBind: wypieSocketAddrSchema.nullable().optional(),
  /** Optional TURN relay address (WyPie v2.1+). */
  turnRelay: wypieSocketAddrSchema.nullable().optional(),
  /** TURN ChannelData channel number (`16384..=32767`, default `16385`, WyPie v2.1+). */
  turnChannel: z.int().min(16_384).max(32_767),
  /** Optional bridge IPv6 AnyIP `/48` or `/64` prefix (WyPie v2.1+). */
  bridgeIpv6AnyipPrefix: wypieIpv6AnyipPrefixSchema.nullable().optional(),
  /** Optional node IPv6 AnyIP `/48` or `/64` prefix (WyPie v2.1+). */
  nodeIpv6AnyipPrefix: wypieIpv6AnyipPrefixSchema.nullable().optional(),
  /** Optional bridge plain IPv6 AnyIP address (WyPie v2.1+). */
  bridgeIpv6AnyipAddr: wypieIpv6AddrSchema.nullable().optional(),
  /** Optional node plain IPv6 AnyIP address (WyPie v2.1+). */
  nodeIpv6AnyipAddr: wypieIpv6AddrSchema.nullable().optional(),
  /** Enable IPv6 AnyIP zero-header mode (requires both bridge and node prefixes, WyPie v2.1+). */
  ipv6AnyipZeroHeader: z.boolean(),
  /** Enable chiral bipartite IPv4/IPv6 address-family split (WyPie v2.1+). */
  chiralBipartiteAf: z.boolean(),
  /** Enable post-quantum hybrid key exchange (WyPie v2.1+). */
  pqHybrid: z.boolean(),
  /** Enable PQ ClientHello mimicry on TLS / Alt-TLS carriers (WyPie v2.1+). */
  tlsPqClientHello: z.boolean(),
  /** TLS stream rotation quantum in bytes (`0` or `65536..=134217728`, WyPie v2.1+). */
  tlsStreamQuantumBytes: wypieTlsStreamQuantumBytesSchema,
  /** Adaptive carrier probe interval in seconds (`5..=3600`, default `30`, WyPie v2.1+). */
  adaptProbeSecs: z.int().min(5).max(3_600),
  /** Mirage decoy cover traffic mode (`off` | `citadel` | `full`, WyPie v2.1+). */
  mirageMode: wypieMirageModeSchema,
  /** Packet morphing profile (`auto` | `uniform` | `srtp` | `quic` | `dns-edns0`, WyPie v2.1+). */
  morphProfile: wypieMorphProfileSchema,
  /** Traffic parasite mimicry profile (`off` | `openssh-git` | `webrtc-720p` | `dot-853`, WyPie v2.1+). */
  parasiteProfile: wypieParasiteProfileSchema,
};

export const wypieTransportConfigBaseSchema = z.object({
  ...wypieTransportConfigFields,
  enableEsp: wypieTransportConfigFields.enableEsp.default(false),
  enableTcp2: wypieTransportConfigFields.enableTcp2.default(false),
  tcp2PortStart: wypieTransportConfigFields.tcp2PortStart.default(
    BRIDGE_WYPIE_DEFAULT_TCP2_PORT_START,
  ),
  tcp2PortEnd: wypieTransportConfigFields.tcp2PortEnd.default(
    BRIDGE_WYPIE_DEFAULT_TCP2_PORT_END,
  ),
  citadelSlots: wypieTransportConfigFields.citadelSlots.default(
    BRIDGE_WYPIE_DEFAULT_CITADEL_SLOTS,
  ),
  workhorseSlots: wypieTransportConfigFields.workhorseSlots.default(
    BRIDGE_WYPIE_DEFAULT_WORKHORSE_SLOTS,
  ),
  dutyQuantumBytes: wypieTransportConfigFields.dutyQuantumBytes.default(
    BRIDGE_WYPIE_DEFAULT_DUTY_QUANTUM_BYTES,
  ),
  ratchetIntervalSecs: wypieTransportConfigFields.ratchetIntervalSecs.default(
    BRIDGE_WYPIE_DEFAULT_RATCHET_INTERVAL_SEC,
  ),
  enableCanary: wypieTransportConfigFields.enableCanary.default(true),
  canaryIntervalMs: wypieTransportConfigFields.canaryIntervalMs.default(
    BRIDGE_WYPIE_DEFAULT_CANARY_INTERVAL_MS,
  ),
  grantPps: wypieTransportConfigFields.grantPps.default(BRIDGE_WYPIE_DEFAULT_GRANT_PPS),
  connectMode: wypieTransportConfigFields.connectMode.default("forward"),
  autoPreferredDirection: wypieTransportConfigFields.autoPreferredDirection.default("forward"),
  autoFailoverDelaySec: wypieTransportConfigFields.autoFailoverDelaySec.default(
    BRIDGE_WYPIE_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  ),
  autoFailback: wypieTransportConfigFields.autoFailback.default(true),
  autoFailbackProbeSec: wypieTransportConfigFields.autoFailbackProbeSec.default(
    BRIDGE_WYPIE_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  ),
  enableSynapse: wypieTransportConfigFields.enableSynapse.default(false),
  l35Protos: wypieTransportConfigFields.l35Protos.default([]),
  enableIcmpReply: wypieTransportConfigFields.enableIcmpReply.default(false),
  enableStunMorph: wypieTransportConfigFields.enableStunMorph.default(false),
  altTlsListen: wypieTransportConfigFields.altTlsListen.default(null),
  altTlsRemote: wypieTransportConfigFields.altTlsRemote.default(null),
  srtpBind: wypieTransportConfigFields.srtpBind.default(null),
  srtpRemote: wypieTransportConfigFields.srtpRemote.default(null),
  sshListen: wypieTransportConfigFields.sshListen.default(null),
  sshRemote: wypieTransportConfigFields.sshRemote.default(null),
  sshDecoy: wypieTransportConfigFields.sshDecoy.default(null),
  tcp2Mode: wypieTransportConfigFields.tcp2Mode.default("stateful"),
  carrierListenerSide: wypieTransportConfigFields.carrierListenerSide.default("auto"),
  cdnWsListen: wypieTransportConfigFields.cdnWsListen.default(null),
  cdnWsRemote: wypieTransportConfigFields.cdnWsRemote.default(null),
  cdnWsHost: wypieTransportConfigFields.cdnWsHost.default(null),
  cdnWsPath: wypieTransportConfigFields.cdnWsPath.default(null),
  cdnWsTls: wypieTransportConfigFields.cdnWsTls.default(false),
  cdnWsSpkiPin: wypieTransportConfigFields.cdnWsSpkiPin.default(null),
  turnBind: wypieTransportConfigFields.turnBind.default(null),
  turnRelay: wypieTransportConfigFields.turnRelay.default(null),
  turnChannel: wypieTransportConfigFields.turnChannel.default(
    BRIDGE_WYPIE_DEFAULT_TURN_CHANNEL,
  ),
  bridgeIpv6AnyipPrefix: wypieTransportConfigFields.bridgeIpv6AnyipPrefix.default(null),
  nodeIpv6AnyipPrefix: wypieTransportConfigFields.nodeIpv6AnyipPrefix.default(null),
  bridgeIpv6AnyipAddr: wypieTransportConfigFields.bridgeIpv6AnyipAddr.default(null),
  nodeIpv6AnyipAddr: wypieTransportConfigFields.nodeIpv6AnyipAddr.default(null),
  ipv6AnyipZeroHeader: wypieTransportConfigFields.ipv6AnyipZeroHeader.default(false),
  chiralBipartiteAf: wypieTransportConfigFields.chiralBipartiteAf.default(false),
  pqHybrid: wypieTransportConfigFields.pqHybrid.default(false),
  tlsPqClientHello: wypieTransportConfigFields.tlsPqClientHello.default(false),
  tlsStreamQuantumBytes: wypieTransportConfigFields.tlsStreamQuantumBytes.default(0),
  adaptProbeSecs: wypieTransportConfigFields.adaptProbeSecs.default(
    BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS,
  ),
  mirageMode: wypieTransportConfigFields.mirageMode.default("off"),
  morphProfile: wypieTransportConfigFields.morphProfile.default("auto"),
  parasiteProfile: wypieTransportConfigFields.parasiteProfile.default("off"),
});

export const wypieTransportConfigPatchSchema = z
  .object(wypieTransportConfigFields)
  .partial();

export const wypieTransportConfigSchema = wypieTransportConfigBaseSchema.superRefine(
  (value, ctx) => {
    if (value.tcp2PortStart > value.tcp2PortEnd) {
      ctx.addIssue({
        code: "custom",
        path: ["tcp2PortEnd"],
        message: "tcp2PortEnd must be greater than or equal to tcp2PortStart",
      });
    }
    if (value.citadelSlots + value.workhorseSlots > 20) {
      ctx.addIssue({
        code: "custom",
        path: ["workhorseSlots"],
        message: "citadelSlots + workhorseSlots must be at most 20",
      });
    }
    if (new Set(value.l35Protos).size !== value.l35Protos.length) {
      ctx.addIssue({
        code: "custom",
        path: ["l35Protos"],
        message: "l35Protos must not contain duplicate entries",
      });
    }
    const tlsEnabled = Boolean(value.tlsListen || value.tlsRemote);
    const altTlsEnabled = Boolean(value.altTlsListen || value.altTlsRemote);
    const quicEnabled = Boolean(value.quicBind || value.quicRemote);
    const srtpEnabled = Boolean(value.srtpBind || value.srtpRemote);
    const sshEnabled = Boolean(value.sshListen || value.sshRemote);
    const cdnWsEnabled = Boolean(value.cdnWsListen || value.cdnWsRemote);
    const turnEnabled = Boolean(value.turnBind || value.turnRelay);
    if (Boolean(value.tlsListen) !== Boolean(value.tlsRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.tlsListen ? "tlsRemote" : "tlsListen"],
        message: "TLS carrier requires both tlsListen and tlsRemote endpoints",
      });
    }
    if (Boolean(value.altTlsListen) !== Boolean(value.altTlsRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.altTlsListen ? "altTlsRemote" : "altTlsListen"],
        message: "Alt-TLS carrier requires both altTlsListen and altTlsRemote endpoints",
      });
    }
    if (Boolean(value.quicBind) !== Boolean(value.quicRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.quicBind ? "quicRemote" : "quicBind"],
        message: "QUIC carrier requires both quicBind and quicRemote endpoints",
      });
    }
    if (Boolean(value.srtpBind) !== Boolean(value.srtpRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.srtpBind ? "srtpRemote" : "srtpBind"],
        message: "SRTP carrier requires both srtpBind and srtpRemote endpoints",
      });
    }
    if (Boolean(value.sshListen) !== Boolean(value.sshRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.sshListen ? "sshRemote" : "sshListen"],
        message: "SSH carrier requires both sshListen and sshRemote endpoints",
      });
    }
    if (Boolean(value.cdnWsListen) !== Boolean(value.cdnWsRemote)) {
      ctx.addIssue({
        code: "custom",
        path: [value.cdnWsListen ? "cdnWsRemote" : "cdnWsListen"],
        message: "CDN WS carrier requires both cdnWsListen and cdnWsRemote endpoints",
      });
    }
    if (Boolean(value.turnBind) !== Boolean(value.turnRelay)) {
      ctx.addIssue({
        code: "custom",
        path: [value.turnBind ? "turnRelay" : "turnBind"],
        message: "TURN carrier requires both turnBind and turnRelay endpoints",
      });
    }
    if (value.cdnWsTls && value.cdnWsSpkiPin == null) {
      ctx.addIssue({
        code: "custom",
        path: ["cdnWsSpkiPin"],
        message: "cdnWsSpkiPin is required when cdnWsTls is true",
      });
    }
    if (!value.cdnWsTls && value.cdnWsSpkiPin != null) {
      ctx.addIssue({
        code: "custom",
        path: ["cdnWsTls"],
        message: "cdnWsTls must be true when cdnWsSpkiPin is set",
      });
    }
    if (value.ipv6AnyipZeroHeader) {
      if (value.bridgeIpv6AnyipPrefix == null) {
        ctx.addIssue({
          code: "custom",
          path: ["bridgeIpv6AnyipPrefix"],
          message:
            "bridgeIpv6AnyipPrefix is required when ipv6AnyipZeroHeader is true",
        });
      }
      if (value.nodeIpv6AnyipPrefix == null) {
        ctx.addIssue({
          code: "custom",
          path: ["nodeIpv6AnyipPrefix"],
          message:
            "nodeIpv6AnyipPrefix is required when ipv6AnyipZeroHeader is true",
        });
      }
    }
    const hasSynapseCarriers =
      value.l35Protos.length > 0 ||
      value.enableIcmpReply ||
      value.enableStunMorph ||
      tlsEnabled ||
      altTlsEnabled ||
      quicEnabled ||
      srtpEnabled ||
      sshEnabled ||
      cdnWsEnabled ||
      turnEnabled;
    if (hasSynapseCarriers && !value.enableSynapse) {
      ctx.addIssue({
        code: "custom",
        path: ["enableSynapse"],
        message:
          "enableSynapse must be true when Synapse carriers (l35Protos, enableIcmpReply, enableStunMorph, TLS, Alt-TLS, QUIC, SRTP, SSH, CDN-WS, or TURN) are configured",
      });
    }
  },
);
export type WypieTransportConfig = z.infer<typeof wypieTransportConfigSchema>;

export const DEFAULT_WYPIE_TRANSPORT_CONFIG: WypieTransportConfig =
  wypieTransportConfigSchema.parse({});

export const wypieConfigNeedsReversePort = (
  cfg: Pick<WypieTransportConfig, "connectMode">,
): boolean => cfg.connectMode !== "forward";

export const wypieTlsCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "tlsListen" | "tlsRemote">,
): boolean => Boolean(cfg.tlsListen || cfg.tlsRemote);

export const wypieAltTlsCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "altTlsListen" | "altTlsRemote">,
): boolean => Boolean(cfg.altTlsListen || cfg.altTlsRemote);

export const wypieAnyTlsCarrierEnabled = (
  cfg: Pick<
    WypieTransportConfig,
    "tlsListen" | "tlsRemote" | "altTlsListen" | "altTlsRemote"
  >,
): boolean => wypieTlsCarrierEnabled(cfg) || wypieAltTlsCarrierEnabled(cfg);

export const wypieQuicCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "quicBind" | "quicRemote">,
): boolean => Boolean(cfg.quicBind || cfg.quicRemote);

export const wypieSshCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "sshListen" | "sshRemote">,
): boolean => Boolean(cfg.sshListen || cfg.sshRemote);

export const wypieSrtpCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "srtpBind" | "srtpRemote">,
): boolean => Boolean(cfg.srtpBind || cfg.srtpRemote);

export const wypieCdnWsCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "cdnWsListen" | "cdnWsRemote">,
): boolean => Boolean(cfg.cdnWsListen || cfg.cdnWsRemote);

export const wypieTurnCarrierEnabled = (
  cfg: Pick<WypieTransportConfig, "turnBind" | "turnRelay">,
): boolean => Boolean(cfg.turnBind || cfg.turnRelay);

export const wypieConfigHasV14Features = (
  cfg: Pick<
    WypieTransportConfig,
    | "enableSynapse"
    | "l35Protos"
    | "enableIcmpReply"
    | "enableStunMorph"
    | "tlsListen"
    | "tlsRemote"
    | "quicBind"
    | "quicRemote"
  >,
): boolean =>
  cfg.enableSynapse ||
  cfg.l35Protos.length > 0 ||
  cfg.enableIcmpReply ||
  cfg.enableStunMorph ||
  wypieTlsCarrierEnabled(cfg) ||
  wypieQuicCarrierEnabled(cfg);

const WYPIE_V21_L35_PROTO_SET: ReadonlySet<string> = new Set(WYPIE_V21_L35_PROTOS);

export const wypieConfigHasV21Features = (
  cfg: Pick<
    WypieTransportConfig,
    | "l35Protos"
    | "altTlsListen"
    | "altTlsRemote"
    | "srtpBind"
    | "srtpRemote"
    | "sshListen"
    | "sshRemote"
    | "sshDecoy"
    | "enableTcp2"
    | "tcp2Mode"
    | "carrierListenerSide"
    | "cdnWsListen"
    | "cdnWsRemote"
    | "cdnWsHost"
    | "cdnWsPath"
    | "cdnWsTls"
    | "cdnWsSpkiPin"
    | "turnBind"
    | "turnRelay"
    | "turnChannel"
    | "bridgeIpv6AnyipPrefix"
    | "nodeIpv6AnyipPrefix"
    | "bridgeIpv6AnyipAddr"
    | "nodeIpv6AnyipAddr"
    | "ipv6AnyipZeroHeader"
    | "chiralBipartiteAf"
    | "pqHybrid"
    | "tlsPqClientHello"
    | "tlsStreamQuantumBytes"
    | "adaptProbeSecs"
    | "mirageMode"
    | "morphProfile"
    | "parasiteProfile"
  >,
): boolean =>
  cfg.l35Protos.some((proto) => WYPIE_V21_L35_PROTO_SET.has(proto)) ||
  cfg.altTlsListen != null ||
  cfg.altTlsRemote != null ||
  cfg.srtpBind != null ||
  cfg.srtpRemote != null ||
  cfg.sshListen != null ||
  cfg.sshRemote != null ||
  cfg.sshDecoy != null ||
  (cfg.enableTcp2 && cfg.tcp2Mode !== "stateful") ||
  cfg.carrierListenerSide !== "auto" ||
  cfg.cdnWsListen != null ||
  cfg.cdnWsRemote != null ||
  cfg.cdnWsHost != null ||
  cfg.cdnWsPath != null ||
  cfg.cdnWsSpkiPin != null ||
  cfg.cdnWsTls === true ||
  cfg.turnBind != null ||
  cfg.turnRelay != null ||
  cfg.turnChannel !== BRIDGE_WYPIE_DEFAULT_TURN_CHANNEL ||
  cfg.bridgeIpv6AnyipPrefix != null ||
  cfg.nodeIpv6AnyipPrefix != null ||
  cfg.bridgeIpv6AnyipAddr != null ||
  cfg.nodeIpv6AnyipAddr != null ||
  cfg.ipv6AnyipZeroHeader === true ||
  cfg.chiralBipartiteAf === true ||
  cfg.pqHybrid === true ||
  cfg.tlsPqClientHello === true ||
  cfg.tlsStreamQuantumBytes > 0 ||
  cfg.adaptProbeSecs !== BRIDGE_WYPIE_DEFAULT_ADAPT_PROBE_SECS ||
  cfg.mirageMode !== "off" ||
  cfg.morphProfile !== "auto" ||
  cfg.parasiteProfile !== "off";

export const normalizeWypieTransportConfig = (input: unknown): WypieTransportConfig => {
  const parsed = wypieTransportConfigSchema.safeParse(input ?? {});
  return parsed.success ? parsed.data : { ...DEFAULT_WYPIE_TRANSPORT_CONFIG };
};

export const deriveWypieTransportPort = (
  publicUdpPort: number,
  udpPortStart: number = BRIDGE_DEFAULT_UDP_PORT_START,
): number => {
  const rawSlot = Math.max(0, publicUdpPort - udpPortStart);
  const slot = rawSlot <= 250 ? rawSlot : publicUdpPort % 250;
  const candidate = BRIDGE_WYPIE_DEFAULT_PORT_BASE + slot;
  return candidate <= 65_535 ? candidate : BRIDGE_WYPIE_DEFAULT_PORT_BASE + (slot % 250);
};

export const BRIDGE_WYTUNNEL_DEFAULT_PORT_BASE = 14100;
export const BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE = 10;
export const BRIDGE_WYTUNNEL_DEFAULT_ROTATE_INTERVAL_SEC = 2700;
export const BRIDGE_WYTUNNEL_DEFAULT_ROTATE_DRAIN_SEC = 5;
export const BRIDGE_WYTUNNEL_DEFAULT_KEEPALIVE_SEC = 25;
export const WYTUNNEL_HANDSHAKE_MAX_BYTES = 600;
export const WYTUNNEL_HANDSHAKE_DEFAULT_WS_PATH = "/ws";
export const WYTUNNEL_DEFAULT_REPO = "wyrtensi/wytunnel";
export const WYTUNNEL_FALLBACK_TAG = "v0.5.0";

const WYTUNNEL_RELEASE_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const WYTUNNEL_RELEASE_VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)$/;

export const wytunnelReleaseAssetSchema = z.object({
  name: z.string().min(1).max(200),
  url: z.url(),
  size: z.int().nonnegative(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});
export type WytunnelReleaseAsset = z.infer<typeof wytunnelReleaseAssetSchema>;

export const wytunnelReleaseSchema = z.object({
  repository: z.string().min(1).max(200),
  tag: z.string().min(1).max(64),
  version: z.string().min(1).max(64),
  htmlUrl: z.url(),
  publishedAt: z.string().nullable(),
  source: z.enum(["github", "local_dir", "pinned_env", "fallback"]),
  assets: z.object({
    amd64: wytunnelReleaseAssetSchema.nullable(),
    arm64: wytunnelReleaseAssetSchema.nullable(),
  }),
});
export type WytunnelRelease = z.infer<typeof wytunnelReleaseSchema>;

/** Parse `WYTUNNEL_RELEASE_REPO` (`<owner>/<repo>`); defaults to `wyrtensi/wytunnel`. */
export const parseWytunnelReleaseRepo = (raw: string | undefined): string => {
  const trimmed = raw?.trim() ?? "";
  return WYTUNNEL_RELEASE_REPO_RE.test(trimmed) ? trimmed : WYTUNNEL_DEFAULT_REPO;
};

/** Parse `WYTUNNEL_RELEASE_VERSION` (normalizing a `v` prefix); undefined when unset/invalid. */
export const parseWytunnelReleaseVersion = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return undefined;
  const match = WYTUNNEL_RELEASE_VERSION_RE.exec(trimmed);
  return match ? `v${match[1]}` : undefined;
};

type ParsedSemver = { major: number; minor: number; patch: number; pre: string | null };

const parseSemver = (raw: string | null | undefined): ParsedSemver | null => {
  const trimmed = raw?.trim().replace(/^v/i, "") ?? "";
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([A-Za-z0-9.]+))?$/.exec(trimmed);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ?? null,
  };
};

/** Strictly true when `installedVersion` is older than `targetVersion`. */
export const isWypieVersionOutdated = (
  installedVersion: string | null | undefined,
  targetVersion: string | null | undefined,
): boolean => isWytunnelVersionOutdated(installedVersion, targetVersion);

export const isWytunnelVersionOutdated = (
  installedVersion: string | null | undefined,
  targetVersion: string | null | undefined,
): boolean => {
  const cur = parseSemver(installedVersion);
  const tgt = parseSemver(targetVersion);
  if (!cur || !tgt) return false;
  if (cur.major !== tgt.major) return cur.major < tgt.major;
  if (cur.minor !== tgt.minor) return cur.minor < tgt.minor;
  if (cur.patch !== tgt.patch) return cur.patch < tgt.patch;
  if (cur.pre !== null && tgt.pre === null) return true;
  if (cur.pre === null && tgt.pre !== null) return false;
  if (cur.pre !== null && tgt.pre !== null) return cur.pre < tgt.pre;
  return false;
};

const WYTUNNEL_HANDSHAKE_SNI_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const WYTUNNEL_HANDSHAKE_PATH_RE = /^\/[A-Za-z0-9._~:@+%,/-]{0,127}$/;
const WYTUNNEL_HANDSHAKE_BASE64_RE = /^[A-Za-z0-9+/_-]{2,804}={0,2}$/;

/** Decode length of standard or URL-safe Base64 (matching Rust `decode_base64_lenient`). */
export const decodeWytunnelHandshakeBase64Length = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!trimmed || !WYTUNNEL_HANDSHAKE_BASE64_RE.test(trimmed)) return null;
  const unpadded = trimmed.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "");
  const mod = unpadded.length % 4;
  if (mod === 1) return null;
  // Exact decoded byte length for standard unpadded Base64
  return Math.floor((unpadded.length * 3) / 4);
};

export const wytunnelFecConfigSchema = z
  .object({
    k: z.int().min(1).max(200),
    m: z.int().min(1).max(50),
  })
  .refine((v) => v.k + v.m <= 256, {
    message: "FEC k + m must not exceed 256",
  });
export type WytunnelFecConfig = z.infer<typeof wytunnelFecConfigSchema>;

export const wytunnelHandshakeModeSchema = z.enum([
  "none",
  "tls_client_hello",
  "http_ws_upgrade",
  "custom",
]);
export type WytunnelHandshakeMode = z.infer<typeof wytunnelHandshakeModeSchema>;

export const WYTUNNEL_CONNECT_MODES = ["forward", "reverse", "auto"] as const;
export const wytunnelConnectModeSchema = z.enum(WYTUNNEL_CONNECT_MODES);
export type WytunnelConnectMode = z.infer<typeof wytunnelConnectModeSchema>;

export const WYTUNNEL_AUTO_DIRECTIONS = ["forward", "reverse"] as const;
export const wytunnelAutoDirectionSchema = z.enum(WYTUNNEL_AUTO_DIRECTIONS);
export type WytunnelAutoDirection = z.infer<typeof wytunnelAutoDirectionSchema>;

export const WYTUNNEL_ACTIVE_DIRECTIONS = ["forward", "reverse", "mixed", "none"] as const;
export const wytunnelActiveDirectionSchema = z.enum(WYTUNNEL_ACTIVE_DIRECTIONS);
export type WytunnelActiveDirection = z.infer<typeof wytunnelActiveDirectionSchema>;

export const BRIDGE_PANEL_DOOR_MODES = ["direct", "tunnel", "auto"] as const;
export const bridgePanelDoorModeSchema = z.enum(BRIDGE_PANEL_DOOR_MODES);
export type BridgePanelDoorMode = z.infer<typeof bridgePanelDoorModeSchema>;

export const BRIDGE_PANEL_DOOR_DEFAULT_LOCAL_PORT = 14443;
export const WYTUNNEL_BIDIRECTIONAL_CAPABILITY = "wytunnel.bidirectional.v1";
export const WYTUNNEL_BIDIRECTIONAL_MIN_VERSION = "0.3.0";

export const WYTUNNEL_WIRE_TRANSPORTS = ["faketcp", "esp", "l2tpv3"] as const;
export const wytunnelWireTransportSchema = z.enum(WYTUNNEL_WIRE_TRANSPORTS);
export type WytunnelWireTransport = z.infer<typeof wytunnelWireTransportSchema>;

export const WYTUNNEL_CIPHERS = ["chacha20poly1305", "none"] as const;
export const wytunnelCipherSchema = z.enum(WYTUNNEL_CIPHERS);
export type WytunnelCipher = z.infer<typeof wytunnelCipherSchema>;

export const WYTUNNEL_RAW_TRANSPORTS_CAPABILITY = "wytunnel.raw_transports.v1";
export const WYTUNNEL_RAW_TRANSPORTS_MIN_VERSION = "0.4.0";

export const BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILOVER_DELAY_SEC = 15;
export const BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILBACK_PROBE_SEC = 120;
export const BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_DELAY_SEC = 10;
export const BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_PROBE_SEC = 60;

// The fields WITHOUT their defaults. `.partial()` makes a key optional but keeps
// its `.default()`, so a partial built from a defaulted schema would reset every
// setting a request does not name.
const wytunnelTransportConfigFields = {
  /** Persistent pre-warmed FakeTCP tunnel count per node (`0` = on-demand direct mode; `10` recommended). */
  poolSize: z.int().min(0).max(64),
  /** FakeTCP initiation mode: `forward` (bridge -> node), `reverse` (node -> bridge), or `auto` (bidirectional). */
  connectMode: wytunnelConnectModeSchema,
  /** Preferred initiation direction when `connectMode === "auto"`. */
  autoPreferredDirection: wytunnelAutoDirectionSchema,
  /** Seconds of degraded pool before reserve direction refills in `auto` mode (`5..300`). */
  autoFailoverDelaySec: z.int().min(5).max(300),
  /** Whether `auto` mode smoothly migrates streams back to the preferred direction. */
  autoFailback: z.boolean(),
  /** Base interval in seconds between canary failback probes in `auto` mode (`30..3600`). */
  autoFailbackProbeSec: z.int().min(30).max(3600),
  /** Optional inbound FakeTCP port on the bridge for `reverse`/`auto` (`null`/`undefined` = same as `transportPort`). */
  reverseTransportPort: z.int().min(1).max(65_535).nullable().optional(),
  /** Seconds between seamless background rotations of the oldest pool tunnel (`0` = disabled). */
  poolRotateIntervalSec: z
    .int()
    .refine((v) => v === 0 || (v >= 60 && v <= 86_400), {
      message: "Rotation interval must be 0 (off) or between 60 and 86400 seconds",
    }),
  /** Seconds to keep draining in-flight packets on a rotated-out pool tunnel before closing it. */
  poolRotateDrainSec: z.int().min(1).max(60),
  /** Seconds without incoming FakeTCP traffic before keepalive probes start (`0` = off). */
  keepaliveSec: z
    .int()
    .refine((v) => v === 0 || (v >= 5 && v <= 300), {
      message: "Keepalive must be 0 (off) or between 5 and 300 seconds",
    }),
  /** Optional Reed-Solomon FEC (`null` = off, recommended while link loss < 0.2%). */
  fec: wytunnelFecConfigSchema.nullable(),
  /** Optional post-handshake first-packet mimicry (`none` by default). */
  handshakeMode: wytunnelHandshakeModeSchema,
  /** Optional ASCII hostname used as SNI (`tls_client_hello`) or `Host` header (`http_ws_upgrade`). */
  handshakeSni: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(WYTUNNEL_HANDSHAKE_SNI_RE, "Handshake SNI/Host must be a valid ASCII hostname")
    .nullable()
    .optional(),
  /** Optional request path for `http_ws_upgrade` mode (defaults to `/ws`). */
  handshakePath: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(WYTUNNEL_HANDSHAKE_PATH_RE, "Handshake path must start with '/' and contain safe URL characters")
    .nullable()
    .optional(),
  /** Static Base64-encoded payload sent when `handshakeMode === "custom"` (1..=600 bytes). */
  handshakePacketData: z
    .string()
    .trim()
    .min(2)
    .max(808)
    .regex(WYTUNNEL_HANDSHAKE_BASE64_RE, "Handshake packet data must be valid Base64")
    .refine(
      (v) => {
        const len = decodeWytunnelHandshakeBase64Length(v);
        return len !== null && len >= 1 && len <= WYTUNNEL_HANDSHAKE_MAX_BYTES;
      },
      { message: `Handshake packet data must decode to 1..=${WYTUNNEL_HANDSHAKE_MAX_BYTES} bytes` },
    )
    .nullable()
    .optional(),
  /** Enable eBPF `clsact` NIC offload when running direct mode (userspace mux in pool mode). */
  ebpfEnabled: z.boolean(),
  /**
   * Optional node public IPv4 override for bridge -> node TCP connections
   * (useful on multi-IP nodes when the node's primary IP is filtered).
   */
  nodeTargetIp: publicIpv4Schema.nullable().optional(),
  /** Primary outbound (bridge -> node) wire transport. */
  txTransport: wytunnelWireTransportSchema,
  /** Primary inbound (node -> bridge) wire transport. */
  rxTransport: wytunnelWireTransportSchema,
  /** Ordered optional fallback wire transports for bridge -> node direction. */
  fallbackTxTransports: z.array(wytunnelWireTransportSchema).max(2),
  /** Ordered optional fallback wire transports for node -> bridge direction. */
  fallbackRxTransports: z.array(wytunnelWireTransportSchema).max(2),
  /** Seconds without confirmation before probing fallback wire transports (`3..120`). */
  fallbackDelaySec: z.int().min(3).max(120),
  /** Whether to probe higher-priority wire transports for automatic failback. */
  fallbackFailback: z.boolean(),
  /** Seconds between failback probes (`5..3600`). */
  fallbackProbeSec: z.int().min(5).max(3600),
  /** Wire protection cipher for raw/asymmetric transports (`chacha20poly1305` | `none`). */
  cipher: wytunnelCipherSchema,
};

/** A full config, with defaults for creating routes and reading saved ones. */
export const wytunnelTransportConfigBaseSchema = z.object({
  ...wytunnelTransportConfigFields,
  poolSize: wytunnelTransportConfigFields.poolSize.default(BRIDGE_WYTUNNEL_DEFAULT_POOL_SIZE),
  connectMode: wytunnelTransportConfigFields.connectMode.default("forward"),
  autoPreferredDirection: wytunnelTransportConfigFields.autoPreferredDirection.default("forward"),
  autoFailoverDelaySec: wytunnelTransportConfigFields.autoFailoverDelaySec.default(
    BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILOVER_DELAY_SEC,
  ),
  autoFailback: wytunnelTransportConfigFields.autoFailback.default(true),
  autoFailbackProbeSec: wytunnelTransportConfigFields.autoFailbackProbeSec.default(
    BRIDGE_WYTUNNEL_DEFAULT_AUTO_FAILBACK_PROBE_SEC,
  ),
  poolRotateIntervalSec: wytunnelTransportConfigFields.poolRotateIntervalSec.default(BRIDGE_WYTUNNEL_DEFAULT_ROTATE_INTERVAL_SEC),
  poolRotateDrainSec: wytunnelTransportConfigFields.poolRotateDrainSec.default(BRIDGE_WYTUNNEL_DEFAULT_ROTATE_DRAIN_SEC),
  keepaliveSec: wytunnelTransportConfigFields.keepaliveSec.default(BRIDGE_WYTUNNEL_DEFAULT_KEEPALIVE_SEC),
  fec: wytunnelTransportConfigFields.fec.default(null),
  handshakeMode: wytunnelTransportConfigFields.handshakeMode.default("none"),
  ebpfEnabled: wytunnelTransportConfigFields.ebpfEnabled.default(true),
  txTransport: wytunnelTransportConfigFields.txTransport.default("faketcp"),
  rxTransport: wytunnelTransportConfigFields.rxTransport.default("faketcp"),
  fallbackTxTransports: wytunnelTransportConfigFields.fallbackTxTransports.default([]),
  fallbackRxTransports: wytunnelTransportConfigFields.fallbackRxTransports.default([]),
  fallbackDelaySec: wytunnelTransportConfigFields.fallbackDelaySec.default(
    BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_DELAY_SEC,
  ),
  fallbackFailback: wytunnelTransportConfigFields.fallbackFailback.default(true),
  fallbackProbeSec: wytunnelTransportConfigFields.fallbackProbeSec.default(
    BRIDGE_WYTUNNEL_DEFAULT_FALLBACK_PROBE_SEC,
  ),
  cipher: wytunnelTransportConfigFields.cipher.default("chacha20poly1305"),
});

/**
 * The FEC limits of both agents and both installers. Only new requests are held
 * to them: a saved config that fails to parse is replaced by the defaults as a
 * whole, so reading one must keep accepting the wider range.
 */
export const WYTUNNEL_FEC_MAX_K = 64;
export const WYTUNNEL_FEC_MAX_M = 16;
export const isWytunnelFecSupported = (fec: WytunnelFecConfig | null | undefined): boolean =>
  !fec || (fec.k <= WYTUNNEL_FEC_MAX_K && fec.m <= WYTUNNEL_FEC_MAX_M);

/** The settings a request names; the others keep their saved or default value. */
export const wytunnelTransportConfigPatchSchema = z
  .object({
    ...wytunnelTransportConfigFields,
    fec: wytunnelFecConfigSchema
      .refine(isWytunnelFecSupported, {
        message: `FEC must not exceed ${WYTUNNEL_FEC_MAX_K}:${WYTUNNEL_FEC_MAX_M}`,
      })
      .nullable(),
  })
  .partial();

export const wytunnelTransportConfigSchema = wytunnelTransportConfigBaseSchema.superRefine(
  (value, ctx) => {
    if (value.handshakeMode === "custom" && !value.handshakePacketData) {
      ctx.addIssue({
        code: "custom",
        path: ["handshakePacketData"],
        message: "Custom handshake mode requires Base64 handshakePacketData",
      });
    }
    const checkFallbacks = (
      primary: WytunnelWireTransport,
      fallbacks: readonly WytunnelWireTransport[],
      field: "fallbackTxTransports" | "fallbackRxTransports",
    ) => {
      const seen = new Set<WytunnelWireTransport>([primary]);
      for (const fb of fallbacks) {
        if (seen.has(fb)) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `${field} must not contain duplicates or repeat primary transport '${primary}'`,
          });
          return;
        }
        seen.add(fb);
      }
    };
    checkFallbacks(value.txTransport, value.fallbackTxTransports, "fallbackTxTransports");
    checkFallbacks(value.rxTransport, value.fallbackRxTransports, "fallbackRxTransports");

    const txAll: WytunnelWireTransport[] = [value.txTransport, ...value.fallbackTxTransports];
    const rxAll: WytunnelWireTransport[] = [value.rxTransport, ...value.fallbackRxTransports];
    const symmetricFaketcp = txAll.includes("faketcp") && rxAll.includes("faketcp");
    const hasFallbacks =
      value.fallbackTxTransports.length > 0 || value.fallbackRxTransports.length > 0;

    if (symmetricFaketcp && value.connectMode !== "forward" && value.poolSize === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["poolSize"],
        message: "Reverse and Auto connect modes require poolSize >= 1",
      });
    }
    if (symmetricFaketcp && hasFallbacks && value.poolSize === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["poolSize"],
        message: "Symmetric FakeTCP with fallback transports requires poolSize >= 1",
      });
    }
  },
);
export type WytunnelTransportConfig = z.infer<typeof wytunnelTransportConfigSchema>;

export const getWytunnelTxCandidates = (
  cfg: Pick<WytunnelTransportConfig, "txTransport" | "fallbackTxTransports">,
): WytunnelWireTransport[] => [cfg.txTransport, ...cfg.fallbackTxTransports];

export const getWytunnelRxCandidates = (
  cfg: Pick<WytunnelTransportConfig, "rxTransport" | "fallbackRxTransports">,
): WytunnelWireTransport[] => [cfg.rxTransport, ...cfg.fallbackRxTransports];

export const isSymmetricFaketcpConfig = (
  cfg: Pick<
    WytunnelTransportConfig,
    "txTransport" | "rxTransport" | "fallbackTxTransports" | "fallbackRxTransports"
  >,
): boolean =>
  getWytunnelTxCandidates(cfg).includes("faketcp") &&
  getWytunnelRxCandidates(cfg).includes("faketcp");

export const isPureRawWytunnelConfig = (
  cfg: Pick<
    WytunnelTransportConfig,
    "txTransport" | "rxTransport" | "fallbackTxTransports" | "fallbackRxTransports"
  >,
): boolean => !isSymmetricFaketcpConfig(cfg);

export const wytunnelConfigRequiresRawTransports = (
  cfg: Pick<
    WytunnelTransportConfig,
    "txTransport" | "rxTransport" | "fallbackTxTransports" | "fallbackRxTransports"
  >,
): boolean =>
  cfg.txTransport !== "faketcp" ||
  cfg.rxTransport !== "faketcp" ||
  cfg.fallbackTxTransports.length > 0 ||
  cfg.fallbackRxTransports.length > 0;

export const wytunnelConfigRequiresPsk = wytunnelConfigRequiresRawTransports;

export const wytunnelConfigNeedsReversePort = (
  cfg: Pick<
    WytunnelTransportConfig,
    "connectMode" | "txTransport" | "rxTransport" | "fallbackTxTransports" | "fallbackRxTransports"
  >,
): boolean =>
  (isSymmetricFaketcpConfig(cfg) && cfg.connectMode !== "forward") ||
  (!isSymmetricFaketcpConfig(cfg) && getWytunnelRxCandidates(cfg).includes("faketcp"));

export const DEFAULT_WYTUNNEL_TRANSPORT_CONFIG: WytunnelTransportConfig =
  wytunnelTransportConfigSchema.parse({});

export const normalizeWytunnelTransportConfig = (
  input: unknown,
): WytunnelTransportConfig => {
  const parsed = wytunnelTransportConfigSchema.safeParse(input ?? {});
  return parsed.success ? parsed.data : { ...DEFAULT_WYTUNNEL_TRANSPORT_CONFIG };
};

export const deriveWytunnelTransportPort = (
  publicUdpPort: number,
  udpPortStart: number = BRIDGE_DEFAULT_UDP_PORT_START,
): number => {
  const rawSlot = Math.max(0, publicUdpPort - udpPortStart);
  const slot = rawSlot <= 250 ? rawSlot : publicUdpPort % 250;
  const candidate = BRIDGE_WYTUNNEL_DEFAULT_PORT_BASE + slot;
  return candidate <= 65_535 ? candidate : BRIDGE_WYTUNNEL_DEFAULT_PORT_BASE + (slot % 250);
};

export const bridgeRouteTelemetrySchema = z.object({
  version: z.string().max(64).nullable().optional(),
  mode: z.enum(["direct", "pool", "udp_relay", "fabric"]).optional(),
  handshakeComplete: z.boolean().optional(),
  weatherMode: wypieWeatherModeSchema.optional(),
  citadelAlive: z.int().nonnegative().optional(),
  workhorseAlive: z.int().nonnegative().optional(),
  quarantinedSlots: z.int().nonnegative().optional(),
  activeEpoch: z.int().nonnegative().optional(),
  ratchetCount: z.int().nonnegative().optional(),
  gf256Recoveries: z.int().nonnegative().optional(),
  chiralShifts: z.int().nonnegative().optional(),
  seedCoordCount: z.int().nonnegative().optional(),
  silentDrops: z.int().nonnegative().optional(),
  carriers: wypieCarriersSchema.optional(),
  synapsePhase: z.string().max(64).nullable().optional(),
  localRxCarrierMask: z.int().nonnegative().nullable().optional(),
  peerRxCarrierMask: z.int().nonnegative().nullable().optional(),
  pathDecision: z.string().max(64).nullable().optional(),
  bidirectionalDirect: z.boolean().nullable().optional(),
  halfOpenHandshakes: z.int().nonnegative().nullable().optional(),
  tlsStreamRotations: z.int().nonnegative().nullable().optional(),
  quarantineTransitionsTotal: z.int().nonnegative().nullable().optional(),
  activeUplinkCarrier: z.string().max(64).nullable().optional(),
  activeDownlinkCarrier: z.string().max(64).nullable().optional(),
  aliveCarriersMask: z.int().nonnegative().nullable().optional(),
  carrierSwitchesTotal: z.int().nonnegative().nullable().optional(),
  lastSwitchReason: z.string().max(128).nullable().optional(),
  antiFlapCooldownMs: z.int().nonnegative().nullable().optional(),
  zeroHeaderFallbackActive: z.boolean().nullable().optional(),
  activeMorphProfile: z.string().max(64).nullable().optional(),
  effectiveInnerMtu: z.int().nonnegative().nullable().optional(),
  uplinkPlane: z.string().max(64).nullable().optional(),
  downlinkPlane: z.string().max(64).nullable().optional(),
  spoofedSrcDrops: z.int().nonnegative().nullable().optional(),
  decoySplicesTotal: z.int().nonnegative().nullable().optional(),
  quicRxFrames: z.int().nonnegative().nullable().optional(),
  tlsRxFrames: z.int().nonnegative().nullable().optional(),
  wsRxFrames: z.int().nonnegative().nullable().optional(),
  turnRxFrames: z.int().nonnegative().nullable().optional(),
  connectMode: wytunnelConnectModeSchema.optional(),
  activeDirection: wytunnelActiveDirectionSchema.optional(),
  ebpfMode: z.enum(["nic", "userspace_fallback"]).optional(),
  uptimeSec: z.int().nonnegative().optional(),
  activeSessions: z.int().nonnegative().optional(),
  healthyStreams: z.int().nonnegative().optional(),
  forwardHealthyStreams: z.int().nonnegative().optional(),
  reverseHealthyStreams: z.int().nonnegative().optional(),
  targetStreams: z.int().nonnegative().optional(),
  drainingStreams: z.int().nonnegative().optional(),
  poolRttMs: z.number().nonnegative().nullable().optional(),
  rxPackets: z.int().nonnegative().optional(),
  txPackets: z.int().nonnegative().optional(),
  fecRecovered: z.int().nonnegative().optional(),
  fecLostGroups: z.int().nonnegative().optional(),
  keepaliveResets: z.int().nonnegative().optional(),
  failoversTotal: z.int().nonnegative().optional(),
  failbacksTotal: z.int().nonnegative().optional(),
  rotationsTotal: z.int().nonnegative().optional(),
  txTransport: wytunnelWireTransportSchema.optional(),
  rxTransport: wytunnelWireTransportSchema.optional(),
  activeTxTransport: wytunnelWireTransportSchema.nullable().optional(),
  activeRxTransport: wytunnelWireTransportSchema.nullable().optional(),
  fallbackTxTransports: z.array(wytunnelWireTransportSchema).max(2).optional(),
  fallbackRxTransports: z.array(wytunnelWireTransportSchema).max(2).optional(),
  cipher: wytunnelCipherSchema.optional(),
  transportFailoversTotal: z.int().nonnegative().optional(),
  transportFailbacksTotal: z.int().nonnegative().optional(),
});
export type BridgeRouteTelemetry = z.infer<typeof bridgeRouteTelemetrySchema>;

const bridgeNameSchema = z.string().trim().min(1).max(120);

const PANEL_DNS_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const isPanelDnsHostname = (value: string): boolean => {
  if (!PANEL_DNS_HOSTNAME_RE.test(value) || IPV4_DOTTED_QUAD.test(value)) return false;
  try {
    // HTTP clients parse numeric labels as IPv4, including abbreviated and
    // base-prefixed forms. A DNS hostname retains its normalized spelling.
    return new URL(`https://${value}`).hostname === value;
  } catch {
    return false;
  }
};

export const bridgePanelDnsHostnameSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .transform((value) => value.toLowerCase())
  .refine(
    isPanelDnsHostname,
    "Must be a valid DNS hostname (e.g. panel.example.com)",
  );

export const createBridgeRequestSchema = z
  .object({
    name: bridgeNameSchema,
    publicIpv4: publicIpv4Schema,
    controlTcpPort: portSchema.default(BRIDGE_DEFAULT_CONTROL_TCP_PORT),
    udpPortStart: portSchema.default(BRIDGE_DEFAULT_UDP_PORT_START),
    udpPortEnd: portSchema.default(BRIDGE_DEFAULT_UDP_PORT_END),
    panelDnsHostname: bridgePanelDnsHostnameSchema.nullable().optional(),
    panelDoorMode: bridgePanelDoorModeSchema.optional(),
    panelDoorLocalPort: z.int().min(1024).max(65_535).optional(),
    defaultTransport: bridgeRouteTransportSchema.optional(),
    frpsEnabled: z.boolean().optional(),
  })
  .refine((value) => value.udpPortStart <= value.udpPortEnd, {
    path: ["udpPortEnd"],
    message: "UDP port range end must not be below its start",
  });

/**
 * The bridge-agent's private management endpoint as the panel reaches it:
 * the panel-side end of the SSH forwarding to the agent's loopback listener,
 * e.g. `http://host.docker.internal:7605`. Only an http(s) origin: no
 * credentials, path, query or fragment. Which hosts are allowed is deployment
 * configuration (`VPN_BRIDGE_MANAGEMENT_HOSTS`, see bridgeAgent.ts) and is
 * checked by the Control API, not here.
 */
export const bridgeManagementApiUrlSchema = z
  .url()
  .max(2_048)
  .superRefine((value, ctx) => {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Management API URL must use http or https" });
    }
    if (url.username || url.password) {
      ctx.addIssue({ code: "custom", message: "Management API URL must not carry credentials" });
    }
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
      ctx.addIssue({
        code: "custom",
        message: "Management API URL must be an origin only (no path, query or fragment)",
      });
    }
  });

/**
 * The bridge-agent API credential (its bearer token). Printable ASCII
 * without spaces: it travels as a header value, and a control character
 * would make the HTTP client echo the whole value in its error.
 */
export const bridgeAgentApiKeySchema = z
  .string()
  .min(32)
  .max(4_096)
  .regex(/^[\x21-\x7e]+$/, "Must be printable ASCII without spaces");

// The name, and enrollment: the private management endpoint together with
// the agent's API credential. The credential travels only in this
// authenticated write and is never returned. The host address and port pool
// never change in place, because a replacement host is registered as a new
// bridge.
export const updateBridgeRequestSchema = z
  .object({
    name: bridgeNameSchema.optional(),
    panelDnsHostname: bridgePanelDnsHostnameSchema.nullable().optional(),
    panelDoorMode: bridgePanelDoorModeSchema.optional(),
    panelDoorLocalPort: z.int().min(1024).max(65_535).optional(),
    reachabilityEnabled: z.boolean().optional(),
    defaultTransport: bridgeRouteTransportSchema.optional(),
    frpsEnabled: z.boolean().optional(),
    managementApiUrl: bridgeManagementApiUrlSchema.optional(),
    apiKey: bridgeAgentApiKeySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field is required")
  .refine(
    (value) => (value.managementApiUrl === undefined) === (value.apiKey === undefined),
    {
      path: ["apiKey"],
      message: "Enrollment needs both managementApiUrl and apiKey",
    },
  );

export const BRIDGE_MANAGEMENT_STATUSES = [
  "pending_enrollment",
  "ok",
  "down",
  "stale",
  "identity_mismatch",
  "unsupported",
] as const;
export const bridgeManagementStatusSchema = z.enum(BRIDGE_MANAGEMENT_STATUSES);

export const BRIDGE_ROUTE_STATES = ["draft", "active", "retiring"] as const;
export const bridgeRouteStateSchema = z.enum(BRIDGE_ROUTE_STATES);

/**
 * Per-key bridge routing mode:
 * - `inherit`: follow the address setting, then the owner's effective
 *   `policy.useBridge`, using the node's active bridge route.
 * - `direct`: always serve this key's Direct node endpoint, even when the owner
 *   has bridge routing enabled in policy.
 * - `route`: pin this key to the specific bridge route in `vpnBridgeRouteId`
 *   (admin-only at key creation).
 */
export const KEY_BRIDGE_MODES = ["inherit", "direct", "route"] as const;
export const keyBridgeModeSchema = z.enum(KEY_BRIDGE_MODES);

/**
 * Admin-only summary of how a key routes through bridges at export time.
 * Never sent to regular users on `/api/keys`.
 */
export const keyBridgeInfoSchema = z.object({
  mode: keyBridgeModeSchema,
  routeId: z.uuid().nullable(),
  effective: z
    .object({
      routeId: z.uuid(),
      bridgeId: z.uuid(),
      bridgeName: z.string(),
      publicIpv4: z.string(),
      publicUdpPort: portSchema,
      source: z.enum(["key", "endpoint", "policy"]),
    })
    .nullable(),
  /**
   * How the device last connected, judged from the address its node saw:
   * `bridge` from the node's own frpc (an internal address), `direct` from
   * the internet, null when it never connected. `effective` is what the next
   * download renders; a device keeps its imported config until it imports a
   * new one, so the two can differ. The address itself is never sent.
   */
  observed: z.enum(["bridge", "direct"]).nullable().optional(),
});

export const BRIDGE_VERIFICATION_METHODS = ["probe", "operator"] as const;
export const bridgeVerificationMethodSchema = z.enum(BRIDGE_VERIFICATION_METHODS);

export const BRIDGE_VERIFICATION_RESULTS = ["success", "failure"] as const;
export const bridgeVerificationResultSchema = z.enum(BRIDGE_VERIFICATION_RESULTS);

/** The frps proxy name for a route; derived from the route id, never typed. */
export const bridgeFrpProxyName = (routeId: string): string => `awg-route-${routeId}`;

export const bridgeRouteSchema = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  bridgeId: z.uuid(),
  publicUdpPort: portSchema,
  state: bridgeRouteStateSchema,
  transport: bridgeRouteTransportSchema.default("frp_tcp"),
  transportPort: portSchema.nullable().default(null),
  transportConfig: wytunnelTransportConfigSchema.optional(),
  wypieConfig: wypieTransportConfigSchema.optional(),
  telemetry: bridgeRouteTelemetrySchema.nullable().optional(),
  frpProxyName: z.string(),
  observedOnline: z.boolean().nullable(),
  observedRegistrationMarker: z.string().nullable(),
  observedAt: z.iso.datetime().nullable(),
  verificationMethod: bridgeVerificationMethodSchema.nullable(),
  verifiedRegistrationMarker: z.string().nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  verificationResult: bridgeVerificationResultSchema.nullable(),
  // Bounded short code; never free-form text and never a secret.
  verificationError: z.string().max(80).nullable(),
  activatedAt: z.iso.datetime().nullable(),
  retiringSince: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

/**
 * What the bridge-agent's latest poll says about one route's frpc
 * registration. `unknown` covers never observed, a bridge that is not `ok`,
 * an observation older than the stale window, and a poll that did not cover
 * this route. It is never rendered as offline.
 */
export const BRIDGE_REGISTRATION_STATUSES = ["online", "offline", "unknown"] as const;
export const bridgeRegistrationStatusSchema = z.enum(BRIDGE_REGISTRATION_STATUSES);
export const bridgeRouteRegistrationSchema = z.object({
  status: bridgeRegistrationStatusSchema,
  /** The observed registration marker; only while `online`. */
  marker: z.string().nullable(),
  observedAt: z.iso.datetime().nullable(),
});

/**
 * End-to-end AWG evidence for one route, separate from management
 * reachability and from registration. Two kinds, by route state:
 *
 * - `candidate` (draft and retiring routes): the result of a candidate
 *   verification. `valid`: a success within 30 minutes bound to the
 *   registration observed now. `unknown`: a recent success exists but no
 *   current online observation can vouch for it. `marker_changed`: the
 *   registration was replaced after the verification. `expired`: older than 30
 *   minutes.
 * - `awg_path` (active routes, ruling R19): the node's regular AWG 3.1
 *   reachability result for its current endpoint revision, mapped to
 *   ok / failed / unknown (missing, stale, error and probe-incapable are all
 *   unknown). `checkedAt` is when that result was measured.
 */
export const BRIDGE_ROUTE_VERIFICATION_STATUSES = [
  "none",
  "valid",
  "unknown",
  "marker_changed",
  "expired",
  "failed",
] as const;
export const bridgeRouteVerificationStatusSchema = z.enum(
  BRIDGE_ROUTE_VERIFICATION_STATUSES,
);
export const BRIDGE_AWG_PATH_STATUSES = ["ok", "failed", "unknown"] as const;
export const bridgeAwgPathStatusSchema = z.enum(BRIDGE_AWG_PATH_STATUSES);
export const bridgeRouteVerificationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("candidate"),
    status: bridgeRouteVerificationStatusSchema,
    method: bridgeVerificationMethodSchema.nullable(),
    verifiedAt: z.iso.datetime().nullable(),
    /** Bounded short code of a failed check; never free-form text. */
    error: z.string().max(80).nullable(),
  }),
  z.object({
    kind: z.literal("awg_path"),
    status: bridgeAwgPathStatusSchema,
    checkedAt: z.iso.datetime().nullable(),
    downloadOk: z.boolean().optional(),
  }),
]);

export const bridgeRouteSummarySchema = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  nodeName: z.string(),
  publicUdpPort: portSchema,
  state: bridgeRouteStateSchema,
  transport: bridgeRouteTransportSchema.default("frp_tcp"),
  transportPort: portSchema.nullable().optional(),
  transportConfig: wytunnelTransportConfigSchema.optional(),
  wypieConfig: wypieTransportConfigSchema.optional(),
  telemetry: bridgeRouteTelemetrySchema.nullable().optional(),
  registration: bridgeRouteRegistrationSchema,
  verification: bridgeRouteVerificationSchema,
  setupCommands: z.lazy(() => routeSetupCommandsSchema).optional(),
});

const bridgeRotationRouteSchema = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  publicUdpPort: portSchema,
  vpnEndpointRevision: z.int().nonnegative(),
});

/** One snapshot of the current routes and the latest regular probe evidence. */
export const bridgeRotationEvidenceSchema = z.object({
  bridgeId: z.uuid(),
  probeReady: z.boolean(),
  latestRunId: z.uuid().nullable(),
  routes: z.array(bridgeRotationRouteSchema.extend({
    state: bridgeRouteStateSchema,
    registration: bridgeRouteRegistrationSchema,
    result: z.object({
      handshake: z.boolean(),
      http: z.boolean(),
      download: z.boolean().nullable(),
    }).nullable(),
  })).max(500),
});
export type BridgeRotationEvidence = z.infer<typeof bridgeRotationEvidenceSchema>;

/**
 * Host commands for the bridge installer (`/opt/amnezia-bridge/install-bridge.sh` on the bridge host).
 * It installs the frps and, when `--agent-image <name@sha256:digest>` is
 * appended, the bridge-agent too (without it the script exits 60 after the
 * frps step). Built from the bridge id, control port and UDP range only; no
 * secrets.
 */
export const bridgeSetupCommandsSchema = z.object({
  install: z.string(),
  dryRun: z.string(),
  /**
   * The `<approved repository>@sha256:<digest>` already appended to both
   * commands as `--agent-image`, resolved by the panel from the approved
   * bridge-agent repository. Null when none is available (repository not
   * configured, not yet resolved, or no compatible release): the commands then
   * install frps only and the installer exits 60.
   */
  agentImage: z.string().nullable().optional(),
});
export type BridgeSetupCommands = z.infer<typeof bridgeSetupCommandsSchema>;

/**
 * Host commands for the node route installer (`/opt/amnezia-panel-node/scripts/install-frpc.sh` on the node host).
 * Built from the route id, the bridge IPv4, the control port and the public
 * port only; the script detects the local AWG target itself. Its optional
 * `--local-udp-port <udp>` / `--local-ip <ipv4>` overrides are not generated:
 * append them to `install` when detection asks for them. `remove`
 * retires the route's frpc unit and config. `checkTls` opens a fresh TLS
 * connection to the bridge using the node's installed CA certificate.
 */
export const routeSetupCommandsSchema = z.object({
  install: z.string(),
  dryRun: z.string(),
  checkTls: z.string().optional(),
  remove: z.string(),
  /** Bridge-host install/dry-run/remove commands (populated for WyTunnel routes). */
  bridgeInstall: z.string().optional(),
  bridgeDryRun: z.string().optional(),
  bridgeRemove: z.string().optional(),
  /** Explicitly stops and disables the inactive `amnezia-frpc@<routeId>` unit on the node (0 RAM/CPU). */
  disableFrpc: z.string().optional(),
  /** Explicitly stops and disables `amnezia-frps` on a WyTunnel-only bridge (0 RAM/CPU). */
  disableFrps: z.string().optional(),
});
export type RouteSetupCommands = z.infer<typeof routeSetupCommandsSchema>;

/**
 * Enrollment state and the bridge-agent's last reported metadata. Safe to
 * show: the API credential is never part of it.
 */
export const bridgeManagementSchema = z.object({
  /** The private management endpoint; null until enrolled. */
  apiUrl: z.string().nullable(),
  enrolled: z.boolean(),
  enrolledAt: z.iso.datetime().nullable(),
  agentVersion: z.string().nullable(),
  agentApiVersion: z.int().nullable(),
  agentCapabilities: z.array(z.string()).nullable(),
  frpsVersion: z.string().nullable(),
  /** Whether the agent could read its local frps; null until reported. */
  frpsReachable: z.boolean().nullable(),
  /** Bounded code of the last poll problem; never upstream text. */
  lastErrorCode: z.string().max(80).nullable(),
  lastPollAttemptAt: z.iso.datetime().nullable(),
});
export type BridgeManagement = z.infer<typeof bridgeManagementSchema>;

export const bridgeHostMetricsSchema = z.object({
  cpuUsedPercent: z.number().min(0).max(100).nullable(),
  memoryFreeBytes: z.int().nonnegative(),
  memoryTotalBytes: z.int().positive(),
  diskAvailableBytes: z.int().nonnegative().nullable().optional(),
  diskUsedPercent: z.number().min(0).max(100).nullable().optional(),
});
export const bridgeTrafficTodaySchema = z.object({
  inBytes: z.int().nonnegative(),
  outBytes: z.int().nonnegative(),
});
export const bridgeFrpsTlsStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("unconfigured") }),
  z.object({
    state: z.literal("failed"),
    reason: z.enum(["config", "expired", "not_yet_valid", "wrong_ip", "untrusted", "unreachable", "handshake"]),
  }),
  z.object({
    state: z.literal("verified"),
    expiresAt: z.iso.datetime(),
    expiresSoon: z.boolean(),
    fingerprintSha256: z.string().regex(/^[a-f0-9]{64}$/),
    matchesDeployed: z.boolean().nullable(),
  }),
]);
export type BridgeFrpsTlsStatus = z.infer<typeof bridgeFrpsTlsStatusSchema>;
export const bridgeMetricsSchema = z.object({
  host: bridgeHostMetricsSchema.optional(),
  trafficToday: bridgeTrafficTodaySchema.optional(),
  agentLatencyMs: z.int().nonnegative().optional(),
  frpsTls: bridgeFrpsTlsStatusSchema.optional(),
});
export type BridgeMetrics = z.infer<typeof bridgeMetricsSchema>;

export const BRIDGE_PANEL_DNS_STATES = [
  "active",
  "https_unreachable",
  "dns_mismatch",
  "unconfigured",
] as const;
export const bridgePanelDnsStateSchema = z.enum(BRIDGE_PANEL_DNS_STATES);
export const bridgePanelDnsStatusSchema = z.object({
  state: bridgePanelDnsStateSchema,
  hostname: z.string().nullable(),
  checkedAt: z.iso.datetime().nullable(),
});
export type BridgePanelDnsState = z.infer<typeof bridgePanelDnsStateSchema>;
export type BridgePanelDnsStatus = z.infer<typeof bridgePanelDnsStatusSchema>;

export const bridgeAlertStateSchema = z.object({
  incidentOpen: z.boolean(),
  mgmtIncidentOpen: z.boolean(),
  probeIncidentOpen: z.boolean(),
  failingSince: z.iso.datetime().nullable(),
  detail: z.string().nullable(),
});
export type BridgeAlertState = z.infer<typeof bridgeAlertStateSchema>;

export const bridgePanelDoorSetupSchema = z.object({
  mode: bridgePanelDoorModeSchema,
  localPort: z.int().min(1024).max(65_535),
  tunnelCommand: z.string().optional(),
  tunnelDryRunCommand: z.string().optional(),
  tunnelRemoveCommand: z.string().optional(),
  haproxyBackendSnippet: z.string(),
});
export type BridgePanelDoorSetup = z.infer<typeof bridgePanelDoorSetupSchema>;

export const bridgeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  publicIpv4: z.string(),
  panelDnsHostname: z.string().nullable().optional(),
  panelDoorMode: bridgePanelDoorModeSchema.optional(),
  panelDoorLocalPort: z.int().min(1024).max(65_535).optional(),
  panelDoorSetup: bridgePanelDoorSetupSchema.optional(),
  reachabilityEnabled: z.boolean().optional(),
  defaultTransport: bridgeRouteTransportSchema.optional(),
  frpsEnabled: z.boolean().optional(),
  onlinePeerCount: z.int().nonnegative().optional(),
  onlineByProtocol: z.record(z.string(), z.int().nonnegative()).optional(),
  alertState: bridgeAlertStateSchema.optional(),
  controlTcpPort: portSchema,
  udpPortStart: portSchema,
  udpPortEnd: portSchema,
  // Size of the UDP pool and how many of its ports draft, active and retiring
  // routes hold.
  capacity: z.int().min(1),
  heldPorts: z.int().min(0),
  // `stale` is computed on read: an `ok` bridge whose last observation is
  // older than the stale window.
  managementStatus: bridgeManagementStatusSchema,
  lastObservedAt: z.iso.datetime().nullable(),
  management: bridgeManagementSchema.optional(),
  metrics: bridgeMetricsSchema.optional(),
  panelDns: bridgePanelDnsStatusSchema.optional(),
  agentUpdate: bridgeAgentUpdateSummarySchema.optional(),
  routes: z.array(bridgeRouteSummarySchema),
  setupCommands: bridgeSetupCommandsSchema.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

/**
 * The Bridges block of `GET /api/admin/overview`, present only when at least
 * one bridge exists. VPN node counters elsewhere in the overview never
 * include bridges. `verifiedActiveRoutes` equals `awgPathOk`.
 */
export const adminOverviewBridgeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  managementStatus: bridgeManagementStatusSchema,
  lastObservedAt: z.iso.datetime().nullable(),
  activeRoutes: z.int().min(0),
  // Active routes by AWG path evidence (ruling R19). While the bridge's
  // management status is not `ok` every active route counts as unknown.
  verifiedActiveRoutes: z.int().min(0),
  awgPathOk: z.int().min(0),
  awgPathFailed: z.int().min(0),
  awgPathUnknown: z.int().min(0),
});
export const adminOverviewBridgesSchema = z.object({
  count: z.int().min(1),
  items: z.array(adminOverviewBridgeSchema),
});

export const prepareBridgeRouteRequestSchema = z.object({
  bridgeId: z.uuid(),
  publicUdpPort: portSchema.optional(),
  transport: bridgeRouteTransportSchema.optional(),
  transportPort: portSchema.optional(),
  transportConfig: wytunnelTransportConfigPatchSchema.optional(),
  wypieConfig: wypieTransportConfigPatchSchema.optional(),
});

export const updateBridgeRouteTransportRequestSchema = z
  .object({
    transport: bridgeRouteTransportSchema.optional(),
    transportPort: portSchema.nullable().optional(),
    transportConfig: wytunnelTransportConfigPatchSchema.optional(),
    wypieConfig: wypieTransportConfigPatchSchema.optional(),
  })
  .refine(
    (value) =>
      value.transport !== undefined ||
      value.transportPort !== undefined ||
      value.transportConfig !== undefined ||
      value.wypieConfig !== undefined,
    { message: "At least one transport field is required" },
  );
export type UpdateBridgeRouteTransportRequest = z.infer<
  typeof updateBridgeRouteTransportRequestSchema
>;

export const applyBridgeRouteTransportModeSchema = z.enum(["apply", "stop"]);
export type ApplyBridgeRouteTransportMode = z.infer<typeof applyBridgeRouteTransportModeSchema>;

export const applyBridgeRouteTransportRequestSchema = z.object({
  mode: applyBridgeRouteTransportModeSchema.default("apply"),
  nodeTargetIp: publicIpv4Schema.nullable().optional(),
});
export type ApplyBridgeRouteTransportRequest = z.infer<
  typeof applyBridgeRouteTransportRequestSchema
>;

export const applyBridgeRouteTransportStepSchema = z.object({
  target: z.enum(["node", "bridge"]),
  action: z.string().min(1).max(64),
  ok: z.boolean(),
  message: z.string().max(500),
  durationMs: z.int().nonnegative(),
});
export type ApplyBridgeRouteTransportStep = z.infer<typeof applyBridgeRouteTransportStepSchema>;

export const applyBridgeRouteTransportResultSchema = z.object({
  ok: z.boolean(),
  routeId: z.uuid(),
  transport: bridgeRouteTransportSchema,
  mode: applyBridgeRouteTransportModeSchema,
  nodeTargetIp: z.string().max(64),
  rolledBack: z.boolean().optional(),
  /**
   * After a successful WyTunnel apply, whether the bridge reports a healthy
   * pool stream; null when that is unknown, as it always is in direct mode.
   * Information only: it never changes `ok` or causes a rollback.
   */
  connected: z.boolean().nullable().optional(),
  steps: z.array(applyBridgeRouteTransportStepSchema),
});
export type ApplyBridgeRouteTransportResult = z.infer<typeof applyBridgeRouteTransportResultSchema>;

export const applyBridgeFrpsRequestSchema = z.object({
  enabled: z.boolean(),
});
export type ApplyBridgeFrpsRequest = z.infer<typeof applyBridgeFrpsRequestSchema>;

export const applyBridgeFrpsResultSchema = z.object({
  ok: z.boolean(),
  bridgeId: z.uuid(),
  frpsEnabled: z.boolean(),
  message: z.string().max(500),
});
export type ApplyBridgeFrpsResult = z.infer<typeof applyBridgeFrpsResultSchema>;

/** A route as the node's route editor shows it: plus its bridge's public settings. */
export const nodeBridgeRouteSchema = bridgeRouteSchema.extend({
  bridgeName: z.string(),
  bridgePublicIpv4: z.string(),
  bridgeControlTcpPort: portSchema,
  bridgeManagementStatus: bridgeManagementStatusSchema,
  bridgeLastObservedAt: z.iso.datetime().nullable(),
  // Computed by the API, one definition for every screen.
  registration: bridgeRouteRegistrationSchema,
  verification: bridgeRouteVerificationSchema,
  setupCommands: routeSetupCommandsSchema.optional(),
});

/**
 * `GET /api/admin/nodes/:id/vpn-bridge-routes`: the node's endpoint
 * assignment. `activeRoute` null means Direct.
 */
export const nodeBridgeRoutesSchema = z.object({
  nodeId: z.uuid(),
  vpnEndpointRevision: z.int().min(0),
  activeRoute: nodeBridgeRouteSchema.nullable(),
  drafts: z.array(nodeBridgeRouteSchema),
  retiring: z.array(nodeBridgeRouteSchema),
});

/**
 * `POST /api/admin/nodes/:id/vpn-bridge-routes`. `created` is false when the
 * pairing already held a route and that route was returned instead (HTTP 200
 * rather than 201).
 */
export const prepareBridgeRouteResultSchema = z.object({
  created: z.boolean(),
  route: nodeBridgeRouteSchema,
});

/** `DELETE /api/admin/vpn-bridge-routes/:id?confirmed=true`. */
export const releaseBridgeRouteResultSchema = z.object({
  id: z.uuid(),
  released: z.literal(true),
  nodeId: z.uuid(),
  bridgeId: z.uuid(),
  publicUdpPort: portSchema,
});

/** `DELETE /api/admin/vpn-bridges/:id`. */
export const deleteBridgeResultSchema = z.object({
  id: z.uuid(),
  deleted: z.literal(true),
});

/**
 * The endpoint assignment a node PATCH with `vpnBridgeRouteId` returns, under
 * `vpnEndpoint`. `changed` is false for a no-op (the requested route is
 * already active, or Direct was requested for a node already on Direct).
 */
export const nodeEndpointAssignmentSchema = z.object({
  changed: z.boolean(),
  vpnEndpointRevision: z.int().min(0),
  activeRoute: nodeBridgeRouteSchema.nullable(),
});

/**
 * Dry-run of the endpoint renderer over a node's stored AWG3-issued configs
 * (`GET /api/admin/nodes/:id/vpn-bridge-eligibility`). Counts, plus the ids
 * of the unsupported keys (admin-only, ids only): no artifact content. A bridge can be activated only while
 * `unsupported` is 0.
 */
export const bridgeEligibilitySchema = z.object({
  nodeId: z.uuid(),
  /** Usable stored configs examined (keys issued as AWG3 or AWG2). */
  total: z.int().min(0),
  /** AWG3-issued keys whose artifact is 3.1 and renders to a bridge endpoint. */
  awg31Eligible: z.int().min(0),
  /** AWG3-issued keys whose artifact is the 2.0 fallback; they stay Direct. */
  awg20Direct: z.int().min(0),
  /** Keys issued as AWG2; they always stay Direct. */
  awg2NativeDirect: z.int().min(0),
  /** AWG3-issued keys that are unrecognized, ambiguous or unreadable. */
  unsupported: z.int().min(0),
  /** Ids of the unsupported keys, so an admin can find them. No content. */
  unsupportedKeyIds: z.array(z.uuid()),
});
export type BridgeEligibility = z.infer<typeof bridgeEligibilitySchema>;

/**
 * Shared admin view of managed infrastructure
 * (`GET /api/admin/infrastructure`). The `kind` discriminator keeps VPN-node
 * consumers scoped to VPN nodes while bridges live in the same list.
 */
export const infrastructureVpnItemSchema = z.object({
  kind: z.literal("vpn"),
  id: z.uuid(),
  name: z.string(),
  enabled: z.boolean(),
  // Summary fields of the admin nodes list. Optional so a minimal row (and
  // the pre-1b shape) still parses; the Control API always sends them.
  publicName: z.string().nullable().optional(),
  protocol: z.enum(["awg2", "awg3"]).optional(),
  enabledProtocols: z.array(z.enum(["awg2", "awg3"])).nullable().optional(),
  maxPeers: z.int().min(0).optional(),
  peerCount: z.int().min(0).optional(),
  onlinePeerCount: z.int().nonnegative().optional(),
  onlineByProtocol: z.record(z.string(), z.int().nonnegative()).optional(),
  publicHost: z.string().nullable().optional(),
  publicIp: z.string().nullable().optional(),
  agentVersion: z.string().nullable().optional(),
  lastHealthAt: z.iso.datetime().nullable().optional(),
  lastError: z.string().nullable().optional(),
  // The active bridge route, or null when the node is reached directly.
  activeRoute: bridgeRouteSchema.nullable(),
  vpnEndpointRevision: z.int().min(0),
});

export const infrastructureBridgeItemSchema = bridgeSchema.extend({
  kind: z.literal("bridge"),
});

export const infrastructureItemSchema = z.discriminatedUnion("kind", [
  infrastructureVpnItemSchema,
  infrastructureBridgeItemSchema,
]);

export const BRIDGE_ERROR_CODES = [
  "BRIDGE_POOL_EXHAUSTED",
  "BRIDGE_PORT_TAKEN",
  "BRIDGE_WYPIE_PORT_TAKEN",
  "BRIDGE_PORT_OUT_OF_RANGE",
  "BRIDGE_ROUTE_ACTIVE",
  "BRIDGE_ROUTE_UNVERIFIED",
  "BRIDGE_OBSERVATION_STALE",
  "BRIDGE_REVISION_CONFLICT",
  "BRIDGE_ROUTE_PAIR_CONFLICT",
  "BRIDGE_HAS_ROUTES",
  "NODE_HAS_BRIDGE_ROUTES",
  "BRIDGE_IPV4_CONFLICT",
  "BRIDGE_UNSUPPORTED_CAPABILITY",
  "BRIDGE_PROBE_UNAVAILABLE",
  "BRIDGE_PROBE_CAPABILITY_MISSING",
  "BRIDGE_JOBS_DISABLED",
  "BRIDGE_CONFIG_UNSUPPORTED",
  // 404s: an unknown bridge id, or a route id that does not exist (or does not
  // belong to the node named in the path).
  "BRIDGE_NOT_FOUND",
  "BRIDGE_ROUTE_NOT_FOUND",
  // 409: route preparation for a node that does not serve AWG 3.1.
  "BRIDGE_NODE_NOT_AWG31",
  // 409: admin pinned a non-AWG3 key to a bridge route, or named a route on a
  // different node than the key.
  "BRIDGE_KEY_NOT_AWG3",
  "BRIDGE_ROUTE_WRONG_NODE",
  // Test-config preview: 403 for a key on another VPN node, 409 for a key
  // that is not an active AWG 3.1 key.
  "BRIDGE_TEST_KEY_WRONG_NODE",
  "BRIDGE_TEST_KEY_UNSUITABLE",
  // 409: a probe check of the route for an older registration marker is
  // still queued or running; ask again once it has settled.
  "BRIDGE_CHECK_PENDING",
  // Enrollment. 400: the management URL is not one of the deployment's
  // allowed management destinations. 409: the agent answers for another
  // bridge, or rejected the candidate credential. 502: the agent could not
  // be reached through the management endpoint.
  "BRIDGE_MANAGEMENT_URL_NOT_ALLOWED",
  "BRIDGE_IDENTITY_MISMATCH",
  "BRIDGE_AGENT_UNAUTHORIZED",
  "BRIDGE_AGENT_UNREACHABLE",
  // Agent update. 409: another operation is outstanding for the bridge, or
  // the bridge has no enrolled management endpoint. 400: the requested digest
  // is not one the panel offers.
  "BRIDGE_UPDATE_IN_PROGRESS",
  "BRIDGE_UPDATE_NOT_ENROLLED",
  "BRIDGE_UPDATE_NOT_OFFERED",
  "BRIDGE_TRANSPORT_UNSUPPORTED",
  "BRIDGE_TRANSPORT_FAILED",
  "NODE_TRANSPORT_UNSUPPORTED",
  "NODE_TRANSPORT_FAILED",
  "WYTUNNEL_VERSION_UNSUPPORTED",
  "WYPIE_VERSION_UNSUPPORTED",
  "BRIDGE_REVERSE_PORT_CONFLICT",
  "BRIDGE_PANEL_DOOR_PORT_CONFLICT",
] as const;
export const bridgeErrorCodeSchema = z.enum(BRIDGE_ERROR_CODES);

/**
 * Bridge-agent releases the panel offers (Task 6a). The image carries its
 * API version as this OCI label; a release whose label is outside
 * `BRIDGE_AGENT_SUPPORTED_API_VERSIONS` is never offered. A release without the
 * label falls back to `BRIDGE_AGENT_MIN_VERSION` on its semver tag.
 */
export const BRIDGE_AGENT_API_VERSION_LABEL = "io.amnezia.bridge-agent.api-version";
export const BRIDGE_AGENT_SUPPORTED_API_VERSIONS: readonly number[] = [1];
export const BRIDGE_AGENT_MIN_VERSION = "0.1.0";

const BRIDGE_AGENT_REPOSITORY_PATTERN = /^ghcr\.io\/[A-Za-z0-9._/-]+\/bridge-agent$/;

/**
 * `BRIDGE_AGENT_IMAGE_REPOSITORY` as the approved bridge-agent repository: unset
 * or empty means "none"; otherwise it must be `ghcr.io/<path>/bridge-agent` and
 * must not be the node-agent repository (`NODE_AGENT_UPDATE_REPO`), so a
 * node-agent digest can never be offered to a bridge host. A refused value
 * returns `error` (for a clear log) and offers nothing.
 */
export const parseBridgeAgentImageRepository = (
  raw: string | undefined,
  nodeAgentRepository?: string,
): { repository: string | undefined; error?: string } => {
  const value = raw?.trim();
  if (!value) return { repository: undefined };
  if (!BRIDGE_AGENT_REPOSITORY_PATTERN.test(value)) {
    return {
      repository: undefined,
      error: "BRIDGE_AGENT_IMAGE_REPOSITORY must look like ghcr.io/<owner>/<repo>/bridge-agent; no bridge-agent image will be offered",
    };
  }
  if (value === nodeAgentRepository?.trim()) {
    return {
      repository: undefined,
      error: "BRIDGE_AGENT_IMAGE_REPOSITORY must differ from NODE_AGENT_UPDATE_REPO; no bridge-agent image will be offered",
    };
  }
  return { repository: value };
};

/**
 * How old the latest bridge-agent observation may be and still count as
 * current (ruling R8). Overridable with `VPN_BRIDGE_OBSERVATION_STALE_MS`.
 */
export const BRIDGE_OBSERVATION_STALE_MS_DEFAULT = 300_000;

/** How long a successful route verification stays valid for activation. */
export const BRIDGE_VERIFICATION_VALIDITY_MS = 30 * 60 * 1_000;

/**
 * `VPN_BRIDGE_JOBS_ENABLED` (ruling R6): whether bridge-related jobs may be
 * queued. Only the exact string "true" enables them, the same convention as
 * `ACCESS_SYNC_ENABLED`, so an unset, empty or mistyped value keeps the safe
 * default (disabled) during migrations and mixed-version deployments.
 */
export const parseBridgeJobsEnabled = (raw: string | undefined): boolean =>
  raw?.trim() === "true";

/**
 * `VPN_BRIDGE_OBSERVATION_STALE_MS`: a positive integer of milliseconds, or
 * the default when unset or empty. Anything else is a configuration error.
 */
export const parseBridgeObservationStaleMs = (raw: string | undefined): number => {
  const value = raw?.trim();
  if (!value) return BRIDGE_OBSERVATION_STALE_MS_DEFAULT;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("VPN_BRIDGE_OBSERVATION_STALE_MS must be a positive integer");
  }
  return parsed;
};

// --- Candidate validation: test-config preview and verification ------------

/**
 * The frps registration marker the bridge-agent reports for a route (an
 * opaque string derived from the frps client ID and its last start time). A
 * verification is bound to the marker that was tested; a changed marker
 * means a different registration and needs fresh verification.
 */
export const bridgeRegistrationMarkerSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => ![...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f),
    "Must not contain control characters",
  );

/**
 * `GET /api/admin/vpn-bridge-routes/:id/test-config?keyId=…` answers with the
 * `.vpn` file as the body and the route's current observed registration
 * marker in this header, percent-encoded (`encodeURIComponent`). The header
 * is absent while no registration has been observed.
 */
export const BRIDGE_REGISTRATION_MARKER_HEADER = "x-bridge-registration-marker";

export const encodeRegistrationMarkerHeader = (marker: string): string =>
  encodeURIComponent(marker);

/** The marker from the header value, or null when absent or undecodable. */
export const decodeRegistrationMarkerHeader = (
  value: string | null | undefined,
): string | null => {
  if (value === null || value === undefined || value === "") return null;
  try {
    const decoded = decodeURIComponent(value);
    return bridgeRegistrationMarkerSchema.safeParse(decoded).success ? decoded : null;
  } catch {
    return null;
  }
};

export const bridgeTestConfigQuerySchema = z.object({ keyId: z.uuid() });

/**
 * `POST /api/admin/vpn-bridge-routes/:id/verify`.
 * - `probe`: queue an external probe check of the draft endpoint (needs
 *   `VPN_BRIDGE_JOBS_ENABLED` and a probe with the bridge-measurement
 *   capability).
 * - `operator`: the administrator attests a real AWG handshake and HTTP
 *   through the tunnel from a client network, for the registration marker
 *   they tested (from the test-config preview).
 */
export const verifyBridgeRouteRequestSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("probe") }).strict(),
  z
    .object({
      method: z.literal("operator"),
      registrationMarker: bridgeRegistrationMarkerSchema,
      confirmHandshakeAndHttp: z.literal(true),
    })
    .strict(),
]);
export type VerifyBridgeRouteRequest = z.infer<typeof verifyBridgeRouteRequestSchema>;

/**
 * 202 for `probe`. `status`:
 * - `queued`: a new check was queued (`queued` true);
 * - `pending`: a check of the route for the same marker was already queued,
 *   and that job is returned;
 * - `running`: a check of the route for the same marker already has its run
 *   on the probe (`runId`); `jobId` is the job that started it, null when
 *   that job row is gone.
 * A check for a different (older) marker answers 409 `BRIDGE_CHECK_PENDING`
 * instead. 200 for `operator`: the route with its recorded verification.
 */
export const verifyBridgeRouteResultSchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("probe"),
    routeId: z.uuid(),
    jobId: z.uuid().nullable(),
    queued: z.boolean(),
    status: z.enum(["queued", "pending", "running"]),
    runId: z.uuid().nullable(),
    registrationMarker: bridgeRegistrationMarkerSchema,
  }),
  z.object({
    method: z.literal("operator"),
    routeId: z.uuid(),
    route: nodeBridgeRouteSchema,
  }),
]);
export type VerifyBridgeRouteResult = z.infer<typeof verifyBridgeRouteResultSchema>;

/** Outbox job type of a queued probe candidate check. */
export const BRIDGE_ROUTE_CANDIDATE_CHECK_JOB_TYPE = "bridge_route_candidate_check";

/**
 * The job payload: IDs and the registration marker observed when the check
 * was queued, which the result is bound to. Never a config or a key id.
 */
export const bridgeRouteCandidateCheckPayloadSchema = z.object({
  routeId: z.uuid(),
  nodeId: z.uuid(),
  registrationMarker: bridgeRegistrationMarkerSchema,
  requestedAt: z.iso.datetime(),
});
export type BridgeRouteCandidateCheckPayload = z.infer<
  typeof bridgeRouteCandidateCheckPayloadSchema
>;

/**
 * The bounded codes a probe candidate check stores in `verificationError`.
 * Never the probe's free-form detail.
 */
export const BRIDGE_CANDIDATE_CHECK_ERRORS = [
  "BRIDGE_JOBS_DISABLED",
  "BRIDGE_UNSUPPORTED_CAPABILITY",
  "PROBE_UNAVAILABLE",
  "PROBE_BUSY",
  "PROBE_START_FAILED",
  "PROBE_RUN_LOST",
  "PROBE_RUN_TIMEOUT",
  // The run finished, but was settled too long after it started to count.
  "PROBE_RESULT_STALE",
  "PROBE_CONTROL_FAILED",
  "PROBE_TARGET_ERROR",
  // The route's observed registration changed after the check was queued:
  // the check was dropped before it took the probe.
  "MARKER_CHANGED",
  "SERVICE_KEY_UNAVAILABLE",
  "SERVICE_KEY_NOT_AWG31",
  "AWG_HANDSHAKE_FAILED",
  "HTTP_THROUGH_TUNNEL_FAILED",
] as const;
export type BridgeCandidateCheckError = (typeof BRIDGE_CANDIDATE_CHECK_ERRORS)[number];

/** The probe capability that makes bridged measurements meaningful. */
export const BRIDGE_MEASUREMENT_CAPABILITY = "bridge-measurement";
/** The probe capability that checks bridge hosts (HTTPS panelDns, ping, tcp/22). */
export const BRIDGE_HOST_CHECK_CAPABILITY = "bridge-host-check";
/** The probe capability that supports TSPU-stealth mode (no pre-AWG ping/tcp burst, pacing). */
export const STEALTH_PROBE_CAPABILITY = "stealth-probe";

/**
 * A stored capability record older than this does not count: the worker
 * refreshes it far more often (`PROBE_CAPABILITY_REFRESH_MS`), so an old one
 * means the probe has not been reachable and the answer is unknown.
 */
export const PROBE_CAPABILITY_MAX_AGE_MS = 30 * 60 * 1_000;
/** How often the worker re-reads the probe's capabilities. */
export const PROBE_CAPABILITY_REFRESH_MS = 10 * 60 * 1_000;

/**
 * What the panel knows about the probe's capabilities. `capabilities` is
 * null when unknown; an empty list is a probe that answered and has none (a
 * legacy probe whose capability endpoint is 404).
 */
export type ProbeCapabilityInput = {
  readonly capabilities: readonly string[] | null;
  /** When the list was read from the probe; null/absent means unknown. */
  readonly checkedAt?: Date | null;
};

/** True only for a fresh capability record that includes `capability`. */
export const probeHasCapability = (
  probe: ProbeCapabilityInput,
  capability: string,
  now: Date = new Date(),
): boolean => {
  if (probe.capabilities?.includes(capability) !== true) return false;
  const checkedAt = probe.checkedAt;
  if (!checkedAt) return false;
  const age = now.getTime() - checkedAt.getTime();
  return age <= PROBE_CAPABILITY_MAX_AGE_MS;
};

/**
 * Whether the configured probe can measure a bridged path (explicit
 * `expectedEgressIp: null`, handshake and HTTP reported apart from ping and
 * SSH). The single capability lookup for candidate checks and bridged
 * reachability: true only for a fresh record that contains
 * "bridge-measurement". Unknown, stale, legacy and empty are all false.
 */
export const probeSupportsBridgeMeasurement = (
  probe: ProbeCapabilityInput,
  now: Date = new Date(),
): boolean => probeHasCapability(probe, BRIDGE_MEASUREMENT_CAPABILITY, now);

/** Whether the configured probe can run standalone bridge host checks (`bridgeTargets`). */
export const probeSupportsBridgeHostCheck = (
  probe: ProbeCapabilityInput,
  now: Date = new Date(),
): boolean => probeHasCapability(probe, BRIDGE_HOST_CHECK_CAPABILITY, now);

/** Whether the configured probe supports TSPU-stealth runs (`stealth: true`). */
export const probeSupportsStealthProbe = (
  probe: ProbeCapabilityInput,
  now: Date = new Date(),
): boolean => probeHasCapability(probe, STEALTH_PROBE_CAPABILITY, now);

/** Whether the stored capability record is due for a refresh. */
export const probeCapabilitiesDue = (
  checkedAt: Date | null | undefined,
  now: Date,
): boolean => !checkedAt || now.getTime() - checkedAt.getTime() >= PROBE_CAPABILITY_REFRESH_MS;

/**
 * The capability input from the stored `reachability_probe.capabilities` and
 * `capabilities_checked_at` columns (jsonb list, null until the worker has
 * read the probe's capability endpoint). The one place both the Control API
 * and the worker read it. Anything but an array of strings reads as unknown.
 */
export const probeCapabilityInputOf = (
  stored: unknown,
  checkedAt: Date | null = null,
): ProbeCapabilityInput => ({
  capabilities:
    Array.isArray(stored) && stored.every((item) => typeof item === "string")
      ? stored
      : null,
  checkedAt,
});

export type CreateBridgeRequest = z.infer<typeof createBridgeRequestSchema>;
export type UpdateBridgeRequest = z.infer<typeof updateBridgeRequestSchema>;
export type BridgeManagementStatus = z.infer<typeof bridgeManagementStatusSchema>;
export type BridgeRouteState = z.infer<typeof bridgeRouteStateSchema>;
export type KeyBridgeMode = z.infer<typeof keyBridgeModeSchema>;
export type KeyBridgeInfo = z.infer<typeof keyBridgeInfoSchema>;
export type BridgeVerificationMethod = z.infer<typeof bridgeVerificationMethodSchema>;
export type BridgeVerificationResult = z.infer<typeof bridgeVerificationResultSchema>;
export type BridgeRoute = z.infer<typeof bridgeRouteSchema>;
export type BridgeRouteSummary = z.infer<typeof bridgeRouteSummarySchema>;
export type BridgeRouteRegistration = z.infer<typeof bridgeRouteRegistrationSchema>;
export type BridgeRouteVerification = z.infer<typeof bridgeRouteVerificationSchema>;
export type AdminOverviewBridge = z.infer<typeof adminOverviewBridgeSchema>;
export type AdminOverviewBridges = z.infer<typeof adminOverviewBridgesSchema>;
export type Bridge = z.infer<typeof bridgeSchema>;
export type PrepareBridgeRouteRequest = z.infer<typeof prepareBridgeRouteRequestSchema>;
export type InfrastructureItem = z.infer<typeof infrastructureItemSchema>;
export type BridgeErrorCode = z.infer<typeof bridgeErrorCodeSchema>;
export type NodeBridgeRoute = z.infer<typeof nodeBridgeRouteSchema>;
export type NodeBridgeRoutes = z.infer<typeof nodeBridgeRoutesSchema>;
export type PrepareBridgeRouteResult = z.infer<typeof prepareBridgeRouteResultSchema>;
export type ReleaseBridgeRouteResult = z.infer<typeof releaseBridgeRouteResultSchema>;
export type DeleteBridgeResult = z.infer<typeof deleteBridgeResultSchema>;
export type NodeEndpointAssignment = z.infer<typeof nodeEndpointAssignmentSchema>;
export type InfrastructureVpnItem = z.infer<typeof infrastructureVpnItemSchema>;
export type InfrastructureBridgeItem = z.infer<typeof infrastructureBridgeItemSchema>;
