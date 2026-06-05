import type { FastifyInstance } from "fastify";
import type { ProgressEvent } from "@tk/shared";
import { createJobChannel, getJobChannel } from "../services/jobRegistry.js";
import { runRegenerateFromSpec } from "../services/pipeline.js";
import { RequirementsSpecSchema } from "../llm/prompts/v3/types.js";
import type { Config } from "../config.js";
import type { LLMClient } from "../llm/LLMClient.js";

interface JobsRouteDeps {
  config: Config;
  llm: LLMClient;
}

function jiraKeyFromUrl(url: string): string | null {
  const m = url.match(/([A-Z]+-\d+)/);
  return m ? (m[1] ?? null) : null;
}

export async function registerJobsRoutes(app: FastifyInstance, deps: JobsRouteDeps) {
  app.get("/api/jobs", async () => {
    const jobs = await app.prisma.job.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { _count: { select: { testCases: true } } },
    });
    return jobs.map((j) => ({
      id: j.id,
      status: j.status,
      jiraUrl: j.jiraUrl,
      jiraKey: jiraKeyFromUrl(j.jiraUrl),
      confluenceUrl: j.confluenceUrl,
      figmaUrl: j.figmaUrl,
      caseCount: j._count.testCases,
      error: j.error,
      createdAt: j.createdAt.toISOString(),
      updatedAt: j.updatedAt.toISOString(),
    }));
  });

  app.delete<{ Params: { id: string } }>("/api/jobs/:id", async (req, reply) => {
    const deleted = await app.prisma.job.deleteMany({ where: { id: req.params.id } });
    if (deleted.count === 0) return reply.code(404).send({ error: "Job not found" });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/jobs/:id", async (req, reply) => {
    const job = await app.prisma.job.findUnique({
      where: { id: req.params.id },
      include: { testCases: { orderBy: { position: "asc" } } },
    });
    if (!job) return reply.code(404).send({ error: "Job not found" });
    return {
      id: job.id,
      status: job.status,
      jiraUrl: job.jiraUrl,
      confluenceUrl: job.confluenceUrl,
      figmaUrl: job.figmaUrl,
      error: job.error,
      planSpec: job.planSpec,
      tokenUsage: job.tokenUsage,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
      testCases: job.testCases.map((tc) => ({
        id: tc.externalId,
        title: tc.title,
        priority: tc.priority,
        preconditions: tc.preconditions,
        steps: tc.steps,
      })),
    };
  });

  app.put<{ Params: { id: string }; Body: unknown }>("/api/jobs/:id/plan-spec", async (req, reply) => {
    const parsed = RequirementsSpecSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const job = await app.prisma.job.findUnique({ where: { id: req.params.id } });
    if (!job) return reply.code(404).send({ error: "Job not found" });
    await app.prisma.job.update({
      where: { id: req.params.id },
      data: { planSpec: parsed.data as unknown as object },
    });
    return { planSpec: parsed.data };
  });

  app.post<{ Params: { id: string }; Body: { model?: string } }>(
    "/api/jobs/:id/regenerate-from-spec",
    async (req, reply) => {
      const source = await app.prisma.job.findUnique({ where: { id: req.params.id } });
      if (!source) return reply.code(404).send({ error: "Job not found" });

      const parsedSpec = RequirementsSpecSchema.safeParse(source.planSpec);
      if (!parsedSpec.success) {
        return reply
          .code(409)
          .send({ error: "Source job has no valid planSpec yet — run a full generation first." });
      }

      const newJob = await app.prisma.job.create({
        data: {
          status: "pending",
          jiraUrl: source.jiraUrl,
          confluenceUrl: source.confluenceUrl ?? null,
          figmaUrl: source.figmaUrl ?? null,
          planSpec: source.planSpec as unknown as object,
        },
      });
      createJobChannel(newJob.id);

      void runRegenerateFromSpec(
        newJob.id,
        {
          jiraUrl: source.jiraUrl,
          spec: parsedSpec.data,
          model: req.body?.model,
        },
        { prisma: app.prisma, config: deps.config, llm: deps.llm },
      );

      return reply.code(202).send({ jobId: newJob.id });
    },
  );

  app.get<{ Params: { id: string } }>("/api/jobs/:id/events", async (req, reply) => {
    const channel = getJobChannel(req.params.id);
    if (!channel) return reply.code(404).send({ error: "Job channel not found" });

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const send = (event: ProgressEvent) => {
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    // Replay buffered events first.
    for (const ev of channel.events) send(ev);

    if (channel.closed) {
      reply.raw.end();
      return;
    }

    const listener = (ev: ProgressEvent) => {
      send(ev);
      if (ev.type === "done" || ev.type === "error") {
        reply.raw.end();
      }
    };
    channel.on("event", listener);

    req.raw.on("close", () => channel.off("event", listener));
  });
}
