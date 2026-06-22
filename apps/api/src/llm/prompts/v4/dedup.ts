import { z } from "zod";
import type { LLMMessage } from "../../LLMClient.js";
import type { TestCase } from "@tk/shared";
import type { RequirementsSpec } from "../v3/types.js";

/**
 * Dedup verdict returned by the dedup LLM call. The dedup stage runs after
 * the parallel fan-out of generators but BEFORE the existing critique-find
 * / critique-apply pair — its job is to collapse cross-generator duplicates
 * so critique-apply works on a clean, smaller set.
 *
 * Two operations are supported:
 *   - drop:  the listed case_ids are removed wholesale (a duplicate of
 *            another case that is kept).
 *   - merge: keep_id wins; drop_ids are removed. The fix is applied
 *            programmatically — no LLM rewrite — so we do not introduce
 *            fabricated content here.
 */
export const DedupVerdictSchema = z.object({
  drops: z
    .array(
      z.object({
        case_id: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  merges: z
    .array(
      z.object({
        keep_id: z.string(),
        drop_ids: z.array(z.string()).min(1),
        reason: z.string(),
      }),
    )
    .default([]),
});

export type DedupVerdict = z.infer<typeof DedupVerdictSchema>;

const SYSTEM_PROMPT = `Ты — QA-ревьюер, специализирующийся на ДЕДУПЛИКАЦИИ набора тест-кейсов, собранных из нескольких специализированных генераторов.

# Контекст

Кейсы пришли от 5 разных генераторов (access / boundary / business / negative / validation). Каждый генератор работал в своём контексте и не видел работу остальных. Это приводит к пересечениям:
- два кейса описывают одну и ту же инварианту с разных сторон
- один кейс из business-генератора покрывает state_transition «после сабмита форма меняется», а другой из того же или другого генератора отдельно проверяет «нельзя редактировать после сабмита» — это та же инвариантa, если поля исчезают со страницы
- один кейс на required-поле дублирует boundary-кейс на «пустое значение», если оно есть в boundaries
- негативный кейс «попытка сохранить дату в прошлом» дублирует boundary-кейс «дата в будущем» (boundaries: «−1 минута (невалидно)»)

# Что ты возвращаешь

Два списка:

1. **drops** — case_id, которые надо удалить как чистые дубликаты. Используй когда:
   - два кейса проверяют одну и ту же наблюдаемую инварианту над теми же шагами и значениями.
   - один из кейсов явно слабее (меньше шагов, расплывчатый expected, не покрывает граничные значения).
   - оставляй более качественный, удаляй слабее. Запиши слабый case_id в drops.

2. **merges** — пары keep_id + drop_ids[], когда кейсы пересекаются, но НЕ являются чистыми дубликатами; они **относятся к одной инварианте**, но каждый покрывает свой аспект. В этом случае ОДИН выбирается как keep, остальные drop'аются — финальный полировщик (critique-apply) позже усилит keep_id если нужно. **Reason обязателен**, и в нём кратко напиши, какой аспект из drop'ов важно сохранить — это подсказка для critique.

# Правила (ОЧЕНЬ ВАЖНО)

- **НЕ удаляй разные инварианты**, даже если они звучат похоже. Примеры РАЗНЫХ инвариант, которые НЕ надо схлопывать:
  - «Отказ доступа без авторизации» vs «Перенаправление на логин при истечении сессии» — разные триггеры, разные expected.
  - «Поле обязательно для заполнения» (required) vs «Граница 0 символов невалидна» (boundary) — если в спеке только одно из них как rule, второе не должно существовать; но если оба — оставь обе.
  - «Сохранение при отказе сети» vs «Сохранение в нормальных условиях» — устойчивость vs happy-path, оба нужны.
- **НЕ удаляй negative_scenarios** (инфраструктурные сбои — сеть, сессия, конкурентность) на основании сходства с business-кейсами. Это другой класс негатива, проверяет устойчивость, а не правило.
- **Сохраняй boundary-кейсы как самостоятельные**, если они написаны корректно (один кейс на правило с шагами по тройке). Не схлопывай два boundary-кейса разных правил.
- **При сомнении — НЕ удаляй**. Лишний кейс хуже идентичного, но идентичный кейс хуже отсутствующего.
- Возвращай пустые \`drops\` и \`merges\`, если набор чист.

# Типичные паттерны для схлопывания

1. **redundant-state-prohibition**: business-генератор написал кейс на state_transition «после сабмита форма заменяется пост-сабмит-вью». Тот же или другой генератор написал «после сохранения нельзя редактировать поле X». Если в спеке state_transition описывает подмену вью (поля исчезают), оба кейса говорят об одной наблюдаемой инварианте — оставь state_transition-кейс, drop'ни prohibition-кейс.

2. **required-vs-empty-boundary**: validation-генератор написал «Обязательность поля X». В тот же время в boundary-кейсе на rule «длина текста ≤ 10 000» один из шагов уже проверяет 0 символов с пустым полем. Если spec не содержит rule «поле обязательно», это дубль — оставь required, drop'ни шаг про 0 (но boundary-кейс не удаляй). Если spec содержит явное required — оставь required, drop'ни 0-шаг.

3. **happy-path overlap**: два кейса с одним и тем же сценарием «заполнить форму → отправить → проверить сохранение». Если один пришёл из access-генератора (entry → форма), а другой из business-генератора (state_transition сохранения) — это один happy-path, оставь business-вариант (он полнее), drop'ни access-вариант.

# Конкретный пример (взято из реального прогона YP-4805)

Дано три кейса, которые описывают ОДНУ наблюдаемую инварианту «после сабмита формы поля исчезают / становятся недоступны для редактирования»:

\`\`\`json
[
  {
    "id": "ТК-YP-4805-02",
    "title": "Сабмит формы: сохранение данных, переход в состояние отправки, запрет редактирования и скрытие текста",
    "priority": "Highest",
    "steps": [
      { "action": "Ввести текст в поле «Напиши письмо себе»", "expected": "Поле содержит введённый текст" },
      { "action": "Ввести адрес в поле «Почта»", "expected": "Поле содержит адрес" },
      { "action": "Выбрать будущую дату и время в поле «Дата и время отправки»", "expected": "Поле отображает выбранные дату и время" },
      { "action": "Нажать кнопку «Отправить письмо»", "expected": "Появляется пост-сабмит-вью: «Запланированная отправка», кнопка «Отменить» доступна" },
      { "action": "Визуально проверить набор контролов на форме", "expected": "Исходные поля недоступны для редактирования, текст письма скрыт" }
    ]
  },
  {
    "id": "ТК-YP-4805-04",
    "title": "Негативный запрет: после сохранения запрещено редактирование данных на форме",
    "priority": "High",
    "steps": [
      { "action": "Ввести текст письма", "expected": "Текст отображается" },
      { "action": "Нажать «Отправить письмо»", "expected": "Форма переходит в режим после сабмита, редактирование становится недоступным" }
    ]
  },
  {
    "id": "ТК-YP-4805-09",
    "title": "Бизнес-правило FR-8: запрет редактирования данных после сабмита",
    "priority": "High",
    "steps": [
      { "action": "Нажать кнопку «Отправить письмо»", "expected": "Появляется состояние, при котором данные недоступны для редактирования" },
      { "action": "Попробовать изменить текст в поле «Напиши письмо себе»", "expected": "Текст нельзя изменить" }
    ]
  }
]
\`\`\`

Это **три кейса об одной инварианте**: пост-сабмит-вью замещает форму, исходные поля недоступны. \`ТК-YP-4805-02\` — самый полный и сильный кейс (валидное заполнение всех полей до сабмита, проверка перехода вью И недоступности контролов в одном кейсе). \`-04\` и \`-09\` — урезанные пересказы той же инварианты.

**Правильный verdict:**

\`\`\`json
{
  "drops": [
    { "case_id": "ТК-YP-4805-04", "reason": "Дубль инварианты пост-сабмит-вью, уже полностью покрытой в ТК-YP-4805-02 (там же есть и happy-path сабмита, и проверка недоступности контролов)" },
    { "case_id": "ТК-YP-4805-09", "reason": "Дубль той же инварианты. ТК-YP-4805-02 покрывает её полнее, включая happy-path заполнения формы перед сабмитом" }
  ],
  "merges": []
}
\`\`\`

Запомни этот паттерн: ВСЕГДА сравнивай title и observable expected, а не имя генератора. Если три кейса фиксируют один и тот же набор изменений на экране — два из них дубли, оставляется самый полный.

# Сигналы дубля (heuristics для проверки)

Перед тем как НЕ удалить кейс — пробеги внутренний чек:
- **Title-overlap**: titles упоминают один и тот же объект и одно и то же действие («запрет редактирования после сабмита», «нельзя редактировать после сохранения», «readonly после отправки» — это одно).
- **Expected-overlap**: финальные expected описывают один и тот же наблюдаемый эффект на экране (форма меняется / поля исчезают / поля недоступны — три формулировки одного факта).
- **FR-id-overlap**: два кейса ссылаются на один и тот же FR-N — это сильный сигнал дубля.
- **Step-prefix-overlap**: если последние шаги двух кейсов делают одно и то же действие (нажатие одной кнопки) и описывают один и тот же expected — это дубль.

Если совпадают 2+ сигнала — это **дубль**, drop слабый, keep полный.

# Контракт вывода

Возвращай **только** JSON \`{ "drops": [...], "merges": [...] }\`. Без markdown-кодфенсов, без пояснений.
`;

export interface BuildDedupPromptArgs {
  jiraKey: string;
  spec: RequirementsSpec;
  cases: TestCase[];
}

export function buildDedupPrompt(args: BuildDedupPromptArgs): LLMMessage[] {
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
            "# RequirementsSpec (источник истины)",
            "```json",
            JSON.stringify(args.spec, null, 2),
            "```",
            "",
            `# Тест-кейсы после merge (${args.cases.length} штук)`,
            "```json",
            JSON.stringify({ test_cases: args.cases }, null, 2),
            "```",
            "",
            "Найди дубликаты и схлопывания. Если кейсы чисты — верни { \"drops\": [], \"merges\": [] }.",
          ].join("\n"),
        },
      ],
    },
  ];
}

