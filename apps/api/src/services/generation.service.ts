import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { TestCaseListSchema, type TestCase } from "@tk/shared";
import type { LLMClient, LLMTokenUsage } from "../llm/LLMClient.js";
import { buildPlanPrompt } from "../llm/prompts/v3/plan.js";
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
import {
  ImplementationDigestSchema,
  buildCodeDigestPrompt,
  type ImplementationDigest,
} from "../llm/prompts/v4/code-digest.js";
import type { ChangeMap } from "./changeMap.service.js";
import { routeSpec, sliceHasWork } from "../llm/prompts/v4/router.js";
import { buildAccessPrompt } from "../llm/prompts/v4/gen-access.js";
import { buildBoundaryPrompt } from "../llm/prompts/v4/gen-boundary.js";
import { buildBusinessPrompt } from "../llm/prompts/v4/gen-business.js";
import { buildNegativePrompt } from "../llm/prompts/v4/gen-negative.js";
import { buildValidationPrompt } from "../llm/prompts/v4/gen-validation.js";
import { mergeCases } from "../llm/prompts/v4/merge.js";
import {
  applyDedup,
  buildDedupPrompt,
  DedupVerdictSchema,
} from "../llm/prompts/v4/dedup.js";
import { capabilitiesFor } from "../llm/models.js";
import { publish } from "./jobRegistry.js";

/**
 * Per-stage budget cap. For non-reasoning models we apply Math.min(envMax,
 * stageCap) — most stages produce short output, no need to allocate 8k+ tokens
 * for a Plan that produces ~1k of structured JSON. For reasoning models
 * (gpt-5-*, o-series) hidden chain-of-thought is counted in
 * max_completion_tokens, and a small stage cap leaves no budget to even start
 * emitting the JSON. In that case we ignore stageCap and use the full envMax.
 */
function stageBudget(envMax: number, stageCap: number, isReasoning: boolean): number {
  return isReasoning ? envMax : Math.min(envMax, stageCap);
}

const TestCaseEnvelopeSchema = z.object({ test_cases: TestCaseListSchema });

type GeneratorKey = "access" | "boundary" | "business" | "negative" | "validation";

/**
 * Pipeline uses a fixed pair of models, picked from empirical comparison on
 * the v4 pipeline (see commits 4bb37c3 / 6e3f053):
 *
 *   - Plan-stage (Figma macro analysis) uses gpt-5.4-mini — it extracts
 *     richer ui_states from screen layouts (EditingWithValidationError,
 *     DatePickerOpen, etc.) than the cheaper nano sibling.
 *   - Everything downstream (5 generators + dedup + critique × 2) runs on
 *     gpt-5.4-nano — the structured spec from Plan makes downstream tasks
 *     mechanical enough that nano is cost-optimal there (4× cheaper than
 *     mini for the same coverage).
 *
 * Per-job override was removed: the selector on the frontend produced more
 * confusion than value once we had measured the model trade-offs.
 */
export const PLAN_MODEL = "gpt-5.4-mini";
export const WORK_MODEL = "gpt-5.4-nano";

export interface GenerateTestCasesArgs {
  jobId: string;
  jira: JiraInput;
  confluenceMarkdown?: string;
  figmaImages?: FigmaImage[];
  /** If provided, Stage 1 (Plan) is skipped and this spec is used directly. */
  precomputedSpec?: RequirementsSpec;
  llm: LLMClient;
  prisma: PrismaClient;
  maxTokens: number;
}

export interface RunPlanStageArgs {
  jobId: string;
  jira: JiraInput;
  confluenceMarkdown?: string;
  figmaImages?: FigmaImage[];
  /** Implementation facts extracted from an MR diff (runCodeDigestStage). */
  implementationDigest?: ImplementationDigest;
  llm: LLMClient;
  prisma: PrismaClient;
  maxTokens: number;
}

export interface RunCodeDigestStageArgs {
  jobId: string;
  jira: JiraInput;
  changeMap: ChangeMap;
  llm: LLMClient;
  prisma: PrismaClient;
  maxTokens: number;
}

