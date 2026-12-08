import { z } from "zod";

export const landlordRentEtimsPath = "/dashboard/landlord/rent/tax-invoices";
export const tenantRentEtimsPath = "/dashboard/rent/tax-invoices";

const uuid = z.string().uuid();
const isoDay = z.string().date();
export const rentEtimsInvoiceNumber = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9./_:-]{0,119}$/);

const rentEtimsFields = z.object({
  id: uuid,
  bill_id: uuid,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: z.number().finite().positive(),
  currency: z.literal("KES"),
  unit_label: z.string().max(200).nullable(),
  bill_issued_on: isoDay,
});

export const rentEtimsInvoice = z.intersection(
  rentEtimsFields,
  z.union([
    z.object({
      state: z.literal("issued"),
      invoice_number: rentEtimsInvoiceNumber,
      issued_on: isoDay,
    }),
    z.object({
      state: z.enum(["queued", "processing", "review"]),
      invoice_number: z.null(),
      issued_on: z.null(),
    }),
  ]),
);

export type RentEtimsInvoice = z.infer<typeof rentEtimsInvoice>;

export const rentEtimsList = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(rentEtimsInvoice).max(100),
});

export const landlordRentEtims = rentEtimsList.extend({
  configured_leases: z.number().int().nonnegative(),
});

export const rentEtimsDocument = z.object({
  id: uuid,
  invoice_number: rentEtimsInvoiceNumber,
});

export const rentEtimsDocumentPath = (billId: string) =>
  `/api/payments/rent/tax-invoices/${billId}`;

export const rentEtimsStateLabel: Record<RentEtimsInvoice["state"], string> = {
  queued: "Queued",
  processing: "Awaiting confirmation",
  issued: "Issued",
  review: "Needs review",
};
