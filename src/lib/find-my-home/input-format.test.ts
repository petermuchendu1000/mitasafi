import { formatBudgetInput, parseBudgetInput } from "./input-format";

describe("journey budget inputs", () => {
  it("formats typed currency with thousands separators", () => {
    expect(formatBudgetInput(10_000)).toBe("10,000");
    expect(formatBudgetInput(8_000_000)).toBe("8,000,000");
    expect(formatBudgetInput(null)).toBe("");
  });

  it("accepts formatted input and stores a bounded number", () => {
    expect(parseBudgetInput("10,000", 999_999_999_999)).toBe(10_000);
    expect(parseBudgetInput("00010000", 999_999_999_999)).toBe(10_000);
    expect(parseBudgetInput("not a number", 999_999_999_999)).toBeNull();
    expect(parseBudgetInput("", 999_999_999_999)).toBeNull();
    expect(parseBudgetInput("999999999999999", 999_999_999_999)).toBe(999_999_999_999);
  });
});
