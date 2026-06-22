import type { RequirementsSpec } from "../v3/types.js";

/**
 * Deterministic, programmatic split of a RequirementsSpec into per-generator
 * slices. No LLM here on purpose — categories are derivable from the spec
 * shape, and an LLM router would only add latency, cost and non-determinism.
 *
 * Every slice is a *subset view* of the original spec — feature_summary,
 * actors, in_scope, out_of_scope and open_questions stay in every slice so
 * each generator has enough context. The differentiator is which rules /
 * transitions / prohibitions / negative scenarios it sees.
 */
export interface SpecSlices {
  access: AccessSlice;
  boundary: BoundarySlice;
  business: BusinessSlice;
  negative: NegativeSlice;
  validation: ValidationSlice;
}

type Base = Pick<
  RequirementsSpec,
  | "feature_summary"
  | "in_scope"
  | "out_of_scope"
  | "actors"
  | "open_questions"
>;

export interface AccessSlice extends Base {
  entry_points: RequirementsSpec["entry_points"];
  /** Prohibitions related to access / role, kept for context. */
  prohibitions: RequirementsSpec["prohibitions"];
}

export interface BoundarySlice extends Base {
  ui_elements: RequirementsSpec["ui_elements"];
  rules: RequirementsSpec["rules"];
}

export interface BusinessSlice extends Base {
  ui_elements: RequirementsSpec["ui_elements"];
  rules: RequirementsSpec["rules"];
  prohibitions: RequirementsSpec["prohibitions"];
  state_transitions: RequirementsSpec["state_transitions"];
  /**
   * Все UI-состояния фичи (Editing / Scheduled / Sent и т.п.). Business
   * генератор должен написать кейс на каждое состояние, особенно на
   * терминальные и попадающие туда по time-based триггеру.
   */
  ui_states: RequirementsSpec["ui_states"];
}

export interface NegativeSlice extends Base {
  ui_elements: RequirementsSpec["ui_elements"];
  negative_scenarios: RequirementsSpec["negative_scenarios"];
  risk_areas: RequirementsSpec["risk_areas"];
  /**
   * Existing state_transitions are passed as *context* so the negative
   * generator can describe the moment when the infrastructure failure
   * occurs (e.g. "сеть падает в момент сабмита"). It does NOT write cases
   * for the transitions themselves — that's the business slice.
   */
  state_transitions: RequirementsSpec["state_transitions"];
}

export interface ValidationSlice extends Base {
  ui_elements: RequirementsSpec["ui_elements"];
  rules: RequirementsSpec["rules"];
}

export function routeSpec(spec: RequirementsSpec): SpecSlices {
  const base: Base = {
    feature_summary: spec.feature_summary,
    in_scope: spec.in_scope,
    out_of_scope: spec.out_of_scope,
    actors: spec.actors,
    open_questions: spec.open_questions,
  };

  const boundaryRules = spec.rules.filter((r) => r.test_category === "boundary");
  const businessRules = spec.rules.filter((r) => r.test_category === "business");
  const validationRules = spec.rules.filter(
    (r) => r.test_category === "format" || r.test_category === "required",
  );

  return {
    access: {
      ...base,
      entry_points: spec.entry_points,
      prohibitions: spec.prohibitions,
    },
    boundary: {
      ...base,
      ui_elements: spec.ui_elements,
      rules: boundaryRules,
    },
    business: {
      ...base,
      ui_elements: spec.ui_elements,
      rules: businessRules,
      prohibitions: spec.prohibitions,
      state_transitions: spec.state_transitions,
      ui_states: spec.ui_states,
    },
    negative: {
      ...base,
      ui_elements: spec.ui_elements,
      negative_scenarios: spec.negative_scenarios,
      risk_areas: spec.risk_areas,
      state_transitions: spec.state_transitions,
    },
    validation: {
      ...base,
      ui_elements: spec.ui_elements,
      rules: validationRules,
    },
  };
}

/**
 * Per-slice predicates for "is there anything to generate?" Skipping an empty
 * slice avoids paying for an LLM call that has nothing to cover.
 */
export const sliceHasWork = {
  access: (s: AccessSlice) => s.entry_points.length > 0,
  boundary: (s: BoundarySlice) => s.rules.length > 0,
  business: (s: BusinessSlice) =>
    s.rules.length > 0 ||
    s.state_transitions.length > 0 ||
    s.prohibitions.length > 0 ||
    s.ui_states.length > 0,
  negative: (s: NegativeSlice) => s.negative_scenarios.length > 0,
  validation: (s: ValidationSlice) => s.rules.length > 0,
};
