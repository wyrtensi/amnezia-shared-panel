import i18next from "i18next";
import { AppFastifySchema } from "@/types/shared";
import { SwaggerContract } from "@/contracts/swagger";

export const requestServerTransportSchema = {
  tags: [SwaggerContract.Tags.SERVER],
  summary: "Запросить операцию управления транспортом моста (WyTunnel / frpc)",
  description:
    "Записывает валидированный запрос в спул NODE_AGENT_TRANSPORT_SPOOL для исполнения host-юнитом amnezia-node-transport.path.",
  body: {
    type: "object",
    required: ["action", "routeId"],
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: [
          "download_wytunnel",
          "stage_wytunnel",
          "stop_frpc",
          "start_frpc",
          "stop_wytunnel",
          "stop_all",
        ],
      },
      routeId: { type: "string", format: "uuid" },
      bridgeIp: { type: "string" },
      nodePrimaryIp: { type: "string" },
      remotePort: { type: "integer", minimum: 1, maximum: 65535 },
      transportPort: { type: "integer", minimum: 1, maximum: 65535 },
      udpPoolStart: { type: "integer", minimum: 1, maximum: 65535 },
      poolMode: { type: "boolean" },
      connectMode: { type: "string", enum: ["forward", "reverse", "auto"] },
      reverseTransportPort: { type: "integer", minimum: 1, maximum: 65535 },
      poolSize: { type: "integer", minimum: 0, maximum: 64 },
      poolRotateIntervalSec: { type: "integer", minimum: 0, maximum: 86400 },
      poolRotateDrainSec: { type: "integer", minimum: 1, maximum: 60 },
      autoPreferredDirection: { type: "string", enum: ["forward", "reverse"] },
      autoFailoverDelaySec: { type: "integer", minimum: 5, maximum: 300 },
      autoFailback: { type: "boolean" },
      autoFailbackProbeSec: { type: "integer", minimum: 30, maximum: 3600 },
      txTransport: { type: "string", enum: ["faketcp", "esp", "l2tpv3"] },
      rxTransport: { type: "string", enum: ["faketcp", "esp", "l2tpv3"] },
      fallbackTxTransports: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["faketcp", "esp", "l2tpv3"] },
      },
      fallbackRxTransports: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["faketcp", "esp", "l2tpv3"] },
      },
      fallbackDelaySec: { type: "integer", minimum: 3, maximum: 120 },
      fallbackFailback: { type: "boolean" },
      fallbackProbeSec: { type: "integer", minimum: 5, maximum: 3600 },
      cipher: { type: "string", enum: ["chacha20poly1305", "none"] },
      psk: { type: "string", minLength: 43, maxLength: 128 },
      keepaliveSec: { type: "integer", minimum: 0, maximum: 300 },
      handshakeMode: {
        type: "string",
        enum: ["none", "tls_client_hello", "http_ws_upgrade", "custom"],
      },
      handshakeSni: { type: "string", minLength: 1, maxLength: 253 },
      handshakePath: { type: "string", minLength: 1, maxLength: 128 },
      handshakePacketData: { type: "string", minLength: 2, maxLength: 808 },
      fec: {
        type: "object",
        nullable: true,
        required: ["k", "m"],
        additionalProperties: false,
        properties: {
          k: { type: "integer", minimum: 1, maximum: 64 },
          m: { type: "integer", minimum: 1, maximum: 16 },
        },
      },
      ebpfEnabled: { type: "boolean" },
      version: { type: "string", maxLength: 64 },
      repo: { type: "string", maxLength: 128 },
      removeWytunnel: { type: "boolean" },
    },
  },
  response: {
    202: {
      type: "object",
      required: ["id", "action", "message"],
      properties: {
        id: { type: "string", example: SwaggerContract.UUIDExample },
        action: { type: "string" },
        message: {
          type: "string",
          example: i18next.t("services.server.TRANSPORT_REQUESTED"),
        },
      },
    },
    400: SwaggerContract.ClientErrorResponseFactory(400),
    401: SwaggerContract.ClientErrorResponseFactory(401),
    403: SwaggerContract.ClientErrorResponseFactory(403),
    409: SwaggerContract.ClientErrorResponseFactory(409),
    501: SwaggerContract.ServerErrorResponseFactory(501),
  },
} as const satisfies AppFastifySchema;

export type RequestServerTransportType = typeof requestServerTransportSchema;
