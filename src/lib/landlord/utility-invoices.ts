import { z } from "zod";

export const landlordUtilitiesPath = "/dashboard/landlord/rent/utilities";
export const tenantUtilitiesPath = "/dashboard/rent/utilities";
export const utilityPageSize = 25;
export const utilityPaymentMax = 10_000_000;

export const utilityInvoiceCategory = z.enum([
  "water",
  "electricity",
  "garbage",
  "internet",
]);

export const utilityCategoryLabel = {
  water: "Water",
  electricity: "Electricity",
  garbage: "Waste collection",
  internet: "Internet",
} satisfies Record<z.infer<typeof utilityInvoiceCategory>, string>;

export const utilityMeasureLabel = {
  water: "m³",
  electricity: "kWh",
  garbage: "units",
  internet: "units",
} satisfies Record<z.infer<typeof utilityInvoiceCategory>, string>;

export const utilityPeriod = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const utilityInvoiceId = z.string().uuid();
const measurement = z.number().finite().nonnegative().nullable();

export const utilityInvoice = z.object({
  id: utilityInvoiceId,
  lease_id: utilityInvoiceId,
  unit_label: z.string().max(200),
  category: utilityInvoiceCategory,
  period: utilityPeriod,
  due_on: z.string().date(),
  amount: z.number().min(1).max(utilityPaymentMax),
  currency: z.literal("KES").default("KES"),
  status: z.enum(["unpaid", "processing", "paid", "review", "void"]),
  needs_review: z.boolean().default(false),
  paid_on: z.string().date().nullable(),
  receipt: z.string().max(32).nullable(),
  previous: measurement,
  current: measurement,
  rate: measurement,
});

export const utilityInvoiceList = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(utilityInvoice).max(100),
  eligible_leases: z
    .array(z.object({ id: utilityInvoiceId, unit_label: z.string().max(200) }))
    .max(200),
});

export const utilityInvoiceMutation = z.object({
  outcome: z.enum([
    "issued",
    "duplicate",
    "invalid",
    "unavailable",
    "conflict",
    "void",
  ]),
  id: utilityInvoiceId.optional(),
});

export type UtilityInvoice = z.infer<typeof utilityInvoice>;

export const utilityStatusLabel = {
  unpaid: "Still to pay",
  processing: "Payment in progress",
  paid: "Paid",
  review: "Payment needs review",
  void: "Cancelled",
} satisfies Record<UtilityInvoice["status"], string>;

export const utilityReceiptPath = (invoiceId: string) =>
  `/api/payments/utilities/receipts/${invoiceId}`;
