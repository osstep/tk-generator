import type { Config } from "../config.js";

/**
 * One file entry from a GitLab merge-request diff, normalised from the
 * snake_case REST payload. The `diff` string is the unified-diff body that
 * GitLab returns for `?unidiff=true` — it contains only `@@` hunks, WITHOUT
 * the `diff --git` / `---` / `+++` preamble. File identity and rename/new/
 * deleted status therefore come from the JSON fields, not from the text.
 */
export interface MrDiffFile {
  oldPath: string;
  newPath: string;
  diff: string;
  newFile: boolean;
  deletedFile: boolean;
  renamedFile: boolean;
  generatedFile: boolean;
  tooLarge: boolean;
}

export interface MrMeta {
  title: string;
  description: string;
  headSha: string;
}

export interface Mr extends MrMeta {
  files: MrDiffFile[];
}

export interface GitlabDeps {
  config: Pick<Config, "GITLAB_BASE_URL" | "GITLAB_TOKEN" | "GITLAB_MAX_DIFF_CHARS">;
}

export interface MrRef {
  projectPath: string;
  iid: number;
}

/**
 * Extract `{ projectPath, iid }` from a GitLab merge-request URL.
 *
 * Accepts (host is arbitrary, self-hosted):
 *   https://gitlab.example.com/group/sub/project/-/merge_requests/123
 *   https://gitlab.example.com/group/project/-/merge_requests/7/diffs
 *   https://gitlab.example.com/group/project/-/merge_requests/7/diffs?foo=bar
 *   https://gitlab.example.com/group/project/-/merge_requests/7/
 *
 * `projectPath` is the path between the origin and `/-/merge_requests/`,
 * with leading/trailing slashes stripped; `iid` is the number that follows.
 */
export function parseMrUrl(url: string): MrRef {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Не удалось распознать GitLab merge request из строки: ${url}`);
  }
  const m = u.pathname.match(/^\/(.+?)\/-\/merge_requests\/(\d+)/);
  if (!m || !m[1] || !m[2]) {
    throw new Error(`Не удалось распознать GitLab merge request из URL: ${url}`);
  }
  const projectPath = m[1].replace(/^\/+/, "").replace(/\/+$/, "");
  const iid = Number.parseInt(m[2], 10);
  if (!projectPath || !Number.isFinite(iid)) {
    throw new Error(`Не удалось распознать GitLab merge request из URL: ${url}`);
  }
  return { projectPath, iid };
}

function requireConfig(deps: GitlabDeps): { base: string; token: string; maxDiffChars: number } {
  const { GITLAB_BASE_URL, GITLAB_TOKEN, GITLAB_MAX_DIFF_CHARS } = deps.config;
  if (!GITLAB_BASE_URL || !GITLAB_TOKEN) {
    throw new Error("GitLab не сконфигурирован: задайте GITLAB_BASE_URL и GITLAB_TOKEN.");
  }
  return {
    base: GITLAB_BASE_URL.replace(/\/+$/, ""),
    token: GITLAB_TOKEN,
    maxDiffChars: GITLAB_MAX_DIFF_CHARS,
  };
}

function projectApiBase(base: string, projectPath: string): string {
  return `${base}/api/v4/projects/${encodeURIComponent(projectPath)}`;
}

/** Fetch title / description / head SHA of the merge request. */
export async function fetchMrMeta(url: string, deps: GitlabDeps): Promise<MrMeta> {
  const { base, token } = requireConfig(deps);
  const { projectPath, iid } = parseMrUrl(url);
  const endpoint = `${projectApiBase(base, projectPath)}/merge_requests/${iid}`;
  const res = await fetch(endpoint, { headers: { "PRIVATE-TOKEN": token } });
  if (!res.ok) {
    throw new Error(`GitLab merge_requests ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as {
    title?: string;
    description?: string;
    sha?: string;
    diff_refs?: { head_sha?: string } | null;
  };
  return {
    title: data.title ?? "",
    description: data.description ?? "",
    headSha: data.diff_refs?.head_sha ?? data.sha ?? "",
  };
}

