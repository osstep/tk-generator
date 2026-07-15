# tk-generator

AI-генератор тест-кейсов: на вход — ссылка на задачу Jira (обязательно), страница Confluence, макет Figma и/или **merge request GitLab** (опционально); на выход — массив тест-кейсов, который можно прямо в браузере отредактировать и выгрузить в Allure TestOps (реальный экспорт при настроенном `ALLURE_*`, иначе mock).

Пайплайн **двухфазный**: сначала из ТЗ извлекается структурированная `RequirementsSpec`, пользователь её ревьюит/правит в форме, затем по подтверждению запускается генерация кейсов. Это даёт ранний контроль качества — если планер чего-то не понял, дешевле поправить спеку, чем выкидывать 18 готовых кейсов.

## Стек

- **Frontend** — Vite + React 18 + TypeScript + Zustand
- **Backend** — Node + Fastify + TypeScript
- **БД** — PostgreSQL 16 (Prisma)
- **LLM** — `openai` SDK с кастомным `baseURL: https://api.aitunnel.ru/v1/`. Захардкоженная гибридная пара моделей: **`gpt-5.4-mini`** для Plan-стадии (анализ макетов Figma — лучше извлекает ui_states / EditingWithValidationError / DatePickerOpen) и **`gpt-5.4-nano`** для всех downstream-стадий (генераторы, dedup, critique — после структурированной спеки задачи механические, nano стоит в ~4× дешевле при том же покрытии). Подробнее в [PLAN_MODEL/WORK_MODEL](apps/api/src/services/generation.service.ts).
- **Figma** — Images API → скачивание PNG → ресайз `sharp` → base64 → vision-модель
- **Confluence** — storage → markdown через `turndown`
- **GitLab MR** — дифф merge request (`/diffs?unidiff=true`) → детерминированная «карта изменений» **без LLM** (`parse-diff` + `web-tree-sitter`: только продуктовые файлы + дерево изменённых символов) → LLM-стадия digest → факты реализации вливаются в `RequirementsSpec` (см. [MR как источник](#mr-как-источник-gitlab))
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
        generate.ts                   POST /api/generate   (Phase 1 trigger)
        jobs.ts                       список/получение/удаление job, SSE, plan-spec, generate-cases
        testCases.ts                  PUT/DELETE /api/test-cases/:externalId
        export.ts                     POST /api/export/allure (real + mock)
        allure.ts                     GET /api/allure/cf-values (autocomplete для custom fields)
      services/
        jira.service.ts               REST + ADF→text
        confluence.service.ts         storage→markdown
        figma.service.ts              nodes/images → PNG → ресайз → base64
        gitlab.service.ts             MR /diffs (paginated) + files/raw @ head SHA
        changeMap.service.ts          детерминированно: фильтр продукт-файлов + parse-diff + tree-sitter → ChangeMap
        pipeline.ts                   runPlanOnly (Phase 1) / runGenerateCases (Phase 2)
        generation.service.ts         runPlanStage + runDownstreamStages + PLAN_MODEL/WORK_MODEL
        jobRegistry.ts                in-memory SSE channels + ensureJobChannel
        mockCases.ts                  4 фиксированных кейса для mock-режима
      llm/
        LLMClient.ts                  generateStructured со стратегиями JSON
        AiTunnelClient.ts             обёртка над OpenAI SDK
        models.ts                     capability map (vision / json / reasoning)
        zodToJsonSchema.ts            zod → JSON Schema для structured outputs
        prompts/
          v3/                         Plan stage (общая для обеих фаз)
            plan.ts                   Jira+Figma+Confluence → RequirementsSpec (+ self-check)
            types.ts                  zod-схемы RequirementsSpec/JiraInput/FigmaImage
            critique-find.ts          поиск проблем (smoke-чек, mirror-boundary, ...)
            critique.ts               применение fix-ов
          v4/                         Phase 2 — fan-out + dedup
            router.ts                 routeSpec: TS-функция, режет спеку на 5 слайсов
            shared.ts                 общий контракт вывода для генераторов
            gen-access.ts             entry_points + role-prohibitions
            gen-boundary.ts           rules с test_category=boundary (тройка ±1 в шагах)
            gen-business.ts           ui_states + state_transitions + business rules
            gen-negative.ts           инфраструктурные негативы (network/session/RBAC/...)
            gen-validation.ts         format + required (по одному кейсу на правило)
            merge.ts                  renumber TК-<KEY>-NN сквозно
            dedup.ts                  cross-generator dedup + few-shot из реального YP-4805
            code-digest.ts            ChangeMap → ImplementationDigest (факты реализации из MR)
      allure/client.ts                реальный клиент Allure TestOps (custom fields, scenario steps)
      plugins/prisma.ts
    prisma/schema.prisma              Job(planSpec, tokenUsage, mrUrl, mrDigest) / TestCase(position) / Source
    Dockerfile                        multi-stage build для prod
  web/                React-приложение
    src/
      App.tsx, main.tsx
      styles.css                      стили прототипа + spec-form
      components/
        Topbar.tsx Sidebar.tsx        Sidebar.button = «Извлечь спеку из ТЗ» (Phase 1)
        Results.tsx TestCaseCard.tsx MarkdownCard.tsx
        PlanSpecViewer.tsx            spec viewer + CTA для Phase 2 + переключатель Форма/JSON
        PlanSpecForm.tsx              структурированный редактор всех полей RequirementsSpec
        HistoryView.tsx               история job-ов
        Tabs.tsx                      переключение «Cases / History»
        ExportModal.tsx Combobox.tsx  выбор custom fields для Allure
        TextField.tsx Toasts.tsx
      store/useAppStore.ts            Zustand: sources / status / cases / planSpec / generate / generateCases
      lib/api.ts                      fetch + EventSource обёртки
      lib/markdown.ts                 cardToMarkdown ↔ parseMarkdown
      lib/jira.ts                     extractJiraId
      lib/clipboard.ts                copy helpers
      icons.tsx
    Dockerfile                        nginx static build для prod
packages/
  shared/                             zod-схемы: JobStatus / TestCase / GenerateRequest / AllureExport*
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

Чтобы прогнать UI без обращения к Jira/Confluence/Figma/GitLab/LLM, открой [http://localhost:5173/?mock=1](http://localhost:5173/?mock=1) — пайплайн вернёт фиксированные 4 тест-кейса из [apps/api/src/services/mockCases.ts](apps/api/src/services/mockCases.ts). В mock-режиме обе фазы шорткатятся в одно действие (без paused-state на спеке). API-эндпоинт тот же режим имеет через `POST /api/generate?mock=1`. Allure-экспорт работает в mock-режиме автоматически, если не заданы `ALLURE_BASE_URL` + `ALLURE_TOKEN` + `ALLURE_PROJECT_ID`.

## Pipeline генерации

Пайплайн двухфазный. Phase 1 извлекает спеку и останавливается; пользователь её ревьюит и при необходимости правит в форме; Phase 2 по подтверждению запускает генераторы и оборачивает результат через dedup + critique.

### Phase 1 — Plan only

1. `POST /api/generate` — валидация zod-схемой, создание `Job` в Postgres, возврат `{ jobId }` сразу (202).
2. В фоне (`runPlanOnly` → [pipeline.ts](apps/api/src/services/pipeline.ts)):
   - параллельный fetch Jira (REST + ADF→text) и Confluence (storage→markdown через `turndown`);
   - Figma: парсинг URL → `GET /v1/files/:key/nodes` или top-level frames → `GET /v1/images/:key` → скачивание PNG → ресайз до `FIGMA_MAX_WIDTH` → base64;
   - **MR (если задан `mrUrl`)** — статус `analyzing_code`: `fetchMr` тянет дифф + метаданные, `buildChangeMap` детерминированно (без LLM) фильтрует продуктовые файлы и строит дерево изменённых символов (tree-sitter по полному тексту файла на head SHA), затем `runCodeDigestStage` (`gpt-5.4-nano`) сводит карту в `ImplementationDigest`. Сбой любого шага — non-fatal (лог «MR пропущен: …», пайплайн продолжает на остальных источниках). Подробнее — [MR как источник](#mr-как-источник-gitlab);
   - **Plan-стадия** ([v3/plan.ts](apps/api/src/llm/prompts/v3/plan.ts)) — `Jira + Confluence + Figma + Код(MR) → RequirementsSpec`. Модель — `gpt-5.4-mini` (reasoning). Код-факты из digest вплетаются в `rules` / `ui_elements` / `negative_scenarios` / `risk_areas`, расхождения «код ↔ требования» уходят в `open_questions`. Спека включает (см. [types.ts](apps/api/src/llm/prompts/v3/types.ts)):
     - `feature_summary`, `in_scope` / `out_of_scope`, `actors`, `entry_points`, `ui_elements`, `prohibitions`, `open_questions`;
     - `rules[]` с обязательным `test_category` ∈ `{boundary, format, required, business}` — диспетчер для специализированных генераторов;
     - **`ui_states[]`** — явное перечисление distinct UI-состояний с `available_actions`, `visible_elements`, `entered_by`, `is_terminal`. Plan извлекает их из макетов Figma (несколько состояний одного экрана = несколько записей) и из AC. Эталонный few-shot в промпте — фича со scheduled-датой: `Editing → Scheduled (cancellable) → Sent (terminal, по наступлении даты)`.
     - **`state_transitions[]`** с `from_state` / `to_state` / `time_based`. `time_based: true` помечает переход без действия пользователя (по таймеру / системному событию) — генератор обязан добавить шаг симуляции.
     - **`negative_scenarios[]`** — инфраструктурные сбои (сеть / сессия / конкурентность / external-api) с пометкой `source: "ac" | "inferred"`.
     - **`risk_areas[]`** — теги из закрытого списка (`network`, `session`, `rbac`, `concurrency`, `external-api`, `persistence`, `navigation`), направляют фокус негативного генератора.
   - **Self-check + sanity-retry**: в конце Plan-промпта явный чек-лист (rules ≥ 1, ui_states ≥ 1, negative_scenarios ≥ 1 для нестатичных фич, и т.п.). Если первый ответ пустой по критичным разделам (gpt-5.4-mini имеет вариабельность ~10–20%) — программный retry с remediation-сообщением, перечисляющим пропуски. Принимается только если хотя бы один раздел улучшился.
   - Сохранение спеки в `Job.planSpec`, перевод статуса в **`plan_ready`**.
3. SSE-стрим `GET /api/jobs/:id/events` отдаёт статус-события; UI слушает через `EventSource`, обновляет логи в реальном времени.
4. В состоянии `plan_ready` [PlanSpecViewer](apps/web/src/components/PlanSpecViewer.tsx) автоматически раскрывает спеку, показывает CTA «Сгенерировать тест-кейсы». Юзер может править через [PlanSpecForm](apps/web/src/components/PlanSpecForm.tsx) (структурированный редактор: card-based для объектных массивов, pill-grid для risk_areas, чекбоксы для terminal/time_based, dropdown для test_category/source) или через JSON-режим (advanced fallback). Сохранение — `PUT /api/jobs/:id/plan-spec`.

### Phase 2 — Generate cases

5. `POST /api/jobs/:id/generate-cases` — запускает `runGenerateCases` на ТОМ ЖЕ job. Создаёт новый job не нужно, кейсы перезаписываются. Идемпотентно: повторный клик после `done` перезапустит Phase 2 с актуальной (возможно отредактированной) спекой.
6. `runDownstreamStages` ([generation.service.ts](apps/api/src/services/generation.service.ts)):
   - **Router** ([v4/router.ts](apps/api/src/llm/prompts/v4/router.ts)) — TS-функция (без LLM), режет спеку на 5 слайсов: `access`, `boundary`, `business`, `negative`, `validation`. Распределение по `rules[].test_category` детерминированно, без расходов.
   - **5 специализированных генераторов параллельно** через `Promise.allSettled`:
     - [gen-access.ts](apps/api/src/llm/prompts/v4/gen-access.ts) — entry_points + role-prohibitions, ≤ 5 кейсов;
     - [gen-boundary.ts](apps/api/src/llm/prompts/v4/gen-boundary.ts) — rules с `test_category=boundary`, ровно 1 кейс на правило с тройкой шагов −1 / ровно / +1 и шагами возврата состояния;
     - [gen-business.ts](apps/api/src/llm/prompts/v4/gen-business.ts) — кейс на каждое `ui_state` (особенно `is_terminal` и time-based), state_transitions, business rules, prohibitions; для time-based переходов обязателен шаг симуляции даты;
     - [gen-negative.ts](apps/api/src/llm/prompts/v4/gen-negative.ts) — `negative_scenarios` (offline / истечение сессии / 5xx / конкурентное редактирование);
     - [gen-validation.ts](apps/api/src/llm/prompts/v4/gen-validation.ts) — format + required, по одному кейсу на правило без сериализации по классам ввода.
   - **Merge** ([v4/merge.ts](apps/api/src/llm/prompts/v4/merge.ts)) — программный (без LLM): сшивает выходы с пересквозной нумерацией `ТК-<JIRA_KEY>-NN`, сортирует по приоритету.
   - **Dedup** ([v4/dedup.ts](apps/api/src/llm/prompts/v4/dedup.ts)) — один LLM-вызов с полной спекой + merged-списком, возвращает `{ drops, merges }`; применяется детерминированно в TS (`applyDedup`) без повторной генерации. Промпт содержит few-shot с реальной триадой дубликатов из YP-4805 (state_transition + prohibition + business rule на одну инварианту «после сабмита нельзя редактировать»).
   - **Critique** — двухпроходный: [critique-find.ts](apps/api/src/llm/prompts/v3/critique-find.ts) находит проблемы (out-of-scope, mirror-boundary, redundant-state-prohibition, vague-expected, ...), [critique.ts](apps/api/src/llm/prompts/v3/critique.ts) применяет fix-ы. Если Critique падает — fallback на dedup-результат.
   - `LLMClient.generateStructured` со стратегиями `response_format: json_schema` → `json_object` → `jsonrepair` fallback.
   - `tokenUsage` копится через обе фазы — `Job.tokenUsage` показывает `{ plan, generate.{access, boundary, business, negative, validation, total}, dedup, critique, total }`.
   - Persist `TestCase[]` в Postgres, emit `done` в SSE.

### Эмпирика на YP-4805 (gpt-5.4-mini для Plan + gpt-5.4-nano для downstream)

| Фаза | Время | Что сделано | Tokens |
|---|---:|---|---:|
| Phase 1 | ~40 с | Plan: 8 rules, 5 ui_states (1 terminal), 7 state_transitions, 4 negative, 4 risk_areas | ~12k |
| Phase 2 | ~50 с | 5 генераторов + dedup + critique → 17 кейсов | ~46k |
| **Итого** | **~90 с** | | **~58k tokens (~8 ₽)** |

Для сравнения, монолитный single-call Generate на gpt-5.4-nano без новой архитектуры выдавал 11 кейсов за 108 с, при этом полностью пропускал negative_scenarios и не различал time-based переходы.

## MR как источник (GitLab)

Четвёртый **опциональный** источник. Идея: детали реализации (реальные поля, валидации, обработка ошибок, новые состояния/флаги, изменения API) часто не отражены в Jira/Figma — они видны только в коде. MR-дифф даёт их «из первых рук».

Ключевое решение — **не полагаться на LLM для механической части**. Дифф превращается в структуру двумя ступенями:

1. **Stage 0 — детерминированно, без LLM** ([changeMap.service.ts](apps/api/src/services/changeMap.service.ts)):
   - `GET /diffs?unidiff=true` (актуальный эндпоинт, не устаревший `/changes`; пагинация по `x-next-page`, `per_page=20` — некоторые инсталляции GitLab 500-ят на больших страницах);
   - **фильтр продукт/системное**: флаг `generated_file` от GitLab + деналист (`*.lock`, `dist/`, `*.min.js`, снапшоты, миграции, бинарники, ассеты) через `ignore`;
   - `parse-diff` → диапазоны изменённых строк;
   - **`web-tree-sitter`** (WASM, без нативной сборки; грамматики TS/JS из `@vscode/tree-sitter-wasm`) строит AST по полному тексту файла на head SHA и мапит изменённые строки на **дерево изменённых символов** (функции/классы/интерфейсы/поля/экспорты). Нет грамматики для языка → graceful fallback на уровень файл+хунк.
2. **Stage 1 — LLM осмысляет готовую структуру** ([code-digest.ts](apps/api/src/llm/prompts/v4/code-digest.ts)): `ChangeMap → ImplementationDigest` (`changed_areas`, `new_or_changed_fields`, `validation_rules`, `error_handling`, `state_or_flow_changes`, `api_changes`, `risk_flags`, `divergences_from_requirements`). Агент валидирует и переводит код в тест-факты, а не парсит сырой шумный дифф — меньше токенов, меньше галлюцинаций.

Digest вливается в Plan-промпт как «Источник 4 — Код»; downstream-генераторы не меняются — они автоматически учитывают обогащённую спеку. Пользователь ревьюит одну спеку, как и раньше (отдельного UI для кода нет). Сырой снапшот `{ changeMap, digest }` сохраняется в `Job.mrDigest` для отладки (в API не отдаётся).

**Anti-hallucination:** digest-промпт запрещает выдумывать то, чего нет в карте; неизвестное (тексты ошибок, точные HTTP-пути, значения enum) уходит в `open_questions`, а не додумывается.

### Эмпирика (A/B на одной задаче: с MR vs Jira-only)

| Задача | Jira AC | Без MR | С MR | Что дал MR |
|---|---|---:|---:|---|
| MO-4068 | подробный | 4 | 9 | подтвердил правила + слой устойчивости (риски из кода) + расхождение в `open_questions` |
| KR-3010 | **пустой** | 5 (по догадке из заголовка) | **13** (по реальному коду) | раскрыл саму фичу: drawer экспорта, выбор reportType/period, модалка отмены, гонка `isLatestExport(generation)`, 3 инфра-негатива |

Вывод: ценность тем выше, чем беднее ТЗ. На тонком описании MR превращает «догадки по заголовку» в кейсы по фактической реализации (включая concurrency-guard и обработку ошибок, которых в Jira нет); на богатом ТЗ — работает как корроборация и добавляет нефункциональный слой.

### Требования к доступу

- `GITLAB_BASE_URL` + `GITLAB_TOKEN` (Personal Access Token, scope **`read_api`**);
- у пользователя токена должен быть доступ к merge requests проекта (роль **Reporter** и выше — Guest не видит MR/код в приватных проектах);
- без `GITLAB_*` MR-поле просто игнорируется, пайплайн работает на Jira/Confluence/Figma.

## Endpoints

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/generate?mock=1` | **Phase 1**: запуск extraction (fetch + Plan), возвращает `jobId`, останавливается в `plan_ready` |
| `POST` | `/api/jobs/:id/generate-cases` | **Phase 2**: запуск генераторов + dedup + critique на сохранённой спеке (тот же job) |
| `PUT` | `/api/jobs/:id/plan-spec` | Сохранить отредактированный `RequirementsSpec` |
| `GET` | `/api/jobs` | Последние 100 job-ов (для HistoryView) |
| `GET` | `/api/jobs/:id` | Текущее состояние job + тест-кейсы + `planSpec` + `tokenUsage` |
| `GET` | `/api/jobs/:id/events` | SSE-стрим прогресса (с replay буферизованных событий) |
| `DELETE` | `/api/jobs/:id` | Удалить job (каскадом TestCase / Source) |
| `PUT` | `/api/test-cases/:externalId` | Сохранить отредактированный тест-кейс |
| `DELETE` | `/api/test-cases/:externalId` | Удалить тест-кейс |
| `POST` | `/api/export/allure` | Экспорт в Allure TestOps (real / mock при отсутствии конфига) |
| `GET` | `/api/allure/cf-values?field=component\|page\|feature&q=...` | Автокомплит значений custom fields |
| `GET` | `/api/health` | `{ ok: true }` |

### JobStatus

```
pending → fetching_sources → rendering_figma → analyzing_code → calling_llm
       → plan_ready                 ← Phase 1 closes here, waits for user
       → generating_cases → persisting → done
       → failed                     ← в любой точке при ошибке
```

`analyzing_code` — только если задан `mrUrl`: анализ диффа MR (change-map + digest) перед Plan-стадией.

`plan_ready` — особое состояние «pipeline активен, но ждёт действия пользователя»: Sidebar блокирует поля источников (новый job сейчас не запустить), Results прячет лоадер и empty-banner, PlanSpecViewer — фокус всей сцены.

## Переменные окружения

Полный список — в [.env.example](.env.example). Ключевые:

- `AITUNNEL_KEY`, `AITUNNEL_BASE_URL`, `LLM_MAX_TOKENS` (по умолчанию 16000 — обе модели reasoning, нужно бюджет на скрытый CoT). `LLM_MODEL` оставлен как optional для совместимости, но **больше не читается** — пайплайн использует hardcoded `PLAN_MODEL=gpt-5.4-mini` + `WORK_MODEL=gpt-5.4-nano` (см. [generation.service.ts](apps/api/src/services/generation.service.ts)).
- `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_TOKEN`
- `CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_TOKEN`
- `FIGMA_TOKEN`, `FIGMA_MAX_WIDTH` (максимальная ширина PNG, отдаваемого vision-модели)
- **GitLab MR** (опционально — без них MR-поле игнорируется):
  - `GITLAB_BASE_URL`, `GITLAB_TOKEN` (PAT, scope `read_api`; нужен доступ к MR проекта, роль ≥ Reporter)
  - `GITLAB_MAX_DIFF_CHARS` (по умолчанию 60000 — лимит суммарного диффа, уносимого в change-map / digest)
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

- Прогон v4-пайплайна на разнотипных тикетах (не только формы) — настройка промптов под другие классы фич (CRUD, отчётные экраны, дашборды).
- Версионирование промптов (`v5/...`) и A/B при появлении новых моделей в aitunnel.
- Per-state diff в спеке — показать пользователю, что изменилось при retry / редактировании.
- При появлении multi-user / необходимости переживать рестарт — перенос job registry на BullMQ + Redis (сейчас in-memory `jobRegistry.ts` + 5-min TTL после `done`).
- Дашборд стоимости генерации поверх `Job.tokenUsage` — суммарные ₽ за период, distribution по стадиям, alerting на аномалии.
