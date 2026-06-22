import { describe, it, expect, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { LLMClient, GenerateStructuredOptions } from "../llm/LLMClient.js";
import { generateTestCases } from "./generation.service.js";
import type { RequirementsSpec } from "../llm/prompts/v3/types.js";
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
  negative_scenarios: [],
  risk_areas: [],
  open_questions: [],
};

const FAKE_CASES = [
  { id: "ТК-X-01", title: "case 1", priority: "High" as const, preconditions: [], steps: [{ action: "do", expected: "ok" }] },
];

interface FakeLlm extends LLMClient {
  calls: Array<{ schemaName: string; temperature?: number }>;
  scriptedResults: unknown[];
  failOn?: string;
}

function makeLlm(scripted: unknown[], opts?: { failOn?: string }): FakeLlm {
  const calls: FakeLlm["calls"] = [];
  return {
    calls,
    scriptedResults: scripted,
    failOn: opts?.failOn,
    async generateStructured<T>(o: GenerateStructuredOptions<T>): Promise<T> {
      calls.push({ schemaName: o.schemaName, temperature: o.temperature });
      if (opts?.failOn === o.schemaName) {
        throw new Error(`scripted failure for ${o.schemaName}`);
      }
      o.onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
      const next = scripted.shift();
      return next as T;
    },
  };
}

function makePrisma() {
  const updates: Array<{ data: unknown }> = [];
  const prisma = {
    job: {
      async update(args: { data: unknown }) {
        updates.push({ data: args.data });
        return { id: "job-1" };
      },
    },
  } as unknown as PrismaClient;
  return { prisma, updates };
}

describe("generateTestCases (v3 orchestrator)", () => {
  beforeEach(() => {
    createJobChannel("job-1");
  });

  it("runs all 4 LLM calls in order (Plan → Generate → Critique.find → Critique.apply)", async () => {
    const llm = makeLlm([SPEC, { test_cases: FAKE_CASES }, { issues: [] }, { test_cases: FAKE_CASES }]);
    const { prisma } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      model: "gpt-4.1-mini",
      maxTokens: 8000,
    });
    expect(llm.calls.map((c) => c.schemaName)).toEqual([
      "RequirementsSpec",
      "TestCaseEnvelope",
      "CritiqueIssueList",
      "TestCaseEnvelope",
    ]);
  });

  it("skips the Plan call when precomputedSpec is provided", async () => {
    const llm = makeLlm([{ test_cases: FAKE_CASES }, { issues: [] }, { test_cases: FAKE_CASES }]);
    const { prisma } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "", description: "" },
      precomputedSpec: SPEC,
      llm,
      prisma,
      model: "gpt-4.1-mini",
      maxTokens: 8000,
    });
    expect(llm.calls[0]?.schemaName).toBe("TestCaseEnvelope");
    expect(llm.calls.map((c) => c.schemaName)).not.toContain("RequirementsSpec");
  });

  it("gracefully degrades when Critique.apply fails — keeps Generate output", async () => {
    const calls: Array<{ schemaName: string }> = [];
    let envelopeCalls = 0;
    const llm: LLMClient = {
      async generateStructured<T>(o: GenerateStructuredOptions<T>): Promise<T> {
        calls.push({ schemaName: o.schemaName });
        o.onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
        if (o.schemaName === "RequirementsSpec") return SPEC as unknown as T;
        if (o.schemaName === "TestCaseEnvelope") {
          envelopeCalls += 1;
          if (envelopeCalls === 2) throw new Error("apply failed");
          return { test_cases: FAKE_CASES } as unknown as T;
        }
        if (o.schemaName === "CritiqueIssueList") return { issues: [] } as unknown as T;
        throw new Error("unexpected schema " + o.schemaName);
      },
    };
    const { prisma } = makePrisma();
    const result = await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      model: "gpt-4.1-mini",
      maxTokens: 8000,
    });
    expect(result).toEqual(FAKE_CASES);
    expect(calls.map((c) => c.schemaName)).toEqual([
      "RequirementsSpec",
      "TestCaseEnvelope",
      "CritiqueIssueList",
      "TestCaseEnvelope",
    ]);
  });

  it("accumulates token usage per stage", async () => {
    const llm = makeLlm([SPEC, { test_cases: FAKE_CASES }, { issues: [] }, { test_cases: FAKE_CASES }]);
    const { prisma, updates } = makePrisma();
    await generateTestCases({
      jobId: "job-1",
      jira: { key: "X-1", summary: "s", description: "d" },
      llm,
      prisma,
      model: "gpt-4.1-mini",
      maxTokens: 8000,
    });
    const final = updates[updates.length - 1]?.data as { tokenUsage?: { total: { total: number } } };
    expect(final.tokenUsage?.total.total).toBe(15 * 4); // 4 calls × 15 tokens
  });
});