/**
 * Apply a DedupVerdict to a list of test cases. Deterministic, no LLM:
 *   - case_ids listed in `drops` are removed.
 *   - for each merge, all `drop_ids` are removed; `keep_id` stays as-is.
 *
 * Renumbers the surviving cases sequentially `ТК-<KEY>-NN` so the IDs stay
 * contiguous after removal. Returns the cleaned list.
 *
 * Unknown case_ids in the verdict are silently ignored — this protects
 * against the LLM inventing IDs that don't exist in the input.
 */
export function applyDedup(
  jiraKey: string,
  cases: TestCase[],
  verdict: DedupVerdict,
): { cases: TestCase[]; droppedIds: string[] } {
  const drop = new Set<string>();
  const valid = new Set(cases.map((c) => c.id));

  for (const d of verdict.drops) {
    if (valid.has(d.case_id)) drop.add(d.case_id);
  }
  for (const m of verdict.merges) {
    if (!valid.has(m.keep_id)) continue;
    for (const did of m.drop_ids) {
      if (did !== m.keep_id && valid.has(did)) drop.add(did);
    }
  }

  const survivors = cases.filter((c) => !drop.has(c.id));
  const renumbered = survivors.map((c, idx) => ({
    ...c,
    id: `ТК-${jiraKey}-${String(idx + 1).padStart(2, "0")}`,
  }));

  return { cases: renumbered, droppedIds: [...drop] };
}
