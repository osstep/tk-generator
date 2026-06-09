# tk-generator

AI-генератор тест-кейсов: на вход — ссылка на задачу Jira (обязательно), страница Confluence и/или макет Figma (опционально); на выход — массив тест-кейсов, который можно прямо в браузере отредактировать и выгрузить в Allure TestOps (реальный экспорт при настроенном `ALLURE_*`, иначе mock).

## Стек

- **Frontend** — Vite + React 18 + TypeScript + Zustand
- **Backend** — Node + Fastify + TypeScript
- **БД** — PostgreSQL 16 (Prisma)
- **LLM** — `openai` SDK с кастомным `baseURL: https://api.aitunnel.ru/v1/` (модель переключается через `LLM_MODEL` или per-job `model`)
- **Figma** — Images API → скачивание PNG → ресайз `sharp` → base64 → vision-модель
- **Confluence** — storage → markdown через `turndown`
- **JSON** — `response_format: json_schema` → `json_object` → `jsonrepair` fallback
- Монорепо на pnpm workspaces

## Структура

```
apps/
  api/                Fastify-сервер
    src/
      config.ts                       zod-валидация env
      server.ts                       bootstrap
      routes/
        generate.ts                   POST /api/generate
        jobs.ts                       список/получение/удаление job, SSE, plan-spec, regenerate-from-spec
        testCases.ts                  PUT/DELETE /api/test-cases/:externalId
        export.ts                     POST /api/export/allure (real + mock)
        allure.ts                     GET /api/allure/cf-values (autocomplete для custom fields)
      services/
        jira.service.ts               REST + ADF→text
        confluence.service.ts         storage→markdown
        figma.service.ts              nodes/images → PNG → ресайз → base64
        pipeline.ts                   runPipeline / runRegenerateFromSpec
        generation.service.ts         3-стадийный LLM-пайплайн (Plan → Generate → Critique)
        jobRegistry.ts                in-memory SSE channels
        mockCases.ts                  4 фиксированных кейса для mock-режима
      llm/
        LLMClient.ts                  generateStructured со стратегиями JSON
        AiTunnelClient.ts             обёртка над OpenAI SDK
        models.ts                     capability map (vision / response_format)
        zodToJsonSchema.ts            zod → JSON Schema для structured outputs
        prompts/
          v1/generate.ts              историческая версия (одностадийная)
          v2/generate.ts              историческая версия
          v3/                         текущая
            plan.ts                   Jira+Figma+Confluence → RequirementsSpec
            generate.ts               RequirementsSpec → черновик TestCase[]
            critique-find.ts          поиск проблем в черновике
            critique.ts               применение fix-ов
            types.ts                  zod-схемы RequirementsSpec/JiraInput/FigmaImage
      allure/client.ts                реальный клиент Allure TestOps (custom fields, scenario steps)
      plugins/prisma.ts
    prisma/schema.prisma              Job(planSpec, tokenUsage) / TestCase(position) / Source
    Dockerfile                        multi-stage build для prod
  web/                React-приложение
    src/
      App.tsx, main.tsx
      styles.css                      стили прототипа
      components/
        Topbar.tsx Sidebar.tsx
        Results.tsx TestCaseCard.tsx MarkdownCard.tsx
        PlanSpecViewer.tsx            редактор RequirementsSpec + regenerate-from-spec
        HistoryView.tsx               история job-ов
        Tabs.tsx                      переключение «Cases / Plan / History»
        ExportModal.tsx Combobox.tsx  выбор custom fields для Allure
        TextField.tsx Toasts.tsx
      store/useAppStore.ts            Zustand: sources / status / cases / editMode / planSpec / history
      lib/api.ts                      fetch + EventSource обёртки
      lib/markdown.ts                 cardToMarkdown ↔ parseMarkdown
      lib/jira.ts                     extractJiraId
      lib/clipboard.ts                copy helpers
      icons.tsx
    Dockerfile                        nginx static build для prod
packages/
  shared/                             zod-схемы и типы (TestCase / GenerateRequest / AllureExport*)
docker-compose.yml                    dev: только Postgres на 5433
docker-compose.prod.yml               prod: postgres + api + web
.gitlab-ci.yml                        install → verify → build → deploy
docs/prototype.html                   исходный монолит (исторический референс)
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

Чтобы прогнать UI без обращения к Jira/Confluence/Figma/LLM, открой [http://localhost:5173/?mock=1](http://localhost:5173/?mock=1) — пайплайн вернёт фиксированные 4 тест-кейса из [apps/api/src/services/mockCases.ts](apps/api/src/services/mockCases.ts). API-эндпоинт тот же режим имеет через `POST /api/generate?mock=1`. Allure-экспорт работает в mock-режиме автоматически, если не заданы `ALLURE_BASE_URL` + `ALLURE_TOKEN` + `ALLURE_PROJECT_ID`.

## Pipeline генерации

1. `POST /api/generate` — валидация zod-схемой, создание `Job` в Postgres, возврат `{ jobId }` сразу (202).
2. В фоне (`runPipeline` → `services/pipeline.ts`):
   - параллельный fetch Jira (REST + ADF→text) и Confluence (storage→markdown через `turndown`);
   - Figma: парсинг URL → `GET /v1/files/:key/nodes` или top-level frames → `GET /v1/images/:key` → скачивание PNG → ресайз до `FIGMA_MAX_WIDTH` → base64;
   - **3-стадийная LLM-генерация** в [generation.service.ts](apps/api/src/services/generation.service.ts):
     1. **Plan** ([v3/plan.ts](apps/api/src/llm/prompts/v3/plan.ts)) — Jira + Confluence + Figma → `RequirementsSpec` (структурированный список фактов: feature_summary, in_scope / out_of_scope, actors, rules, edge cases). Сохраняется в `Job.planSpec`.
     2. **Generate** ([v3/generate.ts](apps/api/src/llm/prompts/v3/generate.ts)) — `RequirementsSpec` → черновой `TestCase[]`.
     3. **Critique** — двухпроходный: [critique-find.ts](apps/api/src/llm/prompts/v3/critique-find.ts) находит проблемы (out-of-scope, неатомарные кейсы, додуманные границы), [critique.ts](apps/api/src/llm/prompts/v3/critique.ts) применяет fix-ы. Если Critique падает — fallback на результат Generate с логом в SSE.
   - `LLMClient.generateStructured` со стратегиями `response_format: json_schema` → `json_object` → `jsonrepair` fallback;
   - суммарный `tokenUsage` по стадиям пишется в `Job.tokenUsage`;
   - персист `TestCase[]` в Postgres, emit `done` в SSE.
3. UI слушает `GET /api/jobs/:id/events` через `EventSource`, обновляет статус и логи в реальном времени.

### Regenerate from spec

Когда планер недокрутил `RequirementsSpec`, можно отредактировать его в UI ([PlanSpecViewer](apps/web/src/components/PlanSpecViewer.tsx)) и запустить `POST /api/jobs/:id/regenerate-from-spec` — создаётся новый `Job`, который пропускает Plan-стадию и крутит только Generate + Critique с сохранённым spec. Быстрая итерация без повторного fetch внешних источников и без LLM-вызова на планирование.

## Endpoints

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/generate?mock=1` | Запуск пайплайна, возвращает `jobId` |
| `GET` | `/api/jobs` | Последние 100 job-ов (для HistoryView) |
| `GET` | `/api/jobs/:id` | Текущее состояние job + тест-кейсы + `planSpec` + `tokenUsage` |
| `GET` | `/api/jobs/:id/events` | SSE-стрим прогресса (с replay буферизованных событий) |
| `DELETE` | `/api/jobs/:id` | Удалить job (каскадом TestCase / Source) |
| `PUT` | `/api/jobs/:id/plan-spec` | Сохранить отредактированный `RequirementsSpec` |
| `POST` | `/api/jobs/:id/regenerate-from-spec` | Перегенерация из сохранённого spec (без Plan-стадии) |
| `PUT` | `/api/test-cases/:externalId` | Сохранить отредактированный тест-кейс |
| `DELETE` | `/api/test-cases/:externalId` | Удалить тест-кейс |
| `POST` | `/api/export/allure` | Экспорт в Allure TestOps (real / mock при отсутствии конфига) |
| `GET` | `/api/allure/cf-values?field=component\|page\|feature&q=...` | Автокомплит значений custom fields |
| `GET` | `/api/health` | `{ ok: true }` |

