# Project Snapshot

## Текущее состояние

**Статус:** MVP работает end-to-end. Пайплайн — **двухфазный**: Phase 1 (`runPlanOnly`) тянет источники + Plan-стадия → `RequirementsSpec` персистится в `Job.planSpec`, job встаёт в `plan_ready`; пользователь ревьюит/правит спеку (форм-редактор в web); Phase 2 (`runGenerateCases`) — **v4-фан-аут из 5 специализированных генераторов** (access/boundary/business/negative/validation) → merge → dedup → critique (find+apply). Модели захардкожены: `PLAN_MODEL=gpt-5.4-mini`, `WORK_MODEL=gpt-5.4-nano` (reasoning). Allure TestOps экспорт реальный (проект id=35). Mock-fallback при `?mock=1`.

**НОВОЕ (ветка `feat/mr-source`, не в main):** добавлен 4-й опциональный источник — **GitLab merge request**. Phase 1 при наличии `mrUrl` тянет дифф (`/diffs?unidiff=true`), детерминированно (без LLM) строит `ChangeMap` только по продуктовым файлам с деревом изменённых символов (parse-diff + web-tree-sitter, грамматики `@vscode/tree-sitter-wasm`), затем LLM-стадия `runCodeDigestStage` → `ImplementationDigest`, который вливается в Plan-промпт как «Источник 4 — Код». Код-факты попадают в `rules`/`ui_elements`/`negative_scenarios`/`risk_areas`, расхождения с ТЗ → `open_questions`. Новый статус `analyzing_code`. Всё зелёное (typecheck 3/3, тесты 25/25), проверено: boot + mock-регрессия + рендер поля в UI. НЕ проверено вживую (нужен `GITLAB_*` токен).

**НОВОЕ (та же ветка, коммит `a356c7b`): прямой ввод текста / загрузка изображений как альтернатива ссылкам.** Jira и Confluence теперь можно передавать **текстом** (вставка в textarea) вместо ссылки, а макеты — **загрузкой изображений** (react-dropzone) вместо Figma-ссылки. В UI у каждого поля сегментный переключатель («Ссылка | Текст», «Ссылка | Изображения»). Когда данные приходят напрямую, пайплайн **обходит API-фетч**: `runPlanOnly` ветвится «raw provided?» и заполняет `jira`/`confluenceMarkdown`/`figmaImages` напрямую; downstream (Plan-промпт, vision, генераторы) не тронут — изображения любого происхождения идут через тот же `{name,dataUrl}` → `image_url`. `figma.service` → вынесены `resizeImageToDataUrl` + `framesFromUploadedImages` (sharp-ресайз, cap 8), переиспользуются Figma-фреймами и загрузками. Контракт: `GenerateRequestSchema` (`jiraUrl` optional, `+jiraText/confluenceText/figmaImages`, refine «jiraUrl \| jiraText»); `JobSchema.jiraUrl` nullable, `+jiraText/confluenceText/figmaImages` (восстановление из истории). Prisma: `jiraUrl` nullable, `+jiraText/confluenceText String?`, `figmaImages Json?` (миграция `20260727090122`). `server.bodyLimit ← MAX_UPLOAD_BYTES` (25 МБ) для base64. `jobs`-роут: лейбл «Ручной ввод» при отсутствии `jiraUrl`. Vite proxy target конфигурируется через `API_PROXY_TARGET`. Тесты +7 (32/32), typecheck 3/3. **Проверено вживую:** mock e2e (ручной текст → done), live Plan (jiraText+confluenceText → planSpec извлечён, **без** обращения к Jira/Confluence API), ветка загруженных изображений (POST принят, лог «Figma: N изображений вручную», Figma API не вызывался), восстановление из истории.
**BUGFIX (ветка `fix-infinity-louder`): вечный лоудер на этапе создания спеки — согласовано с уже влитым в `development` фиксом `fix-loop-spec`.** Симптом (прод): при создании спеки лоудер висел бесконечно, хотя спека уже сохранена и видна в истории. В `development` этот баг уже частично закрыт `fix-loop-spec` (d293bb2): корень — Fastify v5 сам завершал ответ (нет `reply.hijack()`), а клиент рвал EventSource на любом `onerror`; лечение — `reply.hijack()` + SSE-heartbeat `: ping` каждые 15с + авто-reconnect на клиенте (SSE держится открытым, закрывается только на `done`/`error`). При слиянии `development` в эту ветку **серверный подход взят из `development`** (`api/routes/jobs.ts` + `web/lib/api.ts`); мой прежний контр-подход «закрывать SSE на `plan_ready`» снят (конфликтовал с авто-reconnect → риск reconnect-петли). **Сохранены как аддитивная подстраховка** (коммит `f315d97`, не конфликтуют): (1) `web/useAppStore` — polling-фоллбэк `GET /api/jobs/:id` каждые 2.5с (UI сходится к реальному статусу даже если полностью-буферизующий прокси глотает и heartbeat) + единый teardown watchers (SSE+poll) на attach/reset/switch, попутно устранён лик EventSource при re-attach; (2) `api/jobRegistry` — `ensureJobChannel` сбрасывает буфер событий, чтобы Phase 2 не реплеила старый `plan_ready`. Проверено (до слияния): реальный Plan → plan_ready (лоудер очищается, спека рендерится), И с застабленным `EventSource` лоудер очищается только через polling. После слияния: typecheck 3/3, api-тесты 32/32. **Не перепроверено вживую после мержа** (нужен повторный live-прогон реконсилированного SSE).
**Последнее обновление:** 2026-07-27T14:05:00Z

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
- `GET /api/jobs/:id` — job + кейсы + `planSpec` (структурированный результат Plan-стадии, JSON; null до завершения Plan).
- `GET /api/jobs/:id/events` — SSE-стрим прогресса (status / log / done / error).
- `DELETE /api/jobs/:id` — каскадно удаляет job + кейсы.
- `PUT /api/test-cases/:externalId` — сохранить отредактированный кейс.
- `DELETE /api/test-cases/:externalId` — удалить кейс.
- `POST /api/export/allure` — реальный экспорт. Три шага на каждый кейс: `POST /testcase` → `POST /testcase/{id}/cfv` (одним массивом для всех CF) → `POST /testcase/{id}/scenario` → `POST /testcase/{id}/migrate` (legacy → v2 tree-format). Если `ALLURE_*` env не заданы — mock-fallback.
- `GET /api/allure/cf-values?field=component|page|feature&q=...` — прокси к Allure CF values. Wide-page fetch (size=200) + локальный фильтр, `q` обрезается до 200 символов. 503 при отсутствии конфигурации.
- `GET /api/health` — `{ok:true}`.

