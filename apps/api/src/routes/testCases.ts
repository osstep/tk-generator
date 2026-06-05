import type { FastifyInstance } from "fastify";
import { TestCaseSchema } from "@tk/shared";

export async function registerTestCaseRoutes(app: FastifyInstance) {
  app.put<{ Params: { id: string } }>("/api/test-cases/:id", async (req, reply) => {
    const parsed = TestCaseSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const tc = parsed.data;
    const updated = await app.prisma.testCase.updateMany({
      where: { externalId: req.params.id },
      data: {
        title: tc.title,
        priority: tc.priority,
        preconditions: tc.preconditions,
        steps: tc.steps as unknown as object,
      },
    });
    if (updated.count === 0) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/test-cases/:id", async (req, reply) => {
    const deleted = await app.prisma.testCase.deleteMany({
      where: { externalId: req.params.id },
    });
    if (deleted.count === 0) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });
}
