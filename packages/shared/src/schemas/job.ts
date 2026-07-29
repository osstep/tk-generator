import { z } from "zod";
import { TestCaseListSchema } from "./testCase.js";
import { UploadedImageSchema } from "./sources.js";

export const JobStatusSchema = z.enum([
  "pending",
  "fetching_sources",
  "rendering_figma",
  // Fetching the MR diff and building the deterministic change-map + code
  // digest. Only entered when a mrUrl was supplied.
  "analyzing_code",
  "calling_llm",
  // Plan-stage finished and spec persisted; pipeline is paused waiting for the
  // user to review the spec and trigger case generation explicitly.
  "plan_ready",
  // After the user kicks off case generation on a plan_ready job — fan-out
  // generators + dedup + critique are running. Same job id continues.
  "generating_cases",
  "persisting",
  "done",
  "failed",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobSchema = z.object({
  id: z.string().uuid(),
  status: JobStatusSchema,
  // Nullable: manual-text jobs have no Jira URL.
  jiraUrl: z.string().url().nullable().optional(),
  jiraText: z.string().nullable().optional(),
  confluenceUrl: z.string().url().nullable().optional(),
  confluenceText: z.string().nullable().optional(),
  figmaUrl: z.string().url().nullable().optional(),
  // Uploaded mockup images (restored when reopening a job from history).
  figmaImages: z.array(UploadedImageSchema).nullable().optional(),
  mrUrl: z.string().url().nullable().optional(),
  testCases: TestCaseListSchema.default([]),
  planSpec: z.unknown().nullable().optional(),
  tokenUsage: z.unknown().nullable().optional(),
  error: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Job = z.infer<typeof JobSchema>;

export const JobSummarySchema = z.object({
  id: z.string().uuid(),
  status: JobStatusSchema,
  jiraUrl: z.string().url().nullable().optional(),
  jiraKey: z.string().nullable(),
  confluenceUrl: z.string().url().nullable().optional(),
  figmaUrl: z.string().url().nullable().optional(),
  mrUrl: z.string().url().nullable().optional(),
  caseCount: z.number().int().nonnegative(),
  error: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type JobSummary = z.infer<typeof JobSummarySchema>;

export const ProgressEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), status: JobStatusSchema }),
  z.object({ type: z.literal("log"), message: z.string() }),
  z.object({ type: z.literal("done"), testCases: TestCaseListSchema }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type ProgressEvent = z.infer<typeof ProgressEventSchema>;
