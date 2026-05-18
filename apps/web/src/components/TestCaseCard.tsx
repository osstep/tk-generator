import { useState } from "react";
import type { Priority, TestCase } from "@tk/shared";
import { CheckIcon, CopyIcon } from "../icons";
import { cardToMarkdown } from "../lib/markdown";
import { copyToClipboard } from "../lib/clipboard";
import { useAppStore } from "../store/useAppStore";

const PRIORITY_LABEL: Record<Priority, string> = {
  Highest: "highest_priority",
  High: "high_priority",
  Medium: "medium_priority",
  Low: "low_priority",
  Lowest: "lowest_priority",
};

const PRIORITY_CLASS: Record<Priority, string> = {
  Highest: "badge-highest",
  High: "badge-high",
  Medium: "badge-medium",
  Low: "badge-low",
  Lowest: "badge-lowest",
};

interface Props {
  tc: TestCase;
  index: number;
  jiraId: string | null;
}

export function TestCaseCard({ tc, index, jiraId }: Props) {
  const label = PRIORITY_LABEL[tc.priority];
  const cls = PRIORITY_CLASS[tc.priority];
  const animationDelay = `${index * 0.08}s`;
  const showToast = useAppStore((s) => s.showToast);
  const [copied, setCopied] = useState(false);

  async function copy() {
    const md = cardToMarkdown(tc, jiraId);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopied(true);
      showToast("Тест-кейс скопирован");
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      showToast("Не удалось скопировать", "error");
    }
  }

  return (
    <div className="card" style={{ animationDelay }}>
      <div className="card-inner">
        <div className="card-header">
          <div className="card-id">{tc.id}</div>
          <div className="card-actions">
            <span className={`badge ${cls}`}>{label}</span>
            <button
              type="button"
              className={"icon-btn" + (copied ? " icon-btn-success" : "")}
              title="Скопировать тест-кейс в markdown"
              onClick={() => void copy()}
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
            </button>
          </div>
        </div>
        <div className="card-body">
          <div className="card-title">
            {jiraId ? (
              <>
                <span className="card-title-prefix">[{jiraId}]</span> {tc.title}
              </>
            ) : (
              tc.title
            )}
          </div>
          {tc.preconditions.length > 0 && (
            <>
              <div className="card-section-label preconditions-label">
                Предварительные условия
              </div>
              <div className="preconditions">
                {tc.preconditions.map((p, n) => `${n + 1}. ${p}`).join("\n")}
              </div>
            </>
          )}
          <div className="card-section-label scenario">Сценарий</div>
          <div className="steps">
            {tc.steps.map((s, n) => (
              <div className="step-wrap" key={n}>
                <div className="step">
                  <div className="step-n">{n + 1}</div>
                  <span>{s.action}</span>
                </div>
                {s.expected && (
                  <div className="step-expected">
                    <div className="step-expected-label">Ожидаемый результат</div>
                    <div className="step-expected-text">{s.expected}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
