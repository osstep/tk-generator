import type { TestCase } from "@tk/shared";

/**
 * Renumber a flat list of TestCase[] coming from multiple generators so IDs
 * become contiguous `ТК-<JIRA_KEY>-NN`. Each generator returns its own
 * locally-numbered NN, so without this step IDs collide across slices.
 *
 * Priority ordering puts important cases first so that downstream consumers
 * (Allure import, manual review) see the highest-value cases at the top.
 */
const PRIORITY_RANK: Record<string, number> = {
  Highest: 0,
  High: 1,
  Medium: 2,
  Low: 3,
  Lowest: 4,
};

export function mergeCases(
  jiraKey: string,
  groups: Array<{ source: string; cases: TestCase[] }>,
): TestCase[] {
  const flat = groups.flatMap((g) =>
    g.cases.map((c) => ({ ...c, __source: g.source })),
  );

  flat.sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 99;
    const pb = PRIORITY_RANK[b.priority] ?? 99;
    if (pa !== pb) return pa - pb;
    // stable within same priority — keep generator order
    return 0;
  });

  return flat.map((c, idx) => {
    const nn = String(idx + 1).padStart(2, "0");
    // Strip the temporary __source marker before returning a TestCase.
    const { ...rest } = c as TestCase & { __source?: string };
    delete (rest as { __source?: string }).__source;
    return { ...rest, id: `ТК-${jiraKey}-${nn}` };
  });
}
