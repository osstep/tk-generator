# Project Snapshot

## Текущее состояние

**Статус:** MVP-каркас работает end-to-end на mock-данных
**Последнее обновление:** 2026-05-18T13:30:00Z

## Архитектура

Монорепо pnpm workspaces:
- `apps/api` — Fastify + Prisma + Postgres + LLM-клиент (OpenAI SDK с baseURL aitunnel.ru)
- `apps/web` — Vite + React 18 + TS + Zustand
- `packages/shared` — zod-схемы (TestCase, Job, Sources, Allure, ProgressEvent)
- `docker-compose.yml` — Postgres 16 (порт 5433, юзер `tk`)

## Что сделано

- Bootstrap монорепо: `pnpm-workspace.yaml`, `tsconfig.base.json`, `docker-compose.yml`, `.env.example`, `.gitignore` расширен под `dist/.vite/.turbo/.pnpm-store`.
- `packages/shared`: схемы `TestCaseSchema`, `TestStepSchema`, `GenerateRequestSchema`, `JobSchema`, `ProgressEventSchema`, `AllureExportRequestSchema`.
- `apps/api`:
  - `config.ts` с zod-валидацией env.
  - `prisma/schema.prisma` (модели `Job`, `TestCase`, `Source`), миграция `init` применена.
  - LLM-слой: `LLMClient` интерфейс, `AiTunnelClient` (json_schema / json_object стратегии + jsonrepair fallback), `models.ts` capabilities map, `prompts/v1/generate.ts` — multi-modal промпт-билдер.
  - Сервисы: `jira.service.ts` (REST + ADF→text), `confluence.service.ts` (storage→markdown через turndown), `figma.service.ts` (Images API → скачивание PNG → ресайз через sharp → base64), `pipeline.ts` оркестрация, `jobRegistry.ts` in-memory SSE.
  - Роуты: `POST /api/generate?mock=1`, `GET /api/jobs/:id`, `GET /api/jobs/:id/events` (SSE), `PUT/DELETE /api/test-cases/:id`, `POST /api/export/allure` (mock).
- `apps/web`:
  - `styles.css` — все стили прототипа портированы один-в-один (CSS-токены, анимации, badge-цвета, scrollbar).
  - Компоненты: `Topbar`, `Sidebar` (с `TextField`/`area-hint`/`btn-primary`), `Results` (empty/loading/grid + edit-mode переключатель), `TestCaseCard`, `MarkdownCard` (с autosize textarea), `ExportModal`.
  - State: `useAppStore` (Zustand) — sources, status, cases, logs, editMode, generate(), reset(). Подписка на SSE через `EventSource`.
  - `lib/api.ts` — обёртка fetch + EventSource, `lib/markdown.ts` — `cardToMarkdown`/`parseMarkdown` round-trip, `lib/jira.ts` — `extractJiraId`.
  - Vite proxy `/api → :3000`, поддержка `?mock=1` в URL.
- Тестировано:
  - `pnpm -r run typecheck` — зелёный по всем пакетам.
  - `docker compose up -d postgres` + миграция применены успешно.
  - API smoke (`POST /api/generate?mock=1` → `GET /api/jobs/:id`) — 4 mock-кейса сохраняются в PG.
  - UI прогнан через preview: ввод Jira-ссылки → генерация → 4 карточки → edit-mode → export-modal — всё рендерится без console errors.

## Что в процессе

—

## Известные проблемы / технический долг

- LLM-вызовы пока не протестированы с реальным aitunnel-ключом (на mock=1 не идут).
- Реальные Jira/Confluence/Figma запросы тоже не прогонялись (нужны валидные токены в `.env`).
- Допустимое поведение Figma: если в URL нет `node-id`, забираем все top-level frames (макс. 8). Возможно, стоит уточнить отбор.
- Allure export — мок, реальный API не подключён.
- Нет unit-тестов на parseMarkdown / promptBuilder / LLMClient — каркас vitest на месте, тесты не написаны.
- ESLint/Biome не настроены, `lint` скрипты пустые.

## Следующие шаги

1. Заполнить реальные токены в `.env` и прогнать happy path с одним из провайдеров (рекомендую начать с `LLM_MODEL=gpt-4o-mini` для дешёвой проверки).
2. Добавить unit-тесты на `markdown.ts` (round-trip), `jira.service` (`parseJiraKey`, `adfToText`), `figma.service` (`parseFigmaUrl`), `AiTunnelClient` (моки OpenAI SDK).
3. Доработать SSE-индикаторы прогресса в UI (сейчас показывается общий статус + последний лог).
4. Решить, когда подключать реальный Allure TestOps API.
5. Удалить или архивировать `test-case-generator.html` после финальной сверки UI.

## Запуск локально

```bash
cp .env.example .env  # затем заполнить токены
docker compose up -d postgres
cp .env apps/api/.env  # prisma CLI читает env из своего CWD
pnpm install
pnpm --filter @tk/api exec prisma migrate dev
pnpm dev           # параллельно поднимает api (:3000) и web (:5173)
# открыть http://localhost:5173/?mock=1 для UI-проверки без токенов
```
