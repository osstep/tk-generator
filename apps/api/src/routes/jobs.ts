import type { FastifyInstance } from "fastify";
import type { ProgressEvent } from "@tk/shared";
import { getJobChannel, ensureJobChannel } from "../services/jobRegistry.js";
import { runGenerateCases } from "../services/pipeline.js";
import { RequirementsSpecSchema } from "../llm/prompts/v3/types.js";
import type { Config } from "../config.js";
import type { LLMClient } from "../llm/LLMClient.js";

interface JobsRouteDeps {
  config: Config;
  llm: LLMClient;
}

function jiraKeyFromUrl(url: string | null): string | null {
  if (!url) return null;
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
      // Manual-text jobs have no key; show a friendly label instead of null.
      jiraKey: j.jiraUrl ? jiraKeyFromUrl(j.jiraUrl) : "Ручной ввод",
      confluenceUrl: j.confluenceUrl,
      figmaUrl: j.figmaUrl,
      mrUrl: j.mrUrl,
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
      jiraText: job.jiraText,
      confluenceUrl: job.confluenceUrl,
      confluenceText: job.confluenceText,
      figmaUrl: job.figmaUrl,
      figmaImages: job.figmaImages,
      mrUrl: job.mrUrl,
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

  // Phase 2 of the two-phase pipeline. Caller is the same job created via
  // POST /api/generate after it lands in `plan_ready`. We do NOT spawn a new
  // job — re-runs overwrite the existing testCases on the same id, so the
  // history view shows a single coherent record per Jira ticket.
  app.post<{ Params: { id: string } }>(
    "/api/jobs/:id/generate-cases",
    async (req, reply) => {
      const job = await app.prisma.job.findUnique({ where: { id: req.params.id } });
      if (!job) return reply.code(404).send({ error: "Job not found" });

      const parsedSpec = RequirementsSpecSchema.safeParse(job.planSpec);
      if (!parsedSpec.success) {
        return reply
          .code(409)
          .send({ error: "Job has no valid planSpec yet — run Plan first." });
      }

      // The channel was created when the job started; if the server restarted
      // in between we transparently recreate one so SSE keeps working.
      ensureJobChannel(req.params.id);

      void runGenerateCases(
        req.params.id,
        { spec: parsedSpec.data },
        { prisma: app.prisma, config: deps.config, llm: deps.llm },
      );

      return reply.code(202).send({ jobId: req.params.id });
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

    // A stream-terminal event means "this phase is done, nothing more will be
    // written on this connection". Besides `done`/`error`, Phase 1 rests at
    // `plan_ready` — treat it as terminal too, so we close the response and any
    // buffering proxy in front of us flushes the events to the client instead
    // of holding an open-but-idle stream forever (the infinite-loader bug).
    const isStreamTerminal = (ev: ProgressEvent): boolean =>
      ev.type === "done" ||
      ev.type === "error" ||
      (ev.type === "status" && ev.status === "plan_ready");

    // Replay buffered events first.
    for (const ev of channel.events) send(ev);

    // Already at rest before we subscribed? (Phase 1 finished faster than the
    // client connected.) Flush what we have and close.
    const last = channel.events[channel.events.length - 1];
    if (channel.closed || (last && isStreamTerminal(last))) {
      reply.raw.end();
      return;
    }

    const listener = (ev: ProgressEvent) => {
      send(ev);
      if (isStreamTerminal(ev)) {
        channel.off("event", listener);
        reply.raw.end();
      }
    };
    channel.on("event", listener);

    req.raw.on("close", () => channel.off("event", listener));
  });
}
