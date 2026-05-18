import { loadConfig } from "../config.js";

interface SpringPage<T> {
  content: T[];
  totalElements?: number;
}

// Allure returns either a bare array or a Spring Page wrapper depending on endpoint/version.
function unwrapList<T>(raw: unknown): T[] | null {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object" && Array.isArray((raw as SpringPage<T>).content)) {
    return (raw as SpringPage<T>).content;
  }
  return null;
}

// /cf endpoint returns CF-to-project assignments. The actual customField (with its own id) is nested.
interface RawCfAssignment {
  id: number;
  name?: string;
  customField?: { id: number; name: string };
}

interface RawCustomField {
  id: number;
  name: string;
}

interface RawCfValue {
  id: number;
  name: string;
}

export interface AllureClientOptions {
  baseUrl: string;
  token: string;
  projectId: number;
  cfNames: { component: string; page: string; feature: string };
}

export interface CreateTestCaseInput {
  name: string;
  description?: string;
  steps: Array<{ name: string; expectedResult?: string }>;
  // Built-in Allure tags — when set, routed to dedicated top-level fields
  // (Allure rejects builtin CFs sent inside customFields[]).
  builtin?: { epic?: number; feature?: number; story?: number; layer?: number };
  // True user-defined CF values — go into customFields[].
  customFieldValueIds: number[];
}

const CF_LIST_TTL_MS = 5 * 60 * 1000;

export class AllureClient {
  private readonly baseUrl: string;
  private readonly projectId: number;
  private readonly token: string;
  private readonly cfNames: AllureClientOptions["cfNames"];
  private cfCache: { fields: RawCustomField[]; at: number } | null = null;
  // Allure dashboards historically accept either "Api-Token <t>" or "Bearer <t>".
  // We probe once and cache the working scheme to avoid double-auth on every request.
  private authScheme: "Api-Token" | "Bearer" | null = null;
  public debugLog: ((obj: object, msg: string) => void) | null = null;

  constructor(opts: AllureClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.token = opts.token;
    this.projectId = opts.projectId;
    this.cfNames = opts.cfNames;
  }

  get projectIdValue() {
    return this.projectId;
  }

