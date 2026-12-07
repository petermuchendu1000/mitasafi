import type { RentMonth, RentRow } from "./rent-overview";
import { rentBillAmounts } from "@/lib/landlord/rent-billing";

const amountFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function rentAmount(amount: number, currency: string | null) {
  return [currency, amountFormat.format(amount)].filter(Boolean).join(" ");
}

export function rentDate(date: string) {
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

const cents = (amount: number) => Math.round(amount * 100);

export function rentTotals(rows: RentRow[]) {
  const totals = {
    expected: 0,
    paid: 0,
    remaining: 0,
    overdue: 0,
    overpayment: 0,
    creditApplied: 0,
    availableCredit: 0,
    heldCredit: 0,
  };
  for (const row of rows) {
    const due = cents(row.due);
    const amounts = rentBillAmounts(row.due, row.paid, row.creditApplied);
    const balance = cents(row.balance);
    totals.expected += due;
    totals.paid += cents(amounts.paidTowardRent);
    totals.remaining += balance;
    if (row.status === "late") totals.overdue += balance;
    if (!row.billId) totals.overpayment += cents(amounts.overpayment);
    totals.creditApplied += cents(amounts.creditApplied);
    totals.availableCredit += cents(row.availableCredit ?? 0);
    totals.heldCredit += cents(row.heldCredit ?? 0);
  }
  return {
    expected: totals.expected / 100,
    paid: totals.paid / 100,
    remaining: totals.remaining / 100,
    overdue: totals.overdue / 100,
    overpayment: totals.overpayment / 100,
    creditApplied: totals.creditApplied / 100,
    availableCredit: totals.availableCredit / 100,
    heldCredit: totals.heldCredit / 100,
  };
}

export function rentHistory(rows: RentMonth[]) {
  const groups = new Map<
    string,
    { key: string; label: string; expected: number; paid: number }
  >();
  for (const row of rows) {
    const month = groups.get(row.key);
    if (month) {
      month.expected += cents(row.expected);
      month.paid += cents(row.collected);
    } else {
      groups.set(row.key, {
        key: row.key,
        label: row.label,
        expected: cents(row.expected),
        paid: cents(row.collected),
      });
    }
  }
  return [...groups.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((row) => ({
      ...row,
      expected: row.expected / 100,
      paid: row.paid / 100,
    }));
}

export function leaseTiming(row: RentRow, today: string) {
  if (row.status === "paid") return "";
  if (row.daysLate > 0)
    return `${row.daysLate} ${row.daysLate === 1 ? "day" : "days"} late`;
  if (row.dueDate === today) return "Due today";
  if (row.dueDate < today && row.graceEndsOn >= today)
    return `Grace period ends ${rentDate(row.graceEndsOn)}`;
  return `Due ${rentDate(row.dueDate)}`;
}

export function phoneLink(value: string | null) {
  const phone = value?.trim().replace(/[\s()–-]/g, "");
  return phone && /^\+?\d{7,15}$/.test(phone) ? `tel:${phone}` : undefined;
}
