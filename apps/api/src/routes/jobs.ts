import type { FastifyInstance } from "fastify";
import type { ProgressEvent } from "@tk/shared";
import { getJobChannel } from "../services/jobRegistry.js";

function jiraKeyFromUrl(url: string): string | null {
  const m = url.match(/([A-Z]+-\d+)/);
  return m ? (m[1] ?? null) : null;
}

export async function registerJobsRoutes(app: FastifyInstance) {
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
