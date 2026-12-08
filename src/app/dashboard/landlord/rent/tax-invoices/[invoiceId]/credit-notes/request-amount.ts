export function creditNoteAmountCents(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{1,10}(\.\d{1,2})?$/.test(value.trim())
  ) {
    return null;
  }
  const cents = Math.round(Number(value) * 100);
  return cents > 0 ? cents : null;
}
