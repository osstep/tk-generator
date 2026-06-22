import { useCallback, useMemo, useState } from "react";
import { PlusIcon, TrashIcon } from "../icons";

// Mirrors apps/api/src/llm/prompts/v3/types.ts. Kept local to the editor
// so this component doesn't pull in api-side schema; the on-the-wire shape
// is loose anyway (Plan may add fields ahead of the form catching up).
export interface PlanSpecData {
  feature_summary?: string;
  in_scope?: string[];
  out_of_scope?: string[];
  actors?: { role?: string; notes?: string }[];
  entry_points?: { path?: string; constraint?: string }[];
  ui_elements?: { label?: string; kind?: string; constraints?: string }[];
  rules?: {
    id?: string;
    rule?: string;
    boundaries?: string[];
    test_category?: "boundary" | "format" | "required" | "business";
  }[];
  prohibitions?: string[];
  state_transitions?: {
    trigger?: string;
    result?: string;
    from_state?: string;
    to_state?: string;
    time_based?: boolean;
  }[];
  ui_states?: {
    name?: string;
    description?: string;
    available_actions?: string[];
    visible_elements?: string[];
    entered_by?: string;
    is_terminal?: boolean;
  }[];
  negative_scenarios?: {
    trigger?: string;
    expected?: string;
    source?: "ac" | "inferred";
  }[];
  risk_areas?: string[];
  open_questions?: string[];
}

interface Props {
  initial: PlanSpecData;
  onSave: (spec: PlanSpecData) => Promise<void> | void;
  onCancel: () => void;
  saving?: boolean;
}

const TEST_CATEGORIES = ["boundary", "format", "required", "business"] as const;
const NEGATIVE_SOURCES = ["ac", "inferred"] as const;
const RISK_AREA_SUGGESTIONS = [
  "network",
  "session",
  "rbac",
  "concurrency",
  "external-api",
  "persistence",
  "navigation",
] as const;

