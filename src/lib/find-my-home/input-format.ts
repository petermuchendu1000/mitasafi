const budgetFormatter = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 0,
});

export function formatBudgetInput(value: number | null): string {
  return value === null ? "" : budgetFormatter.format(value);
}

/** Accept typed or pasted currency formatting, but store only a bounded integer. */
export function parseBudgetInput(value: string, maximum: number): number | null {
  const digits = value
    .replace(/\D/g, "")
    .replace(/^0+(?=\d)/, "")
    .slice(0, String(maximum).length);
  if (!digits) return null;
  return Math.min(Number(digits), maximum);
}
