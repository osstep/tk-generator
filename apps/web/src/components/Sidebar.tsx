import { useAppStore } from "../store/useAppStore";
import { DocIcon, InfoIcon, MagicWandIcon } from "../icons";
import { TextField } from "./TextField";
import { TextArea } from "./TextArea";
import { ImageDropzone } from "./ImageDropzone";
import { SegmentedToggle } from "./SegmentedToggle";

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
  const setJiraMode = useAppStore((s) => s.setJiraMode);
  const setConfluenceMode = useAppStore((s) => s.setConfluenceMode);
  const setFigmaMode = useAppStore((s) => s.setFigmaMode);
  const setFigmaImages = useAppStore((s) => s.setFigmaImages);
  const status = useAppStore((s) => s.status);
  const editMode = useAppStore((s) => s.editMode);
  const generate = useAppStore((s) => s.generate);

  const isBusy = ACTIVE_STATUSES.has(status as string);
  const inputsDisabled = isBusy || editMode;
  // Jira is mandatory, satisfied by a URL OR pasted text depending on mode.
  const hasJira =
    sources.jiraMode === "url"
      ? sources.jira.trim().length > 0
      : sources.jiraText.trim().length > 0;
  const canGenerate = hasJira && !inputsDisabled;

  const textUrlOptions = [
    { value: "url" as const, label: "Ссылка" },
    { value: "text" as const, label: "Текст" },
  ];
  const figmaOptions = [
    { value: "url" as const, label: "Ссылка" },
    { value: "images" as const, label: "Изображения" },
  ];

  return (
    <aside className="left-panel">
      <div className="panel-head">
        <span className="panel-head-icon">
          <DocIcon size={14} />
        </span>
        <span className="panel-head-label">Источники требований</span>
      </div>
      <div className="panel-body">
        {/* Jira — URL or pasted text */}
        {sources.jiraMode === "url" ? (
          <TextField
            id="jira"
            label="Задача (Jira)"
            required
            placeholder="Ссылка на задачу в Jira"
            value={sources.jira}
            disabled={inputsDisabled}
            onChange={(v) => setSource("jira", v)}
            labelAccessory={
              <SegmentedToggle
                value={sources.jiraMode}
                options={textUrlOptions}
                disabled={inputsDisabled}
                onChange={setJiraMode}
                ariaLabel="Режим ввода Jira"
              />
            }
          />
        ) : (
          <TextArea
            id="jiraText"
            label="Задача (Jira)"
            required
            placeholder="Вставьте текст задачи (описание, критерии приёмки)"
            value={sources.jiraText}
            disabled={inputsDisabled}
            onChange={(v) => setSource("jiraText", v)}
            labelAccessory={
              <SegmentedToggle
                value={sources.jiraMode}
                options={textUrlOptions}
                disabled={inputsDisabled}
                onChange={setJiraMode}
                ariaLabel="Режим ввода Jira"
              />
            }
          />
        )}

        {/* Confluence — URL or pasted text */}
        {sources.confluenceMode === "url" ? (
          <TextField
            id="confluence"
            label="Документация (Confluence)"
            placeholder="Ссылка на документацию в Confluence"
            value={sources.confluence}
            disabled={inputsDisabled}
            onChange={(v) => setSource("confluence", v)}
            labelAccessory={
              <SegmentedToggle
                value={sources.confluenceMode}
                options={textUrlOptions}
                disabled={inputsDisabled}
                onChange={setConfluenceMode}
                ariaLabel="Режим ввода Confluence"
              />
            }
          />
        ) : (
          <TextArea
            id="confluenceText"
            label="Документация (Confluence)"
            placeholder="Вставьте текст документации"
            value={sources.confluenceText}
            disabled={inputsDisabled}
            onChange={(v) => setSource("confluenceText", v)}
            labelAccessory={
              <SegmentedToggle
                value={sources.confluenceMode}
                options={textUrlOptions}
                disabled={inputsDisabled}
                onChange={setConfluenceMode}
                ariaLabel="Режим ввода Confluence"
              />
            }
          />
        )}

        {/* Figma — URL or uploaded images */}
        {sources.figmaMode === "url" ? (
          <TextField
            id="figma"
            label="Макеты (Figma)"
            placeholder="Ссылка на макеты в Figma"
            value={sources.figma}
            disabled={inputsDisabled}
            onChange={(v) => setSource("figma", v)}
            labelAccessory={
              <SegmentedToggle
                value={sources.figmaMode}
                options={figmaOptions}
                disabled={inputsDisabled}
                onChange={setFigmaMode}
                ariaLabel="Режим ввода макетов"
              />
            }
          />
        ) : (
          <ImageDropzone
            label="Макеты (Figma)"
            images={sources.figmaImages}
            disabled={inputsDisabled}
            onChange={setFigmaImages}
            labelAccessory={
              <SegmentedToggle
                value={sources.figmaMode}
                options={figmaOptions}
                disabled={inputsDisabled}
                onChange={setFigmaMode}
                ariaLabel="Режим ввода макетов"
              />
            }
          />
        )}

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
