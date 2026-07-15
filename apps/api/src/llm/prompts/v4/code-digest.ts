import { z } from "zod";
import type { LLMMessage } from "../../LLMClient.js";
import type { ChangeMap } from "../../../services/changeMap.service.js";

// Tolerant coercers (same approach as v3/types.ts) — LLMs sometimes return an
// object / number / null where a string is expected.
const FlexibleString = z.preprocess((v) => {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}, z.string());

const FlexibleStringArray = z.preprocess((v) => {
  if (v == null) return [];
  if (Array.isArray(v)) {
    return v.map((it) => {
      if (it == null) return "";
      if (typeof it === "string") return it;
      try {
        return JSON.stringify(it);
      } catch {
        return String(it);
      }
    });
  }
  if (typeof v === "string") return [v];
  return [];
}, z.array(z.string()));

const FlexibleBool = z.preprocess((v) => v === true || v === "true", z.boolean());

/**
 * Facts about the implementation extracted from the deterministic ChangeMap.
 * Only test-relevant reality — NOT test cases. Downstream stages merge this
 * with the RequirementsSpec.
 */
export const ImplementationDigestSchema = z.object({
  changed_areas: FlexibleStringArray.default([]),
  new_or_changed_fields: z
    .array(
      z.object({
        name: FlexibleString.default(""),
        location: FlexibleString.default(""),
        validation: FlexibleString.default(""),
        required: FlexibleBool.default(false),
      }),
    )
    .default([]),
  validation_rules: FlexibleStringArray.default([]),
  error_handling: z
    .array(
      z.object({
        trigger: FlexibleString.default(""),
        behavior: FlexibleString.default(""),
      }),
    )
    .default([]),
  state_or_flow_changes: FlexibleStringArray.default([]),
  api_changes: z
    .array(
      z.object({
        method: FlexibleString.default(""),
        path: FlexibleString.default(""),
        notes: FlexibleString.default(""),
      }),
    )
    .default([]),
  risk_flags: FlexibleStringArray.default([]),
  divergences_from_requirements: FlexibleStringArray.default([]),
  notes: FlexibleStringArray.default([]),
});

export type ImplementationDigest = z.infer<typeof ImplementationDigestSchema>;

export interface BuildCodeDigestPromptArgs {
  jiraKey: string;
  jiraSummary: string;
  changeMap: ChangeMap;
}

const MAX_DESCRIPTION_CHARS = 500;

const SYSTEM_PROMPT = `Ты — инженер. Тебе дают УЖЕ структурированную карту изменений кода из merge request: только продуктовые файлы, изменённые символы (функции / классы / методы / поля / типы), их сигнатуры и хунки (диапазоны добавленных / удалённых строк).

Твоя задача — извлечь ТОЛЬКО факты реализации, релевантные для тестирования:
- новые или изменённые поля и их валидации: форматы, min/max, обязательность, enum, допустимые значения;
- обработку ошибок: какие сбои обрабатываются и какое поведение ожидается;
- новые состояния, переходы, фичефлаги;
- изменения API: HTTP-метод и путь;
- расхождения между кодом и требованиями (что реализовано иначе, чем можно было ожидать из заголовка задачи).

# Правила
- Тест-кейсы НЕ пиши. Ты извлекаешь факты реализации, а не проверки.
- Не додумывай того, чего нет в карте. Если факта нет — не добавляй его. Пустой массив лучше, чем выдумка.
- \`risk_flags\` — только теги из фиксированного набора: network, session, rbac, concurrency, external-api, persistence, navigation. Ставь тег, только если изменения реально его касаются.
- \`new_or_changed_fields[].required\` — булево: true, если поле обязательно.
- \`api_changes\` — только реальные изменения эндпоинтов, видимые в карте (метод + путь).
- \`divergences_from_requirements\` — заполняй, только если код очевидно расходится с тем, что подразумевает задача; иначе оставь пустым.

# Контракт вывода
Возвращай СТРОГО один JSON-объект схемы ImplementationDigest, без markdown-кодфенсов и без пояснений:
{
  "changed_areas": string[],
  "new_or_changed_fields": [{ "name": string, "location": string, "validation": string, "required": boolean }],
  "validation_rules": string[],
  "error_handling": [{ "trigger": string, "behavior": string }],
  "state_or_flow_changes": string[],
  "api_changes": [{ "method": string, "path": string, "notes": string }],
  "risk_flags": string[],
  "divergences_from_requirements": string[],
  "notes": string[]
}`;

function compactChangeMap(changeMap: ChangeMap): ChangeMap {
  const description = changeMap.mr.description ?? "";
  return {
    ...changeMap,
    mr: {
      title: changeMap.mr.title,
      description:
        description.length > MAX_DESCRIPTION_CHARS
          ? description.slice(0, MAX_DESCRIPTION_CHARS) + "…"
          : description,
    },
  };
}

export function buildCodeDigestPrompt(args: BuildCodeDigestPromptArgs): LLMMessage[] {
  const compact = compactChangeMap(args.changeMap);
  return [
    { role: "system", content: [{ type: "text", text: SYSTEM_PROMPT }] },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: [
            `# Ключ Jira: ${args.jiraKey}`,
            `# Заголовок задачи: ${args.jiraSummary}`,
            "",
            "# Карта изменений кода (ChangeMap)",
            "```json",
            JSON.stringify(compact),
            "```",
            "",
            "Извлеки факты реализации по системному промпту. Верни строго JSON схемы ImplementationDigest.",
          ].join("\n"),
        },
      ],
    },
  ];
}
