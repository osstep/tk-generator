import type { PrismaClient } from "@prisma/client";
import { type GenerateRequest, type TestCase } from "@tk/shared";
import type { Config } from "../config.js";
import type { LLMClient } from "../llm/LLMClient.js";
import { fetchJiraIssue, parseJiraKey, type JiraIssue } from "./jira.service.js";
import { fetchConfluencePage } from "./confluence.service.js";
import { fetchFigmaFrames, type FigmaFrame } from "./figma.service.js";
import { parseMrUrl, fetchMr, fetchFileAtRef } from "./gitlab.service.js";
import { buildChangeMap } from "./changeMap.service.js";
import { publish } from "./jobRegistry.js";
import { MOCK_TEST_CASES } from "./mockCases.js";
import {
  runPlanStage,
  runDownstreamStages,
  runCodeDigestStage,
} from "./generation.service.js";
import {
  RequirementsSpecSchema,
  type RequirementsSpec,
} from "../llm/prompts/v3/types.js";
import type { ImplementationDigest } from "../llm/prompts/v4/code-digest.js";

export interface PipelineDeps {
  prisma: PrismaClient;
  config: Config;
  llm: LLMClient;
  /** When true, skip external API calls and return mock data. */
  useMocks?: boolean;
}

/**
 * Phase 1 — fetch sources + Plan only. Stops with status `plan_ready` so the
 * user can review (and optionally edit) the extracted RequirementsSpec
 * before kicking off the expensive downstream generators via runGenerateCases.
 *
 * In mock mode, we skip the LLM entirely and immediately move the job to
 * `done` with the canned mock cases — there's no spec to review.
 */
export async function runPlanOnly(
  jobId: string,
  request: GenerateRequest,
  deps: PipelineDeps,
): Promise<void> {
  const { prisma, config, llm, useMocks } = deps;
  try {
    await updateStatus(prisma, jobId, "fetching_sources");
    publish(jobId, { type: "status", status: "fetching_sources" });

    let jira: JiraIssue;
    let confluenceMarkdown: string | undefined;
    let figmaImages: FigmaFrame[] = [];
    let implementationDigest: ImplementationDigest | undefined;

    if (useMocks) {
      jira = {
        key: parseJiraKey(request.jiraUrl),
        summary: "Mock summary for " + request.jiraUrl,
        description: "Mock description (no external calls).",
      };
      confluenceMarkdown = request.confluenceUrl ? "Mock confluence content." : undefined;
    } else {
      const [jiraRes, confluenceRes] = await Promise.allSettled([
        fetchJiraIssue(request.jiraUrl, { config }),
        request.confluenceUrl
          ? fetchConfluencePage(request.confluenceUrl, { config })
          : Promise.resolve(undefined),
      ]);

      if (jiraRes.status === "rejected") throw jiraRes.reason;
      jira = jiraRes.value;
      publish(jobId, { type: "log", message: `Jira ${jira.key}: ${jira.summary}` });

      if (confluenceRes.status === "fulfilled" && confluenceRes.value) {
        confluenceMarkdown = confluenceRes.value;
        publish(jobId, { type: "log", message: "Confluence: страница загружена" });
      } else if (confluenceRes.status === "rejected") {
        publish(jobId, {
          type: "log",
          message: `Confluence пропущен: ${describeError(confluenceRes.reason)}`,
        });
      }

      if (request.figmaUrl) {
        await updateStatus(prisma, jobId, "rendering_figma");
        publish(jobId, { type: "status", status: "rendering_figma" });
        try {
          figmaImages = await fetchFigmaFrames(request.figmaUrl, { config });
          publish(jobId, {
            type: "log",
            message: `Figma: ${figmaImages.length} макет(ов) загружено`,
          });
        } catch (err) {
          publish(jobId, {
            type: "log",
            message: `Figma пропущен: ${describeError(err)}`,
          });
        }
      }

      if (request.mrUrl) {
        await updateStatus(prisma, jobId, "analyzing_code");
        publish(jobId, { type: "status", status: "analyzing_code" });
        try {
          const { projectPath } = parseMrUrl(request.mrUrl);
          const mr = await fetchMr(request.mrUrl, { config });
          const changeMap = await buildChangeMap({
            meta: mr,
            files: mr.files,
            maxDiffChars: config.GITLAB_MAX_DIFF_CHARS,
            getFileSource: (p, ref) => fetchFileAtRef(projectPath, p, ref, { config }),
          });
          publish(jobId, {
            type: "log",
            message: `Code: ${changeMap.stats.productFiles}/${changeMap.stats.totalFiles} продуктовых файлов${changeMap.truncated ? " (усечено по лимиту)" : ""}`,
          });
          const { digest } = await runCodeDigestStage({
            jobId,
            jira,
            changeMap,
            llm,
            prisma,
            maxTokens: config.LLM_MAX_TOKENS,
          });
          implementationDigest = digest;
          // Debug snapshot of the deterministic map + digest. Not surfaced in
          // the UI; folded into the spec via the Plan prompt.
          await prisma.job
            .update({
              where: { id: jobId },
              data: { mrDigest: { changeMap, digest } as unknown as object },
            })
            .catch(() => {});
        } catch (err) {
          publish(jobId, {
            type: "log",
            message: `MR пропущен: ${describeError(err)}`,
          });
        }
      }
    }

    if (useMocks) {
      // Mock mode bypasses the spec review step — no spec to review when the
      // cases are canned. Immediately finalise the job with mock cases.
      await updateStatus(prisma, jobId, "calling_llm");
      publish(jobId, { type: "status", status: "calling_llm" });
      await new Promise((r) => setTimeout(r, 800));
      await persistCases(prisma, jobId, MOCK_TEST_CASES);
      await updateStatus(prisma, jobId, "done");
      publish(jobId, { type: "done", testCases: MOCK_TEST_CASES });
      return;
    }

    await updateStatus(prisma, jobId, "calling_llm");
    publish(jobId, { type: "status", status: "calling_llm" });

    await runPlanStage({
      jobId,
      jira,
      confluenceMarkdown,
      figmaImages,
      implementationDigest,
      llm,
      prisma,
      maxTokens: config.LLM_MAX_TOKENS,
    });

    await updateStatus(prisma, jobId, "plan_ready");
    publish(jobId, { type: "status", status: "plan_ready" });
  } catch (err) {
    const message = describeError(err);
    await prisma.job.update({
      where: { id: jobId },
      data: { status: "failed", error: message },
    });
    publish(jobId, { type: "error", message });
  }
}

