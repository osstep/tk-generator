import { describe, it, expect, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { LLMClient, GenerateStructuredOptions } from "../llm/LLMClient.js";
import { generateTestCases, runCodeDigestStage } from "./generation.service.js";
import type { RequirementsSpec } from "../llm/prompts/v3/types.js";
import type { ChangeMap } from "./changeMap.service.js";
import { createJobChannel } from "./jobRegistry.js";

const SPEC: RequirementsSpec = {
  feature_summary: "fixture",
  in_scope: ["x"],
  out_of_scope: [],
  actors: [{ role: "user", notes: "" }],
  entry_points: [{ path: "/x", constraint: "" }],
  ui_elements: [{ label: "f", kind: "text-field", constraints: "" }],
  rules: [
    {
      id: "FR-1",
      rule: "rule",
      boundaries: ["−1", "ровно", "+1"],
      test_category: "boundary",
    },
  ],
  prohibitions: [],
  state_transitions: [],
  // Fields below are populated with a single stub each so the Plan-stage
  // sanity-retry (which fires when rules/ui_states/negative_scenarios/
  // risk_areas are empty) does NOT trigger in tests.
  ui_states: [
    {
      name: "Editing",
      description: "stub",
      available_actions: [],
      visible_elements: [],
      entered_by: "entry",
      is_terminal: false,
    },
  ],
  negative_scenarios: [
    { trigger: "stub", expected: "stub", source: "inferred" },
  ],
  risk_areas: ["network"],
  open_questions: [],
};

// SPEC above triggers 4 generators (access + boundary + business + negative).
// The validation slice stays empty (no format/required rules), so the pipeline
// runs: Plan → 4 generators → Dedup → Critique.find → Critique.apply
// = 8 LLM calls total.
const EXPECTED_GENERATE_SCHEMAS = [
  "TestCaseEnvelope.Access",
  "TestCaseEnvelope.Boundary",
  "TestCaseEnvelope.Business",
  "TestCaseEnvelope.Negative",
];

const FAKE_CASES = [
  {
    id: "ТК-X-01",
    title: "case 1",
    priority: "High" as const,
    preconditions: [],
    steps: [{ action: "do", expected: "ok" }],
  },
];

interface FakeLlm extends LLMClient {
  calls: Array<{ schemaName: string; temperature?: number }>;
  /** Map schemaName -> value to return for that call. */
  responses: Map<string, unknown[]>;
  failOn?: string;
}

function makeLlm(responses: Record<string, unknown[]>, opts?: { failOn?: string }): FakeLlm {
  const calls: FakeLlm["calls"] = [];
  const map = new Map<string, unknown[]>();
  for (const [k, v] of Object.entries(responses)) map.set(k, [...v]);
  return {
    calls,
    responses: map,
    failOn: opts?.failOn,
    async generateStructured<T>(o: GenerateStructuredOptions<T>): Promise<T> {
      calls.push({ schemaName: o.schemaName, temperature: o.temperature });
      if (opts?.failOn === o.schemaName) {
        throw new Error(`scripted failure for ${o.schemaName}`);
      }
      o.onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
      const queue = map.get(o.schemaName);
      if (!queue || queue.length === 0) {
        throw new Error(`no scripted response for ${o.schemaName}`);
      }
      return queue.shift() as T;
    },
  };
}

function makePrisma() {
  const updates: Array<{ data: unknown }> = [];
  // The mock job mirrors the last persisted tokenUsage so runDownstreamStages
  // (which reads job.tokenUsage at start to accumulate on top of Plan) sees
  // a coherent value.
  const jobState: { tokenUsage: unknown } = { tokenUsage: null };
  const prisma = {
    job: {
      async update(args: { data: { tokenUsage?: unknown } }) {
        updates.push({ data: args.data });
        if (args.data?.tokenUsage !== undefined) {
          jobState.tokenUsage = args.data.tokenUsage;
        }
        return { id: "job-1" };
      },
      async findUnique() {
        return { id: "job-1", tokenUsage: jobState.tokenUsage };
      },
    },
  } as unknown as PrismaClient;
  return { prisma, updates };
}

describe("generateTestCases (v4 orchestrator)", () => {
  beforeEach(() => {
    createJobChannel("job-1");
  });

  it("runs Plan → fan-out generators → Dedup → Critique.find → Critique.apply in correct order", async () => {
    const llm = makeLlm({
      RequirementsSpec: [SPEC],
      "TestCaseEnvelope.Access": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Boundary": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Business": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Negative": [{ test_cases: FAKE_CASES }],
      DedupVerdict: [{ drops: [], merges: [] }],
      CritiqueIssueList: [{ issues: [] }],
      TestCaseEnvelope: [{ test_cases: FAKE_CASES }],
    });
    const { prisma } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      maxTokens: 8000,
    });
    const schemas = llm.calls.map((c) => c.schemaName);
    expect(schemas[0]).toBe("RequirementsSpec");
    // The generator calls run in parallel — order is non-deterministic, so
    // compare as sets. Slice covers the 4 fan-out calls.
    expect(schemas.slice(1, 5).sort()).toEqual([...EXPECTED_GENERATE_SCHEMAS].sort());
    expect(schemas.slice(5)).toEqual(["DedupVerdict", "CritiqueIssueList", "TestCaseEnvelope"]);
  });

  it("skips the Plan call when precomputedSpec is provided", async () => {
    const llm = makeLlm({
      "TestCaseEnvelope.Access": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Boundary": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Business": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Negative": [{ test_cases: FAKE_CASES }],
      DedupVerdict: [{ drops: [], merges: [] }],
      CritiqueIssueList: [{ issues: [] }],
      TestCaseEnvelope: [{ test_cases: FAKE_CASES }],
    });
    const { prisma } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "", description: "" },
      precomputedSpec: SPEC,
      llm,
      prisma,
      maxTokens: 8000,
    });
    expect(llm.calls.map((c) => c.schemaName)).not.toContain("RequirementsSpec");
  });

  it("gracefully degrades when one generator fails — uses the surviving slices", async () => {
    const llm = makeLlm(
      {
        RequirementsSpec: [SPEC],
        "TestCaseEnvelope.Boundary": [{ test_cases: FAKE_CASES }],
        "TestCaseEnvelope.Business": [{ test_cases: FAKE_CASES }],
        "TestCaseEnvelope.Negative": [{ test_cases: FAKE_CASES }],
        DedupVerdict: [{ drops: [], merges: [] }],
        CritiqueIssueList: [{ issues: [] }],
        TestCaseEnvelope: [{ test_cases: FAKE_CASES }],
      },
      { failOn: "TestCaseEnvelope.Access" },
    );
    const { prisma } = makePrisma();
    const result = await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      maxTokens: 8000,
    });
    expect(result).toEqual(FAKE_CASES);
  });

  it("falls back to merged Generate output when Critique.apply fails", async () => {
    const llm = makeLlm(
      {
        RequirementsSpec: [SPEC],
        "TestCaseEnvelope.Access": [{ test_cases: FAKE_CASES }],
        "TestCaseEnvelope.Boundary": [{ test_cases: FAKE_CASES }],
        "TestCaseEnvelope.Business": [{ test_cases: FAKE_CASES }],
        "TestCaseEnvelope.Negative": [{ test_cases: FAKE_CASES }],
        DedupVerdict: [{ drops: [], merges: [] }],
        CritiqueIssueList: [{ issues: [] }],
      },
      { failOn: "TestCaseEnvelope" },
    );
    const { prisma } = makePrisma();
    const result = await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      maxTokens: 8000,
    });
    // Four generators each return one case → merged list has 4 with
    // renumbered IDs.
    expect(result).toHaveLength(4);
    expect(result.map((c) => c.id)).toEqual([
      "ТК-X-1-01",
      "ТК-X-1-02",
      "ТК-X-1-03",
      "ТК-X-1-04",
    ]);
  });

  it("accumulates token usage per stage", async () => {
    const llm = makeLlm({
      RequirementsSpec: [SPEC],
      "TestCaseEnvelope.Access": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Boundary": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Business": [{ test_cases: FAKE_CASES }],
      "TestCaseEnvelope.Negative": [{ test_cases: FAKE_CASES }],
      DedupVerdict: [{ drops: [], merges: [] }],
      CritiqueIssueList: [{ issues: [] }],
      TestCaseEnvelope: [{ test_cases: FAKE_CASES }],
    });
    const { prisma, updates } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      maxTokens: 8000,
    });
    const final = updates[updates.length - 1]?.data as {
      tokenUsage?: { total: { total: number } };
    };
    // 8 LLM calls × 15 tokens = 120 (Plan + 4 generators + Dedup + Critique.find + Critique.apply)
    expect(final.tokenUsage?.total.total).toBe(15 * 8);
  });

  it("applies dedup verdict — drops cases listed in drops", async () => {
    const llm = makeLlm({
      RequirementsSpec: [SPEC],
      "TestCaseEnvelope.Access": [
        {
          test_cases: [
            { ...FAKE_CASES[0], id: "ТК-X-1-01", title: "access happy" },
          ],
        },
      ],
      "TestCaseEnvelope.Boundary": [
        {
          test_cases: [
            { ...FAKE_CASES[0], id: "ТК-X-1-02", title: "boundary case" },
          ],
        },
      ],
      "TestCaseEnvelope.Business": [{ test_cases: [] }],
      "TestCaseEnvelope.Negative": [{ test_cases: [] }],
      // Dedup drops the access case (renumbered ТК-X-1-01 after merge).
      DedupVerdict: [
        { drops: [{ case_id: "ТК-X-1-01", reason: "covered by boundary" }], merges: [] },
      ],
      CritiqueIssueList: [{ issues: [] }],
      // Critique.apply gets the deduped list of 1 case.
      TestCaseEnvelope: [
        {
          test_cases: [
            { ...FAKE_CASES[0], id: "ТК-X-1-01", title: "boundary case" },
          ],
        },
      ],
    });
    const { prisma } = makePrisma();
    const result = await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      maxTokens: 8000,
    });
    expect(result).toHaveLength(1);
    expect(result[0]?.title).toBe("boundary case");
  });
});

