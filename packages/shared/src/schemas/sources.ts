import { z } from "zod";

export const SourceTypeSchema = z.enum(["jira", "confluence", "figma"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const GenerateRequestSchema = z.object({
  jiraUrl: z.string().url(),
  confluenceUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  figmaUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
});
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export const GenerateResponseSchema = z.object({
  jobId: z.string().uuid(),
});
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>;
