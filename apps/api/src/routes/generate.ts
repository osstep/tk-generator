import type { FastifyInstance } from "fastify";
import { GenerateRequestSchema } from "@tk/shared";
import { runPlanOnly } from "../services/pipeline.js";
import { createJobChannel } from "../services/jobRegistry.js";
import type { Config } from "../config.js";
import type { LLMClient } from "../llm/LLMClient.js";

interface RouteDeps {
  config: Config;
  llm: LLMClient;
}

export async function registerGenerateRoute(app: FastifyInstance, deps: RouteDeps) {
  app.post("/api/generate", async (req, reply) => {
    const parsed = GenerateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const { jiraUrl, jiraText, confluenceUrl, confluenceText, figmaUrl, figmaImages, mrUrl } =
      parsed.data;

    const useMocks = (req.query as Record<string, string> | undefined)?.mock === "1";

    const job = await app.prisma.job.create({
      data: {
        status: "pending",
        jiraUrl: jiraUrl ?? null,
        jiraText: jiraText ?? null,
        confluenceUrl: confluenceUrl ?? null,
        confluenceText: confluenceText ?? null,
        figmaUrl: figmaUrl ?? null,
        figmaImages: figmaImages ?? undefined,
        mrUrl: mrUrl ?? null,
      },
    });
    createJobChannel(job.id);

    // Fire and forget — Phase 1 (fetch sources + Plan). The job will stop in
    // `plan_ready` status; the client then triggers Phase 2 via POST
    // /api/jobs/:id/generate-cases once the user has reviewed the spec.
    // Mock mode (?mock=1) shortcuts to `done` with canned cases.
    void runPlanOnly(job.id, parsed.data, {
      prisma: app.prisma,
      config: deps.config,
      llm: deps.llm,
      useMocks,
    });

    return reply.code(202).send({ jobId: job.id });
  });
}
