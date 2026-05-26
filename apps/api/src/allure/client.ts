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

export interface AllureScenarioStep {
  name: string;
  expectedResult?: string;
  /** Optional children. Allure migrates nested scenarios to the new tree format. */
  steps?: AllureScenarioStep[];
}

export interface CreateTestCaseInput {
  name: string;
  description?: string;
  steps: AllureScenarioStep[];
  // {valueId, cfId} pairs — works for both system tags (Feature/Component/Story
  // with negative cfId) and user-defined CFs. Attached via POST /testcase/{id}/cfv.
  cfValues: Array<{ valueId: number; cfId: number }>;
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
    // Three-step creation (verified against Qameta hosted TestOps):
    //   1) POST /testcase {projectId, name, description?} → bare test case
    //   2) POST /testcase/{id}/cfv [{id, customField:{id}}] → attach CF values
    //      (handles both system tags like Feature and user-defined CFs)
    //   3) POST /testcase/{id}/scenario {steps:[{name, expectedResult}]} → steps
    // Inline scenario / customFields in the create body are silently dropped.
    const createBody: Record<string, unknown> = {
      projectId: this.projectId,
      name: input.name,
    };
    if (input.description) createBody.description = input.description;
    const created = await this.request<{ id: number }>(`/testcase`, {
      method: "POST",
      body: JSON.stringify(createBody),
    });
    if (typeof created?.id !== "number") {
      throw new Error(`Allure create test case: missing id in response ${JSON.stringify(created).slice(0, 300)}`);
    }

    const cfvPayload = input.cfValues.map((v) => ({ id: v.valueId, customField: { id: v.cfId } }));
    if (cfvPayload.length > 0) {
      try {
        await this.request<unknown>(`/testcase/${created.id}/cfv`, {
          method: "POST",
          body: JSON.stringify(cfvPayload),
        });
      } catch (err) {
        throw new Error(
          `Allure test case ${created.id} created, but CF values failed: ${(err as Error).message}`,
        );
      }
    }

    if (input.steps.length > 0) {
      const mapStep = (s: AllureScenarioStep): AllureScenarioStep => ({
        name: s.name,
        ...(s.expectedResult ? { expectedResult: s.expectedResult } : {}),
        ...(s.steps && s.steps.length > 0 ? { steps: s.steps.map(mapStep) } : {}),
      });
      const scenarioBody = { steps: input.steps.map(mapStep) };
      try {
        await this.request<unknown>(`/testcase/${created.id}/scenario`, {
          method: "POST",
          body: JSON.stringify(scenarioBody),
        });
      } catch (err) {
        throw new Error(
          `Allure test case ${created.id} created, but scenario upload failed: ${(err as Error).message}`,
        );
      }
      // Migrate the legacy scenario to the new tree-based format (ProseMirror nodes),
      // otherwise the Allure UI shows an "Upgrade to new scenario?" banner forever.
      try {
        await this.request<unknown>(`/testcase/${created.id}/migrate`, { method: "POST" });
      } catch (err) {
        this.debugLog?.({ id: created.id, err: (err as Error).message }, "allure: migrate failed (non-fatal)");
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
