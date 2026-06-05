import { z } from "zod";

export const AllureCfFieldSchema = z.enum(["component", "page", "feature"]);
export type AllureCfField = z.infer<typeof AllureCfFieldSchema>;

export const AllureCfValueSchema = z.object({ id: z.number(), name: z.string() });
export type AllureCfValue = z.infer<typeof AllureCfValueSchema>;

export const AllureExportRequestSchema = z.object({
  jobId: z.string().uuid(),
  testCaseIds: z.array(z.string()).min(1),
  component: z.string().min(1),
  page: z.string().min(1),
  feature: z.string().min(1),
  dryRun: z.boolean().optional(),
});
export type AllureExportRequest = z.infer<typeof AllureExportRequestSchema>;

export const AllureExportErrorSchema = z.object({
  testCaseId: z.string(),
  message: z.string(),
});
export type AllureExportError = z.infer<typeof AllureExportErrorSchema>;

export const AllureExportResponseSchema = z.object({
  ok: z.literal(true),
  exported: z.number().int().nonnegative(),
  mocked: z.boolean(),
  createdIds: z.array(z.number()).optional(),
  errors: z.array(AllureExportErrorSchema).optional(),
});
export type AllureExportResponse = z.infer<typeof AllureExportResponseSchema>;
