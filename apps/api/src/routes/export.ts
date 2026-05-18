import type { FastifyInstance } from "fastify";
import { AllureExportRequestSchema, type AllureExportResponse } from "@tk/shared";

export async function registerExportRoutes(app: FastifyInstance) {
  app.post("/api/export/allure", async (req, reply) => {
    const parsed = AllureExportRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    // Mock — pretend to ship to Allure TestOps.
    await new Promise((r) => setTimeout(r, 1500));
    const resp: AllureExportResponse = {
      ok: true,
      exported: parsed.data.testCaseIds.length,
      mocked: true,
    };
    return resp;
  });
}
