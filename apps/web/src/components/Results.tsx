import { useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import {
  ClipboardIcon,
  EditIcon,
  EraserIcon,
  ExportIcon,
  EyeIcon,
  ListChecksIcon,
} from "../icons";
import { TestCaseCard } from "./TestCaseCard";
import { MarkdownCard } from "./MarkdownCard";
import { extractJiraId } from "../lib/jira";
import { parseMarkdown } from "../lib/markdown";
import { ExportModal } from "./ExportModal";
import { api } from "../lib/api";

const STATUS_LABELS: Record<string, string> = {
  pending: "Подготовка задания...",
  fetching_sources: "Загрузка источников (Jira / Confluence)...",
  rendering_figma: "Рендер макетов из Figma...",
  calling_llm: "Идёт генерация тест-кейсов...",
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

  const [showExport, setShowExport] = useState(false);
  const pendingMd = useRef<Record<number, string>>({});

  const jiraId = extractJiraId(sources.jira);
  const isLoading = status !== "idle" && status !== "done" && status !== "failed";
  const hasResults = cases.length > 0;
  const showEmpty = !isLoading && !hasResults && status !== "failed";

  function toggleEdit() {
    if (editMode) {
      // Save edits.
      for (const [i, md] of Object.entries(pendingMd.current)) {
        const idx = Number(i);
        const tc = cases[idx];
        if (!tc) continue;
        const next = parseMarkdown(md, tc);
        updateCase(idx, next);
        void api.updateTestCase(tc.id, next).catch(() => {
          /* swallow — local state stays */
        });
      }
      pendingMd.current = {};
      setEditMode(false);
    } else {
      pendingMd.current = {};
      setEditMode(true);
    }
  }

  return (
    <section className="right-panel">
      <div className="panel-head">
        <span className="panel-head-icon">
          <ListChecksIcon size={14} />
        </span>
        <span className="panel-head-label">
          Сгенерированные тест-кейсы{" "}
          <span className="count-inline">({cases.length})</span>
        </span>
        {hasResults && !editMode && (
          <button
            type="button"
            className="btn-reset"
            style={{ display: "flex" }}
            title="Очистить список тест-кейсов"
            onClick={reset}
          >
            <EraserIcon size={13} />
          </button>
        )}
      </div>

      {error && <div className="banner-error">Ошибка: {error}</div>}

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

      <div className="right-foot">
        <button
          type="button"
          className="btn-outline"
          style={{ minWidth: 195, justifyContent: "center" }}
          disabled={!hasResults}
          onClick={toggleEdit}
        >
          {editMode ? <EyeIcon size={13} /> : <EditIcon size={13} />}
          <span>{editMode ? "Режим просмотра" : "Режим редактирования"}</span>
        </button>
        <button
          type="button"
          className="btn-accent"
          disabled={!hasResults || editMode}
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