### Pipeline (apps/api/src/services/pipeline.ts)
1. `Promise.allSettled` для Jira (REST + ADF→text) и Confluence (storage→md через turndown).
2. Если есть Figma URL — `nodes` API → `images` API → скачивание PNG → ресайз `sharp` до `FIGMA_MAX_WIDTH` → base64.
3. Делегирует `generateTestCases(...)` из `services/generation.service.ts` (трёхстадийный LLM-цикл, см. ниже).
4. Персист кейсов в Postgres, emit `done` в SSE-канал.

### LLM-генерация: Plan → Generate → Critique (apps/api/src/services/generation.service.ts)
- **Stage 1 — Plan** (vision, t=0.2, ~2500 tok): получает Jira+Figma как multi-modal, извлекает `RequirementsSpec` (zod-схема в `prompts/v3/types.ts`): `feature_summary`, `in_scope`/`out_of_scope`, `actors`, `entry_points`, `ui_elements`, `rules[].boundaries`, `prohibitions`, `state_transitions`, `open_questions`. Спека сохраняется в `Job.planSpec` сразу после стадии (диагностика качества Plan).
- **Stage 2 — Generate** (text only, t=0.4): получает только `RequirementsSpec` (без картинок), генерирует `TestCase[]` строго по содержимому спеки. Запрещено добавлять «зеркальные» границы, не описанные в `spec.rules[*].boundaries`.
- **Stage 3 — Critique** (text only, t=0.2): получает `RequirementsSpec + cases`, возвращает финальный массив: нормализует ID, разбивает неатомарные кейсы, удаляет out-of-scope и зеркальные границы, добивает покрытие. Graceful degradation: при падении использует результат Stage 2 + log «Critique skipped».
- SSE: статус остаётся одним (`calling_llm`); внутри публикуются три log-event: `Plan: rules=…`, `Generate: N кейсов`, `Critique: A → B (+x −y)`.
- `LLMClient.generateStructured` через `AiTunnelClient`: `json_object` (aitunnel не пропускает `json_schema`), `jsonrepair` fallback, OpenAI `APIError` → подробный текст ошибки. `ZodType<T, any, any>` в опциях позволяет схемам с `.default()`.
- Старые промпты `prompts/v1/` и `prompts/v2/` оставлены на диске как fallback / референс.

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

## Что протестировано на реальных данных

### YP-4805 (трёхстадийный pipeline, gpt-4o)
- ✅ Plan извлёк 4 правила (после правки промпта корректно разбивает составные ограничения: «дата в будущем И ≤ 10 лет» → FR-2 и FR-3, каждый со своей тройкой границ).
- ✅ Generate выдаёт ровно по 3 кейса на каждое числовое правило (−1 / ровно / +1), не добавляет зеркальных границ, которых нет в спеке.
- ✅ Critique нормализует ID, не правит то, что уже соответствует спеке.
- ✅ Финальное покрытие: 14 кейсов (доступ, тройки границ для трёх правил, запрет редактирования, happy-path, state_transition «скрытие текста»).
- ✅ Latency ~240–300 с; planSpec появляется в БД после Plan-стадии.

