import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { copyToClipboard } from "../lib/clipboard";
import { api } from "../lib/api";
import { parseJsonWithLocation } from "../lib/jsonParse";
import { PlanSpecForm, type PlanSpecData } from "./PlanSpecForm";

type StageUsage = { prompt: number; completion: number; total: number };
type TokenUsage = {
  plan?: StageUsage;
  // The downstream `generate` record has per-slice + total entries; only
  // `.total` is rendered.
  generate?: { total?: StageUsage };
  dedup?: StageUsage;
  critique?: StageUsage;
  total?: StageUsage;
};

type UiState = {
  name?: string;
  description?: string;
  available_actions?: string[];
  visible_elements?: string[];
  entered_by?: string;
  is_terminal?: boolean;
};

type StateTransition = {
  trigger: string;
  result: string;
  from_state?: string;
  to_state?: string;
  time_based?: boolean;
};

type NegativeScenario = {
  trigger: string;
  expected: string;
  source?: "ac" | "inferred";
};

type RequirementsSpec = {
  feature_summary?: string;
  in_scope?: string[];
  out_of_scope?: string[];
  actors?: { role: string; notes?: string }[];
  entry_points?: { path: string; constraint?: string }[];
  ui_elements?: { label: string; kind: string; constraints?: string }[];
  rules?: {
    id: string;
    rule: string;
    boundaries?: string[];
    test_category?: "boundary" | "format" | "required" | "business";
  }[];
  prohibitions?: string[];
  state_transitions?: StateTransition[];
  ui_states?: UiState[];
  negative_scenarios?: NegativeScenario[];
  risk_areas?: string[];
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
  const generateCases = useAppStore((s) => s.generateCases);
  const status = useAppStore((s) => s.status);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  // Two edit modes: "form" (the structured editor, default) and "json"
  // (advanced fallback for power users — still useful for copy-pasting a
  // whole spec or fixing oddly-shaped fields the form doesn't cover).
  const [editMode, setEditMode] = useState<"form" | "json">("form");
  const [editJson, setEditJson] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editing && planSpec) {
      setEditJson(JSON.stringify(planSpec, null, 2));
      setEditError(null);
    }
  }, [editing, planSpec]);

  // Auto-expand the viewer when Phase 1 has finished so the user lands
  // directly on the spec to review without an extra click.
  useEffect(() => {
    if (status === "plan_ready") setExpanded(true);
  }, [status]);

  if (!planSpec && !tokenUsage) return null;

  const copy = async () => {
    if (!planSpec) return;
    const ok = await copyToClipboard(JSON.stringify(planSpec, null, 2));
    showToast(ok ? "Спецификация скопирована" : "Не удалось скопировать", ok ? "success" : "error");
  };

  const startEdit = () => {
    setExpanded(true);
    setEditMode("form");
    setEditing(true);
  };
  const cancelEdit = () => {
    setEditing(false);
    setEditError(null);
  };
  const persistSpec = async (next: unknown): Promise<void> => {
    if (!jobId) return;
    setSaving(true);
    try {
      await api.updatePlanSpec(jobId, next);
      await refreshJobMeta();
      setEditing(false);
      setEditError(null);
      showToast("Спецификация сохранена");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditError(`Ошибка сохранения: ${msg}`);
      throw err;
    } finally {
      setSaving(false);
    }
  };
  const saveJsonEdit = async () => {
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
      await persistSpec(result.value);
    } catch {
      // persistSpec already set editError; stay in edit mode.
    }
  };

  const runGenerateCases = async () => {
    if (!jobId || regenerating) return;
    setRegenerating(true);
    try {
      await generateCases();
    } finally {
      setRegenerating(false);
    }
  };

  const planReady = status === "plan_ready";
  const generatingCases =
    status === "generating_cases" || status === "persisting" || regenerating;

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
            {formatNumber(tokenUsage.generate?.total?.total ?? 0)} · dedup{" "}
            {formatNumber(tokenUsage.dedup?.total ?? 0)} · crit{" "}
            {formatNumber(tokenUsage.critique?.total ?? 0)} · Σ{" "}
            {formatNumber(tokenUsage.total.total)}
          </span>
        )}
      </div>

      {planReady && !editing && (
        <div className="plan-spec-cta">
          <p>
            Спецификация извлечена. Проверь, что система всё поняла правильно
            (особенно <strong>ui_states</strong>, <strong>rules</strong> и{" "}
            <strong>negative_scenarios</strong>) — при необходимости отредактируй,
            затем запусти генерацию тест-кейсов.
          </p>
        </div>
      )}

      {expanded && editing && (
        <div className="plan-spec-body">
          <div className="spec-edit-modes">
            <button
              type="button"
              className={"spec-edit-mode" + (editMode === "form" ? " is-on" : "")}
              onClick={() => setEditMode("form")}
            >
              Форма
            </button>
            <button
              type="button"
              className={"spec-edit-mode" + (editMode === "json" ? " is-on" : "")}
              onClick={() => setEditMode("json")}
            >
              JSON
            </button>
            <span className="spec-edit-hint">
              {editMode === "form"
                ? "Структурированный редактор — добавляй/удаляй пункты прямо в форме."
                : "Сырой JSON — полезно для копи-паста или массовой правки."}
            </span>
          </div>

          {editMode === "form" && planSpec && (
            <PlanSpecForm
              initial={planSpec as PlanSpecData}
              saving={saving}
              onCancel={cancelEdit}
              onSave={async (next) => {
                try {
                  await persistSpec(next);
                } catch {
                  /* persistSpec keeps the editor open on failure */
                }
              }}
            />
          )}

          {editMode === "json" && (
            <>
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
                <button
                  type="button"
                  className="btn-accent"
                  disabled={saving}
                  onClick={() => void saveJsonEdit()}
                >
                  {saving ? "Сохранение..." : "Сохранить"}
                </button>
                <button type="button" className="btn-ghost" onClick={cancelEdit} disabled={saving}>
                  Отмена
                </button>
              </div>
            </>
          )}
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
                    <strong>{r.id}</strong>{" "}
                    {r.test_category && (
                      <span className="plan-spec-kind">{r.test_category}</span>
                    )}{" "}
                    {r.rule}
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

          {planSpec.ui_states && planSpec.ui_states.length > 0 && (
            <section className="plan-spec-section">
              <h4>UI states</h4>
              <ul>
                {planSpec.ui_states.map((s, i) => (
                  <li key={i}>
                    <strong>{s.name}</strong>
                    {s.is_terminal && (
                      <span className="plan-spec-kind" title="Конечное состояние">
                        terminal
                      </span>
                    )}
                    {s.description ? ` — ${s.description}` : ""}
                    <ul>
                      {s.entered_by && (
                        <li>
                          <em>entered_by:</em> {s.entered_by}
                        </li>
                      )}
                      {s.available_actions && s.available_actions.length > 0 && (
                        <li>
                          <em>actions:</em>{" "}
                          {s.available_actions
                            .map((a) => `«${a}»`)
                            .join(", ")}
                        </li>
                      )}
                      {s.visible_elements && s.visible_elements.length > 0 && (
                        <li>
                          <em>visible:</em>{" "}
                          {s.visible_elements.slice(0, 5).join(" · ")}
                          {s.visible_elements.length > 5
                            ? ` … (+${s.visible_elements.length - 5})`
                            : ""}
                        </li>
                      )}
                    </ul>
                  </li>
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
                    {t.from_state && t.to_state ? (
                      <code>
                        {t.from_state} → {t.to_state}
                      </code>
                    ) : null}
                    {t.time_based && (
                      <span
                        className="plan-spec-kind"
                        title="Переход без действия пользователя (по таймеру / событию системы)"
                      >
                        time-based
                      </span>
                    )}{" "}
                    <em>{t.trigger}</em> → {t.result}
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

          {planSpec.negative_scenarios && planSpec.negative_scenarios.length > 0 && (
            <section className="plan-spec-section">
              <h4>Negative scenarios</h4>
              <ul>
                {planSpec.negative_scenarios.map((n, i) => (
                  <li key={i}>
                    {n.source && (
                      <span
                        className="plan-spec-kind"
                        title={
                          n.source === "ac"
                            ? "Явно требуется в Jira AC"
                            : "Типовой риск, добавлен Plan'ом"
                        }
                      >
                        {n.source}
                      </span>
                    )}{" "}
                    <em>{n.trigger}</em> → {n.expected}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {planSpec.risk_areas && planSpec.risk_areas.length > 0 && (
            <section className="plan-spec-section">
              <h4>Risk areas</h4>
              <div className="plan-spec-tags">
                {planSpec.risk_areas.map((r, i) => (
                  <span key={i} className="plan-spec-tag">
                    {r}
                  </span>
                ))}
              </div>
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
            <button
              type="button"
              className="btn-ghost"
              onClick={startEdit}
              disabled={generatingCases}
            >
              Редактировать спеку
            </button>
            <button
              type="button"
              className="btn-accent"
              onClick={() => void runGenerateCases()}
              disabled={generatingCases}
              title={
                planReady
                  ? "Запустить генераторы + dedup + critique на этой спеке"
                  : "Перезапустить генерацию кейсов на текущей спеке — полезно после правок"
              }
            >
              {generatingCases
                ? "Запуск..."
                : planReady
                  ? "Сгенерировать тест-кейсы"
                  : "Перегенерировать кейсы из спеки"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
