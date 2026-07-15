import { z } from "zod";

export const SourceTypeSchema = z.enum(["jira", "confluence", "figma", "mr"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const GenerateRequestSchema = z.object({
  jiraUrl: z.string().url(),
  confluenceUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  figmaUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  // Optional GitLab merge-request URL. When present, the pipeline fetches the
  // MR diff, builds a deterministic change-map, and folds implementation facts
  // into the RequirementsSpec. Non-fatal if fetching/analysis fails.
  mrUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
});
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export const GenerateResponseSchema = z.object({
  jobId: z.string().uuid(),
});
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>;