/**
 * Fetch the merge request's per-file diffs via the current `/diffs` endpoint
 * (NOT the deprecated `/changes`). `unidiff=true` is required so the `diff`
 * field is in unified format.
 *
 * Pagination follows the `x-next-page` response header. Fetching stops when
 * that header is empty or when the accumulated `diff` text exceeds
 * `GITLAB_MAX_DIFF_CHARS`.
 */
export async function fetchMrDiffs(url: string, deps: GitlabDeps): Promise<MrDiffFile[]> {
  const { base, token, maxDiffChars } = requireConfig(deps);
  const { projectPath, iid } = parseMrUrl(url);
  const baseEndpoint = `${projectApiBase(base, projectPath)}/merge_requests/${iid}/diffs`;

  const files: MrDiffFile[] = [];
  let totalChars = 0;
  let page = 1;
  // Hard cap on page count to protect against a misbehaving x-next-page loop.
  const MAX_PAGES = 100;
  // Conservative page size: some GitLab instances return 500 on the /diffs
  // endpoint for large `per_page` values (observed: per_page=50 → 500,
  // per_page=20 → 200 on the same MR). We paginate via x-next-page anyway, so
  // a smaller page just means a few more requests.
  const PER_PAGE = 20;

  while (page <= MAX_PAGES) {
    const endpoint = `${baseEndpoint}?unidiff=true&per_page=${PER_PAGE}&page=${page}`;
    const res = await fetch(endpoint, { headers: { "PRIVATE-TOKEN": token } });
    if (!res.ok) {
      throw new Error(`GitLab diffs ${res.status}: ${await res.text()}`);
    }
    const raw = (await res.json()) as Array<{
      old_path?: string;
      new_path?: string;
      diff?: string;
      new_file?: boolean;
      deleted_file?: boolean;
      renamed_file?: boolean;
      generated_file?: boolean;
      too_large?: boolean;
    }>;

    for (const item of raw) {
      const diff = item.diff ?? "";
      files.push({
        oldPath: item.old_path ?? "",
        newPath: item.new_path ?? item.old_path ?? "",
        diff,
        newFile: item.new_file === true,
        deletedFile: item.deleted_file === true,
        renamedFile: item.renamed_file === true,
        generatedFile: item.generated_file === true,
        tooLarge: item.too_large === true,
      });
      totalChars += diff.length;
    }

    if (totalChars >= maxDiffChars) break;

    const nextPage = res.headers.get("x-next-page");
    if (!nextPage || nextPage.trim() === "") break;
    const parsed = Number.parseInt(nextPage, 10);
    if (!Number.isFinite(parsed) || parsed <= page) break;
    page = parsed;
  }

  return files;
}

/**
 * Fetch the raw contents of a file at a given ref. Returns `null` on 404 (the
 * file may not exist at that ref — e.g. a deleted file), throws on other
 * HTTP errors. Needed because tree-sitter builds an AST from the FULL file
 * text, which the diff alone does not provide.
 */
export async function fetchFileAtRef(
  projectPath: string,
  filePath: string,
  ref: string,
  deps: GitlabDeps,
): Promise<string | null> {
  const { base, token } = requireConfig(deps);
  const endpoint =
    `${projectApiBase(base, projectPath)}/repository/files/` +
    `${encodeURIComponent(filePath)}/raw?ref=${encodeURIComponent(ref)}`;
  const res = await fetch(endpoint, { headers: { "PRIVATE-TOKEN": token } });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitLab files/raw ${res.status}: ${await res.text()}`);
  }
  return await res.text();
}

/** Convenience: fetch meta + diffs in one call. */
export async function fetchMr(url: string, deps: GitlabDeps): Promise<Mr> {
  const [meta, files] = await Promise.all([fetchMrMeta(url, deps), fetchMrDiffs(url, deps)]);
  return { ...meta, files };
}
