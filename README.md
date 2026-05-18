# tk-generator

AI-генератор тест-кейсов: на вход — ссылка на задачу Jira (обязательно), страница Confluence и/или макет Figma (опционально); на выход — массив тест-кейсов, который можно прямо в браузере отредактировать и (mock) выгрузить в Allure TestOps.

## Стек

- **Frontend** — Vite + React 18 + TypeScript + Zustand
- **Backend** — Node + Fastify + TypeScript
- **БД** — PostgreSQL 16 (Prisma)
- **LLM** — `openai` SDK с кастомным `baseURL: https://api.aitunnel.ru/v1/` (модель переключается через `LLM_MODEL`)
- **Figma** — Images API → скачивание PNG → ресайз `sharp` → base64 → vision-модель
- Монорепо на pnpm workspaces

## Структура

```
apps/
  api/                Fastify-сервер
    src/
      config.ts           zod-валидация env
      server.ts           bootstrap
      routes/             /api/generate, /api/jobs/:id[/events], /api/test-cases, /api/export/allure
      services/           jira / confluence / figma / pipeline / jobRegistry (SSE) / mockCases
      llm/                LLMClient + AiTunnelClient + prompts/v1/generate.ts + models capabilities
      plugins/prisma.ts
    prisma/schema.prisma  Job / TestCase / Source
  web/                React-приложение
    src/
      App.tsx, main.tsx
      styles.css                  стили прототипа, портированные 1:1
      components/                 Topbar / Sidebar / Results / TestCaseCard / MarkdownCard / ExportModal / TextField
      store/useAppStore.ts        Zustand: sources / status / cases / editMode + generate()
      lib/api.ts                  fetch + EventSource обёртки
      lib/markdown.ts             cardToMarkdown ↔ parseMarkdown
      lib/jira.ts                 extractJiraId
      icons.tsx                   inline-SVG
packages/
  shared/               zod-схемы и типы общие для web и api
docker-compose.yml      Postgres 16 на 5433
docs/prototype.html     исходный монолит (исторический референс)
.env.example
```

## Подготовка

```bash
# 1. Зависимости
pnpm install

# 2. БД
docker compose up -d postgres

# 3. Переменные окружения
cp .env.example .env
cp .env apps/api/.env   # Prisma CLI читает env из своего CWD
# затем заполнить токены: AITUNNEL_KEY, JIRA_TOKEN, CONFLUENCE_TOKEN, FIGMA_TOKEN, ...

# 4. Миграции
pnpm db:migrate
```

## Команды

| Команда | Что делает |
|---|---|
| `pnpm dev` | Параллельно поднимает API (`:3000`) и Web (`:5173`) |
| `pnpm build` | Сборка всех пакетов |
| `pnpm typecheck` | TypeScript-проверка по всем пакетам |
| `pnpm test` | Vitest по всем пакетам |
| `pnpm db:up` / `pnpm db:down` | Старт/остановка Postgres в docker |
| `pnpm db:migrate` | `prisma migrate dev` для `apps/api` |
| `pnpm db:generate` | `prisma generate` для `apps/api` |
| `pnpm --filter @tk/api run dev` | Только API в watch-режиме |
| `pnpm --filter @tk/web run dev` | Только Web |

## Запуск без реальных токенов

Чтобы прогнать UI без обращения к Jira/Confluence/Figma/LLM, открой [http://localhost:5173/?mock=1](http://localhost:5173/?mock=1) — пайплайн вернёт фиксированные 4 тест-кейса из [apps/api/src/services/mockCases.ts](apps/api/src/services/mockCases.ts). API-эндпоинт тот же режим имеет через `POST /api/generate?mock=1`.

## Pipeline генерации

1. `POST /api/generate` — валидация zod-схемой, создание `Job` в Postgres, возврат `{ jobId }` сразу (202).
2. В фоне (`runPipeline`):
   - параллельный fetch Jira (REST + ADF→text) и Confluence (storage→markdown через `turndown`);
   - Figma: парсинг URL → `GET /v1/files/:key/nodes` или top-level frames → `GET /v1/images/:key` → скачивание PNG → ресайз до `FIGMA_MAX_WIDTH` → base64;
   - сборка multi-modal промпта в [llm/prompts/v1/generate.ts](apps/api/src/llm/prompts/v1/generate.ts);
   - `LLMClient.generateStructured` со стратегиями `response_format: json_schema` → `json_object` → `jsonrepair` fallback;
   - персист `TestCase[]` в Postgres, emit `done` в SSE.
3. UI слушает `GET /api/jobs/:id/events` через `EventSource`, обновляет статус и логи в реальном времени.

## Endpoints

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/generate?mock=1` | Запуск пайплайна, возвращает `jobId` |
| `GET` | `/api/jobs/:id` | Текущее состояние job + тест-кейсы |
| `GET` | `/api/jobs/:id/events` | SSE-стрим прогресса |
| `PUT` | `/api/test-cases/:externalId` | Сохранить отредактированный тест-кейс |
| `DELETE` | `/api/test-cases/:externalId` | Удалить тест-кейс |
| `POST` | `/api/export/allure` | Mock-экспорт в Allure TestOps |
| `GET` | `/api/health` | `{ ok: true }` |

## Переменные окружения

Полный список — в [.env.example](.env.example). Ключевые:

- `AITUNNEL_KEY`, `AITUNNEL_BASE_URL`, `LLM_MODEL`, `LLM_MAX_TOKENS`
- `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_TOKEN`
- `CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_TOKEN`
- `FIGMA_TOKEN`, `FIGMA_MAX_WIDTH`
- `DATABASE_URL` (по умолчанию совпадает с docker-compose: `postgresql://tk:tk@localhost:5433/tk_generator`)

## Развитие

- Прогон с реальными токенами и подбор модели (для проверки дешевле начать с `gpt-4o-mini`).
- Unit-тесты на `markdown` round-trip, `parseJiraKey`/`adfToText`, `parseFigmaUrl`, `AiTunnelClient` (с замоканным OpenAI SDK).
- Подключение реального Allure TestOps API вместо mock.
- Версионирование промптов (`prompts/v2/...`) и A/B на разных моделях.
- При появлении multi-user / необходимости переживать рестарт — перенос job registry на BullMQ + Redis.
