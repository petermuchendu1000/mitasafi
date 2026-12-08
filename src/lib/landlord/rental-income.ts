import { z } from "zod";
import { formatCivil, nairobiToday, type CivilDate } from "./rent-status";

export const rentalIncomePath = "/dashboard/landlord/reports/rental-income";
export const rentalIncomeExportPath = `${rentalIncomePath}/export`;
export const rentalIncomePageSize = 25;
export const rentalIncomeMaxPageSize = 100;
export const rentalIncomeExportLimit = 20_000;
export const earliestRentalIncomeMonth = "2000-01";
const lastRentalIncomeMonth = "2099-12";

const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const civilDay = z.string().date();
const id = z.string().uuid();
const count = z.number().int().nonnegative().safe();
const money = z.number().finite().nonnegative();

export function currentRentalIncomeMonth(today: CivilDate = nairobiToday()) {
  return formatCivil(today).slice(0, 7);
}

export function rentalIncomeMonth(
  value: unknown,
  currentMonth = currentRentalIncomeMonth(),
) {
  const parsed = yearMonth.safeParse(value);
  return parsed.success &&
    parsed.data >= earliestRentalIncomeMonth &&
    parsed.data <= lastRentalIncomeMonth &&
    parsed.data <= currentMonth
    ? parsed.data
    : null;
}

export const rentalIncomePropertyKey = z
  .string()
  .regex(/^(building|unit):[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  .refine((value) => id.safeParse(value.split(":")[1]).success)
  .transform((value) => value.toLowerCase());

const property = z.object({
  key: rentalIncomePropertyKey,
  label: z.string().max(200),
  received: money,
  count,
  flagged: count,
});

export const rentalIncomeEntry = z.object({
  id,
  received_on: civilDay,
  period: yearMonth.nullable(),
  property_label: z.string().max(200),
  unit_label: z.string().max(200),
  amount: money.positive(),
  source: z.enum(["palpluss", "ledger"]),
  currency_basis: z.enum(["palpluss", "bill", "legacy_unit"]),
  needs_review: z.boolean(),
});

export const rentalIncomeReport = z.object({
  month: civilDay.refine((value) => value.endsWith("-01")),
  scope: rentalIncomePropertyKey.nullable(),
  count,
  totals: z.object({
    received: money,
    palpluss: money,
    ledger: money,
    flagged: count,
    excluded: count,
    unresolved: count,
  }),
  properties: z.array(property).max(rentalIncomeExportLimit),
  rows: z.array(rentalIncomeEntry).max(rentalIncomeExportLimit),
});

export type RentalIncomeReport = z.infer<typeof rentalIncomeReport>;