### YP-4675 (регрессия, узкая задача)
- ✅ Jira: загрузка ADF-описания.
- ✅ Figma: рендер фрейма `Чаты / 938:142101` → vision (терминология совпадает с макетом).
- ✅ 4 атомарных кейса, покрытие соответствует меньшему скоупу спеки.

### A/B gpt-4o vs gpt-4.1-mini (YP-4805, идентичная спека)

| Метрика | gpt-4o | gpt-4.1-mini |
|---|---|---|
| Кейсов | 10 | **19** |
| Rules в planSpec | 6 | **10** |
| Tokens total | 59 533 | **36 358** (−39%) |
| Latency | ~240-300 с | **211 с** |
| Email split-by-class | 1 общий кейс | **4 отдельных** (без @, без домена, с пробелами, с кириллицей) |
| Required-field split | нет | **3 отдельных** (Почта / Письмо / Дата) |

YP-4675 регрессия на mini: **15 кейсов за 120 с / 26 420 токенов** против 4 на gpt-4o.

YP-4851 Confluence smoke (mini, Jira + Confluence + Figma): страница успешно подгружена, Plan извлёк 18 rules / 9 state_transitions / 6 open_questions (vs 3/2/0 без Confluence). 20 итоговых кейсов, 35 889 токенов, Critique удалил 1 дубль.

Вывод: **gpt-4.1-mini даёт более полное покрытие, дешевле и быстрее**. Рекомендуется переключить default в UI на mini; для премиум-задач оставить gpt-4o как вариант.

### Прочее
- ✅ SSE: статусы `fetching_sources → rendering_figma → calling_llm → persisting → done` + log-events стадий.
- ✅ UI: история, открытие записи, edit-mode с удалением, save toast «Сохранено изменений: N», копирование.
- ✅ Allure TestOps (horoschool.qatools.cloud, project 35): экспорт кейса с тремя CF (Component/Page/Feature, в т.ч. системные с cfId=-2/-4) и шагами в новом Allure v2-формате (без банера «Обновить сценарий»).

## Известные ограничения / технический долг

- Allure-клиент: CF-list кеш in-memory 5 мин; auth-probe (Api-Token → Bearer) один раз на инстанс; `findCfValueByName` грузит первые 500 значений CF — для CF с тысячами значений возможны промахи.
- Allure API недокументирован публично — рецепт восстановлен curl-пробами против hosted qatools.cloud; на других инсталляциях shape может отличаться (особенно `/cf` array vs Spring Page).
- UI отдельно тостит mock-экспорт от реального; ошибки Allure выводятся в toast + `console.error`.
- Confluence прогон на реальной странице YP-4851 прошёл успешно (см. секцию A/B / реальные данные).
- Нет unit-тестов (vitest установлен, тесты не написаны: `markdown` round-trip, `parseJiraKey`, `adfToText`, `parseFigmaUrl`, `AiTunnelClient`).
- ESLint/Biome не настроены, `lint`-скрипты пустые.
- Job registry — in-memory; при рестарте API SSE-стримы по старым job'ам недоступны (UI fallback на `GET /api/jobs/:id`).
- Aitunnel принципиально не пропускает `response_format: json_schema` (отмечено в `apps/api/src/llm/models.ts`).

## Запуск локально

```bash
cp .env.example .env  # затем заполнить токены (включая ALLURE_*)
docker compose up -d postgres
cp .env apps/api/.env  # только для prisma CLI; api dev сам подхватит корневой .env
pnpm install
pnpm --filter @tk/api exec prisma migrate dev
pnpm dev           # параллельно поднимает api (:3000) и web (:5173)
# http://localhost:5173/        — реальный режим (нужны токены)
# http://localhost:5173/?mock=1 — UI без LLM/Jira/Figma
```

## Следующие шаги

1. **Проверить MR-фичу вживую:** задать `GITLAB_BASE_URL` + `GITLAB_TOKEN` (PAT, scope `read_api`) в `apps/api/.env`, прогнать Jira + реальный MR URL, убедиться что digest вливается в спеку (rules/negative_scenarios/risk_areas из кода, расхождения в open_questions). Затем мёрж `feat/mr-source` (PR, как #1).
2. MR follow-ups (вне текущего скоупа): граф влияния `dependency-cruiser --reaches`; `ts-morph` для точного дифа сигнатур base↔head; несколько MR на задачу; MR как единственный вход без Jira; отдельная редактируемая секция digest в UI.
3. Unit-тесты на: `lib/markdown` round-trip, `parseJiraKey`, `adfToText`, `parseFigmaUrl`, `AiTunnelClient.generateStructured`, `AllureClient`.
4. Кеш Figma PNG в Postgres (сейчас перерендер при каждом запросе).
5. Усиление Plan под узкие задачи: явно тянуть состояния из `ui_elements` как entry-точки тестирования, когда rules мало.
6. Перенос job registry на BullMQ + Redis (когда появится multi-user / нужно переживать рестарт).
