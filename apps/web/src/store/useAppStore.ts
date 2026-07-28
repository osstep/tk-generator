import { create } from "zustand";
import type { Job, JobStatus, JobSummary, TestCase, UploadedImage } from "@tk/shared";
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

// --- Job watchers -----------------------------------------------------------
// The UI leaves the loading state when the job reaches a resting status. We
// watch a job two ways at once:
//   1. SSE — live status + logs (nice, but can be silently dropped in prod
//      behind a buffering proxy, or die without reconnecting).
//   2. Polling — a hard fallback that re-reads the job over plain HTTP and
//      reconciles status/spec/cases, so the UI always converges even if SSE
//      never delivers a single event. This is what fixes the "infinite loader
//      while the spec is already created" bug.
// Both are torn down together whenever we (re)attach, reset, or switch jobs.
const POLL_INTERVAL_MS = 2500;
// Statuses at which Phase 1 / Phase 2 come to rest — stop watching here.
const RESTING_STATUSES = new Set<JobStatus>(["plan_ready", "done", "failed"]);

let pollTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeSse: (() => void) | null = null;

function stopJobWatchers() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (unsubscribeSse) {
    unsubscribeSse();
    unsubscribeSse = null;
  }
}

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
    // We're switching away from whatever job is currently live — stop watching
    // it so a stale poller/SSE can't clobber the record we're about to load.
    stopJobWatchers();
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

  reset: () => {
    stopJobWatchers();
    set({
      jobId: null,
      status: "idle",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
      planSpec: null,
      tokenUsage: null,
    });
  },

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
    // Fresh attach — drop any watchers from a previous phase/job first.
    stopJobWatchers();

    unsubscribeSse = api.subscribeJobEvents(jobId, (event) => {
      // Ignore events for a job we've since navigated away from.
      if (get().jobId !== jobId) return;
      if (event.type === "status") {
        set({ status: event.status });
        if (RESTING_STATUSES.has(event.status)) {
          void get().refreshJobMeta();
          stopJobWatchers();
        }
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
        stopJobWatchers();
      } else if (event.type === "error") {
        set({ status: "failed", error: event.message });
        get().showToast("Ошибка генерации", "error");
        stopJobWatchers();
      }
    });

    // Polling fallback: reconcile the job status over plain HTTP regardless of
    // SSE. Guarantees the loader clears once Phase 1 rests at `plan_ready`
    // (and Phase 2 at `done`/`failed`) even if no SSE event ever arrives.
    const poll = async () => {
      if (get().jobId !== jobId) {
        stopJobWatchers();
        return;
      }
      let job: Job;
      try {
        job = await api.getJob(jobId);
      } catch {
        return; // transient — try again on the next tick
      }
      if (get().jobId !== jobId) return;
      const patch: Partial<AppState> = {
        status: job.status,
        planSpec: job.planSpec ?? null,
        tokenUsage: job.tokenUsage ?? null,
      };
      // Adopt persisted cases only once the job is truly done — while
      // `generating_cases`/`persisting` the DB still holds the previous run.
      if (job.status === "done") patch.cases = job.testCases;
      if (job.error) patch.error = job.error;
      set(patch);
      if (RESTING_STATUSES.has(job.status)) stopJobWatchers();
    };
    pollTimer = setInterval(() => void poll(), POLL_INTERVAL_MS);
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
