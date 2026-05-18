import type {
  GenerateRequest,
  GenerateResponse,
  Job,
  ProgressEvent,
  TestCase,
  AllureExportRequest,
  AllureExportResponse,
} from "@tk/shared";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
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
  updateTestCase(externalId: string, tc: TestCase): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/test-cases/${encodeURIComponent(externalId)}`, {
      method: "PUT",
      body: JSON.stringify(tc),
    });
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
      try {
        const data = JSON.parse(msg.data) as ProgressEvent;
        onEvent(data);
      } catch {
        // ignore malformed event
      }
    };
    src.onerror = () => {
      src.close();
    };
    return () => src.close();
  },
};
