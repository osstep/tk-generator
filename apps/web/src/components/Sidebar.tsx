import { useAppStore } from "../store/useAppStore";
import { DocIcon, InfoIcon, MagicWandIcon } from "../icons";
import { TextField } from "./TextField";

// Sidebar treats all non-idle/non-finished statuses as "busy", which keeps
// the source inputs and the primary CTA disabled while the pipeline is in
// flight. plan_ready is intentionally included: the job is paused waiting
// for the user to validate the spec via PlanSpecViewer, and re-editing the
// sources here would have no effect — they'd belong to a brand new job.
const ACTIVE_STATUSES = new Set([
  "pending",
  "fetching_sources",
  "rendering_figma",
  "analyzing_code",
  "calling_llm",
  "plan_ready",
  "generating_cases",
  "persisting",
]);

export function Sidebar() {
  const sources = useAppStore((s) => s.sources);
  const setSource = useAppStore((s) => s.setSource);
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
        <TextField
          id="mr"
          label="Merge Request (GitLab)"
          placeholder="https://gitlab.example.com/group/project/-/merge_requests/123"
          value={sources.mr}
          disabled={inputsDisabled}
          onChange={(v) => setSource("mr", v)}
        />

        <div className="area-hint">
          <InfoIcon size={14} />
          <div className="area-hint-text">
            <div>
              · Добавьте не менее одного источника требований, чтобы функция
              генерации тест-кейсов стала доступна для использования.
            </div>
            <div className="hint-bullet">
              · Обратите внимание, что поле «Задача (Jira)» обязательно для
              заполнения, а поля «Документация (Confluence)», «Макеты (Figma)»
              и «Merge Request (GitLab)» являются опциональными.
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
          Извлечь спеку из ТЗ
        </button>
      </div>
    </aside>
  );
}
