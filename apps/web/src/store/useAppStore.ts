import { create } from "zustand";
import type { JobStatus, JobSummary, LlmModel, TestCase } from "@tk/shared";
import { api } from "../lib/api";

export interface SourcesState {
  jira: string;
  confluence: string;
  figma: string;
}

export type ViewMode = "current" | "history";

export type ToastKind = "success" | "error";
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

interface AppState {
  sources: SourcesState;
  setSource: (key: keyof SourcesState, value: string) => void;
  clearSource: (key: keyof SourcesState) => void;

  model: LlmModel;
  setModel: (m: LlmModel) => void;

  jobId: string | null;
  status: JobStatus | "idle";
  cases: TestCase[];
  error: string | null;
  logs: string[];
  planSpec: unknown | null;
  tokenUsage: unknown | null;
  refreshJobMeta: () => Promise<void>;

  editMode: boolean;
  setEditMode: (val: boolean) => void;
  updateCase: (index: number, tc: TestCase) => void;
  removeCase: (index: number) => Promise<void>;

  view: ViewMode;
  setView: (v: ViewMode) => void;

  history: JobSummary[];
  historyLoading: boolean;
  loadHistory: () => Promise<void>;
  openHistoryJob: (jobId: string) => Promise<void>;
  deleteHistoryJob: (jobId: string) => Promise<void>;

  toasts: Toast[];
  showToast: (message: string, kind?: ToastKind) => void;
  dismissToast: (id: number) => void;

  reset: () => void;
  generate: (opts?: { mock?: boolean }) => Promise<void>;
  attachToJob: (jobId: string) => void;
  regenerateFromSpec: () => Promise<void>;
}

let toastSeq = 0;
const TOAST_TTL_MS = 3500;

export const useAppStore = create<AppState>((set, get) => ({
  sources: { jira: "", confluence: "", figma: "" },
  setSource: (key, value) =>
    set((s) => ({ sources: { ...s.sources, [key]: value } })),
  clearSource: (key) =>
    set((s) => ({ sources: { ...s.sources, [key]: "" } })),

  model: "gpt-4.1-mini",
  setModel: (m) => set({ model: m }),

  jobId: null,
  status: "idle",
  cases: [],
  error: null,
  logs: [],
  planSpec: null,
  tokenUsage: null,

  async refreshJobMeta() {
    const { jobId } = get();
    if (!jobId) return;
    try {
      const job = await api.getJob(jobId);
      set({ planSpec: job.planSpec ?? null, tokenUsage: job.tokenUsage ?? null });
    } catch {
      // non-fatal: viewer just won't update
    }
  },

  editMode: false,
  setEditMode: (val) => set({ editMode: val }),
  updateCase: (index, tc) =>
    set((s) => {
      const next = s.cases.slice();
      next[index] = tc;
      return { cases: next };
    }),
  async removeCase(index) {
    const { cases } = get();
    const tc = cases[index];
    if (!tc) return;
    try {
      await api.deleteTestCase(tc.id);
      set((s) => ({ cases: s.cases.filter((_, i) => i !== index) }));
      get().showToast("Тест-кейс удалён");
    } catch (err) {
      get().showToast(
        err instanceof Error ? `Не удалось удалить: ${err.message}` : "Не удалось удалить",
        "error",
      );
    }
  },

  view: "current",
  setView: (v) => set({ view: v }),

  history: [],
  historyLoading: false,
  async loadHistory() {
    set({ historyLoading: true });
    try {
      const jobs = await api.listJobs();
      set({ history: jobs });
    } catch (err) {
      get().showToast(
        err instanceof Error ? `История недоступна: ${err.message}` : "История недоступна",
        "error",
      );
    } finally {
      set({ historyLoading: false });
    }
  },
  async openHistoryJob(jobId) {
    try {
      const job = await api.getJob(jobId);
      set({
        view: "current",
        jobId: job.id,
        status: job.status,
        cases: job.testCases,
        error: job.error ?? null,
        logs: [],
        editMode: false,
        planSpec: job.planSpec ?? null,
        tokenUsage: job.tokenUsage ?? null,
        sources: {
          jira: job.jiraUrl,
          confluence: job.confluenceUrl ?? "",
          figma: job.figmaUrl ?? "",
        },
      });
    } catch (err) {
      get().showToast(
        err instanceof Error ? `Не удалось открыть: ${err.message}` : "Не удалось открыть",
        "error",
      );
    }
  },
  async deleteHistoryJob(jobId) {
    try {
      await api.deleteJob(jobId);
      set((s) => ({ history: s.history.filter((j) => j.id !== jobId) }));
      const current = get();
      if (current.jobId === jobId) {
        current.reset();
      }
      get().showToast("Запись удалена");
    } catch (err) {
      get().showToast(
        err instanceof Error ? `Не удалось удалить: ${err.message}` : "Не удалось удалить",
        "error",
      );
    }
  },

  toasts: [],
  showToast(message, kind = "success") {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, message, kind }] }));
    setTimeout(() => get().dismissToast(id), TOAST_TTL_MS);
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  reset: () =>
    set({
      jobId: null,
      status: "idle",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
      planSpec: null,
      tokenUsage: null,
    }),

  async generate(opts) {
    const { sources, model } = get();
    set({
      status: "pending",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
      view: "current",
      planSpec: null,
      tokenUsage: null,
    });
    try {
      const useMock =
        opts?.mock ??
        (typeof window !== "undefined" &&
          new URLSearchParams(window.location.search).get("mock") === "1");
      const res = await api.generate(
        {
          jiraUrl: sources.jira.trim(),
          confluenceUrl: sources.confluence.trim() || undefined,
          figmaUrl: sources.figma.trim() || undefined,
          model,
        },
        { mock: useMock },
      );
      set({ jobId: res.jobId });
      get().attachToJob(res.jobId);
    } catch (err) {
      set({
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  attachToJob(jobId) {
    api.subscribeJobEvents(jobId, (event) => {
      if (event.type === "status") {
        set({ status: event.status });
      } else if (event.type === "log") {
        set((s) => ({ logs: [...s.logs, event.message] }));
        if (
          event.message.startsWith("Plan:") ||
          event.message.startsWith("Generate:") ||
          event.message.startsWith("Critique:") ||
          event.message.startsWith("Tokens total:")
        ) {
          void get().refreshJobMeta();
        }
      } else if (event.type === "done") {
        set({ status: "done", cases: event.testCases });
        void get().refreshJobMeta();
        get().showToast(`Сгенерировано тест-кейсов: ${event.testCases.length}`);
      } else if (event.type === "error") {
        set({ status: "failed", error: event.message });
        get().showToast("Ошибка генерации", "error");
      }
    });
  },

  async regenerateFromSpec() {
    const { jobId, model } = get();
    if (!jobId) return;
    set({
      status: "pending",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
      view: "current",
    });
    try {
      const { jobId: newId } = await api.regenerateFromSpec(jobId, { model });
      try {
        const job = await api.getJob(newId);
        set({
          jobId: job.id,
          status: job.status,
          cases: job.testCases,
          error: job.error ?? null,
          planSpec: job.planSpec ?? null,
          tokenUsage: job.tokenUsage ?? null,
          sources: {
            jira: job.jiraUrl,
            confluence: job.confluenceUrl ?? "",
            figma: job.figmaUrl ?? "",
          },
        });
      } catch {
        set({ jobId: newId });
      }
      get().attachToJob(newId);
      get().showToast("Запущена перегенерация из спеки");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ status: "failed", error: message });
      get().showToast(`Не удалось перегенерить: ${message}`, "error");
    }
  },
}));
