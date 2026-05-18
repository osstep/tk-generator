import { z } from "zod";

export const AllureExportRequestSchema = z.object({
  jobId: z.string().uuid(),
  testCaseIds: z.array(z.string()).min(1),
  component: z.string().min(1),
  page: z.string().min(1),
  feature: z.string().min(1),
});
export type AllureExportRequest = z.infer<typeof AllureExportRequestSchema>;

export const AllureExportResponseSchema = z.object({
  ok: z.literal(true),
  exported: z.number().int().nonnegative(),
  mocked: z.literal(true),
});
export type AllureExportResponse = z.infer<typeof AllureExportResponseSchema>;
