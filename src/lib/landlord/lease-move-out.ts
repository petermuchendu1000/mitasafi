import { z } from "zod";
import { leaseDepositMaxPage, leaseDepositPageSize } from "./lease-deposits";

export const landlordMoveOutPath = "/dashboard/landlord/rent/deposits/move-out";
export const tenantMoveOutPath = "/dashboard/rent/deposits/move-out";
export const moveOutPageSize = leaseDepositPageSize;
export const moveOutMaxPage = leaseDepositMaxPage;
export const moveOutMaxItems = 20;
export const moveOutDescriptionMaxLength = 200;
export const moveOutEvidenceMaxLength = 100;
export const moveOutNoteMaxLength = 500;
export const moveOutReasonMaxLength = 500;
export const moveOutDraftScope = z.string().regex(/^[a-f0-9]{64}$/);
export const moveOutId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());

const amount = z
  .number()
  .finite()
  .nonnegative()
  .max(100_000_000)
  .refine((value) => Number(value.toFixed(2)) === value);
const currency = z.string().regex(/^[A-Z]{3}$/);
const printable = (value: string) =>
  !/\p{Cc}/u.test(value.replaceAll("\n", ""));
const normalized = z
  .string()
  .transform((value) => value.replaceAll("\r\n", "\n").trim());
export const moveOutReason = normalized.pipe(
  z.string().min(1).max(moveOutReasonMaxLength).refine(printable),
);
export const moveOutNote = normalized.pipe(
  z.string().max(moveOutNoteMaxLength).refine(printable),
);
export const moveOutEvidence = z
  .string()
  .trim()
  .min(1)
  .max(moveOutEvidenceMaxLength)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._#/-]*$/)
  .refine((value) => !/^www\./i.test(value) && !value.includes("//"));
export const moveOutItem = z
  .object({
    category: z.enum(["repairs", "cleaning", "keys", "other"]),
    description: normalized.pipe(
      z.string().min(1).max(moveOutDescriptionMaxLength).refine(printable),
    ),
    amount: amount.refine((value) => value >= 0.01),
    evidence_reference: moveOutEvidence.nullish(),
  })
  .strict();

export const moveOutCategoryLabel = {
  repairs: "Repairs",
  cleaning: "Cleaning",
  keys: "Keys and access",
  other: "Other",
} satisfies Record<z.infer<typeof moveOutItem>["category"], string>;

const status = z.enum([
  "proposed",
  "changes_requested",
  "agreed",
  "superseded",
]);
export const moveOutStatusLabel = {
  proposed: "Awaiting tenant review",
  changes_requested: "Changes requested",
  agreed: "Agreed",
  superseded: "Replaced by a newer version",
} satisfies Record<z.infer<typeof status>, string>;

const timestamp = z.string().datetime({ offset: true });
export const moveOutStatement = z
  .object({
    id: moveOutId,
    lease_id: moveOutId,
    unit_label: z.string().max(200).optional(),
    ended_on: z.string().date().optional(),
    version: z.number().int().positive(),
    status,
    held: amount,
    currency,
    deductions: amount,
    return_amount: amount,
    items: z.array(moveOutItem).max(moveOutMaxItems),
    note: moveOutNote.nullable(),
    request_reason: moveOutReason.nullable(),
    published_at: timestamp,
    decided_at: timestamp.nullable(),
  })
  .refine((statement) => {
    const total = statement.items.reduce(
      (sum, item) => sum + Math.round(item.amount * 100),
      0,
    );
    return (
      total === Math.round(statement.deductions * 100) &&
      total + Math.round(statement.return_amount * 100) ===
        Math.round(statement.held * 100)
    );
  });

const moveOutRecord = z
  .object({
    lease_id: moveOutId,
    unit_label: z.string().max(200),
    ended_on: z.string().date().nullable(),
    held: amount,
    currency: currency.nullable(),
    can_publish: z.boolean(),
    draft_scope: moveOutDraftScope.nullish(),
    refund_needs_review: z.boolean().optional(),
    deductions_posted_at: timestamp.nullish(),
    can_post_deductions: z.boolean().optional(),
    blocked_reason: z
      .enum([
        "lease_open",
        "no_held_balance",
        "payment_review",
        "renter_unlinked",
      ])
      .nullish(),
    latest: moveOutStatement.nullable(),
  })
  .refine((record) => {
    if (record.latest && record.latest.lease_id !== record.lease_id)
      return false;
    if (!record.deductions_posted_at && !record.can_post_deductions)
      return true;
    return Boolean(
      record.latest?.status === "agreed" &&
      record.latest.deductions > 0 &&
      !(record.deductions_posted_at && record.can_post_deductions),
    );
  });

export const moveOutSettlementList = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(moveOutRecord).max(moveOutPageSize),
  history: z.array(moveOutStatement).max(25),
});

export type MoveOutStatement = z.infer<typeof moveOutStatement>;
export type MoveOutRecord = z.infer<typeof moveOutRecord>;

export function moveOutRefundNeedsReview(record: MoveOutRecord) {
  const statement = record.latest;
  return Boolean(
    statement?.status === "agreed" &&
    statement.return_amount > 0 &&
    (record.refund_needs_review ??
      Boolean(
        record.blocked_reason ||
        record.held !== statement.held ||
        record.currency !== statement.currency,
      )),
  );
}
export const moveOutStatementPath = (leaseId: string, statementId: string) =>
  `/api/leases/move-out/${statementId}?${new URLSearchParams({ lease: leaseId })}`;

export function moveOutHref(base: string, leaseId?: string | null, page = 1) {
  const query = new URLSearchParams({
    ...(leaseId && { lease: leaseId }),
    ...(page > 1 && { page: String(page) }),
  }).toString();
  return query ? `${base}?${query}` : base;
}

export function moveOutRequestedPage(raw: unknown) {
  const requested =
    typeof raw === "string" && /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 1;
  return requested <= moveOutMaxPage ? requested : 1;
}
