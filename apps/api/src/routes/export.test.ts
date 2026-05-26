import { describe, it, expect } from "vitest";
import { buildScenarioSteps } from "./export.js";

const BOUNDARY_TITLE = "Проверка границ длины текста письма (≤ 10 000 символов)";

describe("buildScenarioSteps", () => {
  it("groups boundary steps by reset separators into Граница 1/2/3", () => {
    const steps = [
      { action: "Ввести 9999 символов", expected: null },
      { action: "Нажать «Отправить»", expected: "Сохранено" },
      { action: "Восстановить редактируемое состояние формы", expected: "Форма редактируется" },
      { action: "Ввести 10000 символов", expected: null },
      { action: "Нажать «Отправить»", expected: "Сохранено" },
      { action: "Восстановить редактируемое состояние формы", expected: "Форма редактируется" },
      { action: "Ввести 10001 символов", expected: null },
      { action: "Нажать «Отправить»", expected: "Ошибка превышения" },
    ];
    const result = buildScenarioSteps(BOUNDARY_TITLE, steps);
    expect(result).toHaveLength(3);
    expect(result.map((g) => g.name)).toEqual(["Граница 1", "Граница 2", "Граница 3"]);
    expect(result[0]!.steps).toHaveLength(3);
    expect(result[2]!.steps).toHaveLength(2);
  });

  it("returns flat steps for non-boundary titles", () => {
    const steps = [
      { action: "Открыть страницу", expected: "Открыто" },
      { action: "Нажать кнопку", expected: "Кнопка нажата" },
    ];
    const result = buildScenarioSteps("Отмена отправки письма", steps);
    expect(result).toEqual([
      { name: "Открыть страницу", expectedResult: "Открыто" },
      { name: "Нажать кнопку", expectedResult: "Кнопка нажата" },
    ]);
  });

  it("falls back to flat when boundary title has no reset separators", () => {
    const steps = [
      { action: "Один шаг", expected: "Один результат" },
    ];
    const result = buildScenarioSteps(BOUNDARY_TITLE, steps);
    expect(result).toHaveLength(1);
    expect(result[0]!.steps).toBeUndefined();
  });

  it("omits undefined expectedResult instead of keeping a null value", () => {
    const steps = [{ action: "Open", expected: null }];
    const result = buildScenarioSteps("Smoke entry", steps);
    expect(result[0]).toEqual({ name: "Open" });
    expect("expectedResult" in (result[0] as object)).toBe(false);
  });
});
