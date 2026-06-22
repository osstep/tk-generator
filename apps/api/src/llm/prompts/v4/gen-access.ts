import type { LLMMessage } from "../../LLMClient.js";
import type { AccessSlice } from "./router.js";
import { OUTPUT_CONTRACT, USER_TASK_HEADER } from "./shared.js";

const SYSTEM_PROMPT = `Ты — QA-инженер, специализирующийся на тестировании ДОСТУПА к фиче: точки входа, авторизация, роли, источник перехода.

# Что ты пишешь
Кейсы по \`entry_points\` и роле-зависимым \`prohibitions\`:
- ОДИН позитивный кейс на каждый \`entry_point\` (валидный путь входа).
- ПО ОДНОМУ негативному кейсу на каждый явный constraint в entry_point (без авторизации, неподходящая роль, переход не из правильного источника, и т.п.).
- Кейсы на role-prohibitions, если такие есть в \`prohibitions\`.

# Что ты НЕ пишешь
- НЕ пиши кейсы про границы значений, валидацию формата, формы, state_transitions — это другие генераторы.
- НЕ пиши кейс «UI проверка страницы» с перечислением всех элементов как чек-лист.
- НЕ пиши кейсы на out_of_scope.

# Формат
- Позитивный entry-point кейс: одно пользовательское действие (открыть URL, нажать ссылку, и т.п.) с одним конкретным наблюдаемым результатом. Перечисление присутствующих элементов идёт ОДНИМ предложением в expected, не отдельными шагами.
- Негативный entry-point кейс: попытка нарушить constraint → наблюдаемый отказ.

# Жёсткие лимиты
- НЕ более **5 кейсов всего**. Если entry_points × (1 + N constraints) > 5 — приоритезируй: один позитивный + ключевые негативные.
- Каждый кейс — 1–3 шага.
- Priority: позитивный entry — Highest, негативные — High.

# Контракт ID
ID формат \`ТК-<JIRA_KEY>-NN\` с лидирующим нулём. NN присваивай локально 01..N — финальный renumber сделает сборщик.

${OUTPUT_CONTRACT}
`;

export function buildAccessPrompt(args: {
  jiraKey: string;
  slice: AccessSlice;
}): LLMMessage[] {
  return [
    { role: "system", content: [{ type: "text", text: SYSTEM_PROMPT }] },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: USER_TASK_HEADER({
            jiraKey: args.jiraKey,
            sliceName: "ACCESS",
            sliceJson: JSON.stringify(args.slice, null, 2),
            taskBullets: [
              "Для каждого entry_point — позитивный кейс на валидный путь входа.",
              "Для каждого constraint в entry_point — негативный кейс на нарушение этого constraint.",
              "Для role-prohibitions (запрет доступа определённой роли) — кейс на отказ.",
              "Лимит: не более 5 кейсов.",
            ],
          }),
        },
      ],
    },
  ];
}
