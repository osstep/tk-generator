import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { TestCaseListSchema, type TestCase } from "@tk/shared";
import type { LLMClient } from "../llm/LLMClient.js";
import { buildPlanPrompt } from "../llm/prompts/v3/plan.js";
import { buildGeneratePrompt } from "../llm/prompts/v3/generate.js";
import { buildCritiquePrompt } from "../llm/prompts/v3/critique.js";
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
export async function generateTestCases(args: GenerateTestCasesArgs): Promise<TestCase[]> {
  const { jobId, jira, confluenceMarkdown, figmaImages, llm, prisma, model, maxTokens } = args;

  // Stage 1 — Plan
  const planMessages = buildPlanPrompt({ jira, confluenceMarkdown, figmaImages });
  const spec: RequirementsSpec = await llm.generateStructured({
    schema: RequirementsSpecSchema,
    schemaName: "RequirementsSpec",
    messages: planMessages,
    model,
    maxTokens: Math.min(maxTokens, 2500),
    temperature: 0.2,
  });
  publish(jobId, {
    type: "log",
    message: `Plan: rules=${spec.rules.length}, ui=${spec.ui_elements.length}, entry=${spec.entry_points.length}, prohibitions=${spec.prohibitions.length}, transitions=${spec.state_transitions.length}, open=${spec.open_questions.length}`,
  });

  // Persist the extracted spec for debuggability. Non-fatal on failure.
  try {
    await prisma.job.update({
      where: { id: jobId },
      data: { planSpec: spec as unknown as object },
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
  });
  publish(jobId, { type: "log", message: `Generate: ${generated.test_cases.length} кейсов` });

  // Stage 3 — Critique (graceful degradation if it fails)
  let finalCases = generated.test_cases;
  try {
    const critiqueMessages = buildCritiquePrompt({
      jiraKey: jira.key,
      spec,
      cases: generated.test_cases,
    });
    const critiqued = await llm.generateStructured({
      schema: TestCaseEnvelopeSchema,
      schemaName: "TestCaseEnvelope",
      messages: critiqueMessages,
      model,
      maxTokens,
      temperature: 0.2,
    });
    const before = generated.test_cases.length;
    const after = critiqued.test_cases.length;
    const beforeIds = new Set(generated.test_cases.map((c) => c.id));
    const afterIds = new Set(critiqued.test_cases.map((c) => c.id));
    const added = [...afterIds].filter((id) => !beforeIds.has(id)).length;
    const removed = [...beforeIds].filter((id) => !afterIds.has(id)).length;
    publish(jobId, {
      type: "log",
      message: `Critique: ${before} → ${after} (добавлено ${added}, удалено ${removed})`,
    });
    finalCases = critiqued.test_cases;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    publish(jobId, { type: "log", message: `Critique skipped: ${msg}` });
  }

  return finalCases;
}