export function PlanSpecForm({ initial, onSave, onCancel, saving }: Props) {
  // Local working copy. The full record is sent on save — partial PATCH
  // would require a much heavier wire format and there's no concurrency
  // story for the spec anyway (single-user, single-job).
  const [spec, setSpec] = useState<PlanSpecData>(() => cloneSpec(initial));

  const patch = useCallback((p: Partial<PlanSpecData>) => {
    setSpec((s) => ({ ...s, ...p }));
  }, []);

  // Dirty check — Save disabled when nothing changed, so the user can't
  // burn a re-render on a no-op.
  const dirty = useMemo(
    () => JSON.stringify(spec) !== JSON.stringify(initial),
    [spec, initial],
  );

  return (
    <div className="spec-form">
      <Section title="Суть фичи">
        <textarea
          className="spec-textarea"
          rows={3}
          value={spec.feature_summary ?? ""}
          placeholder="Одно-два предложения: что делает фича и для кого"
          onChange={(e) => patch({ feature_summary: e.target.value })}
        />
      </Section>

      <StringListSection
        title="In scope"
        items={spec.in_scope ?? []}
        placeholder="Что разрабатывается в этой задаче"
        onChange={(in_scope) => patch({ in_scope })}
      />

      <StringListSection
        title="Out of scope"
        items={spec.out_of_scope ?? []}
        placeholder="Контекст: что упомянуто, но НЕ разрабатывается"
        onChange={(out_of_scope) => patch({ out_of_scope })}
      />

      <ListSection
        title="Actors"
        items={spec.actors ?? []}
        empty={{ role: "", notes: "" }}
        onChange={(actors) => patch({ actors })}
        renderItem={(actor, update) => (
          <div className="spec-grid">
            <SpecInput
              label="Role"
              value={actor.role ?? ""}
              onChange={(v) => update({ ...actor, role: v })}
            />
            <SpecInput
              label="Notes"
              value={actor.notes ?? ""}
              onChange={(v) => update({ ...actor, notes: v })}
            />
          </div>
        )}
      />

      <ListSection
        title="Entry points"
        items={spec.entry_points ?? []}
        empty={{ path: "", constraint: "" }}
        onChange={(entry_points) => patch({ entry_points })}
        renderItem={(ep, update) => (
          <div className="spec-grid">
            <SpecInput
              label="Path"
              mono
              value={ep.path ?? ""}
              onChange={(v) => update({ ...ep, path: v })}
            />
            <SpecInput
              label="Constraint"
              value={ep.constraint ?? ""}
              onChange={(v) => update({ ...ep, constraint: v })}
            />
          </div>
        )}
      />

      <ListSection
        title="UI elements"
        items={spec.ui_elements ?? []}
        empty={{ label: "", kind: "", constraints: "" }}
        onChange={(ui_elements) => patch({ ui_elements })}
        renderItem={(el, update) => (
          <div className="spec-grid spec-grid-3">
            <SpecInput
              label="Label"
              value={el.label ?? ""}
              onChange={(v) => update({ ...el, label: v })}
            />
            <SpecInput
              label="Kind"
              value={el.kind ?? ""}
              placeholder="text-field / button / date-picker / ..."
              onChange={(v) => update({ ...el, kind: v })}
            />
            <SpecInput
              label="Constraints"
              value={el.constraints ?? ""}
              onChange={(v) => update({ ...el, constraints: v })}
            />
          </div>
        )}
      />

      <ListSection
        title="Rules"
        items={spec.rules ?? []}
        empty={{ id: "", rule: "", boundaries: [], test_category: "business" }}
        onChange={(rules) => patch({ rules })}
        renderItem={(rule, update) => (
          <>
            <div className="spec-grid spec-grid-rule-head">
              <SpecInput
                label="ID"
                value={rule.id ?? ""}
                placeholder="FR-1"
                onChange={(v) => update({ ...rule, id: v })}
              />
              <SpecSelect
                label="Test category"
                value={rule.test_category ?? "business"}
                options={TEST_CATEGORIES}
                onChange={(v) =>
                  update({ ...rule, test_category: v as (typeof TEST_CATEGORIES)[number] })
                }
              />
            </div>
            <SpecTextarea
              label="Rule"
              rows={2}
              value={rule.rule ?? ""}
              onChange={(v) => update({ ...rule, rule: v })}
            />
            <InlineStringList
              label="Boundaries (по одной строке на значение тройки −1 / ровно / +1)"
              items={rule.boundaries ?? []}
              placeholder="−1: 9999 символов (валидно)"
              onChange={(items) => update({ ...rule, boundaries: items })}
            />
          </>
        )}
      />

      <ListSection
        title="UI states"
        items={spec.ui_states ?? []}
        empty={{
          name: "",
          description: "",
          available_actions: [],
          visible_elements: [],
          entered_by: "",
          is_terminal: false,
        }}
        onChange={(ui_states) => patch({ ui_states })}
        renderItem={(s, update) => (
          <>
            <div className="spec-grid spec-grid-state-head">
              <SpecInput
                label="Name"
                value={s.name ?? ""}
                placeholder="Editing / Scheduled / Sent"
                onChange={(v) => update({ ...s, name: v })}
              />
              <label className="spec-checkbox">
                <input
                  type="checkbox"
                  checked={s.is_terminal ?? false}
                  onChange={(e) => update({ ...s, is_terminal: e.target.checked })}
                />
                <span>Terminal</span>
              </label>
            </div>
            <SpecTextarea
              label="Description"
              rows={2}
              value={s.description ?? ""}
              onChange={(v) => update({ ...s, description: v })}
            />
            <SpecInput
              label="Entered by"
              value={s.entered_by ?? ""}
              placeholder="entry / после действия: ... / по наступлении ..."
              onChange={(v) => update({ ...s, entered_by: v })}
            />
            <InlineStringList
              label="Available actions"
              items={s.available_actions ?? []}
              placeholder="Лейбл кнопки/ссылки"
              onChange={(items) => update({ ...s, available_actions: items })}
            />
            <InlineStringList
              label="Visible elements"
              items={s.visible_elements ?? []}
              placeholder="Лейбл / заголовок / бейдж"
              onChange={(items) => update({ ...s, visible_elements: items })}
            />
          </>
        )}
      />

      <ListSection
        title="State transitions"
        items={spec.state_transitions ?? []}
        empty={{
          trigger: "",
          result: "",
          from_state: "",
          to_state: "",
          time_based: false,
        }}
        onChange={(state_transitions) => patch({ state_transitions })}
        renderItem={(t, update) => (
          <>
            <div className="spec-grid">
              <SpecInput
                label="From state"
                value={t.from_state ?? ""}
                onChange={(v) => update({ ...t, from_state: v })}
              />
              <SpecInput
                label="To state"
                value={t.to_state ?? ""}
                onChange={(v) => update({ ...t, to_state: v })}
              />
            </div>
            <SpecTextarea
              label="Trigger"
              rows={2}
              value={t.trigger ?? ""}
              onChange={(v) => update({ ...t, trigger: v })}
            />
            <SpecTextarea
              label="Result"
              rows={2}
              value={t.result ?? ""}
              onChange={(v) => update({ ...t, result: v })}
            />
            <label className="spec-checkbox">
              <input
                type="checkbox"
                checked={t.time_based ?? false}
                onChange={(e) => update({ ...t, time_based: e.target.checked })}
              />
              <span>Time-based (без действия пользователя)</span>
            </label>
          </>
        )}
      />

      <StringListSection
        title="Prohibitions"
        items={spec.prohibitions ?? []}
        placeholder="Явный запрет, описанный в требованиях"
        onChange={(prohibitions) => patch({ prohibitions })}
      />

      <ListSection
        title="Negative scenarios"
        items={spec.negative_scenarios ?? []}
        empty={{ trigger: "", expected: "", source: "inferred" }}
        onChange={(negative_scenarios) => patch({ negative_scenarios })}
        renderItem={(n, update) => (
          <>
            <SpecTextarea
              label="Trigger"
              rows={2}
              value={n.trigger ?? ""}
              placeholder="Внешний сбой во время сценария"
              onChange={(v) => update({ ...n, trigger: v })}
            />
            <SpecTextarea
              label="Expected"
              rows={2}
              value={n.expected ?? ""}
              placeholder="Наблюдаемое устойчивое поведение"
              onChange={(v) => update({ ...n, expected: v })}
            />
            <SpecSelect
              label="Source"
              value={n.source ?? "inferred"}
              options={NEGATIVE_SOURCES}
              onChange={(v) =>
                update({ ...n, source: v as (typeof NEGATIVE_SOURCES)[number] })
              }
            />
          </>
        )}
      />

      <Section title="Risk areas">
        <RiskAreaEditor
          items={spec.risk_areas ?? []}
          onChange={(risk_areas) => patch({ risk_areas })}
        />
      </Section>

      <StringListSection
        title="Open questions"
        items={spec.open_questions ?? []}
        placeholder="Что неясно из источников"
        onChange={(open_questions) => patch({ open_questions })}
      />

      <div className="spec-form-actions">
        <button
          type="button"
          className="btn-accent"
          disabled={!dirty || saving}
          onClick={() => void onSave(spec)}
        >
          {saving ? "Сохранение..." : "Сохранить"}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel} disabled={saving}>
          Отмена
        </button>
      </div>
    </div>
  );
}

