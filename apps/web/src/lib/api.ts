import type {
  GenerateRequest,
  GenerateResponse,
  Job,
  JobSummary,
  ProgressEvent,
  TestCase,
  AllureExportRequest,
  AllureExportResponse,
  AllureCfValue,
  AllureCfField,
} from "@tk/shared";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

export const api = {
  generate(body: GenerateRequest, opts?: { mock?: boolean }): Promise<GenerateResponse> {
    const qs = opts?.mock ? "?mock=1" : "";
    return request<GenerateResponse>(`/api/generate${qs}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  getJob(jobId: string): Promise<Job> {
    return request<Job>(`/api/jobs/${jobId}`);
  },
  listJobs(): Promise<JobSummary[]> {
    return request<JobSummary[]>(`/api/jobs`);
  },
  deleteJob(jobId: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/jobs/${jobId}`, { method: "DELETE" });
  },
  updateTestCase(externalId: string, tc: TestCase): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/test-cases/${encodeURIComponent(externalId)}`, {
      method: "PUT",
      body: JSON.stringify(tc),
    });
  },
  updatePlanSpec(jobId: string, spec: unknown): Promise<{ planSpec: unknown }> {
    return request<{ planSpec: unknown }>(`/api/jobs/${jobId}/plan-spec`, {
      method: "PUT",
      body: JSON.stringify(spec),
    });
  },
  generateCases(jobId: string): Promise<GenerateResponse> {
    return request<GenerateResponse>(`/api/jobs/${jobId}/generate-cases`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  deleteTestCase(externalId: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/test-cases/${encodeURIComponent(externalId)}`, {
      method: "DELETE",
    });
  },
  async allureCfValues(field: AllureCfField, q: string): Promise<AllureCfValue[]> {
    const params = new URLSearchParams({ field });
    if (q) params.set("q", q);
    const res = await fetch(`/api/allure/cf-values?${params.toString()}`);
    if (res.status === 503) return [];
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return (await res.json()) as AllureCfValue[];
  },
  exportAllure(body: AllureExportRequest): Promise<AllureExportResponse> {
    return request<AllureExportResponse>("/api/export/allure", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  subscribeJobEvents(jobId: string, onEvent: (e: ProgressEvent) => void): () => void {
    const src = new EventSource(`/api/jobs/${jobId}/events`);
    src.onmessage = (msg) => {
      let data: ProgressEvent;
      try {
        data = JSON.parse(msg.data) as ProgressEvent;
      } catch {
        return;
      }
      onEvent(data);
      // Terminal events — close ourselves so EventSource doesn't auto-reconnect
      // to a server channel that's about to be GC'd.
      if (data.type === "done" || data.type === "error") {
        src.close();
      }
    };
    // Do NOT close on every error. EventSource fires onerror for any transient
    // blip (proxy hiccup, etc.) and auto-reconnects by default; closing here
    // would kill the connection during the long Plan stage and the client would
    // miss the `plan_ready` status update — symptom: infinite loader, fixed
    // only by reloading the page. We close explicitly above on done/error.
    return () => src.close();
  },
};