const CHANGE_MAP: ChangeMap = {
  mr: { title: "Add email validation", description: "adds max length + required" },
  files: [
    {
      path: "src/form.ts",
      changeType: "modified",
      language: "typescript",
      symbols: [],
      hunks: [],
    },
  ],
  stats: { totalFiles: 1, productFiles: 1, droppedFiles: 0 },
  truncated: false,
};

const FAKE_DIGEST = {
  changed_areas: ["email subscription form"],
  new_or_changed_fields: [
    {
      name: "email",
      location: "src/form.ts",
      validation: "email format, max 254 chars",
      required: true,
    },
  ],
  validation_rules: ["email must match RFC 5322"],
  error_handling: [{ trigger: "network 5xx on submit", behavior: "inline error, data kept" }],
  state_or_flow_changes: [],
  api_changes: [{ method: "POST", path: "/api/subscribe", notes: "" }],
  risk_flags: ["network"],
  divergences_from_requirements: [],
  notes: [],
};

describe("runCodeDigestStage (MR analysis)", () => {
  beforeEach(() => {
    createJobChannel("job-1");
  });

  it("calls the LLM once with the ImplementationDigest schema and returns digest + usage", async () => {
    const llm = makeLlm({ ImplementationDigest: [FAKE_DIGEST] });
    const { prisma } = makePrisma();
    const { digest, usage } = await runCodeDigestStage({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      changeMap: CHANGE_MAP,
      llm,
      prisma,
      maxTokens: 8000,
    });
    expect(llm.calls.map((c) => c.schemaName)).toEqual(["ImplementationDigest"]);
    expect(digest.new_or_changed_fields[0]?.name).toBe("email");
    // usage folded into both the dedicated bucket and the running total.
    expect(usage.code_digest?.total).toBe(15);
    expect(usage.total.total).toBe(15);
  });

  it("does NOT persist tokenUsage — the pipeline owns Plan-usage persistence", async () => {
    const llm = makeLlm({ ImplementationDigest: [FAKE_DIGEST] });
    const { prisma, updates } = makePrisma();
    await runCodeDigestStage({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      changeMap: CHANGE_MAP,
      llm,
      prisma,
      maxTokens: 8000,
    });
    expect(updates).toHaveLength(0);
  });
});
