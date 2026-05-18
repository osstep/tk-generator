import { create } from "zustand";
import type { JobStatus, TestCase } from "@tk/shared";
import { api } from "../lib/api";

export interface SourcesState {
  jira: string;
  confluence: string;
  figma: string;
}

interface AppState {
  sources: SourcesState;
  setSource: (key: keyof SourcesState, value: string) => void;
  clearSource: (key: keyof SourcesState) => void;

  jobId: string | null;
  status: JobStatus | "idle";
  cases: TestCase[];
  error: string | null;
  logs: string[];

  editMode: boolean;
  setEditMode: (val: boolean) => void;
  updateCase: (index: number, tc: TestCase) => void;

  reset: () => void;
  generate: (opts?: { mock?: boolean }) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  sources: { jira: "", confluence: "", figma: "" },
  setSource: (key, value) =>
    set((s) => ({ sources: { ...s.sources, [key]: value } })),
  clearSource: (key) =>
    set((s) => ({ sources: { ...s.sources, [key]: "" } })),

  jobId: null,
  status: "idle",
  cases: [],
  error: null,
  logs: [],

  editMode: false,
  setEditMode: (val) => set({ editMode: val }),
  updateCase: (index, tc) =>
    set((s) => {
      const next = s.cases.slice();
      next[index] = tc;
      return { cases: next };
    }),

  reset: () =>
    set({
      jobId: null,
      status: "idle",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
    }),

  async generate(opts) {
    const { sources } = get();
    set({
      status: "pending",
      cases: [],
      error: null,
      logs: [],
      editMode: false,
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
        },
        { mock: useMock },
      );
      set({ jobId: res.jobId });

      api.subscribeJobEvents(res.jobId, (event) => {
        if (event.type === "status") {
          set({ status: event.status });
        } else if (event.type === "log") {
          set((s) => ({ logs: [...s.logs, event.message] }));
        } else if (event.type === "done") {
          set({ status: "done", cases: event.testCases });
        } else if (event.type === "error") {
          set({ status: "failed", error: event.message });
        }
      });
    } catch (err) {
      set({
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },
}));
