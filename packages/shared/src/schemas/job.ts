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
  error: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Job = z.infer<typeof JobSchema>;

export const ProgressEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), status: JobStatusSchema }),
  z.object({ type: z.literal("log"), message: z.string() }),
  z.object({ type: z.literal("done"), testCases: TestCaseListSchema }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type ProgressEvent = z.infer<typeof ProgressEventSchema>;
