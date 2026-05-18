# Project Snapshot

## Текущее состояние

**Статус:** MVP работает end-to-end. Allure TestOps экспорт реальный (с fallback на mock без env). CF-комбобоксы (Component/Page/Feature) подтягивают валидные значения из Allure API.
**Последнее обновление:** 2026-05-18T12:00:00Z

## Архитектура

Монорепо pnpm workspaces:
- `apps/api` — Fastify + Prisma + Postgres + LLM-клиент (`openai` SDK с `baseURL: https://api.aitunnel.ru/v1/`)
- `apps/web` — Vite + React 18 + TS + Zustand
- `packages/shared` — zod-схемы (TestCase, Job, JobSummary, Sources, Allure, ProgressEvent)
- `docker-compose.yml` — Postgres 16 (порт 5433, юзер `tk`)

## Реализованная функциональность

### Backend
- `POST /api/generate[?mock=1]` — создаёт `Job`, оркестрирует pipeline в фоне, возвращает `jobId`.
- `GET /api/jobs` — список всех job (jiraKey, status, caseCount, createdAt, sort desc, limit 100).
- `GET /api/jobs/:id` — job + кейсы.
- `GET /api/jobs/:id/events` — SSE-стрим прогресса (status / log / done / error).
- `DELETE /api/jobs/:id` — каскадно удаляет job + кейсы.
- `PUT /api/test-cases/:externalId` — сохранить отредактированный кейс.
- `DELETE /api/test-cases/:externalId` — удалить кейс.
- `POST /api/export/allure` — реальный экспорт через Allure TestOps REST (создание test cases с CF). Если `ALLURE_*` env не заданы — mock-fallback (sleep 1.5с, `mocked:true`).
- `GET /api/allure/cf-values?field=component|page|feature&q=...` — прокси к Allure CF values для combobox-автокомплита. 503 при отсутствии конфигурации.
- `GET /api/health` — `{ok:true}`.

### Pipeline (apps/api/src/services/pipeline.ts)
1. `Promise.allSettled` для Jira (REST + ADF→text) и Confluence (storage→md через turndown).
2. Если есть Figma URL — `nodes` API → `images` API → скачивание PNG → ресайз `sharp` до `FIGMA_MAX_WIDTH` → base64.
3. Сборка multi-modal промпта (`apps/api/src/llm/prompts/v1/generate.ts`) — конверт `{ "test_cases": [...] }`.
4. `LLMClient.generateStructured` через `AiTunnelClient`: `json_object` (aitunnel не пропускает `json_schema`), `jsonrepair` fallback, OpenAI `APIError` → подробный текст ошибки.
5. Персист кейсов в Postgres, emit `done` в SSE-канал.

### Frontend
- Layout прототипа портирован 1:1 (`apps/web/src/styles.css`).
- **Sidebar**: поля Jira/Confluence/Figma с очисткой и блокировкой при busy/edit.
- **Tabs в шапке правой панели**: «Тест-кейсы (N) | История».
- **Результаты**: `TestCaseCard` (просмотр) и `MarkdownCard` (edit-mode с autosize textarea).
- **Per-card actions**:
  - view-mode — иконка-копия (Clipboard API + `execCommand` fallback) → toast «Тест-кейс скопирован».
  - edit-mode — иконка-крестик → `DELETE /api/test-cases/:id` → toast «Тест-кейс удалён».
- **Save**: при выходе из edit-mode массовый `PUT` только для реально изменённых (JSON diff) → toast «Сохранено изменений: N».
- **HistoryView**: список карточек с jiraKey/status/caseCount/relative time, клик → подгружает в текущий view, корзина → `DELETE /api/jobs/:id`.
- **Toast-стек** в нижнем правом, TTL 3.5с, success/error.
- **`?mock=1`** в URL — UI без обращения к LLM (4 фикс-кейса).
- Zustand-стор: `sources / status / cases / editMode / view / history / toasts`.
- API-клиент: `Content-Type` шлётся только при наличии body (DELETE не падает на Fastify).

## Что протестировано на реальных данных (YP-4675)

- ✅ Jira: загрузка ADF-описания.
- ✅ Figma: рендер фрейма `Чаты / 938:142101` → vision (терминология в кейсах совпадает с макетом — «модальное окно добавления сотрудников» vs «модалка» из Jira).
- ✅ LLM `gpt-4o-mini` через aitunnel: 6–7 контекстных кейсов с приоритетами.
- ✅ SSE: статусы `fetching_sources → rendering_figma → calling_llm → persisting → done`.
- ✅ UI: история, открытие записи, edit-mode с удалением, save toast «Сохранено изменений: N», копирование.

## Известные ограничения / технический долг

- Allure-клиент: shape ответов `/cf`, `/cfv`, `/testcase` отличается между версиями Allure TestOps — при первом подключении возможна подстройка маппинга (клиент бросает ошибку с raw-фрагментом для отладки). CF-list кеш in-memory 5 мин; auth-probe (Api-Token → Bearer) один раз на инстанс.
- `findCfValueByName` ищет в первой странице (size=50) — для CF с тысячами значений возможны промахи.
- UI не различает реальный экспорт от mock (оба отдают `ok:true`).
- Confluence не прогонялся на реальной странице (только smoke).
- Нет unit-тестов (vitest установлен, тесты не написаны: `markdown` round-trip, `parseJiraKey`, `adfToText`, `parseFigmaUrl`, `AiTunnelClient`).
- ESLint/Biome не настроены, `lint`-скрипты пустые.
- Job registry — in-memory; при рестарте API SSE-стримы по старым job'ам недоступны (UI fallback на `GET /api/jobs/:id`).
- Aitunnel принципиально не пропускает `response_format: json_schema` (отмечено в `apps/api/src/llm/models.ts`).

## Запуск локально

```bash
cp .env.example .env  # затем заполнить токены
docker compose up -d postgres
cp .env apps/api/.env  # prisma CLI читает env из своего CWD
pnpm install
pnpm --filter @tk/api exec prisma migrate dev
pnpm dev           # параллельно поднимает api (:3000) и web (:5173)
# http://localhost:5173/        — реальный режим (нужны токены)
# http://localhost:5173/?mock=1 — UI без LLM/Jira/Figma
```

## Следующие шаги

1. Smoke реального Allure-экспорта на боевом проекте: проверить shape `/cf`, `/cfv`, `/testcase`, подкрутить маппинг при необходимости.
2. Unit-тесты на: `lib/markdown` round-trip, `parseJiraKey`, `adfToText`, `parseFigmaUrl`, `AiTunnelClient.generateStructured`, `AllureClient` (с замоканным fetch).
3. Confluence smoke на реальной странице.
4. Кеш Figma PNG в Postgres (сейчас перерендер при каждом запросе).
5. Версионирование промптов (`prompts/v2/...`) под другие модели.
6. Перенос job registry на BullMQ + Redis (когда появится multi-user / нужно переживать рестарт).
