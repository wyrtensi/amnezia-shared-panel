import {
  parseBridgeAgentImageRepository,
  parseBridgeJobsEnabled,
  parseBridgeManagementHosts,
  parseBridgeObservationStaleMs,
  parseWypieReleaseRepo,
  parseWypieReleaseVersion,
  parseWytunnelReleaseRepo,
  parseWytunnelReleaseVersion,
} from "@amnezia/contracts";
import { ApiError } from "./service.js";

/** Bridge settings the Control API reads from its environment once at boot. */
export type BridgeConfig = {
  /**
   * `VPN_BRIDGE_JOBS_ENABLED` (default false). Gates only the QUEUING of
   * bridge-related jobs (candidate probe verification, bridge-agent polling,
   * bridge-agent updates). Registry CRUD, route reservation, activation and
   * export rendering are not jobs and are never gated.
   */
  jobsEnabled: boolean;
  /** `VPN_BRIDGE_OBSERVATION_STALE_MS` (default 300000, five minutes). */
  observationStaleMs: number;
  /**
   * `VPN_BRIDGE_MANAGEMENT_HOSTS` (default `host.docker.internal`): the hosts
   * a bridge management URL may name, i.e. the panel side of the trusted
   * management tunnels.
   */
  managementHosts: readonly string[];
  /**
   * `BRIDGE_AGENT_IMAGE_REPOSITORY`: the approved bridge-agent image
   * repository (`ghcr.io/<owner>/<repo>/bridge-agent`), separate from the
   * node-agent's. Undefined disables offering an image in setup commands.
   */
  agentImageRepository: string | undefined;
  /** `WYTUNNEL_RELEASE_REPO` (`<owner>/<repo>`, defaults to `wyrtensi/wytunnel`). */
  wytunnelReleaseRepo: string;
  /** Optional `WYTUNNEL_RELEASE_VERSION` pin (`vX.Y.Z`); when unset, Control API tracks latest GitHub Release. */
  wytunnelReleaseVersion: string | undefined;
  /** `WYPIE_RELEASE_REPO` (`<owner>/<repo>`, defaults to `wyrtensi/wypie`). */
  wypieReleaseRepo: string;
  /** Optional `WYPIE_RELEASE_VERSION` pin (`vX.Y.Z`). */
  wypieReleaseVersion: string | undefined;
  /** Optional read-only GitHub token for private `wyrtensi/wypie` release discovery. */
  wypieGithubToken: string | undefined;
  /** Optional local directory storing pre-staged WyPie release tarballs + SHA256SUMS. */
  wypieArtifactDir: string | undefined;
  /** Optional public panel base URL used to mint `/api/wypie/artifacts/<tag>/<arch>` URLs. */
  wypieArtifactBaseUrl: string | undefined;
};

const agentImageRepositoryOf = (env: NodeJS.ProcessEnv): string | undefined => {
  const parsed = parseBridgeAgentImageRepository(
    env.BRIDGE_AGENT_IMAGE_REPOSITORY,
    env.NODE_AGENT_UPDATE_REPO,
  );
  if (parsed.error) console.error(parsed.error);
  return parsed.repository;
};

export const resolveBridgeConfig = (env: NodeJS.ProcessEnv): BridgeConfig => ({
  jobsEnabled: parseBridgeJobsEnabled(env.VPN_BRIDGE_JOBS_ENABLED),
  observationStaleMs: parseBridgeObservationStaleMs(
    env.VPN_BRIDGE_OBSERVATION_STALE_MS,
  ),
  managementHosts: parseBridgeManagementHosts(env.VPN_BRIDGE_MANAGEMENT_HOSTS),
  agentImageRepository: agentImageRepositoryOf(env),
  wytunnelReleaseRepo: parseWytunnelReleaseRepo(env.WYTUNNEL_RELEASE_REPO),
  wytunnelReleaseVersion: parseWytunnelReleaseVersion(env.WYTUNNEL_RELEASE_VERSION),
  wypieReleaseRepo: parseWypieReleaseRepo(env.WYPIE_RELEASE_REPO),
  wypieReleaseVersion: parseWypieReleaseVersion(env.WYPIE_RELEASE_VERSION),
  wypieGithubToken: env.WYPIE_GITHUB_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || undefined,
  wypieArtifactDir: env.WYPIE_ARTIFACT_DIR?.trim() || undefined,
  wypieArtifactBaseUrl:
    (env.WYPIE_ARTIFACT_BASE_URL?.trim() || env.PANEL_PUBLIC_URL?.trim() || undefined)?.replace(
      /\/+$/,
      "",
    ),
});

export const bridgeJobsDisabledError = (): ApiError =>
  new ApiError(
    409,
    "Bridge jobs are disabled on this panel (set VPN_BRIDGE_JOBS_ENABLED=true once the worker and bridge stack are bridge-capable)",
    "BRIDGE_JOBS_DISABLED",
  );

/**
 * Call before inserting any bridge-related job into the outbox. Throws the
 * typed 409 `BRIDGE_JOBS_DISABLED` while the gate is closed, so a pre-bridge
 * worker in a mixed deployment never sees a job it would mark complete
 * without running.
 */
export const assertBridgeJobsEnabled = (config: Pick<BridgeConfig, "jobsEnabled">): void => {
  if (!config.jobsEnabled) throw bridgeJobsDisabledError();
};