// --- Section primitives -----------------------------------------------------

function Section(props: { title: string; children: React.ReactNode }) {
  return (
    <section className="spec-section">
      <h4 className="spec-section-title">{props.title}</h4>
      <div className="spec-section-body">{props.children}</div>
    </section>
  );
}

interface StringListSectionProps {
  title: string;
  items: string[];
  placeholder?: string;
  onChange: (items: string[]) => void;
}

function StringListSection(props: StringListSectionProps) {
  return (
    <Section title={props.title}>
      <InlineStringList
        items={props.items}
        placeholder={props.placeholder}
        onChange={props.onChange}
      />
    </Section>
  );
}

interface InlineStringListProps {
  label?: string;
  items: string[];
  placeholder?: string;
  onChange: (items: string[]) => void;
}

function InlineStringList(props: InlineStringListProps) {
  const { items, onChange } = props;
  const updateAt = (i: number, v: string) => {
    const next = items.slice();
    next[i] = v;
    onChange(next);
  };
  const removeAt = (i: number) => onChange(items.filter((_, idx) => idx !== i));
  const add = () => onChange([...items, ""]);
  return (
    <div className="spec-inline-list">
      {props.label && <div className="spec-sublabel">{props.label}</div>}
      {items.length === 0 && (
        <div className="spec-empty">Нет элементов. Нажми «Добавить» ниже.</div>
      )}
      {items.map((v, i) => (
        <div className="spec-list-row" key={i}>
          <input
            type="text"
            className="spec-input"
            value={v}
            placeholder={props.placeholder}
            onChange={(e) => updateAt(i, e.target.value)}
          />
          <button
            type="button"
            className="spec-row-remove"
            aria-label="Удалить"
            onClick={() => removeAt(i)}
          >
            <TrashIcon size={13} />
          </button>
        </div>
      ))}
      <AddButton onClick={add} />
    </div>
  );
}

interface ListSectionProps<T> {
  title: string;
  items: T[];
  empty: T;
  onChange: (items: T[]) => void;
  renderItem: (item: T, update: (next: T) => void, index: number) => React.ReactNode;
}

