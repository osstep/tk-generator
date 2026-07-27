import { useAppStore } from "../store/useAppStore";
import { TrashIcon } from "../icons";

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diffMs = Date.now() - then;
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return "только что";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} мин назад`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} дн назад`;
  return new Date(iso).toLocaleDateString("ru-RU");
}

function statusClass(status: string): string {
  if (status === "done") return "history-item-status-done";
  if (status === "failed") return "history-item-status-failed";
  return "history-item-status-running";
}

export function HistoryView() {
  const history = useAppStore((s) => s.history);
  const loading = useAppStore((s) => s.historyLoading);
  const openJob = useAppStore((s) => s.openHistoryJob);
  const deleteJob = useAppStore((s) => s.deleteHistoryJob);

  if (loading && history.length === 0) {
    return (
      <div className="loading">
        <div className="spin" />
        <div className="loading-label">Загрузка истории...</div>
      </div>
    );
  }

  if (history.length === 0) {
    return (
      <div className="history-empty">
        История пуста — запусти первую генерацию на вкладке «Тест-кейсы».
      </div>
    );
  }

  return (
    <div className="history-list">
      {history.map((job) => (
        <div key={job.id} className="history-item" onClick={() => void openJob(job.id)}>
          <div className="history-item-head">
            {job.jiraKey && <span className="history-item-key">{job.jiraKey}</span>}
            <span className={`history-item-status ${statusClass(job.status)}`}>
              {job.status}
            </span>
            <span className="history-item-count">{job.caseCount} ТК</span>
          </div>
          <div className="history-item-meta">
            <span className="history-item-url" title={job.jiraUrl ?? "Ручной ввод ТЗ"}>
              {job.jiraUrl ?? "Ручной ввод ТЗ"}
            </span>
            <div className="history-item-actions">
              <span className="history-item-time">{relativeTime(job.createdAt)}</span>
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                title="Удалить запись из истории"
                onClick={(e) => {
                  e.stopPropagation();
                  void deleteJob(job.id);
                }}
              >
                <TrashIcon size={12} />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
