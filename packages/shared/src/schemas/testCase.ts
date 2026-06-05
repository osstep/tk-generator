import { z } from "zod";

export const PrioritySchema = z.enum(["Highest", "High", "Medium", "Low", "Lowest"]);
export type Priority = z.infer<typeof PrioritySchema>;

export const TestStepSchema = z.object({
  action: z.string().min(1),
  expected: z.string().nullable().optional(),
});
export type TestStep = z.infer<typeof TestStepSchema>;

export const TestCaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  priority: PrioritySchema,
  preconditions: z.array(z.string()),
  steps: z.array(TestStepSchema).min(1),
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const TestCaseListSchema = z.array(TestCaseSchema);
