import { z } from "zod";

export const landlordDepositsPath = "/dashboard/landlord/rent/deposits";
export const tenantDepositsPath = "/dashboard/rent/deposits";
export const leaseDepositPageSize = 25;
export const leaseDepositMaxPage = 40_001;
export const leaseDepositId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());

const currency = z.string().regex(/^[A-Z]{3}$/);
const balance = z.number().finite().nonnegative();
const leaseDepositStatus = z.enum([
  "pending",
  "processing",
  "review",
  "held",
  "partially_refunded",
  "refunded",
  "settled",
]);

const leaseDeposit = z.object({
  lease_id: leaseDepositId,
  unit_label: z.string().max(200),
  lease_start: z.string().date().nullish(),
  lease_end: z.string().date().nullish(),
  amount: balance,
  currency: currency.nullable(),
  status: leaseDepositStatus,
  held: balance,
  refunded: balance,
  deducted: balance.optional(),
  receipt: z
    .string()
    .regex(/^(?=.*[A-Z])[A-Z0-9]{10}$/)
    .nullable(),
  paid_on: z.string().date().nullable(),
  can_pay: z.boolean(),
  can_check: z.boolean().optional(),
  needs_review: z.boolean().default(false),
});

export const leaseDepositList = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(leaseDeposit).max(leaseDepositPageSize),
  held_totals: z.array(z.object({ currency, held: balance })).default([]),
});

export type LeaseDeposit = z.infer<typeof leaseDeposit>;
export const leaseDepositStatusLabel = {
  pending: "Awaiting payment",
  processing: "Payment in progress",
  review: "Payment needs review",
  held: "Held by landlord",
  partially_refunded: "Partly refunded",
  refunded: "Refunded",
  settled: "Deposit settled",
} satisfies Record<LeaseDeposit["status"], string>;

export function formatLeaseDepositAmount(
  amount: number,
  currencyCode: string | null,
) {
  return `${currencyCode ? `${currencyCode} ` : ""}${new Intl.NumberFormat(
    "en-KE",
    {
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    },
  ).format(amount)}`;
}

export const leaseDepositReceiptPath = (leaseId: string) =>
  `/api/payments/deposits/receipts/${leaseId}`;
