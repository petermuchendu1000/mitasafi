import { z } from "zod";
import { formatCivil, nairobiToday, type CivilDate } from "./rent-status";

export const rentSettlementPath = "/dashboard/landlord/reconcile/settlements";
export const settlementPageSize = 25;
export const maxSettlementPage = 40_001;
export const earliestSettlementMonth = "2000-01";
const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const date = z.string().date();
const count = z.number().int().nonnegative().safe();
const money = z.number().finite().nonnegative();

export function currentSettlementMonth(today: CivilDate = nairobiToday()) {
  return formatCivil(today).slice(0, 7);
}

export function rentSettlementMonth(
  value: unknown,
  currentMonth = currentSettlementMonth(),
) {
  const parsed = yearMonth.safeParse(value);
  return parsed.success &&
    parsed.data >= earliestSettlementMonth &&
    parsed.data <= currentMonth
    ? parsed.data
    : null;
}

export const settlementReport = z.object({
  month: date,
  totals: z.object({
    payments: count,
    collected: money,
    bank_matches: count,
    bank_amount: money,
    paybill_matches: count,
    paybill_amount: money,
    needs_attention: count,
  }),
  sources: z.object({ bank: count, paybill: count }),
  feed: z.object({
    bank_matched: count,
    bank_matched_amount: money,
    paybill_matched: count,
    paybill_matched_amount: money,
    unmatched: count,
    exceptions: count.optional(),
  }),
  snapshot: z
    .object({
      closed_at: z.string().datetime({ offset: true }),
      payments: count,
      collected: money,
    })
    .nullable(),
  rows: z.array(
    z.object({
      attempt_id: z.string().uuid(),
      paid_on: date,
      period: yearMonth,
      amount: money,
      receipt: z.string().min(1).max(40),
      currency: z.literal("KES"),
      bank_posted_on: date.nullable(),
      paybill_posted_on: date.nullable(),
      needs_attention: z.boolean(),
    }),
  ),
  exceptions: z.array(
    z.object({
      entry_id: z.string().uuid(),
      posted_on: date,
      amount: money,
      currency: z.literal("KES"),
      source_kind: z.enum(["bank", "paybill"]),
      reason: z.string().max(80),
    }),
  ),
  count,
});

export type SettlementReport = z.infer<typeof settlementReport>;

const reasonLabels: Record<string, string> = {
  missing_receipt: "No payment receipt on the statement",
  unmatched_receipt: "No matching rent payment",
  amount_mismatch: "Amount differs from the payment receipt",
  receipt_out_of_scope: "Receipt could not be verified for this destination",
  date_mismatch: "Posting date is outside the matching window",
  duplicate_claim: "Receipt is already linked to another entry",
  provider_id_conflict: "The statement source sent conflicting details",
  conflicting_entry: "The statement source sent conflicting details",
  awaiting_match: "Waiting for a matching rent payment",
  review_required: "Payment needs a closer look",
};

export function settlementExceptionLabel(reason: string) {
  return Object.hasOwn(reasonLabels, reason)
    ? reasonLabels[reason]
    : "Statement entry needs a closer look";
}
