import { AppFastifySchema } from "@/types/shared";
import { SwaggerContract } from "@/contracts/swagger";

export const getServerTransportSchema = {
  tags: [SwaggerContract.Tags.SERVER],
  summary: "Состояние транспортной операции на узле",
  description:
    "Возвращает доступность спула управления транспортом (WyTunnel/frpc) и статус последней операции.",
  response: {
    200: {
      type: "object",
      required: ["available", "id", "action", "state", "log", "updatedAt", "message"],
      properties: {
        available: { type: "boolean" },
        capabilities: { type: "array", items: { type: "string" } },
        id: { type: "string", nullable: true },
        action: {
          type: "string",
          nullable: true,
          enum: [
            "download_wytunnel",
            "stage_wytunnel",
            "download_wypie",
            "stage_wypie",
            "stop_frpc",
            "start_frpc",
            "stop_wytunnel",
            "stop_wypie",
            "stop_all",
            null,
          ],
        },
        state: {
          type: "string",
          enum: ["idle", "requested", "running", "succeeded", "failed"],
        },
        log: { type: "string" },
        updatedAt: { type: "string", nullable: true },
        message: { type: "string", nullable: true },
      },
    },
    401: SwaggerContract.ClientErrorResponseFactory(401),
    403: SwaggerContract.ClientErrorResponseFactory(403),
  },
} as const satisfies AppFastifySchema;

export type GetServerTransportType = typeof getServerTransportSchema;