function ListSection<T>(props: ListSectionProps<T>) {
  const { items, onChange, empty, renderItem, title } = props;
  const updateAt = (i: number, next: T) => {
    const arr = items.slice();
    arr[i] = next;
    onChange(arr);
  };
  const removeAt = (i: number) => onChange(items.filter((_, idx) => idx !== i));
  const add = () => onChange([...items, cloneItem(empty)]);
  return (
    <Section title={title}>
      <div className="spec-card-list">
        {items.length === 0 && (
          <div className="spec-empty">Нет элементов. Нажми «Добавить» ниже.</div>
        )}
        {items.map((item, i) => (
          <div className="spec-card" key={i}>
            <div className="spec-card-head">
              <span className="spec-card-index">#{i + 1}</span>
              <button
                type="button"
                className="spec-row-remove"
                aria-label="Удалить"
                onClick={() => removeAt(i)}
              >
                <TrashIcon size={13} />
              </button>
            </div>
            <div className="spec-card-body">
              {renderItem(item, (next) => updateAt(i, next), i)}
            </div>
          </div>
        ))}
        <AddButton onClick={add} />
      </div>
    </Section>
  );
}

function RiskAreaEditor(props: { items: string[]; onChange: (items: string[]) => void }) {
  const { items, onChange } = props;
  const has = (tag: string) => items.includes(tag);
  const toggle = (tag: string) =>
    onChange(has(tag) ? items.filter((x) => x !== tag) : [...items, tag]);
  const custom = items.filter(
    (t) => !RISK_AREA_SUGGESTIONS.includes(t as (typeof RISK_AREA_SUGGESTIONS)[number]),
  );
  const addCustom = (v: string) => {
    const t = v.trim();
    if (!t || has(t)) return;
    onChange([...items, t]);
  };
  return (
    <div className="spec-risk">
      <div className="spec-risk-tags">
        {RISK_AREA_SUGGESTIONS.map((tag) => (
          <button
            key={tag}
            type="button"
            className={"spec-risk-tag" + (has(tag) ? " is-on" : "")}
            onClick={() => toggle(tag)}
          >
            {tag}
          </button>
        ))}
      </div>
      {custom.length > 0 && (
        <div className="spec-risk-custom">
          <div className="spec-sublabel">Прочие теги</div>
          {custom.map((t, i) => (
            <div className="spec-list-row" key={t + i}>
              <input className="spec-input" value={t} readOnly />
              <button
                type="button"
                className="spec-row-remove"
                aria-label="Удалить"
                onClick={() => onChange(items.filter((x) => x !== t))}
              >
                <TrashIcon size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      <AddCustomTag onAdd={addCustom} />
    </div>
  );
}

function AddCustomTag({ onAdd }: { onAdd: (value: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="spec-list-row spec-risk-add">
      <input
        type="text"
        className="spec-input"
        value={v}
        placeholder="свой тег"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onAdd(v);
            setV("");
          }
        }}
      />
      <button
        type="button"
        className="spec-row-add"
        onClick={() => {
          onAdd(v);
          setV("");
        }}
      >
        <PlusIcon size={13} />
      </button>
    </div>
  );
}

// --- Atom inputs ------------------------------------------------------------

interface SpecInputProps {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  onChange: (v: string) => void;
}
function SpecInput(props: SpecInputProps) {
  return (
    <label className="spec-field">
      <span className="spec-sublabel">{props.label}</span>
      <input
        type="text"
        className={"spec-input" + (props.mono ? " spec-input-mono" : "")}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

interface SpecTextareaProps {
  label: string;
  value: string;
  rows?: number;
  placeholder?: string;
  onChange: (v: string) => void;
}
function SpecTextarea(props: SpecTextareaProps) {
  return (
    <label className="spec-field">
      <span className="spec-sublabel">{props.label}</span>
      <textarea
        className="spec-textarea"
        rows={props.rows ?? 2}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

interface SpecSelectProps {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
}
function SpecSelect(props: SpecSelectProps) {
  return (
    <label className="spec-field">
      <span className="spec-sublabel">{props.label}</span>
      <select
        className="spec-input"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </label>
  );
}

function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="spec-add-btn" onClick={onClick}>
      <PlusIcon size={13} />
      <span>Добавить</span>
    </button>
  );
}

// --- Helpers ---------------------------------------------------------------

function cloneSpec(s: PlanSpecData): PlanSpecData {
  return JSON.parse(JSON.stringify(s ?? {}));
}

function cloneItem<T>(item: T): T {
  return JSON.parse(JSON.stringify(item));
}
