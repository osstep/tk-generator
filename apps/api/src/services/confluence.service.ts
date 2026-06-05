import TurndownService from "turndown";
import type { Config } from "../config.js";

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });

/** Extract pageId either from query `?pageId=123` or from `/pages/123/...`. */
export function parseConfluencePageId(url: string): string {
  const u = new URL(url);
  const qp = u.searchParams.get("pageId");
  if (qp) return qp;
  const m = u.pathname.match(/\/pages\/(\d+)/);
  if (m && m[1]) return m[1];
  throw new Error(`Не удалось распознать pageId из URL Confluence: ${url}`);
}

interface FetchOpts {
  config: Pick<Config, "CONFLUENCE_BASE_URL" | "CONFLUENCE_EMAIL" | "CONFLUENCE_TOKEN">;
}

export async function fetchConfluencePage(url: string, opts: FetchOpts): Promise<string> {
  const { CONFLUENCE_BASE_URL, CONFLUENCE_EMAIL, CONFLUENCE_TOKEN } = opts.config;
  if (!CONFLUENCE_BASE_URL || !CONFLUENCE_EMAIL || !CONFLUENCE_TOKEN) {
    throw new Error("Confluence не сконфигурирован: задайте CONFLUENCE_BASE_URL, CONFLUENCE_EMAIL, CONFLUENCE_TOKEN.");
  }
  const pageId = parseConfluencePageId(url);
  const apiUrl = `${CONFLUENCE_BASE_URL.replace(/\/$/, "")}/rest/api/content/${pageId}?expand=body.storage,title`;
  const auth = Buffer.from(`${CONFLUENCE_EMAIL}:${CONFLUENCE_TOKEN}`).toString("base64");
  const res = await fetch(apiUrl, {
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Confluence API ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    title?: string;
    body?: { storage?: { value?: string } };
  };
  const html = data.body?.storage?.value ?? "";
  const md = turndown.turndown(html);
  const title = data.title ? `# ${data.title}\n\n` : "";
  return title + md;
}
