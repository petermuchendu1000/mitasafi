import { z } from "zod";
import {
  landlordRentEtimsPath,
  rentEtimsInvoiceNumber,
  tenantRentEtimsPath,
} from "./rent-etims";

export const landlordRentEtimsCreditNotesPath = (invoiceId: string) =>
  `${landlordRentEtimsPath}/${invoiceId}/credit-notes`;
export const tenantRentEtimsCreditNotesPath = (billId: string) =>
  `${tenantRentEtimsPath}/${billId}/credit-notes`;
export const rentEtimsCreditNoteDocumentPath = (noteId: string) =>
  `/api/payments/rent/tax-credit-notes/${noteId}`;

const id = z.string().uuid();
const civilDay = z.string().date();
const amount = z.number().finite().positive().max(9_999_999_999.99);

export const rentEtimsCreditNoteKind = z.enum(["partial", "full"]);
export const rentEtimsCreditNoteReason = z.enum([
  "agreed_reduction",
  "supply_cancelled",
  "billing_error",
]);

export const rentEtimsCreditNoteReasonLabel = {
  agreed_reduction: "Agreed rent reduction",
  supply_cancelled: "Supply cancelled",
  billing_error: "Billing error",
} satisfies Record<z.infer<typeof rentEtimsCreditNoteReason>, string>;

const fields = z.object({
  id,
  kind: rentEtimsCreditNoteKind,
  amount,
  reason: rentEtimsCreditNoteReason,
  requested_on: civilDay,
});

const issuedNote = fields.extend({
  state: z.literal("issued"),
  note_number: rentEtimsInvoiceNumber,
  issued_on: civilDay,
});

export const rentEtimsCreditNote = z.union([
  issuedNote,
  fields.extend({
    state: z.enum(["queued", "processing", "review", "cancelled"]),
    note_number: z.null(),
    issued_on: z.null(),
  }),
]);

export type RentEtimsCreditNote = z.infer<typeof rentEtimsCreditNote>;

export const rentEtimsCreditNoteStateLabel = {
  queued: "Queued",
  processing: "Awaiting confirmation",
  issued: "Issued",
  review: "Needs review",
  cancelled: "Cancelled",
} satisfies Record<RentEtimsCreditNote["state"], string>;

export const landlordRentEtimsCreditNotes = z.object({
  invoice: z.object({
    id,
    bill_id: id,
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    amount,
    currency: z.literal("KES"),
    unit_label: z.string().max(200).nullable(),
    invoice_number: rentEtimsInvoiceNumber,
    issued_on: civilDay,
  }),
  remaining: z.number().finite().nonnegative().max(9_999_999_999.99),
  can_request_partial: z.boolean(),
  can_request_full: z.boolean(),
  notes: z.array(rentEtimsCreditNote).max(100),
});

export const tenantRentEtimsCreditNotes = z.object({
  notes: z.array(issuedNote).max(2),
});

export const rentEtimsCreditNoteDocument = z.object({
  id,
  note_number: rentEtimsInvoiceNumber,
});

export const rentEtimsCreditNoteMutation = z.object({
  outcome: z.enum([
    "requested",
    "cancelled",
    "stale",
    "unavailable",
    "conflict",
  ]),
  note_id: id.optional(),
});
