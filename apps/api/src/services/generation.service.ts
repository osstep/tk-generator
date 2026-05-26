import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { TestCaseListSchema, type TestCase } from "@tk/shared";
import type { LLMClient, LLMTokenUsage } from "../llm/LLMClient.js";
import { buildPlanPrompt } from "../llm/prompts/v3/plan.js";
import { buildGeneratePrompt } from "../llm/prompts/v3/generate.js";
import { buildCritiquePrompt } from "../llm/prompts/v3/critique.js";
import {
  buildCritiqueFindPrompt,
  CritiqueIssueListSchema,
  type CritiqueIssueList,
} from "../llm/prompts/v3/critique-find.js";
import {
  RequirementsSpecSchema,
  type FigmaImage,
  type JiraInput,
  type RequirementsSpec,
} from "../llm/prompts/v3/types.js";
import { publish } from "./jobRegistry.js";

const TestCaseEnvelopeSchema = z.object({ test_cases: TestCaseListSchema });

export interface GenerateTestCasesArgs {
  jobId: string;
  jira: JiraInput;
  confluenceMarkdown?: string;
  figmaImages?: FigmaImage[];
  /** If provided, Stage 1 (Plan) is skipped and this spec is used directly. */
  precomputedSpec?: RequirementsSpec;
  llm: LLMClient;
  prisma: PrismaClient;
  model: string;
  maxTokens: number;
}

/**
 * Three-stage LLM generation:
 *   1. Plan:     Jira + Figma → RequirementsSpec
 *   2. Generate: RequirementsSpec → TestCase[]
 *   3. Critique: RequirementsSpec + TestCase[] → revised TestCase[]
 *
 * If Critique fails, falls back to the Generate result and emits a log event.
 */
type StageUsage = { prompt: number; completion: number; total: number };
type TokenUsageRecord = {
  plan?: StageUsage;
  generate?: StageUsage;
  critique?: StageUsage;
  total: StageUsage;
};

function emptyStage(): StageUsage {
  return { prompt: 0, completion: 0, total: 0 };
}

function addStage(acc: StageUsage, u: LLMTokenUsage): StageUsage {
  return {
    prompt: acc.prompt + u.promptTokens,
    completion: acc.completion + u.completionTokens,
    total: acc.total + u.totalTokens,
  };
}

