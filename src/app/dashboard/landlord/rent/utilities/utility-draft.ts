import { z } from "zod";
import { addDays, formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import {
  utilityInvoiceCategory,
  utilityPaymentMax,
  utilityPeriod,
} from "@/lib/landlord/utility-invoices";

type Category = z.infer<typeof utilityInvoiceCategory>;
export type UtilityTerms =
  | { amount: number }
  | { previous: number; current: number; rate: number };

const moneyCentsLimit = BigInt(utilityPaymentMax * 100);
const readingsMilliLimit = BigInt(10_000_000_000);

function scaledDecimal(value: unknown, places: 2 | 3) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const format =
    places === 2 ? /^\d{1,8}(\.\d{1,2})?$/ : /^\d{1,8}(\.\d{1,3})?$/;
  if (!format.test(text)) return null;
  const [whole, decimal = ""] = text.split(".");
  return BigInt(whole + decimal.padEnd(places, "0"));
}

export function canMeterUtility(category: Category) {
  return category === "water" || category === "electricity";
}

export function utilityDraft(
  category: Category,
  mode: unknown,
  values: {
    amount?: unknown;
    previous?: unknown;
    current?: unknown;
    rate?: unknown;
  },
): { amount: number; terms: UtilityTerms; usage?: number } | null {
  if (mode === "fixed") {
    const cents = scaledDecimal(values.amount, 2);
    if (cents === null || cents < BigInt(100) || cents > moneyCentsLimit)
      return null;
    const amount = Number(cents) / 100;
    return { amount, terms: { amount } };
  }
  if (mode !== "metered" || !canMeterUtility(category)) return null;
  const before = scaledDecimal(values.previous, 3);
  const after = scaledDecimal(values.current, 3);
  const rate = scaledDecimal(values.rate, 2);
  if (
    before === null ||
    after === null ||
    rate === null ||
    after <= before ||
    after > readingsMilliLimit ||
    rate < BigInt(1) ||
    rate > moneyCentsLimit
  ) {
    return null;
  }
  const usage = after - before;
  // Positive half-up rounding to cents, matching PostgreSQL numeric round().
  const cents = (usage * rate + BigInt(500)) / BigInt(1_000);
  if (cents < BigInt(100) || cents > moneyCentsLimit) return null;
  return {
    amount: Number(cents) / 100,
    usage: Number(usage) / 1_000,
    terms: {
      previous: Number(before) / 1_000,
      current: Number(after) / 1_000,
      rate: Number(rate) / 100,
    },
  };
}

const civilDay = z.string().date();

export function utilityDateLimits() {
  const today = nairobiToday();
  return {
    month: formatCivil(today).slice(0, 7),
    lastDue: formatCivil(addDays(today, 180)),
  };
}

export function utilityDates(
  period: unknown,
  dueOn: unknown,
  limits = utilityDateLimits(),
) {
  const month = utilityPeriod.safeParse(period);
  const date = civilDay.safeParse(dueOn);
  if (
    !month.success ||
    !date.success ||
    month.data > limits.month ||
    date.data < `${month.data}-01` ||
    date.data > limits.lastDue
  )
    return null;
  return { period: month.data, dueOn: date.data };
}
