import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { copyToClipboard } from "../lib/clipboard";
import { api } from "../lib/api";
import { parseJsonWithLocation } from "../lib/jsonParse";

type StageUsage = { prompt: number; completion: number; total: number };
type TokenUsage = {
  plan?: StageUsage;
  generate?: StageUsage;
  critique?: StageUsage;
  total?: StageUsage;
};

type RequirementsSpec = {
  feature_summary?: string;
  in_scope?: string[];
  out_of_scope?: string[];
  actors?: { role: string; notes?: string }[];
  entry_points?: { path: string; constraint?: string }[];
  ui_elements?: { label: string; kind: string; constraints?: string }[];
  rules?: { id: string; rule: string; boundaries?: string[] }[];
  prohibitions?: string[];
  state_transitions?: { trigger: string; result: string }[];
  open_questions?: string[];
};

function formatNumber(n: number): string {
  return n.toLocaleString("ru-RU");
}

export function PlanSpecViewer() {
  const planSpec = useAppStore((s) => s.planSpec) as RequirementsSpec | null;
  const tokenUsage = useAppStore((s) => s.tokenUsage) as TokenUsage | null;
  const jobId = useAppStore((s) => s.jobId);
  const showToast = useAppStore((s) => s.showToast);
  const refreshJobMeta = useAppStore((s) => s.refreshJobMeta);
  const regenerateFromSpec = useAppStore((s) => s.regenerateFromSpec);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editJson, setEditJson] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editing && planSpec) {
      setEditJson(JSON.stringify(planSpec, null, 2));
      setEditError(null);
    }
  }, [editing, planSpec]);

  if (!planSpec && !tokenUsage) return null;

  const copy = async () => {
    if (!planSpec) return;
    const ok = await copyToClipboard(JSON.stringify(planSpec, null, 2));
    showToast(ok ? "Спецификация скопирована" : "Не удалось скопировать", ok ? "success" : "error");
  };

  const startEdit = () => {
    setExpanded(true);
    setEditing(true);
  };
  const cancelEdit = () => {
    setEditing(false);
    setEditError(null);
  };
  const saveEdit = async () => {
    if (!jobId) return;
    const result = parseJsonWithLocation(editJson);
    if (!result.ok) {
      setEditError(
        `Невалидный JSON (строка ${result.line}, столбец ${result.column}): ${result.message}`,
      );
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        const end = Math.min(result.offset + 1, editJson.length);
        ta.setSelectionRange(result.offset, end);
      }
      return;
    }
    try {
      await api.updatePlanSpec(jobId, result.value);
      await refreshJobMeta();
      setEditing(false);
      showToast("Спецификация сохранена");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditError(`Ошибка сохранения: ${msg}`);
    }
  };

  const regenerate = async () => {
    if (!jobId || regenerating) return;
    setRegenerating(true);
    try {
      await regenerateFromSpec();
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="plan-spec">
      <div className="plan-spec-header">
        <button
          type="button"
          className="plan-spec-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <span className={"plan-spec-caret" + (expanded ? " plan-spec-caret-open" : "")}>▸</span>
          <span>Что система поняла из ТЗ</span>
        </button>
        {tokenUsage?.total && (
          <span className="plan-spec-tokens">
            tokens: plan {formatNumber(tokenUsage.plan?.total ?? 0)} · gen{" "}
            {formatNumber(tokenUsage.generate?.total ?? 0)} · crit{" "}
            {formatNumber(tokenUsage.critique?.total ?? 0)} · Σ{" "}
            {formatNumber(tokenUsage.total.total)}
          </span>
        )}
      </div>

      {expanded && editing && (
        <div className="plan-spec-body">
          <p className="plan-spec-edit-hint">
            Отредактируй JSON-спеку. После сохранения можно перегенерить кейсы из этой спеки — без повторного похода в Figma / Jira.
          </p>
          <textarea
            ref={textareaRef}
            className="plan-spec-edit-textarea"
            value={editJson}
            onChange={(e) => {
              setEditJson(e.target.value);
              if (editError) setEditError(null);
            }}
            spellCheck={false}
            rows={20}
          />
          {editError && <div className="plan-spec-edit-error">{editError}</div>}
          <div className="plan-spec-actions">
            <button type="button" className="btn-accent" onClick={() => void saveEdit()}>
              Сохранить
            </button>
            <button type="button" className="btn-ghost" onClick={cancelEdit}>
              Отмена
            </button>
          </div>
        </div>
      )}

      {expanded && !editing && planSpec && (
        <div className="plan-spec-body">
          {planSpec.feature_summary && (
            <section className="plan-spec-section">
              <h4>Суть фичи</h4>
              <p>{planSpec.feature_summary}</p>
            </section>
          )}

          {planSpec.in_scope && planSpec.in_scope.length > 0 && (
            <section className="plan-spec-section">
              <h4>In scope</h4>
              <ul>
                {planSpec.in_scope.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.out_of_scope && planSpec.out_of_scope.length > 0 && (
            <section className="plan-spec-section">
              <h4>Out of scope</h4>
              <ul>
                {planSpec.out_of_scope.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.actors && planSpec.actors.length > 0 && (
            <section className="plan-spec-section">
              <h4>Actors</h4>
              <ul>
                {planSpec.actors.map((a, i) => (
                  <li key={i}>
                    <strong>{a.role}</strong>
                    {a.notes ? ` — ${a.notes}` : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.entry_points && planSpec.entry_points.length > 0 && (
            <section className="plan-spec-section">
              <h4>Entry points</h4>
              <ul>
                {planSpec.entry_points.map((e, i) => (
                  <li key={i}>
                    <code>{e.path}</code>
                    {e.constraint ? ` — ${e.constraint}` : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.ui_elements && planSpec.ui_elements.length > 0 && (
            <section className="plan-spec-section">
              <h4>UI elements</h4>
              <ul>
                {planSpec.ui_elements.map((u, i) => (
                  <li key={i}>
                    <span className="plan-spec-kind">{u.kind}</span>{" "}
                    <strong>«{u.label}»</strong>
                    {u.constraints ? ` — ${u.constraints}` : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.rules && planSpec.rules.length > 0 && (
            <section className="plan-spec-section">
              <h4>Rules</h4>
              <ul>
                {planSpec.rules.map((r, i) => (
                  <li key={i}>
                    <strong>{r.id}</strong>: {r.rule}
                    {r.boundaries && r.boundaries.length > 0 && (
                      <ul>
                        {r.boundaries.map((b, j) => (
                          <li key={j}>
                            <code>{b}</code>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.prohibitions && planSpec.prohibitions.length > 0 && (
            <section className="plan-spec-section">
              <h4>Prohibitions</h4>
              <ul>
                {planSpec.prohibitions.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.state_transitions && planSpec.state_transitions.length > 0 && (
            <section className="plan-spec-section">
              <h4>State transitions</h4>
              <ul>
                {planSpec.state_transitions.map((t, i) => (
                  <li key={i}>
                    <em>{t.trigger}</em> → {t.result}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.open_questions && planSpec.open_questions.length > 0 && (
            <section className="plan-spec-section plan-spec-section-warn">
              <h4>Open questions</h4>
              <ul>
                {planSpec.open_questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="plan-spec-actions">
            <button type="button" className="btn-ghost" onClick={copy}>
              Скопировать JSON
            </button>
            <button type="button" className="btn-ghost" onClick={startEdit}>
              Редактировать спеку
            </button>
            <button
              type="button"
              className="btn-accent"
              onClick={() => void regenerate()}
              disabled={regenerating}
              title="Запустить новый job только с Generate + Critique (без повторного Plan и Figma — экономит ~70% токенов)"
            >
              {regenerating ? "Запуск..." : "Перегенерить из спеки"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
