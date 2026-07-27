import Fastify from "fastify";
import cors from "@fastify/cors";
import sensible from "@fastify/sensible";
import { loadConfig } from "./config.js";
import prismaPlugin from "./plugins/prisma.js";
import { AiTunnelClient } from "./llm/AiTunnelClient.js";
import { registerGenerateRoute } from "./routes/generate.js";
import { registerJobsRoutes } from "./routes/jobs.js";
import { registerTestCaseRoutes } from "./routes/testCases.js";
import { registerExportRoutes } from "./routes/export.js";
import { registerAllureRoutes } from "./routes/allure.js";
import { WORK_MODEL } from "./services/generation.service.js";

async function main() {
  const config = loadConfig();
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    bodyLimit: config.MAX_UPLOAD_BYTES,
  });

  await app.register(cors, { origin: true, credentials: true });
  await app.register(sensible);
  await app.register(prismaPlugin);

  const llm = new AiTunnelClient({
    apiKey: config.AITUNNEL_KEY,
    baseURL: config.AITUNNEL_BASE_URL,
    // Pipeline passes an explicit model on every call; this default only fires
    // if a caller forgets to supply one.
    defaultModel: WORK_MODEL,
    defaultMaxTokens: config.LLM_MAX_TOKENS,
  });

  app.get("/api/health", async () => ({ ok: true }));

  await registerGenerateRoute(app, { config, llm });
  await registerJobsRoutes(app, { config, llm });
  await registerTestCaseRoutes(app);
  await registerExportRoutes(app);
  await registerAllureRoutes(app);

  try {
    await app.listen({ port: config.PORT, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

void main();
