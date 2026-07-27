import { create } from "zustand";
import type { JobStatus, JobSummary, TestCase, UploadedImage } from "@tk/shared";
import { api } from "../lib/api";

export type SourceMode = "url" | "text";
export type FigmaMode = "url" | "images";

/** String-valued fields of SourcesState settable via setSource. */
export type SourceTextKey =
  | "jira"
  | "jiraText"
  | "confluence"
  | "confluenceText"
  | "figma"
  | "mr";

export interface SourcesState {
  jiraMode: SourceMode;
  jira: string;
  jiraText: string;
  confluenceMode: SourceMode;
  confluence: string;
  confluenceText: string;
  figmaMode: FigmaMode;
  figma: string;
  figmaImages: UploadedImage[];
  mr: string;
}

const INITIAL_SOURCES: SourcesState = {
  jiraMode: "url",
  jira: "",
  jiraText: "",
  confluenceMode: "url",
  confluence: "",
  confluenceText: "",
  figmaMode: "url",
  figma: "",
  figmaImages: [],
  mr: "",
};

export type ViewMode = "current" | "history";

export type ToastKind = "success" | "error";
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

interface AppState {
  sources: SourcesState;
  setSource: (key: SourceTextKey, value: string) => void;
  clearSource: (key: SourceTextKey) => void;
  setJiraMode: (mode: SourceMode) => void;
  setConfluenceMode: (mode: SourceMode) => void;
  setFigmaMode: (mode: FigmaMode) => void;
  setFigmaImages: (images: UploadedImage[]) => void;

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
  /**
   * Phase 2 — kick off case generation against the current job's saved spec.
   * Re-used after the user edits the spec from the plan_ready state.
   */
  generateCases: () => Promise<void>;
}

let toastSeq = 0;
const TOAST_TTL_MS = 3500;

export const useAppStore = create<AppState>((set, get) => ({
  sources: { ...INITIAL_SOURCES },
  setSource: (key, value) =>
    set((s) => ({ sources: { ...s.sources, [key]: value } })),
  clearSource: (key) =>
    set((s) => ({ sources: { ...s.sources, [key]: "" } })),
  setJiraMode: (mode) =>
    set((s) => ({ sources: { ...s.sources, jiraMode: mode } })),
  setConfluenceMode: (mode) =>
    set((s) => ({ sources: { ...s.sources, confluenceMode: mode } })),
  setFigmaMode: (mode) =>
    set((s) => ({ sources: { ...s.sources, figmaMode: mode } })),
  setFigmaImages: (images) =>
    set((s) => ({ sources: { ...s.sources, figmaImages: images } })),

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
          jiraMode: job.jiraText ? "text" : "url",
          jira: job.jiraUrl ?? "",
          jiraText: job.jiraText ?? "",
          confluenceMode: job.confluenceText ? "text" : "url",
          confluence: job.confluenceUrl ?? "",
          confluenceText: job.confluenceText ?? "",
          figmaMode: job.figmaImages && job.figmaImages.length > 0 ? "images" : "url",
          figma: job.figmaUrl ?? "",
          figmaImages: job.figmaImages ?? [],
          mr: job.mrUrl ?? "",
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
    const { sources } = get();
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
          // Jira / Confluence: send URL or pasted text depending on the mode.
          jiraUrl: sources.jiraMode === "url" ? sources.jira.trim() || undefined : undefined,
          jiraText: sources.jiraMode === "text" ? sources.jiraText.trim() || undefined : undefined,
          confluenceUrl:
            sources.confluenceMode === "url" ? sources.confluence.trim() || undefined : undefined,
          confluenceText:
            sources.confluenceMode === "text"
              ? sources.confluenceText.trim() || undefined
              : undefined,
          // Figma: send URL or uploaded images depending on the mode.
          figmaUrl: sources.figmaMode === "url" ? sources.figma.trim() || undefined : undefined,
          figmaImages:
            sources.figmaMode === "images" && sources.figmaImages.length > 0
              ? sources.figmaImages
              : undefined,
          mrUrl: sources.mr.trim() || undefined,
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

  async generateCases() {
    const { jobId } = get();
    if (!jobId) return;
    set({
      status: "generating_cases",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
      view: "current",
    });
    try {
      await api.generateCases(jobId);
      get().attachToJob(jobId);
      get().showToast("Запущена генерация тест-кейсов");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ status: "failed", error: message });
      get().showToast(`Не удалось запустить генерацию: ${message}`, "error");
    }
  },
}));
