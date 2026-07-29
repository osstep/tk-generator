import { useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import {
  ClipboardIcon,
  EditIcon,
  EraserIcon,
  ExportIcon,
  EyeIcon,
} from "../icons";
import { TestCaseCard } from "./TestCaseCard";
import { MarkdownCard } from "./MarkdownCard";
import { extractJiraId } from "../lib/jira";
import { parseMarkdown } from "../lib/markdown";
import { ExportModal } from "./ExportModal";
import { Tabs } from "./Tabs";
import { HistoryView } from "./HistoryView";
import { PlanSpecViewer } from "./PlanSpecViewer";
import { api } from "../lib/api";

const STATUS_LABELS: Record<string, string> = {
  pending: "Подготовка задания...",
  fetching_sources: "Загрузка источников (Jira / Confluence)...",
  rendering_figma: "Рендер макетов из Figma...",
  analyzing_code: "Анализирую изменения в MR...",
  calling_llm: "Извлекаю спецификацию из ТЗ...",
  generating_cases: "Генерирую тест-кейсы из спеки...",
  persisting: "Сохранение результата...",
};

export function Results() {
  const sources = useAppStore((s) => s.sources);
  const status = useAppStore((s) => s.status);
  const cases = useAppStore((s) => s.cases);
  const error = useAppStore((s) => s.error);
  const logs = useAppStore((s) => s.logs);
  const editMode = useAppStore((s) => s.editMode);
  const setEditMode = useAppStore((s) => s.setEditMode);
  const updateCase = useAppStore((s) => s.updateCase);
  const reset = useAppStore((s) => s.reset);
  const jobId = useAppStore((s) => s.jobId);
  const view = useAppStore((s) => s.view);
  const showToast = useAppStore((s) => s.showToast);

  const [showExport, setShowExport] = useState(false);
  const pendingMd = useRef<Record<number, string>>({});

  const jiraId = extractJiraId(sources.jira);
  // plan_ready is "paused waiting for user" — not loading, not done. The
  // PlanSpecViewer renders the spec + the CTA in that state, so we suppress
  // both the loader and the empty banner here.
  const isLoading =
    status !== "idle" &&
    status !== "done" &&
    status !== "failed" &&
    status !== "plan_ready";
  const hasResults = cases.length > 0;
  const showEmpty =
    !isLoading &&
    !hasResults &&
    status !== "failed" &&
    status !== "plan_ready";

  async function toggleEdit() {
    if (editMode) {
      const entries = Object.entries(pendingMd.current);
      const saves: Promise<unknown>[] = [];
      let changed = 0;
      for (const [i, md] of entries) {
        const idx = Number(i);
        const tc = cases[idx];
        if (!tc) continue;
        const next = parseMarkdown(md, tc);
        if (JSON.stringify(next) === JSON.stringify(tc)) continue;
        updateCase(idx, next);
        changed += 1;
        saves.push(api.updateTestCase(tc.id, next));
      }
      pendingMd.current = {};
      setEditMode(false);

      if (changed === 0) return;
      try {
        await Promise.all(saves);
        showToast(`Сохранено изменений: ${changed}`);
      } catch (err) {
        showToast(
          err instanceof Error ? `Не удалось сохранить: ${err.message}` : "Не удалось сохранить",
          "error",
        );
      }
    } else {
      pendingMd.current = {};
      setEditMode(true);
    }
  }

  return (
    <section className="right-panel">
      <div className="panel-head">
        <Tabs />
        {view === "current" && hasResults && !editMode && (
          <button
            type="button"
            className="btn-reset"
            style={{ display: "flex", marginLeft: 8 }}
            title="Очистить локальный список тест-кейсов"
            onClick={reset}
          >
            <EraserIcon size={13} />
          </button>
        )}
      </div>

      {view === "history" ? (
        <HistoryView />
      ) : (
        <div className="right-panel-scroll">
          {error && <div className="banner-error">Ошибка: {error}</div>}

          <PlanSpecViewer />

          {showEmpty && (
            <div className="empty">
              <div className="empty-icon">
                <ClipboardIcon size={22} />
              </div>
              <div className="empty-title">
                Список тест-кейсов появится здесь после генерации
              </div>
            </div>
          )}

          {isLoading && (
            <div className="loading">
              <div className="spin" />
              <div className="loading-label">
                {STATUS_LABELS[status] ?? "Идёт генерация тест-кейсов..."}
              </div>
              {logs.length > 0 && <div className="loading-sub">{logs[logs.length - 1]}</div>}
            </div>
          )}

          {hasResults && (
            <div className="results">
              {editMode
                ? cases.map((tc, i) => (
                    <MarkdownCard
                      key={tc.id + i}
                      tc={tc}
                      index={i}
                      jiraId={jiraId}
                      onChange={(md) => {
                        pendingMd.current[i] = md;
                      }}
                    />
                  ))
                : cases.map((tc, i) => (
                    <TestCaseCard key={tc.id + i} tc={tc} index={i} jiraId={jiraId} />
                  ))}
            </div>
          )}
        </div>
      )}

      <div className="right-foot">
        <button
          type="button"
          className="btn-outline"
          style={{ minWidth: 195, justifyContent: "center" }}
          disabled={view !== "current" || !hasResults}
          onClick={() => void toggleEdit()}
        >
          {editMode ? <EyeIcon size={13} /> : <EditIcon size={13} />}
          <span>{editMode ? "Режим просмотра" : "Режим редактирования"}</span>
        </button>
        <button
          type="button"
          className="btn-accent"
          disabled={view !== "current" || !hasResults || editMode}
          onClick={() => setShowExport(true)}
        >
          <ExportIcon size={13} />
          Экспорт в Allure TestOps
        </button>
      </div>

      {showExport && jobId && (
        <ExportModal
          jobId={jobId}
          testCaseIds={cases.map((tc) => tc.id)}
          onClose={() => setShowExport(false)}
        />
      )}
    </section>
  );
}
