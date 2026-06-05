import type { Config } from "../config.js";

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  acceptanceCriteria?: string;
}

/** "https://x.atlassian.net/browse/PROJ-123" or "/browse/PROJ-123" -> "PROJ-123" */
export function parseJiraKey(url: string): string {
  const m = url.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
  if (m && m[1]) return m[1];
  const direct = url.match(/^([A-Z][A-Z0-9_]+-\d+)$/i);
  if (direct && direct[1]) return direct[1];
  throw new Error(`Не удалось распознать ключ Jira-задачи из строки: ${url}`);
}

/** Flatten Atlassian Document Format to plain text. */
export function adfToText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === "text" && typeof n.text === "string") return n.text;
  const children = Array.isArray(n.content) ? n.content.map(adfToText).join("") : "";
  switch (n.type) {
    case "paragraph":
    case "heading":
      return children + "\n\n";
    case "bulletList":
    case "orderedList":
      return children + "\n";
    case "listItem":
      return "- " + children.trim() + "\n";
    case "hardBreak":
      return "\n";
    case "codeBlock":
      return "```\n" + children + "\n```\n\n";
    default:
      return children;
  }
}

interface FetchOpts {
  config: Pick<Config, "JIRA_BASE_URL" | "JIRA_EMAIL" | "JIRA_TOKEN">;
}

export async function fetchJiraIssue(url: string, opts: FetchOpts): Promise<JiraIssue> {
  const { JIRA_BASE_URL, JIRA_EMAIL, JIRA_TOKEN } = opts.config;
  if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_TOKEN) {
    throw new Error("Jira не сконфигурирован: задайте JIRA_BASE_URL, JIRA_EMAIL, JIRA_TOKEN.");
  }
  const key = parseJiraKey(url);
  const apiUrl = `${JIRA_BASE_URL.replace(/\/$/, "")}/rest/api/3/issue/${encodeURIComponent(key)}`;
  const auth = Buffer.from(`${JIRA_EMAIL}:${JIRA_TOKEN}`).toString("base64");
  const res = await fetch(apiUrl, {
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Jira API ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    fields: {
      summary?: string;
      description?: unknown;
      customfield_10001?: unknown;
    };
  };
  const description = adfToText(data.fields.description).trim();
  return {
    key,
    summary: data.fields.summary ?? "",
    description,
  };
}
