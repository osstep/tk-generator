import { z } from "zod";

/** Coerce any LLM-shaped value (object, array, null, number) into a string. */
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

/**
 * Structured representation of the feature being tested, extracted from
 * Jira + Figma in stage 1 (Plan) and consumed as the only source of truth
 * by stages 2 (Generate) and 3 (Critique).
 *
 * Most "free-form description" fields tolerate the LLM returning objects
 * or arrays in addition to strings — see FlexibleString / FlexibleStringArray.
 */
export const RequirementsSpecSchema = z.object({
  feature_summary: FlexibleString.default(""),
  in_scope: FlexibleStringArray.default([]),
  out_of_scope: FlexibleStringArray.default([]),
  actors: z
    .array(
      z.object({
        role: FlexibleString.default(""),
        notes: FlexibleString.default(""),
      }),
    )
    .default([]),
  entry_points: z
    .array(
      z.object({
        path: FlexibleString.default(""),
        constraint: FlexibleString.default(""),
      }),
    )
    .default([]),
  ui_elements: z
    .array(
      z.object({
        label: FlexibleString.default(""),
        kind: FlexibleString.default(""),
        constraints: FlexibleString.default(""),
      }),
    )
    .default([]),
  rules: z
    .array(
      z.object({
        id: FlexibleString.default(""),
        rule: FlexibleString.default(""),
        boundaries: FlexibleStringArray.default([]),
        // Test technique that should be applied to this rule. Used by the
        // router to dispatch the rule to a specialised generator.
        //   boundary — числовые / временные / длиннотные ограничения с явной тройкой границ.
        //   format   — валидация формата (email/url/phone/password) без числовых границ.
        //   required — поле обязательно для заполнения.
        //   business — нечисловое правило поведения (запрет редактирования, видимость, и т.п.).
        test_category: z
          .preprocess(
            (v) => (typeof v === "string" ? v.toLowerCase() : v),
            z.enum(["boundary", "format", "required", "business"]),
          )
          .default("business"),
      }),
    )
    .default([]),
  prohibitions: FlexibleStringArray.default([]),
  state_transitions: z
    .array(
      z.object({
        trigger: FlexibleString.default(""),
        result: FlexibleString.default(""),
        /**
         * Ссылки на ui_states[].name. Опциональны, но если заполнены —
         * генератор может явно показать пользователю, какой переход
         * проверяется.
         */
        from_state: FlexibleString.default(""),
        to_state: FlexibleString.default(""),
        /**
         * true, если переход происходит без действия пользователя
         * (по таймеру, по наступлению даты, по событию системы).
         * В этом случае генератор обязан добавить шаг симуляции
         * (перевод времени, мокаp бэкенда, ожидание и т.п.).
         */
        time_based: z.preprocess((v) => v === true || v === "true", z.boolean()).default(false),
      }),
    )
    .default([]),
  /**
   * Явно перечисленные UI-состояния фичи. Plan извлекает их из макетов
   * Figma (каждый distinct экран = одно состояние) и из критериев
   * приёмки. Цель — чтобы business-генератор написал отдельный кейс
   * на каждое состояние, включая КОНЕЧНЫЕ (terminal) и те, в которые
   * попадают по таймеру / событию системы, а не по действию пользователя.
   *
   * Пример для «Письмо в будущее»:
   *   - Editing      — форма редактируется, can_submit
   *   - Scheduled    — письмо запланировано, доступна «Отменить»
   *   - Sent         — терминальное: время отправки прошло, кнопок нет
   */
  ui_states: z
    .array(
      z.object({
        name: FlexibleString.default(""),
        description: FlexibleString.default(""),
        /** Список лейблов кнопок/ссылок, доступных в этом состоянии. */
        available_actions: FlexibleStringArray.default([]),
        /** Видимые в этом состоянии лейблы, заголовки, бейджи, статусы. */
        visible_elements: FlexibleStringArray.default([]),
        /**
         * Как пользователь сюда попадает: «entry» (точка входа),
         * «после действия X» (трансляция через state_transitions),
         * «по наступлении даты отправки» (time-based, без действия).
         */
        entered_by: FlexibleString.default(""),
        /**
         * true, если из этого состояния нельзя выйти действием
         * пользователя (терминальное). Письмо отправлено и время прошло —
         * терминал. Состояние «запланировано» НЕ терминальное (есть
         * «Отменить»).
         */
        is_terminal: z.preprocess((v) => v === true || v === "true", z.boolean()).default(false),
      }),
    )
    .default([]),
  /**
   * Внешние / инфраструктурные сбои, которые могут произойти во время
   * пользовательского сценария: отказ сети при сабмите, истечение сессии,
   * конкурентное редактирование, отказ внешнего API, race-condition и т.п.
   * Не дублируют rules.boundaries — это другой класс негатива.
   *
   * source: "ac" — из критериев приёмки Jira; "inferred" — типовой риск для
   * этого класса фич, добавленный Plan'ом сверх AC. Critique/Dedup может
   * фильтровать "inferred" если они шумят.
   */
  negative_scenarios: z
    .array(
      z.object({
        trigger: FlexibleString.default(""),
        expected: FlexibleString.default(""),
        source: z
          .preprocess(
            (v) => (typeof v === "string" ? v.toLowerCase() : v),
            z.enum(["ac", "inferred"]),
          )
          .default("inferred"),
      }),
    )
    .default([]),
  /**
   * Теги областей риска для этой фичи. Не кейсы сами по себе — направляют
   * фокус негативного генератора. Примеры: "network", "session", "rbac",
   * "concurrency", "external-api", "race-condition".
   */
  risk_areas: FlexibleStringArray.default([]),
  open_questions: FlexibleStringArray.default([]),
});

export type RequirementsSpec = z.infer<typeof RequirementsSpecSchema>;

export interface JiraInput {
  key: string;
  summary: string;
  description: string;
  acceptanceCriteria?: string;
}

export interface FigmaImage {
  name: string;
  dataUrl: string;
}
