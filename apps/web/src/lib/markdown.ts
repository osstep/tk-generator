import type { TestCase, TestStep } from "@tk/shared";

export function cardToMarkdown(tc: TestCase, jiraId: string | null): string {
  const title = jiraId ? `[${jiraId}] ${tc.title}` : tc.title;
  let md = `**${title}**\n\n`;
  if (tc.preconditions.length) {
    md += "**Предварительные условия**\n";
    tc.preconditions.forEach((p, i) => {
      md += `${i + 1}. ${p}\n`;
    });
    md += "\n";
  }
  md += "**Сценарий**\n";
  tc.steps.forEach((s, i) => {
    md += `${i + 1}. ${s.action}\n`;
    if (s.expected) md += `   > Ожидаемый результат: ${s.expected}\n`;
  });
  return md.trim();
}

export function parseMarkdown(md: string, tc: TestCase): TestCase {
  const lines = md.split("\n");
  let title = tc.title;
  const preconditions: string[] = [];
  const steps: TestStep[] = [];
  let mode: "pre" | "steps" | null = null;
  let currentStep: TestStep | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (
      line.startsWith("**") &&
      line.endsWith("**") &&
      !line.includes("Предварительные") &&
      !line.includes("Сценарий")
    ) {
      title = line.replace(/\*\*/g, "").replace(/^\[.*?\]\s*/, "");
      continue;
    }

    if (line === "**Предварительные условия**") {
      mode = "pre";
      continue;
    }
    if (line === "**Сценарий**") {
      mode = "steps";
      continue;
    }

    if (mode === "pre") {
      const m = line.match(/^\d+\.\s+(.+)/);
      if (m && m[1]) preconditions.push(m[1]);
    }

    if (mode === "steps") {
      const stepMatch = line.match(/^\d+\.\s+(.+)/);
      if (stepMatch && stepMatch[1]) {
        if (currentStep) steps.push(currentStep);
        currentStep = { action: stepMatch[1], expected: null };
      } else if (line.startsWith(">") && currentStep) {
        currentStep.expected = line.replace(/^>\s*Ожидаемый результат:\s*/, "");
      }
    }
  }
  if (currentStep) steps.push(currentStep);

  return {
    ...tc,
    title: title || tc.title,
    preconditions: preconditions.length ? preconditions : tc.preconditions,
    steps: steps.length ? steps : tc.steps,
  };
}
