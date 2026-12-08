import { z } from "zod";

export const landlordRentPaymentPlansPath =
  "/dashboard/landlord/rent/payment-plans";
export const tenantRentPaymentPlansPath = "/dashboard/rent/payment-plans";
export const rentPlanStatusLabels = {
  proposed: "Awaiting tenant",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
  stale: "No longer available",
  complete: "Complete",
} as const;

export const rentPlanId = z.string().uuid();
const id = rentPlanId;
const day = z.string().date();
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const money = z.number().finite().nonnegative();
const installment = z.object({
  due_on: day,
  amount: money.positive(),
  remaining: money,
});

const bill = z.object({
  id,
  period,
  unit_label: z.string().max(200).nullish(),
  balance: money,
});

export const rentPaymentPlans = z.object({
  today: day,
  plans: z
    .array(
      z.object({
        id,
        bill_id: id,
        lease_id: id,
        period,
        unit_label: bill.shape.unit_label,
        status: z.enum([
          "proposed",
          "accepted",
          "declined",
          "withdrawn",
          "stale",
          "complete",
        ]),
        created_at: z.string().datetime({ offset: true }),
        balance: money,
        currency: z.literal("KES").optional(),
        installments: z.array(installment).min(2).max(6),
        next_due_on: day.nullish(),
        next_amount: money.nullish(),
      }),
    )
    .max(60),
  eligible_bills: z.array(bill).max(60).default([]),
});

export type RentPaymentPlan = z.infer<typeof rentPaymentPlans>["plans"][number];
export type EligibleRentBill = z.infer<typeof bill>;

export const rentPlanMutation = z.object({
  outcome: z.enum([
    "proposed",
    "accepted",
    "declined",
    "withdrawn",
    "stale",
    "unavailable",
    "conflict",
  ]),
  plan_id: id.nullish(),
});

/** Currency is KES and plans only support cent-precise, online-payable installments. */
export function rentInstallmentCents(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,8}(\.\d{1,2})?$/.test(value.trim()))
    return null;
  const cents = Math.round(Number(value) * 100);
  return cents >= 100 && cents <= 1_000_000_000 ? cents : null;
}
