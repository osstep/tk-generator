import type { FastifyInstance } from "fastify";
import {
  AllureExportRequestSchema,
  type AllureExportError,
  type AllureExportResponse,
  type AllureCfField,
} from "@tk/shared";
import { getAllureClient, type AllureClient } from "../allure/client.js";

interface DbStep {
  action: string;
  expected?: string | null;
}

export async function registerExportRoutes(app: FastifyInstance) {
  app.post("/api/export/allure", async (req, reply) => {
    const parsed = AllureExportRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const body = parsed.data;

    const client = getAllureClient();
    if (client) client.debugLog = (obj, msg) => app.log.info(obj, msg);
    if (!client) {
      await new Promise((r) => setTimeout(r, 1500));
      const resp: AllureExportResponse = {
        ok: true,
        exported: body.testCaseIds.length,
        mocked: true,
      };
      return resp;
    }

    const cases = await app.prisma.testCase.findMany({
      where: { jobId: body.jobId, externalId: { in: body.testCaseIds } },
      orderBy: { position: "asc" },
    });

    const cfIds = await resolveCfIds(client);
    const cfValueIds = await resolveCfValues(client, cfIds, {
      component: body.component,
      page: body.page,
      feature: body.feature,
    });

    const missingValues = Object.entries(cfValueIds)
      .filter(([, v]) => v == null)
      .map(([k]) => k as AllureCfField);

    const errors: AllureExportError[] = [];
    const createdIds: number[] = [];

    if (missingValues.length > 0) {
      const msg = `Value(s) not found in Allure: ${missingValues
        .map((f) => `${f}="${({ component: body.component, page: body.page, feature: body.feature } as Record<AllureCfField, string>)[f]}"`)
        .join(", ")}`;
      for (const tcId of body.testCaseIds) errors.push({ testCaseId: tcId, message: msg });
      const resp: AllureExportResponse = {
        ok: true,
        exported: 0,
        mocked: false,
        createdIds,
        errors,
      };
      return resp;
    }

    // Allure has built-in tags (epic/feature/story/layer) — these are sent as
    // top-level fields, not in customFields[]. Route values based on the CF name
    // configured in env (ALLURE_CF_FEATURE / _COMPONENT / _PAGE).
    const builtinNames = new Set(["epic", "feature", "story", "layer"]);
    const builtin: { feature?: number; epic?: number; story?: number; layer?: number } = {};
    const cfValueArr: number[] = [];
    const cfNames = client.cfNameMap;
    for (const field of ["component", "page", "feature"] as AllureCfField[]) {
      const valueId = cfValueIds[field]!;
      const cfName = cfNames[field].toLowerCase();
      if (builtinNames.has(cfName)) {
        builtin[cfName as keyof typeof builtin] = valueId;
      } else {
        cfValueArr.push(valueId);
      }
    }

    if (body.dryRun) {
      const resp: AllureExportResponse = {
        ok: true,
        exported: cases.length,
        mocked: false,
        createdIds,
        errors,
      };
      return resp;
    }

    for (const tc of cases) {
      try {
        const steps = (tc.steps as unknown as DbStep[]) ?? [];
        const description = tc.preconditions?.length
          ? `Preconditions:\n${tc.preconditions.map((p) => `- ${p}`).join("\n")}`
          : undefined;
        const created = await client.createTestCase({
          name: tc.title,
          description,
          steps: steps.map((s) => ({
            name: s.action,
            expectedResult: s.expected ?? undefined,
          })),
          customFieldValueIds: cfValueArr,
          builtin,
        });
        createdIds.push(created.id);
        app.log.info({ allureId: created.id, externalId: tc.externalId }, "allure: testcase created");
      } catch (err) {
        const message = (err as Error).message;
        errors.push({ testCaseId: tc.externalId, message });
        app.log.error({ externalId: tc.externalId, err: message }, "allure: testcase failed");
      }
    }

    const resp: AllureExportResponse = {
      ok: true,
      exported: createdIds.length,
      mocked: false,
      createdIds,
      errors: errors.length ? errors : undefined,
    };
    app.log.info({ exported: createdIds.length, errors: errors.length, createdIds }, "allure: export done");
    return resp;
  });
}

async function resolveCfIds(client: AllureClient): Promise<Record<AllureCfField, number>> {
  const names = client.cfNameMap;
  const [component, page, feature] = await Promise.all([
    client.resolveCustomFieldId(names.component),
    client.resolveCustomFieldId(names.page),
    client.resolveCustomFieldId(names.feature),
  ]);
  return { component, page, feature };
}

async function resolveCfValues(
  client: AllureClient,
  cfIds: Record<AllureCfField, number>,
  values: Record<AllureCfField, string>,
): Promise<Record<AllureCfField, number | null>> {
  const entries = await Promise.all(
    (Object.keys(cfIds) as AllureCfField[]).map(async (field) => {
      const match = await client.findCfValueByName(cfIds[field], values[field]);
      return [field, match?.id ?? null] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<AllureCfField, number | null>;
}
