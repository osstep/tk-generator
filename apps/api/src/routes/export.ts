import type { FastifyInstance } from "fastify";
import {
  AllureExportRequestSchema,
  type AllureExportError,
  type AllureExportResponse,
  type AllureCfField,
} from "@tk/shared";
import { getAllureClient, type AllureClient, type AllureScenarioStep } from "../allure/client.js";

interface DbStep {
  action: string;
  expected?: string | null;
}

const BOUNDARY_TITLE_RE = /проверк[аиу]\s+границ|^\s*границ/i;
const RESET_STEP_RE = /^\s*восстанов\S*\s+редактируем/i;

/**
 * If the case is a boundary test ("Проверка границ …"), split its flat steps
 * into per-boundary groups by treating the "Восстановить редактируемое
 * состояние формы" step as a group separator. Allure then renders each group
 * as a nested tree node.
 */
export function buildScenarioSteps(title: string, raw: DbStep[]): AllureScenarioStep[] {
  const flat: AllureScenarioStep[] = raw.map((s) => ({
    name: s.action,
    ...(s.expected ? { expectedResult: s.expected } : {}),
  }));
  if (!BOUNDARY_TITLE_RE.test(title) || flat.length === 0) return flat;

  const groups: AllureScenarioStep[][] = [[]];
  for (let i = 0; i < raw.length; i++) {
    const step = flat[i]!;
    groups[groups.length - 1]!.push(step);
    if (RESET_STEP_RE.test(raw[i]!.action)) groups.push([]);
  }
  if (groups[groups.length - 1]!.length === 0) groups.pop();
  if (groups.length <= 1) return flat;

  return groups.map((children, i) => ({
    name: `Граница ${i + 1}`,
    steps: children,
  }));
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

    // {valueId, cfId} pairs — Allure attaches CF values via POST /testcase/{id}/cfv
    // and needs both the value id and its parent CF id (handles system tags
    // like Feature/Component with negative cfId and user-defined CFs uniformly).
    const cfPairs: Array<{ valueId: number; cfId: number }> = [
      { valueId: cfValueIds.component!, cfId: cfIds.component },
      { valueId: cfValueIds.page!, cfId: cfIds.page },
      { valueId: cfValueIds.feature!, cfId: cfIds.feature },
    ];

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
          steps: buildScenarioSteps(tc.title, steps),
          cfValues: cfPairs,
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