export async function generateTestCases(args: GenerateTestCasesArgs): Promise<TestCase[]> {
  const {
    jobId,
    jira,
    confluenceMarkdown,
    figmaImages,
    precomputedSpec,
    llm,
    prisma,
    model,
    maxTokens,
  } = args;

  const usage: TokenUsageRecord = { total: emptyStage() };
  const persistUsage = async () => {
    try {
      await prisma.job.update({
        where: { id: jobId },
        data: { tokenUsage: usage as unknown as object },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      publish(jobId, { type: "log", message: `Token usage persist skipped: ${msg}` });
    }
  };

  // Stage 1 — Plan (skipped if a precomputed spec was provided)
  let spec: RequirementsSpec;
  if (precomputedSpec) {
    spec = precomputedSpec;
    publish(jobId, {
      type: "log",
      message: `Plan: skipped, using saved spec (rules=${spec.rules.length}, ui=${spec.ui_elements.length}, entry=${spec.entry_points.length})`,
    });
  } else {
    const planMessages = buildPlanPrompt({ jira, confluenceMarkdown, figmaImages });
    spec = await llm.generateStructured({
      schema: RequirementsSpecSchema,
      schemaName: "RequirementsSpec",
      messages: planMessages,
      model,
      maxTokens: Math.min(maxTokens, 2500),
      temperature: 0.2,
      onUsage: (u) => {
        usage.plan = addStage(emptyStage(), u);
        usage.total = addStage(usage.total, u);
      },
    });
    publish(jobId, {
      type: "log",
      message: `Plan: rules=${spec.rules.length}, ui=${spec.ui_elements.length}, entry=${spec.entry_points.length}, prohibitions=${spec.prohibitions.length}, transitions=${spec.state_transitions.length}, open=${spec.open_questions.length}${usage.plan ? `, tokens=${usage.plan.total}` : ""}`,
    });
  }

  // Persist the extracted spec + Plan-stage usage. Non-fatal on failure.
  try {
    await prisma.job.update({
      where: { id: jobId },
      data: {
        planSpec: spec as unknown as object,
        tokenUsage: usage as unknown as object,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    publish(jobId, { type: "log", message: `Plan spec persist skipped: ${msg}` });
  }

  // Stage 2 — Generate
  const generateMessages = buildGeneratePrompt({ jiraKey: jira.key, spec });
  const generated = await llm.generateStructured({
    schema: TestCaseEnvelopeSchema,
    schemaName: "TestCaseEnvelope",
    messages: generateMessages,
    model,
    maxTokens,
    temperature: 0.4,
    onUsage: (u) => {
      usage.generate = addStage(emptyStage(), u);
      usage.total = addStage(usage.total, u);
    },
  });
  publish(jobId, {
    type: "log",
    message: `Generate: ${generated.test_cases.length} кейсов${usage.generate ? `, tokens=${usage.generate.total}` : ""}`,
  });
  await persistUsage();

  // Stage 3 — Critique (two-pass: find issues, then apply fixes)
  let finalCases = generated.test_cases;
  try {
    // Stage 3a — find issues
    const findMessages = buildCritiqueFindPrompt({
      jiraKey: jira.key,
      spec,
      cases: generated.test_cases,
    });
    const found: CritiqueIssueList = await llm.generateStructured({
      schema: CritiqueIssueListSchema,
      schemaName: "CritiqueIssueList",
      messages: findMessages,
      model,
      maxTokens: Math.min(maxTokens, 3000),
      temperature: 0.2,
      onUsage: (u) => {
        usage.critique = addStage(usage.critique ?? emptyStage(), u);
        usage.total = addStage(usage.total, u);
      },
    });
    publish(jobId, {
      type: "log",
      message: `Critique.find: issues=${found.issues.length}${found.issues.length > 0 ? ` (${[...new Set(found.issues.map((i) => i.type))].join(", ")})` : ""}`,
    });

    // Stage 3b — apply fixes
    const critiqueMessages = buildCritiquePrompt({
      jiraKey: jira.key,
      spec,
      cases: generated.test_cases,
      issues: found.issues,
    });
    const critiqued = await llm.generateStructured({
      schema: TestCaseEnvelopeSchema,
      schemaName: "TestCaseEnvelope",
      messages: critiqueMessages,
      model,
      maxTokens,
      temperature: 0.2,
      onUsage: (u) => {
        usage.critique = addStage(usage.critique ?? emptyStage(), u);
        usage.total = addStage(usage.total, u);
      },
    });
    const before = generated.test_cases.length;
    const after = critiqued.test_cases.length;
    const beforeIds = new Set(generated.test_cases.map((c) => c.id));
    const afterIds = new Set(critiqued.test_cases.map((c) => c.id));
    const added = [...afterIds].filter((id) => !beforeIds.has(id)).length;
    const removed = [...beforeIds].filter((id) => !afterIds.has(id)).length;
    publish(jobId, {
      type: "log",
      message: `Critique: ${before} → ${after} (добавлено ${added}, удалено ${removed})${usage.critique ? `, tokens=${usage.critique.total}` : ""}`,
    });
    finalCases = critiqued.test_cases;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    publish(jobId, { type: "log", message: `Critique skipped: ${msg}` });
  }

  await persistUsage();
  publish(jobId, {
    type: "log",
    message: `Tokens total: prompt=${usage.total.prompt}, completion=${usage.total.completion}, total=${usage.total.total}`,
  });

  return finalCases;
}
