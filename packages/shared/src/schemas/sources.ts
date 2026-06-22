import { z } from "zod";

export const SourceTypeSchema = z.enum(["jira", "confluence", "figma"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const LLM_MODELS = [
  "gpt-4o",
  "gpt-4.1-mini",
  "mimo-v2.5",
  "gemini-2.5-flash",
  "gpt-5.4-nano",
  "gpt-5-mini",
  "gpt-5.4-mini",
] as const;
export const LlmModelSchema = z.enum(LLM_MODELS);
export type LlmModel = z.infer<typeof LlmModelSchema>;

export const GenerateRequestSchema = z.object({
  jiraUrl: z.string().url(),
  confluenceUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  figmaUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  model: LlmModelSchema.optional(),
});
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export const GenerateResponseSchema = z.object({
  jobId: z.string().uuid(),
});
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>;
