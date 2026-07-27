import { z } from "zod";

export const SourceTypeSchema = z.enum(["jira", "confluence", "figma", "mr"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

/**
 * A mockup image supplied directly by the user (instead of a Figma URL).
 * `dataUrl` is a base64 `data:image/...` URI — it flows through the pipeline
 * exactly like a Figma-rendered frame (see FigmaFrame / FigmaImage) and is
 * attached to the vision request as an `image_url` part.
 */
export const UploadedImageSchema = z.object({
  name: z.string(),
  dataUrl: z.string().startsWith("data:image/"),
});
export type UploadedImage = z.infer<typeof UploadedImageSchema>;

const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  schema.optional().or(z.literal("").transform(() => undefined));

export const GenerateRequestSchema = z
  .object({
    // Jira is the only mandatory source, satisfied by EITHER a link OR raw
    // pasted text (see refine below). When jiraText is present the pipeline
    // skips the Jira REST fetch entirely.
    jiraUrl: emptyToUndefined(z.string().url()),
    jiraText: z.string().trim().min(1).optional(),
    confluenceUrl: emptyToUndefined(z.string().url()),
    // Raw Confluence text pasted by the user — bypasses the Confluence fetch.
    confluenceText: z.string().trim().min(1).optional(),
    figmaUrl: emptyToUndefined(z.string().url()),
    // Mockup images uploaded by the user — bypass the Figma nodes/images API.
    figmaImages: z.array(UploadedImageSchema).optional(),
    // Optional GitLab merge-request URL. When present, the pipeline fetches the
    // MR diff, builds a deterministic change-map, and folds implementation facts
    // into the RequirementsSpec. Non-fatal if fetching/analysis fails.
    mrUrl: emptyToUndefined(z.string().url()),
  })
  .refine((v) => Boolean(v.jiraUrl) || Boolean(v.jiraText), {
    message: "Укажите ссылку на Jira или вставьте текст задачи.",
    path: ["jiraUrl"],
  });
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export const GenerateResponseSchema = z.object({
  jobId: z.string().uuid(),
});
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>;
