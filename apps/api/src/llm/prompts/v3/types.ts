import { z } from "zod";

/** Coerce any LLM-shaped value (object, array, null, number) into a string. */
const FlexibleString = z.preprocess((v) => {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}, z.string());

const FlexibleStringArray = z.preprocess((v) => {
  if (v == null) return [];
  if (Array.isArray(v)) {
    return v.map((it) => {
      if (it == null) return "";
      if (typeof it === "string") return it;
      try {
        return JSON.stringify(it);
      } catch {
        return String(it);
      }
    });
  }
  if (typeof v === "string") return [v];
  return [];
}, z.array(z.string()));

/**
 * Structured representation of the feature being tested, extracted from
 * Jira + Figma in stage 1 (Plan) and consumed as the only source of truth
 * by stages 2 (Generate) and 3 (Critique).
 *
 * Most "free-form description" fields tolerate the LLM returning objects
 * or arrays in addition to strings — see FlexibleString / FlexibleStringArray.
 */
export const RequirementsSpecSchema = z.object({
  feature_summary: FlexibleString.default(""),
  in_scope: FlexibleStringArray.default([]),
  out_of_scope: FlexibleStringArray.default([]),
  actors: z
    .array(
      z.object({
        role: FlexibleString.default(""),
        notes: FlexibleString.default(""),
      }),
    )
    .default([]),
  entry_points: z
    .array(
      z.object({
        path: FlexibleString.default(""),
        constraint: FlexibleString.default(""),
      }),
    )
    .default([]),
  ui_elements: z
    .array(
      z.object({
        label: FlexibleString.default(""),
        kind: FlexibleString.default(""),
        constraints: FlexibleString.default(""),
      }),
    )
    .default([]),
  rules: z
    .array(
      z.object({
        id: FlexibleString.default(""),
        rule: FlexibleString.default(""),
        boundaries: FlexibleStringArray.default([]),
      }),
    )
    .default([]),
  prohibitions: FlexibleStringArray.default([]),
  state_transitions: z
    .array(
      z.object({
        trigger: FlexibleString.default(""),
        result: FlexibleString.default(""),
      }),
    )
    .default([]),
  open_questions: FlexibleStringArray.default([]),
});

export type RequirementsSpec = z.infer<typeof RequirementsSpecSchema>;

export interface JiraInput {
  key: string;
  summary: string;
  description: string;
  acceptanceCriteria?: string;
}

export interface FigmaImage {
  name: string;
  dataUrl: string;
}
