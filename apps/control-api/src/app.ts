import helmet from "@fastify/helmet";
import Fastify, {
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import {
  MIN_AWG3_CLIENT_VERSION,
  clientPlatformSchema,
  createKeyRequestSchema,
  createNodeRequestSchema,
  createServiceCheckRequestSchema,
  updateServiceCheckRequestSchema,
  createUserRequestSchema,
  quotaRequestSchema,
  configRefreshRequestSchema,
  configRefreshResultSchema,
  configRefreshStatusSchema,
  renameKeyRequestSchema,
  noticeKindSchema,
  updateCustomRoutesRequestSchema,
  updateNodeIpv6RejectStubRequestSchema,
  updateNodeRequestSchema,
  reachabilityRunQuerySchema,
  upsertReachabilityProbeRequestSchema,
  createBridgeRequestSchema,
  updateBridgeRequestSchema,
  updateBridgeRouteTransportRequestSchema,
  applyBridgeFrpsRequestSchema,
  applyBridgeRouteTransportRequestSchema,
  prepareBridgeRouteRequestSchema,
  BRIDGE_REGISTRATION_MARKER_HEADER,
  bridgeTestConfigQuerySchema,
  encodeRegistrationMarkerHeader,
  parseWypieReleaseRepo,
  parseWypieReleaseVersion,
  parseWytunnelReleaseRepo,
  parseWytunnelReleaseVersion,
  requestBridgeAgentUpdateSchema,
  verifyBridgeRouteRequestSchema,
  adminReassignKeyEndpointRequestSchema,
  createNodeEgressIpRequestSchema,
  notifyKeyUpdateRequestSchema,
  swapNodeEgressIpRequestSchema,
  updateNodeEgressIpRequestSchema,
  updateNodeEgressModeRequestSchema,
  verifyNodeEgressIpRequestSchema,
} from "@amnezia/contracts";
import { contentDispositionAttachment } from "./configFilename.js";
import {
  ApiError,
  type Actor,
  type ControlApiService,
  type IdentityClaim,
} from "./service.js";
import {
  createUpdateController,
  parseAcknowledgementDeadlineSeconds,
  type UpdateController,
} from "./updateController.js";
import {
  createClientReleaseResolver,
  type ClientReleaseResolver,
} from "./clientReleases.js";
import {
  createWypieReleaseResolver,
  type WypieReleaseResolver,
} from "./wypieReleases.js";
import {
  isValidWypieArch,
  isValidWypieTag,
  type WypieArtifactService,
} from "./wypieArtifacts.js";
import {
  createWytunnelReleaseResolver,
  type WytunnelReleaseResolver,
} from "./wytunnelReleases.js";

type Environment = "development" | "test" | "production";

const reachabilityHistoryQuerySchema = z.object({
  nodeId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type IdentityAdapter = (
  request: FastifyRequest,
) => Promise<IdentityClaim | null>;

export type BuildAppOptions = {
  service: ControlApiService;
  environment: Environment;
  identityAdapter?: IdentityAdapter;
  logger?: boolean;
  /**
   * A ready-made pino-shaped logger, Fastify's own `loggerInstance` option.
   * Only tests pass it: it is how the error handler's level choice is asserted
   * against the real wiring rather than against a second copy of the rule.
   */
  loggerInstance?: FastifyServerOptions["loggerInstance"];
  /**
   * Enable the `x-dev-user-email` header identity path (trusts any caller),
   * as a fallback tried when `identityAdapter` finds no claim. Defaults to
   * `false` — a caller that builds the app without going through `main.ts`
   * (which additionally requires `ALLOW_DEV_IDENTITY=true`) must opt in
   * explicitly, so an accidental NODE_ENV=development in an exposed context
   * cannot become an auth bypass.
   */
  allowDevIdentity?: boolean;
  /**
   * Backs the in-panel "Update" button. When omitted, one is built from
   * `UPDATE_SPOOL_DIR` (the feature reports itself disabled if that is unset).
   */
  updateController?: UpdateController;
  /**
   * Resolves the newest AmneziaVPN client release for the in-panel install
   * guide. Injectable for tests; the default talks to GitHub, caches the
   * answer and falls back to version-free links when GitHub is unreachable.
   */
  clientReleaseResolver?: ClientReleaseResolver;
  /**
   * Resolves the newest WyTunnel binary release for admin bridge/node setup
   * commands and update badges. Injectable for tests.
   */
  wytunnelReleaseResolver?: WytunnelReleaseResolver;
  wypieReleaseResolver?: WypieReleaseResolver;
  wypieArtifacts?: WypieArtifactService;
};

const idParamsSchema = z.object({ id: z.uuid() });
const ruleDiffParamsSchema = z.object({ id: z.uuid(), otherId: z.uuid() });
const configQuerySchema = z.object({
  format: z
    .enum(["vpn", "conf", "qr", "qr-svg", "qr-frames", "qr-conf"])
    .default("vpn"),
  adminConfirmed: z
    .union([
      z.boolean(),
      z.enum(["true", "false"]).transform((value) => value === "true"),
    ])
    .default(false),
  clipboard: z.enum(["true", "false"]).optional(),
}).refine((query) => query.clipboard !== "true" || query.format === "vpn", {
  path: ["clipboard"],
  message: "Clipboard export requires format=vpn",
});

const getDevelopmentIdentity = (request: FastifyRequest): IdentityClaim | null => {
  const rawEmail = request.headers["x-dev-user-email"];
  const email = (Array.isArray(rawEmail) ? rawEmail[0] : rawEmail)
    ?.trim()
    .toLowerCase();
  if (!email) return null;
  return { provider: "dev", subject: email, email };
};

/**
 * The repository a build with no `APP_REPO_URL` stamp came from.
 *
 * Every path that builds an image stamps the real one — the release workflow
 * from `github.server_url/github.repository`, `scripts/deploy.sh` from the
 * checkout's own `origin` remote — so this is only reached by a build made
 * outside both (a bare `docker build`, or `pnpm dev`). It is the upstream
 * project, the one such a build's code almost certainly is. A fork that wants
 * its own link either builds through one of those two paths or sets
 * `APP_REPO_URL` in its environment; nothing else in the panel hard-codes an
 * owner or a repository name.
 */
const DEFAULT_REPOSITORY_URL = "https://github.com/wyrtensi/amnezia-shared-panel";

const versionInfo = () => ({
  // Injected at image build time (see scripts/deploy.sh); "dev" locally.
  version: process.env.APP_VERSION ?? "dev",
  commit: process.env.GIT_SHA ?? null,
  builtAt: process.env.BUILD_TIME ?? null,
  // Where this build's code lives, so the admin UI can turn the version into a
  // link to that exact release or commit instead of guessing an owner/repo.
  repositoryUrl: process.env.APP_REPO_URL?.trim() || DEFAULT_REPOSITORY_URL,
});

export const buildApp = async ({
  service,
  // No longer read here: dev identity is gated purely by `allowDevIdentity`
  // now (see its doc comment above), and nothing else in this function
  // branches on the environment. Still required on `BuildAppOptions` because
  // every caller already carries it and it documents where the app runs.
  identityAdapter,
  logger = false,
  loggerInstance,
  allowDevIdentity,
  updateController,
  clientReleaseResolver,
  wytunnelReleaseResolver,
  wypieReleaseResolver,
  wypieArtifacts,
}: BuildAppOptions) => {
  // `loggerInstance` and `logger` are mutually exclusive in Fastify 5, so an
  // injected logger replaces the flag rather than sitting beside it.
  const app = loggerInstance
    ? Fastify({ loggerInstance, trustProxy: true })
    : Fastify({ logger, trustProxy: true });
  const actors = new WeakMap<FastifyRequest, Actor>();
  const devIdentityEnabled = allowDevIdentity ?? false;
  const updates =
    updateController ??
    createUpdateController({
      spoolDir: process.env.UPDATE_SPOOL_DIR,
      acknowledgementDeadlineSeconds: parseAcknowledgementDeadlineSeconds(
        process.env.UPDATE_ACK_DEADLINE_SECONDS,
      ),
      version: versionInfo(),
    });
  const clientReleases = clientReleaseResolver ?? createClientReleaseResolver();
  const wytunnelReleases =
    wytunnelReleaseResolver ??
    createWytunnelReleaseResolver({
      repository: parseWytunnelReleaseRepo(process.env.WYTUNNEL_RELEASE_REPO),
      pinnedVersion: parseWytunnelReleaseVersion(process.env.WYTUNNEL_RELEASE_VERSION),
      githubToken: process.env.GITHUB_TOKEN,
    });
  const wypieReleases =
    wypieReleaseResolver ??
    createWypieReleaseResolver({
      repository: parseWypieReleaseRepo(process.env.WYPIE_RELEASE_REPO),
      pinnedVersion: parseWypieReleaseVersion(process.env.WYPIE_RELEASE_VERSION),
      githubToken: process.env.WYPIE_GITHUB_TOKEN?.trim() || process.env.GITHUB_TOKEN,
      artifactDir: process.env.WYPIE_ARTIFACT_DIR?.trim() || undefined,
    });

  await app.register(helmet, { contentSecurityPolicy: false });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      // A 4xx ApiError is the API working, not failing: a refused token, an
      // address that is not on the allowlist, a quota that is full. On a login
      // door open to the internet those arrive as a steady trickle, and at
      // `error` level they bury the failures that are actually the panel's own
      // — which is the whole reason anyone greps for level 50. 5xx keeps
      // `error`, because that shape is thrown for a fault rather than for a
      // decision.
      if (error.statusCode >= 500) request.log.error(error);
      else request.log.warn(error);
      return reply.code(error.statusCode).send({
        error: error.code,
        message: error.message,
      });
    }
    if (error instanceof z.ZodError) {
      // A malformed body is the caller's mistake and the reply names the
      // field, so it is the same kind of event as a 4xx above.
      request.log.warn(error);
      return reply.code(400).send({
        error: "VALIDATION_ERROR",
        issues: error.issues,
      });
    }
    // Anything that reached here unclassified is the panel's own bug.
    request.log.error(error);
    return reply.code(500).send({ error: "INTERNAL_ERROR" });
  });

  app.addHook("onRequest", async (request) => {
    if (request.url === "/healthz") return;
    // Short-lived tag-scoped HMAC bearer tokens authenticate private WyPie
    // artifact downloads directly in the route handler without admin sessions.
    if (
      request.method === "GET" &&
      request.url.startsWith("/api/wypie/artifacts/")
    ) {
      return;
    }
    // The dev header is a fallback, not a replacement: a request that carries
    // no dev header still reaches the real adapters, so Cloudflare Access and
    // panel-session logins stay exercisable in a dev build.
    const claim =
      (devIdentityEnabled ? getDevelopmentIdentity(request) : null) ??
      (await identityAdapter?.(request));
    if (!claim) {
      throw new ApiError(401, "Authentication required", "UNAUTHENTICATED");
    }
    const actor = await service.resolveIdentity(claim);
    if (actor.status !== "active") {
      throw new ApiError(403, "User is disabled", "USER_DISABLED");
    }
    actors.set(request, actor);
  });

  const actorFor = (request: FastifyRequest): Actor => {
    const actor = actors.get(request);
    if (!actor) {
      throw new ApiError(401, "Authentication required", "UNAUTHENTICATED");
    }
    return actor;
  };

  const adminFor = (request: FastifyRequest): Actor => {
    const actor = actorFor(request);
    if (actor.role !== "admin") {
      throw new ApiError(403, "Administrator role required", "FORBIDDEN");
    }
    return actor;
  };

  app.get("/healthz", () => ({ ok: true }));
  app.get("/api/wypie/artifacts/:tag/:arch", async (request, reply) => {
    if (!wypieArtifacts || !wypieArtifacts.isAvailable()) {
      throw new ApiError(404, "WyPie artifact delivery is not configured", "NOT_FOUND");
    }
    const params = request.params as { tag?: string; arch?: string };
    const tag = params.tag ?? "";
    const arch = params.arch ?? "";
    if (!isValidWypieTag(tag) || !isValidWypieArch(arch)) {
      throw new ApiError(400, "Invalid WyPie artifact tag or architecture", "VALIDATION_ERROR");
    }
    const authHeader = request.headers.authorization;
    const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    const match = typeof headerValue === "string" ? /^Bearer\s+(\S+)$/i.exec(headerValue.trim()) : null;
    if (!match || !wypieArtifacts.verifyToken(match[1]!, tag)) {
      throw new ApiError(401, "Invalid or expired WyPie artifact token", "UNAUTHENTICATED");
    }
    let artifact;
    try {
      artifact = await wypieArtifacts.loadArtifact(tag, arch);
    } catch (error) {
      request.log.error(error, "Failed to load WyPie artifact");
      throw new ApiError(502, "Failed to load WyPie artifact", "WYPIE_ARTIFACT_ERROR");
    }
    if (!artifact) {
      throw new ApiError(404, "WyPie artifact not found", "NOT_FOUND");
    }
    reply.header("cache-control", "private, no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-content-sha256", artifact.sha256);
    reply.header("content-disposition", contentDispositionAttachment(artifact.filename));
    reply.type("application/gzip");
    return reply.send(artifact.bytes);
  });
  app.get("/api/me", async (request) => service.getMe(actorFor(request)));
  app.get("/api/nodes", async (request) => service.listNodes(actorFor(request)));
  app.get("/api/traffic", async (request) => {
    const days = Number((request.query as { days?: string }).days) || 30;
    return service.trafficSeries(actorFor(request), { scope: "self", days });
  });
  app.get("/api/traffic/by-node", async (request) =>
    service.nodeTrafficPeriods(actorFor(request), { scope: "self" }),
  );
  app.get("/api/keys", async (request) => service.listKeys(actorFor(request)));
  app.post("/api/keys", async (request, reply) => {
    const result = await service.requestKey(
      actorFor(request),
      createKeyRequestSchema.parse(request.body),
    );
    return reply.code(202).send(result);
  });
  app.get("/api/keys/:id/config", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const query = configQuerySchema.parse(request.query);
    const result = await service.getKeyConfig(
      actorFor(request),
      id,
      query.format,
      query.adminConfirmed,
      ...(query.clipboard === "true" ? [true] as const : [] as const),
    );
    reply.header("cache-control", "private, no-store");
    reply.header("pragma", "no-cache");
    reply.header("x-content-type-options", "nosniff");
    reply.type(result.contentType);
    if (result.qrParams) {
      // How the symbol was actually drawn. `amnezia-panel key-config` prints
      // these so a "the QR does not scan" report carries the numbers that
      // decide it -- the level and the module count set how many camera pixels
      // land on each module -- instead of an operator inferring them.
      reply.header("x-qr-ecc", result.qrParams.errorCorrectionLevel);
      reply.header("x-qr-modules", String(result.qrParams.modules));
      reply.header("x-qr-scale", String(result.qrParams.scale));
    }
    if (result.filename) {
      // The connection name is the file name now, and connection names are
      // written in the operator's own language. A bare `filename=` is a
      // byte string, so a Cyrillic name folds away to nothing there and every
      // user gets the same `amnezia-key` download; `contentDispositionAttachment`
      // sends the RFC 6266 pair instead, ASCII fallback plus `filename*`.
      reply.header(
        "content-disposition",
        contentDispositionAttachment(result.filename),
      );
    }
    return reply.send(result.body);
  });
  app.delete("/api/keys/:id", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    await service.revokeOwnKey(actorFor(request), id);
    return reply.code(204).send();
  });
  app.post("/api/keys/:id/rotate", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    await service.rotateOwnKey(actorFor(request), id);
    return reply.code(202).send({ id, state: "provisioning" });
  });
  app.get("/api/keys/:id/config-refresh", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const result = await service.getConfigRefresh(actorFor(request), id);
    reply.header("cache-control", "private, no-store");
    return reply.send(configRefreshStatusSchema.parse(result));
  });
  app.post("/api/keys/:id/config-refresh", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = configRefreshRequestSchema.parse(request.body);
    const result = await service.refreshOwnConfig(
      actorFor(request),
      id,
      body.refreshToken,
    );
    reply.header("cache-control", "private, no-store");
    return reply.send(configRefreshResultSchema.parse(result));
  });
  app.post("/api/keys/:id/rename", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = renameKeyRequestSchema.parse(request.body);
    const result = await service.renameOwnKey(
      actorFor(request),
      id,
      body.deviceLabel,
    );
    // 202 only when a rotate was actually queued -- a plain label update (the
    // label was not part of the displayed name) is a completed 200, not a job
    // in flight.
    return reply.code(result.reissued ? 202 : 200).send(result);
  });
  /**
   * "I read the notice." One POST per showing, from the dialog's own confirm.
   *
   * The kind is a path segment rather than a body so the browser can send it
   * with `keepalive` from a handler that is about to navigate away — which is
   * exactly what the config-file download does.
   */
  app.post("/api/me/notices/:kind", async (request) => {
    const { kind } = z
      .object({ kind: noticeKindSchema })
      .parse(request.params);
    return { notices: await service.ackNotice(actorFor(request), kind) };
  });
  app.put("/api/me/custom-routes", async (request) => {
    const routes = await service.updateMyCustomRoutes(
      actorFor(request),
      updateCustomRoutesRequestSchema.parse(request.body),
    );
    return { customRoutes: routes };
  });
  app.get("/api/route-profiles", async (request) =>
    service.listRouteProfiles(actorFor(request)),
  );
  app.get("/api/client-releases", async (request, reply) => {
    // Any signed-in user; the guide is for users, not administrators.
    actorFor(request);
    const release = await clientReleases.get();
    // The resolver already caches hard server-side; this only spares a re-open
    // of the dialog a round trip. Private — the route is behind the identity
    // check, and apps/web forwards cache-control to the browser.
    reply.header("cache-control", "private, max-age=1800");
    return release;
  });
  /**
   * A QR of one platform's download link, for a user reading the guide on a
   * computer who needs the app on a phone.
   *
   * The URL is never taken from the request: the platform and the variant are
   * looked up in the release the panel itself resolved, so this cannot be
   * pointed at an arbitrary target. `?variant=alternate` is the platform's
   * second link -- Android's APK, or the AmneziaVPN listing on iOS.
   * `?variant=secondAlternate` is iOS's third link, the AmneziaWG listing.
   * Rendered here rather than in apps/web because the panel already produces
   * QR codes server-side and the web app ships no QR library.
   */
  app.get<{ Params: { platform: string }; Querystring: { variant?: string } }>(
    "/api/client-releases/qr/:platform",
    async (request, reply) => {
      actorFor(request);
      const platform = clientPlatformSchema.safeParse(request.params.platform);
      if (!platform.success) {
        return reply.code(404).send({ error: "UNKNOWN_PLATFORM" });
      }
      // Which of the platform's links, never the link itself: the URL is read
      // from the release this panel resolved, so a request can ask for one of
      // a few known destinations and cannot make the panel encode arbitrary
      // content into an image it serves.
      const variant =
        request.query.variant === "secondAlternate"
          ? "secondAlternate"
          : request.query.variant === "alternate"
            ? "alternate"
            : "primary";
      const release = await clientReleases.get();
      const download = release.downloads.find(
        (entry) => entry.platform === platform.data,
      );
      const asset = download?.[variant];
      if (!asset) {
        return reply.code(404).send({ error: "UNKNOWN_PLATFORM" });
      }
      const png = await QRCode.toBuffer(asset.url, {
        type: "png",
        errorCorrectionLevel: "M",
        margin: 2,
        width: 512,
      });
      reply.header("cache-control", "private, max-age=1800");
      return reply.type("image/png").send(png);
    },
  );
  app.get("/api/quota-requests", async (request) =>
    service.listQuotaRequests(actorFor(request)),
  );
  app.post("/api/quota-requests", async (request, reply) => {
    const result = await service.createQuotaRequest(
      actorFor(request),
      quotaRequestSchema.parse(request.body),
    );
    return reply.code(201).send(result);
  });

  app.get("/api/admin/version", (request) => {
    adminFor(request);
    // The AWG 3.1 client floor rides along with the build info so the CLI can
    // report it without copying the constant: it is a protocol fact that lives
    // once, in @amnezia/contracts, beside the wizard hint and the install guide
    // that interpolate the same value.
    return { ...versionInfo(), minAwg3ClientVersion: MIN_AWG3_CLIENT_VERSION };
  });
  app.get("/api/admin/update", async (request) => {
    adminFor(request);
    return updates.status();
  });
  app.post("/api/admin/update", async (request, reply) => {
    const admin = adminFor(request);
    const result = await updates.request(admin.email);
    return reply.code(202).send(result);
  });
  app.post("/api/admin/client-releases/refresh", async (request) => {
    // A write against shared state — it discards the cached snapshot for every
    // user and may cause an outbound request — so admin only, unlike the read.
    adminFor(request);
    return clientReleases.refresh();
  });
  app.get("/api/admin/wytunnel/release", async (request) => {
    adminFor(request);
    return wytunnelReleases.get();
  });
  app.post("/api/admin/wytunnel/release/refresh", async (request) => {
    adminFor(request);
    return wytunnelReleases.refresh();
  });
  app.get("/api/admin/wypie/release", async (request) => {
    adminFor(request);
    return wypieReleases.get();
  });
  app.post("/api/admin/wypie/release/refresh", async (request) => {
    adminFor(request);
    return wypieReleases.refresh();
  });
  app.get("/api/admin/overview", async (request) =>
    service.getAdminOverview(adminFor(request)),
  );
  app.get("/api/admin/traffic", async (request) => {
    const days = Number((request.query as { days?: string }).days) || 30;
    return service.trafficSeries(adminFor(request), { scope: "all", days });
  });
  app.post("/api/admin/users", async (request, reply) => {
    const result = await service.createUser(
      adminFor(request),
      createUserRequestSchema.parse(request.body),
    );
    return reply.code(201).send(result);
  });
  app.post("/api/admin/service-checks", async (request, reply) => {
    const result = await service.createServiceCheck(
      adminFor(request),
      createServiceCheckRequestSchema.parse(request.body),
    );
    return reply.code(201).send(result);
  });
  app.patch("/api/admin/service-checks/:id", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.updateServiceCheck(
      adminFor(request),
      id,
      updateServiceCheckRequestSchema.parse(request.body),
    );
  });
  app.delete("/api/admin/service-checks/:id", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.deleteServiceCheck(adminFor(request), id);
  });
  // A static segment beats `:resource/:id/:action` in Fastify's router, so this
  // can never be parsed as a generic admin action on some resource called
  // "service-checks".
  // Static segments again, so neither can be read as an id.
  app.delete("/api/admin/service-checks/results", async (request) =>
    service.resetServiceCheckResults(adminFor(request), null),
  );
  app.delete("/api/admin/service-checks/:id/results", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.resetServiceCheckResults(adminFor(request), id);
  });
  app.post("/api/admin/service-checks/:id/run", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.runServiceCheckNow(adminFor(request), id);
  });
  // The external reachability probe. Static paths, so none of them can be
  // read as a generic admin listing or as `:resource/:id/:action`.
  app.get("/api/admin/reachability", async (request) =>
    service.getReachability(adminFor(request)),
  );
  app.put("/api/admin/reachability/probe", async (request) => {
    const admin = adminFor(request);
    return service.upsertReachabilityProbe(
      admin,
      upsertReachabilityProbeRequestSchema.parse(request.body),
    );
  });
  app.delete("/api/admin/reachability/probe", async (request, reply) => {
    await service.deleteReachabilityProbe(adminFor(request));
    return reply.code(204).send();
  });
  app.post("/api/admin/reachability/run", async (request) => {
    const admin = adminFor(request);
    const { requireNew } = reachabilityRunQuerySchema.parse(request.query ?? {});
    return service.runReachabilityNow(admin, requireNew === "true");
  });
  app.get("/api/admin/reachability/history", async (request) => {
    const admin = adminFor(request);
    const query = reachabilityHistoryQuerySchema.parse(request.query ?? {});
    return service.listReachabilityHistory(admin, query);
  });
  app.post("/api/admin/nodes", async (request, reply) => {
    const result = await service.createNode(
      adminFor(request),
      createNodeRequestSchema.parse(request.body),
    );
    return reply.code(201).send(result);
  });
  app.patch("/api/admin/nodes/:id", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.updateNode(
      adminFor(request),
      id,
      updateNodeRequestSchema.parse(request.body),
    );
  });
  app.put("/api/admin/nodes/:id/ipv6-reject-stub", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.setNodeIpv6RejectStub(
      adminFor(request),
      id,
      updateNodeIpv6RejectStubRequestSchema.parse(request.body),
    );
  });
  const egressIpParamsSchema = z.object({ id: z.uuid(), ipId: z.uuid() });
  app.get("/api/admin/nodes/:id/egress-ips", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.listNodeEgressIps(adminFor(request), id);
  });
  app.post("/api/admin/nodes/:id/egress-ips", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const created = await service.createNodeEgressIp(
      adminFor(request),
      id,
      createNodeEgressIpRequestSchema.parse(request.body),
    );
    return reply.code(201).send(created);
  });
  app.patch("/api/admin/nodes/:id/egress-ips/:ipId", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.updateNodeEgressIp(
      adminFor(request),
      id,
      ipId,
      updateNodeEgressIpRequestSchema.parse(request.body),
    );
  });
  app.delete("/api/admin/nodes/:id/egress-ips/:ipId", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.deleteNodeEgressIp(adminFor(request), id, ipId);
  });
  app.post("/api/admin/nodes/:id/egress-ips/:ipId/swap", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.swapNodeEgressIp(
      adminFor(request),
      id,
      ipId,
      swapNodeEgressIpRequestSchema.parse(request.body),
    );
  });
  app.post("/api/admin/nodes/:id/egress-ips/:ipId/verify", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.verifyNodeEgressIp(
      adminFor(request),
      id,
      ipId,
      verifyNodeEgressIpRequestSchema.parse(request.body ?? {}),
    );
  });
  app.put("/api/admin/nodes/:id/egress-mode", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.setNodeEgressMode(
      adminFor(request),
      id,
      updateNodeEgressModeRequestSchema.parse(request.body),
    );
  });
  app.post("/api/admin/nodes/:id/egress-mode/adopt", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.adoptNodeEgressMode(adminFor(request), id);
  });
  const endpointParamsSchema = z.object({ id: z.uuid(), endpointId: z.uuid() });
  app.post("/api/admin/nodes/:id/notify-key-update", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.notifyNodeKeyUpdate(
      adminFor(request),
      id,
      notifyKeyUpdateRequestSchema.parse(request.body ?? {}),
    );
  });
  app.delete("/api/admin/nodes/:id/notify-key-update", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.clearNodeKeyUpdate(adminFor(request), id);
  });
  app.post("/api/admin/nodes/:id/egress-ips/:ipId/notify-key-update", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.notifyNodeEgressIpKeyUpdate(
      adminFor(request),
      id,
      ipId,
      notifyKeyUpdateRequestSchema.parse(request.body ?? {}),
    );
  });
  app.delete("/api/admin/nodes/:id/egress-ips/:ipId/notify-key-update", async (request) => {
    const { id, ipId } = egressIpParamsSchema.parse(request.params);
    return service.clearNodeEgressIpKeyUpdate(adminFor(request), id, ipId);
  });
  app.post("/api/admin/nodes/:id/public-endpoints/:endpointId/notify-key-update", async (request) => {
    const { id, endpointId } = endpointParamsSchema.parse(request.params);
    return service.notifyNodeEndpointKeyUpdate(
      adminFor(request),
      id,
      endpointId,
      notifyKeyUpdateRequestSchema.parse(request.body ?? {}),
    );
  });
  app.delete("/api/admin/nodes/:id/public-endpoints/:endpointId/notify-key-update", async (request) => {
    const { id, endpointId } = endpointParamsSchema.parse(request.params);
    return service.clearNodeEndpointKeyUpdate(adminFor(request), id, endpointId);
  });
  app.patch("/api/admin/keys/:id/endpoint", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.reassignKeyEndpoint(
      adminFor(request),
      id,
      adminReassignKeyEndpointRequestSchema.parse(request.body),
    );
  });
  app.delete("/api/admin/nodes/:id", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    // Carried in the query, not a body: a DELETE with a JSON body is what makes
    // Fastify reject bodyless requests that still declare a content-type.
    const { deleteKeys } = z
      .object({ deleteKeys: z.enum(["true", "false"]).optional() })
      .parse(request.query ?? {});
    return service.deleteNode(adminFor(request), id, {
      deleteKeys: deleteKeys === "true",
    });
  });
  // Bridge registry (optional AWG 3.1 node bridges). All admin-only. The
  // node's active route changes through PATCH /api/admin/nodes/:id with
  // `vpnBridgeRouteId` and `expectedVpnEndpointRevision`.
  app.get("/api/admin/infrastructure", async (request) =>
    service.listInfrastructure(adminFor(request)),
  );
  // Static last segments, so neither reaches `:resource/:id/:action`.
  app.get("/api/admin/keys/:id/client-parameters", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    reply.header("cache-control", "private, no-store");
    return service.getKeyClientParameters(admin, id);
  });
  app.get("/api/admin/nodes/:id/client-parameters", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const { endpointId } = z.object({ endpointId: z.uuid().optional() }).parse(request.query ?? {});
    reply.header("cache-control", "private, no-store");
    return service.getNodeClientParameters(admin, id, endpointId ?? null);
  });
  app.get("/api/admin/vpn-bridges", async (request) =>
    service.listBridges(adminFor(request)),
  );
  app.get("/api/admin/vpn-bridges/:id/rotation-evidence", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.getBridgeRotationEvidence(admin, id);
  });
  app.post("/api/admin/vpn-bridges", async (request, reply) => {
    const admin = adminFor(request);
    const result = await service.createBridge(
      admin,
      createBridgeRequestSchema.parse(request.body),
    );
    return reply.code(201).send(result);
  });
  app.patch("/api/admin/vpn-bridges/:id", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.updateBridge(admin, id, updateBridgeRequestSchema.parse(request.body));
  });
  app.post("/api/admin/vpn-bridges/:id/frps/apply", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const body = applyBridgeFrpsRequestSchema.parse(request.body);
    return service.applyBridgeFrps(admin, id, body.enabled);
  });
  // Bridge-agent update. Static last segment, so neither route reaches the
  // generic `:resource/:id/:action` handler below.
  app.get("/api/admin/vpn-bridges/rollback-preflight", async (request) =>
    service.getBridgeRollbackPreflight(adminFor(request)),
  );
  app.get("/api/admin/vpn-bridges/:id/agent-update", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.getBridgeAgentUpdate(admin, id);
  });
  app.post("/api/admin/vpn-bridges/:id/agent-update", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const result = await service.requestBridgeAgentUpdate(
      admin,
      id,
      requestBridgeAgentUpdateSchema.parse(request.body),
    );
    // 202: queued for delivery; 200: the outstanding operation, returned again.
    return reply.code(result.created ? 202 : 200).send(result);
  });
  app.delete("/api/admin/vpn-bridges/:id", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.deleteBridge(admin, id);
  });
  app.get("/api/admin/nodes/:id/vpn-bridge-routes", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.getNodeBridgeRoutes(admin, id);
  });
  app.get("/api/admin/nodes/:id/vpn-bridge-eligibility", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.getBridgeEligibility(admin, id);
  });
  // A static last segment, so this never reaches the generic
  // `:resource/:id/:action` handler below.
  app.post("/api/admin/nodes/:id/vpn-bridge-routes", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const result = await service.prepareBridgeRoute(
      admin,
      id,
      prepareBridgeRouteRequestSchema.parse(request.body),
    );
    // 201 for a new reservation, 200 when the pairing's held route came back.
    return reply.code(result.created ? 201 : 200).send(result);
  });
  app.delete("/api/admin/vpn-bridge-routes/:id", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    // In the query for the same reason as the node delete's `deleteKeys`.
    const { confirmed } = z
      .object({ confirmed: z.enum(["true", "false"]).optional() })
      .parse(request.query ?? {});
    if (confirmed !== "true") {
      throw new ApiError(
        400,
        "Releasing a route frees its public port; repeat with confirmed=true",
        "CONFIRMATION_REQUIRED",
      );
    }
    return service.releaseBridgeRoute(admin, id);
  });
  app.patch("/api/admin/vpn-bridge-routes/:id/transport", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.updateBridgeRouteTransport(
      admin,
      id,
      updateBridgeRouteTransportRequestSchema.parse(request.body),
    );
  });
  app.post("/api/admin/vpn-bridge-routes/:id/transport/apply", async (request) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    return service.applyBridgeRouteTransport(
      admin,
      id,
      applyBridgeRouteTransportRequestSchema.parse(request.body ?? {}),
    );
  });
  // Candidate validation. Static last segments, so neither reaches the
  // generic `:resource/:id/:action` handler below.
  app.get("/api/admin/vpn-bridge-routes/:id/test-config", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const { keyId } = bridgeTestConfigQuerySchema.parse(request.query ?? {});
    const result = await service.getBridgeRouteTestConfig(admin, id, keyId);
    // A config grants VPN access: never cached, by anyone.
    reply.header("cache-control", "no-store, private");
    reply.header("pragma", "no-cache");
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-disposition", contentDispositionAttachment(result.filename));
    // Absent while no frps registration has been observed for the route.
    if (result.registrationMarker !== null) {
      reply.header(
        BRIDGE_REGISTRATION_MARKER_HEADER,
        encodeRegistrationMarkerHeader(result.registrationMarker),
      );
    }
    reply.type(result.contentType);
    return reply.send(result.body);
  });
  app.post("/api/admin/vpn-bridge-routes/:id/verify", async (request, reply) => {
    const admin = adminFor(request);
    const { id } = idParamsSchema.parse(request.params);
    const result = await service.verifyBridgeRoute(
      admin,
      id,
      verifyBridgeRouteRequestSchema.parse(request.body),
    );
    // 202: a probe check is only queued; 200: operator verification is recorded.
    return reply.code(result.method === "probe" ? 202 : 200).send(result);
  });
  for (const resource of [
    "users",
    "keys",
    "nodes",
    "quota-requests",
    "rules",
    "audit",
    "portal-policy",
    "global-routes",
    "service-checks",
  ]) {
    app.get(`/api/admin/${resource}`, async (request) =>
      service.adminList(adminFor(request), resource),
    );
  }
  // Declared alongside the parametric rule routes; a static segment always wins
  // over `:id`, so "refresh" can never be parsed as a rule version id.
  app.get("/api/admin/rules/refresh", async (request) =>
    service.getRulesRefreshStatus(adminFor(request)),
  );
  // Declared before the parametric admin routes below for the same reason:
  // this is a static path and must not be swallowed by a `:id`/`:resource`
  // segment.
  app.get("/api/admin/access-sync", async (request) =>
    service.getAccessSyncStatus(adminFor(request)),
  );
  app.get("/api/admin/rules/:id", async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    return service.getRuleVersion(adminFor(request), id);
  });
  app.get("/api/admin/rules/:id/diff/:otherId", async (request) => {
    const { id, otherId } = ruleDiffParamsSchema.parse(request.params);
    return service.diffRuleVersions(adminFor(request), id, otherId);
  });
  app.post("/api/admin/:resource/:id/:action", async (request) => {
    const params = z
      .object({
        resource: z.string().min(1).max(80),
        id: z.string().min(1).max(200),
        action: z.string().min(1).max(80),
      })
      .parse(request.params);
    return service.adminAction(
      adminFor(request),
      params.resource,
      params.id,
      params.action,
      request.body,
    );
  });

  return app;
};
