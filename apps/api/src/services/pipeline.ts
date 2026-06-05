import type { PrismaClient } from "@prisma/client";
import { type GenerateRequest, type TestCase } from "@tk/shared";
import type { Config } from "../config.js";
import type { LLMClient } from "../llm/LLMClient.js";
import { fetchJiraIssue, parseJiraKey, type JiraIssue } from "./jira.service.js";
import { fetchConfluencePage } from "./confluence.service.js";
import { fetchFigmaFrames, type FigmaFrame } from "./figma.service.js";
import { publish } from "./jobRegistry.js";
import { MOCK_TEST_CASES } from "./mockCases.js";
import { generateTestCases } from "./generation.service.js";
import type { RequirementsSpec } from "../llm/prompts/v3/types.js";

export interface PipelineDeps {
  prisma: PrismaClient;
  config: Config;
  llm: LLMClient;
  /** When true, skip external API calls and return mock data. */
  useMocks?: boolean;
}

export async function runPipeline(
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
        publish(jobId, { type: "log", message: `Confluence пропущен: ${describeError(confluenceRes.reason)}` });
      }

      if (request.figmaUrl) {
        await updateStatus(prisma, jobId, "rendering_figma");
        publish(jobId, { type: "status", status: "rendering_figma" });
        try {
          figmaImages = await fetchFigmaFrames(request.figmaUrl, { config });
          publish(jobId, { type: "log", message: `Figma: ${figmaImages.length} макет(ов) загружено` });
        } catch (err) {
          publish(jobId, { type: "log", message: `Figma пропущен: ${describeError(err)}` });
        }
      }
    }

    await updateStatus(prisma, jobId, "calling_llm");
    publish(jobId, { type: "status", status: "calling_llm" });

    let cases: TestCase[];
    if (useMocks) {
      await new Promise((r) => setTimeout(r, 800));
      cases = MOCK_TEST_CASES;
    } else {
      cases = await generateTestCases({
        jobId,
        jira,
        confluenceMarkdown,
        figmaImages,
        llm,
        prisma,
        model: request.model ?? config.LLM_MODEL,
        maxTokens: config.LLM_MAX_TOKENS,
      });
    }

    await updateStatus(prisma, jobId, "persisting");
    publish(jobId, { type: "status", status: "persisting" });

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

async function updateStatus(prisma: PrismaClient, jobId: string, status: string) {
  await prisma.job.update({ where: { id: jobId }, data: { status } });
}

export interface RegenerateFromSpecArgs {
  jiraUrl: string;
  spec: RequirementsSpec;
  model?: string;
}

/**
 * Re-runs only Generate + Critique using a saved spec. No Jira / Confluence /
 * Figma fetches; no Plan-stage LLM call. Useful for fast iteration after the
 * user manually corrects the planSpec.
 */
export async function runRegenerateFromSpec(
  jobId: string,
  args: RegenerateFromSpecArgs,
  deps: PipelineDeps,
): Promise<void> {
  const { prisma, config, llm } = deps;
  try {
    const jiraKey = parseJiraKey(args.jiraUrl);

    await updateStatus(prisma, jobId, "calling_llm");
    publish(jobId, { type: "status", status: "calling_llm" });
    publish(jobId, {
      type: "log",
      message: `Regenerate from saved spec (Jira ${jiraKey})`,
    });

    const cases = await generateTestCases({
      jobId,
      jira: { key: jiraKey, summary: "", description: "" },
      precomputedSpec: args.spec,
      llm,
      prisma,
      model: args.model ?? config.LLM_MODEL,
      maxTokens: config.LLM_MAX_TOKENS,
    });

    await updateStatus(prisma, jobId, "persisting");
    publish(jobId, { type: "status", status: "persisting" });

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

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