  get cfNameMap() {
    return this.cfNames;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}/api/rs${path}`;
    if (this.authScheme) {
      return this.doRequest<T>(url, this.authScheme, init);
    }
    try {
      const res = await this.doRequest<T>(url, "Api-Token", init);
      this.authScheme = "Api-Token";
      return res;
    } catch (err) {
      if (!(err instanceof AllureHttpError) || err.status !== 401) throw err;
      const res = await this.doRequest<T>(url, "Bearer", init);
      this.authScheme = "Bearer";
      return res;
    }
  }

  private async doRequest<T>(
    url: string,
    scheme: "Api-Token" | "Bearer",
    init?: RequestInit,
  ): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `${scheme} ${this.token}`);
    headers.set("Accept", "application/json");
    if (init?.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new AllureHttpError(res.status, `Allure ${res.status} ${res.statusText} on ${url}: ${text.slice(0, 500)}`);
    }
    return (await res.json()) as T;
  }

  async listCustomFields(): Promise<RawCustomField[]> {
    const now = Date.now();
    if (this.cfCache && now - this.cfCache.at < CF_LIST_TTL_MS) {
      return this.cfCache.fields;
    }
    const raw = await this.request<unknown>(
      `/cf?projectId=${this.projectId}&page=0&size=200`,
    );
    const list = unwrapList<RawCfAssignment>(raw);
    if (!list) {
      throw new Error(`Allure CF list: unexpected shape ${JSON.stringify(raw).slice(0, 300)}`);
    }
    const fields: RawCustomField[] = list
      .map((a) => {
        const id = a.customField?.id ?? a.id;
        const name = a.customField?.name ?? a.name;
        return id != null && name ? { id, name } : null;
      })
      .filter((x): x is RawCustomField => x !== null);
    this.cfCache = { fields, at: now };
    return fields;
  }

  async resolveCustomFieldId(name: string): Promise<number> {
    const fields = await this.listCustomFields();
    const lower = name.toLowerCase();
    const match = fields.find((f) => f.name.toLowerCase() === lower);
    if (!match) {
      const known = fields.map((f) => f.name).join(", ") || "<none>";
      throw new Error(
        `Allure Custom Field "${name}" not found in project ${this.projectId}. Check ALLURE_CF_* env. Known: ${known}`,
      );
    }
    return match.id;
  }

  async searchCfValues(cfId: number, query: string, limit = 30): Promise<{ id: number; name: string }[]> {
    const params = new URLSearchParams({
      customFieldId: String(cfId),
      projectId: String(this.projectId),
      page: "0",
      size: String(limit),
    });
    if (query) params.set("search", query);
    const raw = await this.request<unknown>(`/cfv?${params.toString()}`);
    const list = unwrapList<RawCfValue>(raw);
    if (!list) {
      throw new Error(`Allure CF values: unexpected shape ${JSON.stringify(raw).slice(0, 300)}`);
    }
    return list.map((v) => ({ id: v.id, name: v.name }));
  }

  async findCfValueByName(cfId: number, name: string): Promise<{ id: number; name: string } | null> {
    // Allure's `search` param is unreliable, so we pull a large page and match locally.
    const candidates = await this.searchCfValues(cfId, "", 500);
    const lower = name.toLowerCase();
    return candidates.find((c) => c.name.toLowerCase() === lower) ?? null;
  }

  async createTestCase(input: CreateTestCaseInput): Promise<{ id: number }> {
    // Allure TestOps rejects inline scenario in POST /testcase on some versions (500).
    // Create the bare test case first, then upload scenario steps via PUT /testcase/{id}/scenario.
    const createBody: Record<string, unknown> = {
      projectId: this.projectId,
      name: input.name,
    };
    if (input.description) createBody.description = input.description;
    if (input.customFieldValueIds.length > 0) {
      createBody.customFields = input.customFieldValueIds.map((id) => ({ id }));
    }
    if (input.builtin?.epic != null) createBody.epic = { id: input.builtin.epic };
    if (input.builtin?.feature != null) createBody.feature = { id: input.builtin.feature };
    if (input.builtin?.story != null) createBody.story = { id: input.builtin.story };
    if (input.builtin?.layer != null) createBody.layer = { id: input.builtin.layer };
    this.debugLog?.({ url: `${this.baseUrl}/api/rs/testcase`, body: createBody }, "allure: POST /testcase body");
    const created = await this.request<{ id: number }>(`/testcase`, {
      method: "POST",
      body: JSON.stringify(createBody),
    });
    if (typeof created?.id !== "number") {
      throw new Error(`Allure create test case: missing id in response ${JSON.stringify(created).slice(0, 300)}`);
    }

    if (input.steps.length > 0) {
      const scenarioBody = {
        steps: input.steps.map((s) => ({
          keyword: "STEP",
          name: s.name,
          expectedResult: s.expectedResult,
        })),
      };
      try {
        await this.request<unknown>(`/testcase/${created.id}/scenario`, {
          method: "PUT",
          body: JSON.stringify(scenarioBody),
        });
      } catch (err) {
        // Test case was created; surface scenario failure but don't lose the id.
        throw new Error(
          `Allure test case ${created.id} created, but scenario upload failed: ${(err as Error).message}`,
        );
      }
    }

    return { id: created.id };
  }
}

export class AllureHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "AllureHttpError";
  }
}

let cachedClient: AllureClient | null | undefined;

export function getAllureClient(): AllureClient | null {
  if (cachedClient !== undefined) return cachedClient;
  const cfg = loadConfig();
  if (!cfg.ALLURE_BASE_URL || !cfg.ALLURE_TOKEN || !cfg.ALLURE_PROJECT_ID) {
    cachedClient = null;
    return null;
  }
  cachedClient = new AllureClient({
    baseUrl: cfg.ALLURE_BASE_URL,
    token: cfg.ALLURE_TOKEN,
    projectId: cfg.ALLURE_PROJECT_ID,
    cfNames: {
      component: cfg.ALLURE_CF_COMPONENT,
      page: cfg.ALLURE_CF_PAGE,
      feature: cfg.ALLURE_CF_FEATURE,
    },
  });
  return cachedClient;
}
