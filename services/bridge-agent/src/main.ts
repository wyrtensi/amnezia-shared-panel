import { existsSync } from "node:fs";
import { loadConfig } from "./config.js";
import { createFrpsTlsSampler, FRPS_TRUST_DIRECTORY } from "./frpsTls.js";
import { createHostMetricsSampler } from "./hostMetrics.js";
import { createServer } from "./server.js";
import { isTransportReady } from "./transport.js";
import { readAgentVersion } from "./types.js";
import { readWypieInstances } from "./wypie.js";
import { readWytunnelInstances } from "./wytunnel.js";

const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};

const main = (): void => {
  let config: ReturnType<typeof loadConfig>;
  let agentVersion: string;
  try {
    config = loadConfig(process.env);
    agentVersion = readAgentVersion();
  } catch (error) {
    process.stderr.write(`bridge-agent: ${error instanceof Error ? error.message : "bad settings"}\n`);
    process.exit(1);
  }

  const server = createServer({
    apiToken: config.apiToken,
    context: {
      bridgeId: config.bridgeId,
      agentVersion,
      applied: config.applied,
      frps: config.frps,
      update: config.update,
      transport: config.transport,
      isTransportReady: () => Boolean(config.transport && isTransportReady(config.transport)),
      sampleHostMetrics: createHostMetricsSampler(config.tokenFile),
      sampleFrpsTls: config.frps
        ? createFrpsTlsSampler(FRPS_TRUST_DIRECTORY, config.applied.controlTcpPort)
        : undefined,
      sampleWytunnel: () => readWytunnelInstances(config.wytunnel.runDir, config.wytunnel.timeoutMs),
      hasWytunnelRunDir: () => existsSync(config.wytunnel.runDir),
      sampleWypie: () => readWypieInstances(config.wypie.runDir, config.wypie.timeoutMs),
      hasWypieRunDir: () => existsSync(config.wypie.runDir),
    },
    log,
  });
  server.listen(config.listen.port, config.listen.host, () => {
    log(`bridge ${config.bridgeId} agent ${agentVersion} listening on ${config.listen.host}:${config.listen.port}`);
    log(config.frps ? "frps: enabled" : "frps: disabled (BRIDGE_FRPS_ENABLED=false)");
    log(config.update ? "updates: on (update.v1)" : "updates: off (no BRIDGE_AGENT_IMAGE_REPOSITORY)");
  });

  const stop = (): void => {
    log("stopping");
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
};

main();
