import type { LLMMessage } from "../../LLMClient.js";

export interface JiraInput {
  key: string;
  summary: string;
  description: string;
  acceptanceCriteria?: string;
}

export interface FigmaImage {
  /** e.g. "Login screen / Empty state" */
  name: string;
  /** data:image/png;base64,... */
  dataUrl: string;
}

export interface BuildGeneratePromptArgs {
  jira: JiraInput;
  confluenceMarkdown?: string;
  figmaImages?: FigmaImage[];
}

const SYSTEM_PROMPT = `Ты — старший QA-инженер. Тебе на вход дают:
- описание задачи из Jira (обязательно);
- сопутствующую документацию из Confluence (опционально);
- макеты экранов из Figma в виде изображений (опционально).

Сгенерируй максимально полный набор тест-кейсов: позитивные, негативные, граничные, edge cases, проверки UI/UX, ошибки валидации, мобильную адаптивность (если применимо).

Правила:
1. Каждый тест-кейс — самостоятельная проверка, шаги сформулированы повелительно ("Открыть форму…", "Ввести…", "Нажать…").
2. Поле "expected" заполняй только когда есть конкретный ожидаемый результат на этом шаге; иначе оставь null.
3. id формата "ТК-<KEY>-NN", где <KEY> — ключ Jira-задачи, NN — порядковый номер с лидирующим нулём.
4. priority — одно из: "Highest", "High", "Medium", "Low", "Lowest".
5. preconditions — массив строк, можно пустой.
6. Возвращай ТОЛЬКО JSON-объект формата { "test_cases": [...] }, без markdown-обёрток, без комментариев и без префикса.

Пример элемента в массиве test_cases:
{
  "id": "ТК-AUTH-01",
  "title": "Авторизация с валидными учётными данными",
  "priority": "Highest",
  "preconditions": ["Пользователь зарегистрирован."],
  "steps": [
    { "action": "Открыть страницу входа.", "expected": null },
    { "action": "Ввести валидные email и пароль и нажать «Войти».", "expected": "Пользователь попадает на главную страницу." }
  ]
}`;

export function buildGeneratePrompt(args: BuildGeneratePromptArgs): LLMMessage[] {
  const userParts: LLMMessage["content"] = [];

  userParts.push({
    type: "text",
    text: [
      "# Источник: Jira",
      `Ключ задачи: ${args.jira.key}`,
      `Заголовок: ${args.jira.summary}`,
      "",
      "## Описание",
      args.jira.description || "(описание отсутствует)",
      args.jira.acceptanceCriteria
        ? `\n## Критерии приёмки\n${args.jira.acceptanceCriteria}`
        : "",
    ].join("\n"),
  });

  if (args.confluenceMarkdown && args.confluenceMarkdown.trim()) {
    userParts.push({
      type: "text",
      text: `# Источник: Confluence\n\n${args.confluenceMarkdown}`,
    });
  }

  if (args.figmaImages && args.figmaImages.length > 0) {
    userParts.push({
      type: "text",
      text: `# Источник: Figma\nНиже — ${args.figmaImages.length} макет(ов). Используй их для проверок UI, состояний и валидации.`,
    });
    for (const img of args.figmaImages) {
      userParts.push({ type: "text", text: `Макет: ${img.name}` });
      userParts.push({ type: "image", dataUrl: img.dataUrl });
    }
  }

  userParts.push({
    type: "text",
    text: 'Сгенерируй массив тест-кейсов. Верни строго JSON-объект вида { "test_cases": [...] } без дополнительного текста.',
  });

  return [
    { role: "system", content: [{ type: "text", text: SYSTEM_PROMPT }] },
    { role: "user", content: userParts },
  ];
}
