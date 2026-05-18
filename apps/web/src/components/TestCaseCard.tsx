import type { Priority, TestCase } from "@tk/shared";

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
  return (
    <div className="card" style={{ animationDelay }}>
      <div className="card-inner">
        <div className="card-header">
          <div className="card-id">{tc.id}</div>
          <span className={`badge ${cls}`}>{label}</span>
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
