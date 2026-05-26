import { z } from "zod";
import { TestCaseListSchema } from "./testCase.js";

export const JobStatusSchema = z.enum([
  "pending",
  "fetching_sources",
  "rendering_figma",
  "calling_llm",
  "persisting",
  "done",
  "failed",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobSchema = z.object({
  id: z.string().uuid(),
  status: JobStatusSchema,
  jiraUrl: z.string().url(),
  confluenceUrl: z.string().url().nullable().optional(),
  figmaUrl: z.string().url().nullable().optional(),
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
  jiraUrl: z.string().url(),
  jiraKey: z.string().nullable(),
  confluenceUrl: z.string().url().nullable().optional(),
  figmaUrl: z.string().url().nullable().optional(),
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