## Переменные окружения

Полный список — в [.env.example](.env.example). Ключевые:

- `AITUNNEL_KEY`, `AITUNNEL_BASE_URL`, `LLM_MODEL`, `LLM_MAX_TOKENS`
- `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_TOKEN`
- `CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_TOKEN`
- `FIGMA_TOKEN`, `FIGMA_MAX_WIDTH` (максимальная ширина PNG, отдаваемого vision-модели)
- `DATABASE_URL` (по умолчанию совпадает с docker-compose: `postgresql://tk:tk@localhost:5433/tk_generator`)
- **Allure TestOps** (опционально — без них экспорт работает в mock-режиме):
  - `ALLURE_BASE_URL`, `ALLURE_TOKEN`, `ALLURE_PROJECT_ID`
  - `ALLURE_CF_COMPONENT`, `ALLURE_CF_PAGE`, `ALLURE_CF_FEATURE` — отображаемые имена кастом-филдов, как они настроены в твоём проекте Allure

## Production deployment

Прод-стек поднимается из [docker-compose.prod.yml](docker-compose.prod.yml) (postgres + api + web). Образы собираются из [apps/api/Dockerfile](apps/api/Dockerfile) и [apps/web/Dockerfile](apps/web/Dockerfile) (multi-stage; web — nginx со статикой Vite-сборки).

Развёртывание автоматизировано через [.gitlab-ci.yml](.gitlab-ci.yml):

| Стадия | Что делает |
|---|---|
| `install` | `pnpm install` с кешем |
| `verify` | `typecheck` + `vitest` по api и web |
| `build` | `docker build` api/web → push в GitLab Container Registry |
| `deploy` | SSH на сервер → `.env.prod` собирается из GitLab Variables → `docker compose pull && up -d` |

Все секреты — в GitLab CI/CD Variables (см. шапку `.gitlab-ci.yml` для полного списка). Production deploy агентом всегда подтверждается с пользователем — см. правило в `CLAUDE.md`.

Ручной запуск на сервере:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
```

## Развитие

- Подбор модели per-job (поле `model` в запросе, capability-карта в [llm/models.ts](apps/api/src/llm/models.ts)).
- Расширение Critique: разделение find-pass по типам проблем для параллельной критики.
- Версионирование промптов (`v4/...`) и A/B на разных моделях.
- Persist `tokenUsage` в дашборде стоимости генерации.
- При появлении multi-user / необходимости переживать рестарт — перенос job registry на BullMQ + Redis.
