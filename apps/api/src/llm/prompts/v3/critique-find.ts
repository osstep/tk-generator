import { z } from "zod";
import type { LLMMessage } from "../../LLMClient.js";
import type { TestCase } from "@tk/shared";
import type { RequirementsSpec } from "./types.js";

/** Structured list of problems found in a draft set of test cases. */
export const CritiqueIssueListSchema = z.object({
  issues: z
    .array(
      z.object({
        case_id: z.string(),
        type: z.string(),
        description: z.string(),
        suggested_fix: z.string(),
      }),
    )
    .default([]),
});

export type CritiqueIssueList = z.infer<typeof CritiqueIssueListSchema>;

export interface BuildCritiqueFindPromptArgs {
  jiraKey: string;
  spec: RequirementsSpec;
  cases: TestCase[];
}

const SYSTEM_PROMPT = `Ты — ведущий QA-ревьюер. Получаешь RequirementsSpec фичи и черновой набор тест-кейсов. Твоя задача — НАЙТИ и выписать список проблем. Сами кейсы НЕ ИСПРАВЛЯЙ — это сделает следующий проход.

# Что искать (типы проблем)

Перечисли каждую обнаруженную проблему как отдельный элемент массива \`issues\`. Поле \`type\` бери из списка ниже; описание конкретное, со ссылкой на \`case_id\`.

- **checklist-smoke** — позитивный entry-point кейс из нескольких шагов «Проверить наличие заголовка / поля X / кнопки Y» вместо одного шага с действием пользователя и наблюдаемым результатом.
- **check-that-in-action** — шаг, чей action начинается с «Проверить, что…», «Убедиться, что…», «Удостовериться, что…» — это формулировка expected, не action.
- **vague-expected** — расплывчатый expected: «успешно», «корректно», «как ожидается», «всё работает». Нужен конкретный наблюдаемый эффект.
- **mirror-boundary** — кейс проверяет границу, которой нет в \`spec.rules[*].boundaries\` (например, проверка минимума, когда правило задаёт только максимум; «дата не позже N лет», когда правило задаёт только «в будущем»).
- **out-of-scope** — кейс на функциональность из \`spec.out_of_scope\` (общая авторизация, общая навигация и т.п.).
- **over-split-format** — на одно правило формат-валидации (email / url / phone / password) или required-поле сгенерировано НЕСКОЛЬКО отдельных кейсов по классам невалидного ввода (например, «email без @», «email без домена», «email с пробелами», «email с кириллицей»). Это одно правило, тестируется одним кейсом. Нужно слить в один кейс «Валидация формата <…>» с одним характерным невалидным вводом.
- **redundant-state-prohibition** — на одну инварианту «после действия форма заменяется другим вью, исходные поля недоступны» сгенерировано несколько кейсов: один на state_transition + один на prohibition «нельзя редактировать» + один на per-field readonly. Если в spec.state_transitions есть подмена вью и в spec.prohibitions запрет редактирования покрывается этой подменой — оставить ОДИН кейс на state_transition, остальные удалить.
- **multi-invariant** — один кейс проверяет несколько разных инвариант (например, длина текста + формат email) — нужно разбить.
- **split-boundary** — на одно правило с \`boundaries\` сгенерировано НЕСКОЛЬКО отдельных кейсов (по одному на каждое значение тройки) вместо ОДНОГО кейса с шагами, покрывающими все значения. Нужно слить в один кейс «Проверка границ <…>».
- **missing-state-reset** — между шагами, меняющими состояние формы (после «Отправить» и т.п.), нет шага возврата к редактируемому состоянию перед следующей граничной проверкой.
- **wrong-id** — id кейса не соответствует формату \`ТК-<JIRA_KEY>-NN\` (например, потерян номер задачи: \`ТК-YP-NN\` вместо \`ТК-YP-4805-NN\`).
- **fabricated** — выдуманный текст ошибки / тоста / URL / название кнопки, которых нет в spec.
- **duplicate** — два кейса проверяют одно и то же.
- **missing-coverage** — отсутствует обязательный по spec кейс: правило без покрытия, prohibition без проверки, state_transition без проверки, entry_point без позитива/негатива.
- **other** — что-то ещё, что не подпадает под категории выше; в description опиши явно.

# Правила

- Один issue = одна проблема в одном кейсе. Не объединяй несколько типов в один issue.
- Если для одной проблемы affected несколько кейсов (duplicate, split-boundary) — \`case_id\` через запятую («ТК-YP-4805-03, ТК-YP-4805-04, ТК-YP-4805-05»).
- \`suggested_fix\` — короткое описание, как исправить (1-2 предложения), с конкретными ссылками на шаги, заголовки, expected.
- Если кейс корректен — не пиши о нём issues. Не плоди ложных тревог.
- Если кейсы не содержат проблем — верни \`{ "issues": [] }\`.

# Контракт вывода
Возвращай **только** JSON-объект вида \`{ "issues": [...] }\`. Без markdown-кодфенсов, без пояснений.
`;

export function buildCritiqueFindPrompt(args: BuildCritiqueFindPromptArgs): LLMMessage[] {
  return [
    { role: "system", content: [{ type: "text", text: SYSTEM_PROMPT }] },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: [
            `# Ключ Jira: ${args.jiraKey}`,
            "",
            "# RequirementsSpec",
            "```json",
            JSON.stringify(args.spec, null, 2),
            "```",
            "",
            "# Черновые тест-кейсы",
            "```json",
            JSON.stringify({ test_cases: args.cases }, null, 2),
            "```",
            "",
            "Найди все проблемы по списку из системного промпта. Верни { \"issues\": [...] }.",
          ].join("\n"),
        },
      ],
    },
  ];
}
