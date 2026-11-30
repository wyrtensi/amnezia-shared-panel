import { di } from "@/config/DIContainer";
import { GetServerTransportType } from "@/schemas";
import { TransportService } from "@/services/server";
import { AppFastifyHandler } from "@/types/shared";

export const getServerTransportHandler: AppFastifyHandler<
  GetServerTransportType
> = async (_req, reply) => {
  const transportService = di.container.resolve<TransportService>(
    TransportService.key,
  );
  const status = await transportService.getStatus();

  reply.code(200).send({
    available: transportService.isAvailable(),
    ...status,
  });
};
