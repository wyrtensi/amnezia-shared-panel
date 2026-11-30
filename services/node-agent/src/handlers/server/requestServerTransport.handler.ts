import i18next from "i18next";
import { di } from "@/config/DIContainer";
import { RequestServerTransportType } from "@/schemas";
import { TransportService } from "@/services/server";
import { AppFastifyHandler } from "@/types/shared";

export const requestServerTransportHandler: AppFastifyHandler<
  RequestServerTransportType
> = async (req, reply) => {
  const transportService = di.container.resolve<TransportService>(
    TransportService.key,
  );
  const { id, action } = await transportService.requestTransport(req.body);

  reply.code(202).send({
    id,
    action,
    message: i18next.t("services.server.TRANSPORT_REQUESTED"),
  });
};