export interface RunGenerateCasesArgs {
  /** Optional override; if absent, the persisted job.planSpec is used. */
  spec?: RequirementsSpec;
}

/**
 * Phase 2 — given a job that already has a persisted planSpec (typically in
 * status `plan_ready` after runPlanOnly), run the 5-way generator fan-out +
 * dedup + critique on the SAME job. Overwrites any existing test_cases.
 *
 * Idempotent: invoking it again on a `done` job re-runs the downstream
 * stages from the saved spec — useful if the user edits the spec and wants
 * fresh cases without re-fetching sources.
 */
export async function runGenerateCases(
  jobId: string,
  args: RunGenerateCasesArgs,
  deps: PipelineDeps,
): Promise<void> {
  const { prisma, config, llm } = deps;
  try {
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new Error("Job not found");
    const candidate = args.spec ?? job.planSpec;
    const parsed = RequirementsSpecSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new Error(
        "Job has no valid planSpec — run a full generation (Plan) first.",
      );
    }
    const spec = parsed.data;
    const jiraKey = parseJiraKey(job.jiraUrl);

    await updateStatus(prisma, jobId, "generating_cases");
    publish(jobId, { type: "status", status: "generating_cases" });
    publish(jobId, {
      type: "log",
      message: `Generate cases from saved spec (Jira ${jiraKey}, rules=${spec.rules.length}, ui_states=${spec.ui_states.length})`,
    });

    const cases = await runDownstreamStages({
      jobId,
      jira: { key: jiraKey, summary: "", description: "" },
      spec,
      llm,
      prisma,
      maxTokens: config.LLM_MAX_TOKENS,
    });

    await updateStatus(prisma, jobId, "persisting");
    publish(jobId, { type: "status", status: "persisting" });
    await persistCases(prisma, jobId, cases);

    await updateStatus(prisma, jobId, "done");
    publish(jobId, { type: "done", testCases: cases });
  } catch (err) {
    const message = describeError(err);
    await prisma.job.update({
      where: { id: jobId },
      data: { status: "failed", error: message },
    });
    publish(jobId, { type: "error", message });
  }
}

async function persistCases(
  prisma: PrismaClient,
  jobId: string,
  cases: TestCase[],
): Promise<void> {
  await prisma.testCase.deleteMany({ where: { jobId } });
  await prisma.testCase.createMany({
    data: cases.map((tc, i) => ({
      jobId,
      externalId: tc.id,
      title: tc.title,
      priority: tc.priority,
      preconditions: tc.preconditions,
      steps: tc.steps as unknown as object,
      position: i,
    })),
  });
}

async function updateStatus(prisma: PrismaClient, jobId: string, status: string) {
  await prisma.job.update({ where: { id: jobId }, data: { status } });
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
