import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import { HistoryIcon, ListChecksIcon } from "../icons";

export function Tabs() {
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const cases = useAppStore((s) => s.cases);
  const loadHistory = useAppStore((s) => s.loadHistory);
  const history = useAppStore((s) => s.history);

  useEffect(() => {
    if (view === "history") {
      void loadHistory();
    }
  }, [view, loadHistory]);

  return (
    <div className="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={view === "current"}
        className={"tab" + (view === "current" ? " tab-active" : "")}
        onClick={() => setView("current")}
      >
        <ListChecksIcon size={13} />
        Тест-кейсы
        <span className="count-inline">({cases.length})</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === "history"}
        className={"tab" + (view === "history" ? " tab-active" : "")}
        onClick={() => setView("history")}
      >
        <HistoryIcon size={13} />
        История
        {view === "history" && history.length > 0 && (
          <span className="count-inline">({history.length})</span>
        )}
      </button>
    </div>
  );
}
