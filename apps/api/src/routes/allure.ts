import type { FastifyInstance } from "fastify";
import { AllureCfFieldSchema, type AllureCfValue, type AllureCfField } from "@tk/shared";
import { getAllureClient, type AllureClient } from "../allure/client.js";

export async function registerAllureRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { field?: string; q?: string } }>(
    "/api/allure/cf-values",
    async (req, reply) => {
      const client = getAllureClient();
      if (!client) return reply.code(503).send({ error: "Allure not configured" });

      const fieldParse = AllureCfFieldSchema.safeParse(req.query.field);
      if (!fieldParse.success) {
        return reply.code(400).send({ error: "field must be component|page|feature" });
      }
      const field = fieldParse.data;
      // Cap the query length — Allure proxies (nginx) reject URIs over ~8KB with 414.
      const q = (req.query.q ?? "").trim().slice(0, 200);

      const cfId = await resolveCfId(client, field);
      // Allure's `search` query param is unreliable across versions; fetch a wide page and filter locally.
      const values = await client.searchCfValues(cfId, q, 200);
      const lower = q.toLowerCase();
      const filtered = lower
        ? values.filter((v) => v.name.toLowerCase().includes(lower))
        : values;
      const out: AllureCfValue[] = filtered.slice(0, 50).map((v) => ({ id: v.id, name: v.name }));
      return out;
    },
  );
}

async function resolveCfId(client: AllureClient, field: AllureCfField): Promise<number> {
  const name = client.cfNameMap[field];
  return client.resolveCustomFieldId(name);
}
