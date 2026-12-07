import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

export const paymentReferenceLimit = 128;
const maxPage = 1_000_000;
const referenceSchema = z
  .string()
  .trim()
  .min(1)
  .max(paymentReferenceLimit)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

const filterSchema = z.object({
  status: z.enum([
    "needs-review",
    "pending",
    "mismatch",
    "stale",
    "booking-sync",
    "reviewed",
    "all",
  ]),
  reference: referenceSchema.optional(),
  page: z.number().int().min(1).max(maxPage),
  pageSize: z.number().int().min(1).max(100),
});

export type AdminPaymentQueueFilters = z.infer<typeof filterSchema>;

export type AdminPaymentQueueItem = {
  id: string;
  amount: number | null;
  currency: string | null;
  paymentStatus: string | null;
  createdAt: string | null;
  receipt: string | null;
  checkoutReference: string | null;
  serviceName: string | null;
  providerName: string | null;
  isStale: boolean;
  amountMismatch: boolean;
  bookingOutOfSync: boolean;
  needsReview: boolean;
  reviewedAt: string | null;
};

type PaymentQueue = {
  data: AdminPaymentQueueItem[];
  total: number;
  error: string | null;
};

type BooleanFilter =
  | "needs_review"
  | "awaiting_confirmation"
  | "amount_mismatch"
  | "stale"
  | "booking_out_of_sync";

const queueFilters: Record<
  Exclude<AdminPaymentQueueFilters["status"], "reviewed" | "all">,
  BooleanFilter
> = {
  "needs-review": "needs_review",
  pending: "awaiting_confirmation",
  mismatch: "amount_mismatch",
  stale: "stale",
  "booking-sync": "booking_out_of_sync",
};
const failed: PaymentQueue = {
  data: [],
  total: 0,
  error: "Couldn’t load payments.",
};

export function parseAdminPaymentReference(value: unknown): string | undefined {
  const result = referenceSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

export function parseAdminPaymentPage(value: unknown): number {
  const page =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 1;
  return Number.isSafeInteger(page) && page > 0 && page <= maxPage ? page : 1;
}

export async function listAdminPayments(
  input: AdminPaymentQueueFilters,
): Promise<PaymentQueue> {
  const criteria = filterSchema.safeParse(input);
  if (!criteria.success) return failed;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failed;

    const { status, reference, page, pageSize } = criteria.data;
    const start = (page - 1) * pageSize;
    const selection = createAdminClient()
      .from("admin_booking_payment_queue")
      .select(
        "payment_id, amount, currency, payment_status, created_at, receipt_number, checkout_request_id, service_name, provider_name, stale, amount_mismatch, booking_out_of_sync, needs_review, reviewed_at",
        { count: "exact" },
      );

    if (status === "reviewed") {
      selection.not("reviewed_at", "is", null);
    } else if (status !== "all") {
      selection.eq(queueFilters[status], true);
    }

    if (reference) {
      const matches = [
        "receipt_number.eq." + reference.toUpperCase(),
        "checkout_request_id.eq." + reference,
      ];
      if (z.string().uuid().safeParse(reference).success) {
        matches.push(
          "payment_id.eq." + reference,
          "booking_id.eq." + reference,
        );
      }
      selection.or(matches.join(","));
    }

    const ascending = status !== "all" && status !== "reviewed";
    const { data, count, error } = await selection
      .order(status === "reviewed" ? "reviewed_at" : "created_at", {
        ascending,
        nullsFirst: false,
      })
      .order("payment_id", { ascending })
      .range(start, start + pageSize - 1);

    if (error) {
      if (error.code === "PGRST103" && page > 1) {
        const first = await listAdminPayments({ ...criteria.data, page: 1 });
        return { ...first, data: [] };
      }
      console.error("[Admin payments] Queue read failed:", error.code);
      return failed;
    }
    if (count === null) return failed;

    const items: AdminPaymentQueueItem[] = [];
    for (const row of data ?? []) {
      if (!row.payment_id) return failed;
      items.push({
        id: row.payment_id,
        amount: row.amount,
        currency: row.currency,
        paymentStatus: row.payment_status,
        createdAt: row.created_at,
        receipt: row.receipt_number,
        checkoutReference: row.checkout_request_id,
        serviceName: row.service_name?.trim() || null,
        providerName: row.provider_name?.trim() || null,
        isStale: row.stale === true,
        amountMismatch: row.amount_mismatch === true,
        bookingOutOfSync: row.booking_out_of_sync === true,
        needsReview: row.needs_review === true,
        reviewedAt: row.reviewed_at,
      });
    }
    return { data: items, total: count, error: null };
  } catch {
    return failed;
  }
}