export interface RunDownstreamStagesArgs {
  jobId: string;
  jira: JiraInput;
  spec: RequirementsSpec;
  llm: LLMClient;
  prisma: PrismaClient;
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
  /** Code-digest stage (MR analysis). Only present when a mrUrl was supplied. */
  code_digest?: StageUsage;
  /** Per-generator usage (access/boundary/business/negative/validation). */
  generate?: Partial<Record<GeneratorKey, StageUsage>> & { total?: StageUsage };
  dedup?: StageUsage;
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

function mergeUsageRecord(persisted: unknown): TokenUsageRecord {
  const fresh: TokenUsageRecord = { total: emptyStage() };
  if (!persisted || typeof persisted !== "object") return fresh;
  const p = persisted as Partial<TokenUsageRecord>;
  if (p.plan) fresh.plan = { ...p.plan };
  if (p.code_digest) fresh.code_digest = { ...p.code_digest };
  if (p.generate) fresh.generate = { ...p.generate };
  if (p.dedup) fresh.dedup = { ...p.dedup };
  if (p.critique) fresh.critique = { ...p.critique };
  if (p.total) fresh.total = { ...p.total };
  return fresh;
}

async function persistUsageRecord(
  prisma: PrismaClient,
  jobId: string,
  usage: TokenUsageRecord,
): Promise<void> {
  try {
    await prisma.job.update({
      where: { id: jobId },
      data: { tokenUsage: usage as unknown as object },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    publish(jobId, { type: "log", message: `Token usage persist skipped: ${msg}` });
  }
}

/**
 * Pre-Plan stage (optional) — distill a deterministic ChangeMap (built from a
 * GitLab MR diff) into an ImplementationDigest: test-relevant facts about what
 * the code actually does (fields + validations, error handling, state/flow
 * changes, API changes, risk flags, divergences from the ticket).
 *
 * Runs on WORK_MODEL (the digest is mechanical extraction, not macro
 * analysis). Does NOT persist tokenUsage — the caller (pipeline) owns
 * persistence so the subsequent Plan-stage usage isn't clobbered; we only
 * return the usage so the caller can fold it in if it wants.
 */
export async function runCodeDigestStage(args: RunCodeDigestStageArgs): Promise<{
  digest: ImplementationDigest;
  usage: TokenUsageRecord;
}> {
  const { jobId, jira, changeMap, llm, maxTokens } = args;
  const isWorkReasoning = capabilitiesFor(WORK_MODEL).reasoning === true;
  const usage: TokenUsageRecord = { total: emptyStage() };

  const digest = await llm.generateStructured({
    schema: ImplementationDigestSchema,
    schemaName: "ImplementationDigest",
    messages: buildCodeDigestPrompt({
      jiraKey: jira.key,
      jiraSummary: jira.summary,
      changeMap,
    }),
    model: WORK_MODEL,
    maxTokens: stageBudget(maxTokens, 3000, isWorkReasoning),
    temperature: 0.2,
    onUsage: (u) => {
      usage.code_digest = addStage(usage.code_digest ?? emptyStage(), u);
      usage.total = addStage(usage.total, u);
    },
  });

  publish(jobId, {
    type: "log",
    message: `Code digest: areas=${digest.changed_areas.length}, fields=${digest.new_or_changed_fields.length}, validations=${digest.validation_rules.length}, errors=${digest.error_handling.length}, api=${digest.api_changes.length}, risks=[${digest.risk_flags.join(",")}], divergences=${digest.divergences_from_requirements.length}`,
  });

  return { digest, usage };
}

/**
 * Stage 1 only — extract a RequirementsSpec from Jira / Confluence / Figma
 * sources. Used by the two-phase pipeline: the API now stops here, persists
 * the spec, and waits for the user to review/edit it before kicking off
 * downstream stages via runDownstreamStages.
 *
 * Persists the spec and `usage.plan` to the DB. Returns the spec (parsed)
 * so the caller can decide what status to publish next.
 */
export async function runPlanStage(args: RunPlanStageArgs): Promise<{
  spec: RequirementsSpec;
  usage: TokenUsageRecord;
}> {
  const { jobId, jira, confluenceMarkdown, figmaImages, implementationDigest, llm, prisma, maxTokens } =
    args;
  const isPlanReasoning = capabilitiesFor(PLAN_MODEL).reasoning === true;
  const usage: TokenUsageRecord = { total: emptyStage() };
  let spec: RequirementsSpec;

  {
    const planMessages = buildPlanPrompt({
      jira,
      confluenceMarkdown,
      figmaImages,
      implementationDigest,
    });
    const callPlan = (extraInstruction?: string) =>
      llm.generateStructured({
        schema: RequirementsSpecSchema,
        schemaName: "RequirementsSpec",
        messages: extraInstruction
          ? [
              ...planMessages,
              { role: "user", content: [{ type: "text", text: extraInstruction }] },
            ]
          : planMessages,
        model: PLAN_MODEL,
        maxTokens: stageBudget(maxTokens, 2500, isPlanReasoning),
        temperature: 0.2,
        onUsage: (u) => {
          usage.plan = addStage(usage.plan ?? emptyStage(), u);
          usage.total = addStage(usage.total, u);
        },
      });

    spec = await callPlan();
    publish(jobId, {
      type: "log",
      message: `Plan: rules=${spec.rules.length}, ui=${spec.ui_elements.length}, entry=${spec.entry_points.length}, prohibitions=${spec.prohibitions.length}, transitions=${spec.state_transitions.length}, ui_states=${spec.ui_states.length}, neg=${spec.negative_scenarios.length}, open=${spec.open_questions.length}${usage.plan ? `, tokens=${usage.plan.total}` : ""}`,
    });

    // Sanity-retry. gpt-5.4-mini has measurable variance (~10–20% of runs)
    // where it returns the top of the spec — feature_summary, in_scope,
    // ui_elements, entry_points — and silently skips rules / ui_states /
    // state_transitions / negative_scenarios / risk_areas. Downstream
    // generators then have nothing to work with. Detect that with a couple
    // of cheap structural checks and ask the model to redo it once,
    // pointing at the specific gaps.
    const missing: string[] = [];
    if (spec.rules.length === 0) missing.push("rules");
    if (spec.ui_states.length === 0) missing.push("ui_states");
    if (spec.state_transitions.length === 0 && spec.ui_states.length >= 2) {
      missing.push("state_transitions");
    }
    if (spec.negative_scenarios.length === 0) missing.push("negative_scenarios");
    if (spec.risk_areas.length === 0) missing.push("risk_areas");
    if (missing.length > 0) {
      publish(jobId, {
        type: "log",
        message: `Plan retry: критические разделы пусты — ${missing.join(", ")}. Повторяю с явным указанием на пропуски.`,
      });
      const remediation = [
        `Предыдущий ответ оказался неполным: пустые разделы — ${missing.join(", ")}.`,
        "",
        "Повтори анализ источников и верни ПОЛНЫЙ JSON с заполненными недостающими разделами.",
        "Каждый из перечисленных разделов обязан содержать хотя бы одну реальную запись для данной фичи (если фича не статическая страница).",
        "Не возвращай пустые массивы для перечисленных полей.",
      ].join("\n");
      try {
        const retried = await callPlan(remediation);
        // Accept the retry only if it actually improved at least one gap;
        // otherwise keep the original spec to avoid regressing on what was filled.
        const improved =
          retried.rules.length > spec.rules.length ||
          retried.ui_states.length > spec.ui_states.length ||
          retried.state_transitions.length > spec.state_transitions.length ||
          retried.negative_scenarios.length > spec.negative_scenarios.length ||
          retried.risk_areas.length > spec.risk_areas.length;
        if (improved) {
          spec = retried;
          publish(jobId, {
            type: "log",
            message: `Plan retry success: rules=${spec.rules.length}, ui_states=${spec.ui_states.length}, transitions=${spec.state_transitions.length}, neg=${spec.negative_scenarios.length}, risk=${spec.risk_areas.length}`,
          });
        } else {
          publish(jobId, {
            type: "log",
            message: "Plan retry: ничего нового не выписано, оставляю первый результат.",
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        publish(jobId, { type: "log", message: `Plan retry skipped: ${msg}` });
      }
    }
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

  return { spec, usage };
}

/**
 * Stages 2+ — given an existing RequirementsSpec, run the 5-way generator
 * fan-out, dedup, and critique (find + apply). Used by the two-phase pipeline:
 * after the user reviews/edits the spec from runPlanStage, this finishes the
 * job. Existing job.tokenUsage (typically containing the Plan-stage figures)
 * is read once and accumulated on top.
 */
export async function runDownstreamStages(
  args: RunDownstreamStagesArgs,
): Promise<TestCase[]> {
  const { jobId, jira, spec, llm, prisma, maxTokens } = args;
  const isWorkReasoning = capabilitiesFor(WORK_MODEL).reasoning === true;

  // Seed the local usage record with whatever the Plan-stage already persisted
  // so the final tokenUsage row reflects both phases together.
  const existing = await prisma.job
    .findUnique({ where: { id: jobId }, select: { tokenUsage: true } })
    .catch(() => null);
  const usage: TokenUsageRecord = mergeUsageRecord(existing?.tokenUsage);
  const persistUsage = () => persistUsageRecord(prisma, jobId, usage);

  // Stage 2 — Generate (specialised, parallel fan-out)
  //
  // Route the spec into per-category slices, then run one generator per slice
  // in parallel. Each generator stays narrowly focused on its testing
  // technique (boundary / business / negative / access / validation),
  // producing higher-quality coverage than a single monolithic prompt.
  // After fan-out, mergeCases() renumbers IDs sequentially across all slices.
  const slices = routeSpec(spec);
  usage.generate = {};
  const generatePerSlice: Partial<Record<GeneratorKey, StageUsage>> = {};

  const fanOut: Array<{ key: GeneratorKey; run: () => Promise<TestCase[]> }> = [];

  if (sliceHasWork.access(slices.access)) {
    fanOut.push({
      key: "access",
      run: () =>
        llm
          .generateStructured({
            schema: TestCaseEnvelopeSchema,
            schemaName: "TestCaseEnvelope.Access",
            messages: buildAccessPrompt({ jiraKey: jira.key, slice: slices.access }),
            model: WORK_MODEL,
            maxTokens: stageBudget(maxTokens, 3000, isWorkReasoning),
            temperature: 0.4,
            onUsage: (u) => {
              generatePerSlice.access = addStage(emptyStage(), u);
              usage.total = addStage(usage.total, u);
            },
          })
          .then((r) => r.test_cases),
    });
  }
  if (sliceHasWork.boundary(slices.boundary)) {
    fanOut.push({
      key: "boundary",
      run: () =>
        llm
          .generateStructured({
            schema: TestCaseEnvelopeSchema,
            schemaName: "TestCaseEnvelope.Boundary",
            messages: buildBoundaryPrompt({ jiraKey: jira.key, slice: slices.boundary }),
            model: WORK_MODEL,
            maxTokens,
            temperature: 0.3,
            onUsage: (u) => {
              generatePerSlice.boundary = addStage(emptyStage(), u);
              usage.total = addStage(usage.total, u);
            },
          })
          .then((r) => r.test_cases),
    });
  }
  if (sliceHasWork.business(slices.business)) {
    fanOut.push({
      key: "business",
      run: () =>
        llm
          .generateStructured({
            schema: TestCaseEnvelopeSchema,
            schemaName: "TestCaseEnvelope.Business",
            messages: buildBusinessPrompt({ jiraKey: jira.key, slice: slices.business }),
            model: WORK_MODEL,
            maxTokens,
            temperature: 0.4,
            onUsage: (u) => {
              generatePerSlice.business = addStage(emptyStage(), u);
              usage.total = addStage(usage.total, u);
            },
          })
          .then((r) => r.test_cases),
    });
  }
  if (sliceHasWork.negative(slices.negative)) {
    fanOut.push({
      key: "negative",
      run: () =>
        llm
          .generateStructured({
            schema: TestCaseEnvelopeSchema,
            schemaName: "TestCaseEnvelope.Negative",
            messages: buildNegativePrompt({ jiraKey: jira.key, slice: slices.negative }),
            model: WORK_MODEL,
            maxTokens: stageBudget(maxTokens, 3500, isWorkReasoning),
            temperature: 0.4,
            onUsage: (u) => {
              generatePerSlice.negative = addStage(emptyStage(), u);
              usage.total = addStage(usage.total, u);
            },
          })
          .then((r) => r.test_cases),
    });
  }
  if (sliceHasWork.validation(slices.validation)) {
    fanOut.push({
      key: "validation",
      run: () =>
        llm
          .generateStructured({
            schema: TestCaseEnvelopeSchema,
            schemaName: "TestCaseEnvelope.Validation",
            messages: buildValidationPrompt({
              jiraKey: jira.key,
              slice: slices.validation,
            }),
            model: WORK_MODEL,
            maxTokens: stageBudget(maxTokens, 2500, isWorkReasoning),
            temperature: 0.3,
            onUsage: (u) => {
              generatePerSlice.validation = addStage(emptyStage(), u);
              usage.total = addStage(usage.total, u);
            },
          })
          .then((r) => r.test_cases),
    });
  }

  // Run all generators concurrently. If one fails, the rest still contribute
  // — we surface the failure as a log event but don't blow up the whole job.
  const settled = await Promise.allSettled(fanOut.map((f) => f.run()));
  const groups: Array<{ source: string; cases: TestCase[] }> = [];
  for (let i = 0; i < settled.length; i++) {
    const entry = fanOut[i];
    const res = settled[i];
    if (!entry || !res) continue;
    const key = entry.key;
    if (res.status === "fulfilled") {
      groups.push({ source: key, cases: res.value });
      publish(jobId, {
        type: "log",
        message: `Generate.${key}: ${res.value.length} кейсов${generatePerSlice[key] ? `, tokens=${generatePerSlice[key]?.total}` : ""}`,
      });
    } else {
      const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
      publish(jobId, {
        type: "log",
        message: `Generate.${key} failed: ${msg}`,
      });
    }
  }

  const generated = { test_cases: mergeCases(jira.key, groups) };

  // Aggregate per-slice usage into the parent record.
  const generateTotal = Object.values(generatePerSlice).reduce(
    (acc, u) => (u ? addStage(acc, { promptTokens: u.prompt, completionTokens: u.completion, totalTokens: u.total }) : acc),
    emptyStage(),
  );
  usage.generate = { ...generatePerSlice, total: generateTotal };

  publish(jobId, {
    type: "log",
    message: `Generate: ${generated.test_cases.length} кейсов всего (${groups.map((g) => `${g.source}=${g.cases.length}`).join(", ")}), tokens=${generateTotal.total}`,
  });
  await persistUsage();

  // Stage 2b — Dedup (cross-generator)
  //
  // The fan-out can produce overlapping cases — e.g. business writes a
  // state_transition case for «after submit the form swaps view», and the
  // same invariant gets restated as a prohibition «нельзя редактировать
  // после сохранения» from a different generator. A single LLM call here
  // identifies duplicates / mergeable pairs; we then apply the verdict
  // deterministically in TS (no LLM rewrite) so we don't introduce
  // fabricated content. Failure is non-fatal — we fall back to the merged
  // list as-is.
  let dedupedCases = generated.test_cases;
  try {
    const dedupMessages = buildDedupPrompt({
      jiraKey: jira.key,
      spec,
      cases: dedupedCases,
    });
    const verdict = await llm.generateStructured({
      schema: DedupVerdictSchema,
      schemaName: "DedupVerdict",
      messages: dedupMessages,
      model: WORK_MODEL,
      maxTokens: stageBudget(maxTokens, 2500, isWorkReasoning),
      temperature: 0.1,
      onUsage: (u) => {
        usage.dedup = addStage(usage.dedup ?? emptyStage(), u);
        usage.total = addStage(usage.total, u);
      },
    });
    const applied = applyDedup(jira.key, generated.test_cases, verdict);
    dedupedCases = applied.cases;
    publish(jobId, {
      type: "log",
      message: `Dedup: ${generated.test_cases.length} → ${dedupedCases.length} (удалено ${applied.droppedIds.length}: drops=${verdict.drops.length}, merges=${verdict.merges.length})${usage.dedup ? `, tokens=${usage.dedup.total}` : ""}`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    publish(jobId, { type: "log", message: `Dedup skipped: ${msg}` });
  }
  await persistUsage();

  // Stage 3 — Critique (two-pass: find issues, then apply fixes)
  let finalCases = dedupedCases;
  try {
    // Stage 3a — find issues
    const findMessages = buildCritiqueFindPrompt({
      jiraKey: jira.key,
      spec,
      cases: dedupedCases,
    });
    const found: CritiqueIssueList = await llm.generateStructured({
      schema: CritiqueIssueListSchema,
      schemaName: "CritiqueIssueList",
      messages: findMessages,
      model: WORK_MODEL,
      maxTokens: stageBudget(maxTokens, 3000, isWorkReasoning),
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
      cases: dedupedCases,
      issues: found.issues,
    });
    const critiqued = await llm.generateStructured({
      schema: TestCaseEnvelopeSchema,
      schemaName: "TestCaseEnvelope",
      messages: critiqueMessages,
      model: WORK_MODEL,
      maxTokens,
      temperature: 0.2,
      onUsage: (u) => {
        usage.critique = addStage(usage.critique ?? emptyStage(), u);
        usage.total = addStage(usage.total, u);
      },
    });
    const before = dedupedCases.length;
    const after = critiqued.test_cases.length;
    const beforeIds = new Set(dedupedCases.map((c) => c.id));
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

/**
 * Convenience entrypoint that combines runPlanStage + runDownstreamStages.
 * Kept for backward compatibility with callers (and tests) that want the
 * single-call "do everything" semantics. The HTTP pipeline does NOT use this
 * — it calls the two stages separately so the user can review/edit the spec
 * between them.
 */
export async function generateTestCases(args: GenerateTestCasesArgs): Promise<TestCase[]> {
  const { precomputedSpec, ...rest } = args;
  let spec: RequirementsSpec;
  if (precomputedSpec) {
    spec = precomputedSpec;
    publish(args.jobId, {
      type: "log",
      message: `Plan: skipped, using saved spec (rules=${spec.rules.length}, ui=${spec.ui_elements.length}, entry=${spec.entry_points.length})`,
    });
  } else {
    const result = await runPlanStage(rest);
    spec = result.spec;
  }
  return runDownstreamStages({
    jobId: rest.jobId,
    jira: rest.jira,
    spec,
    llm: rest.llm,
    prisma: rest.prisma,
    maxTokens: rest.maxTokens,
  });
}
