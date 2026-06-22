import { LLM_MODELS, type LlmModel } from "@tk/shared";
import { useAppStore } from "../store/useAppStore";
import { DocIcon, InfoIcon, MagicWandIcon } from "../icons";
import { TextField } from "./TextField";

const MODEL_LABELS: Record<LlmModel, string> = {
  "gpt-4o": "GPT-4o",
  "gpt-4.1-mini": "GPT-4.1 mini (рекомендуется)",
  "mimo-v2.5": "MiMo V2.5 (Xiaomi)",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "gpt-5.4-nano": "GPT-5.4 nano",
  "gpt-5-mini": "GPT-5 mini",
  "gpt-5.4-mini": "GPT-5.4 mini",
};

const ACTIVE_STATUSES = new Set([
  "pending",
  "fetching_sources",
  "rendering_figma",
  "calling_llm",
  "persisting",
]);

export function Sidebar() {
  const sources = useAppStore((s) => s.sources);
  const setSource = useAppStore((s) => s.setSource);
  const model = useAppStore((s) => s.model);
  const setModel = useAppStore((s) => s.setModel);
  const status = useAppStore((s) => s.status);
  const editMode = useAppStore((s) => s.editMode);
  const generate = useAppStore((s) => s.generate);

  const isBusy = ACTIVE_STATUSES.has(status as string);
  const inputsDisabled = isBusy || editMode;
  const canGenerate = sources.jira.trim().length > 0 && !inputsDisabled;

  return (
    <aside className="left-panel">
      <div className="panel-head">
        <span className="panel-head-icon">
          <DocIcon size={14} />
        </span>
        <span className="panel-head-label">Источники требований</span>
      </div>
      <div className="panel-body">
        <TextField
          id="jira"
          label="Задача (Jira)"
          required
          placeholder="Ссылка на задачу в Jira"
          value={sources.jira}
          disabled={inputsDisabled}
          onChange={(v) => setSource("jira", v)}
        />
        <TextField
          id="confluence"
          label="Документация (Confluence)"
          placeholder="Ссылка на документацию в Confluence"
          value={sources.confluence}
          disabled={inputsDisabled}
          onChange={(v) => setSource("confluence", v)}
        />
        <TextField
          id="figma"
          label="Макеты (Figma)"
          placeholder="Ссылка на макеты в Figma"
          value={sources.figma}
          disabled={inputsDisabled}
          onChange={(v) => setSource("figma", v)}
        />

        <div className="field">
          <label className="field-label" htmlFor="model-select">
            Модель LLM
          </label>
          <div className="input-wrap">
            <select
              id="model-select"
              className="model-select"
              value={model}
              disabled={inputsDisabled}
              onChange={(e) => setModel(e.target.value as LlmModel)}
            >
              {LLM_MODELS.map((m) => (
                <option key={m} value={m}>
                  {MODEL_LABELS[m]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="area-hint">
          <InfoIcon size={14} />
          <div className="area-hint-text">
            <div>
              · Добавьте не менее одного источника требований, чтобы функция
              генерации тест-кейсов стала доступна для использования.
            </div>
            <div className="hint-bullet">
              · Обратите внимание, что поле «Задача (Jira)» обязательно для
              заполнения, а поля «Документация (Confluence)» и «Макеты (Figma)»
              являются опциональными.
            </div>
            <div className="hint-bullet">
              · Чем больше контекста по функциональности вы предоставите
              AI-агенту, тем выше будет качество сгенерированных тест-кейсов.
            </div>
          </div>
        </div>
      </div>
      <div className="left-foot">
        <button
          type="button"
          className="btn-primary"
          disabled={!canGenerate}
          onClick={() => void generate()}
        >
          <MagicWandIcon size={13} />
          Сгенерировать тест-кейсы
        </button>
      </div>
    </aside>
  );
}
