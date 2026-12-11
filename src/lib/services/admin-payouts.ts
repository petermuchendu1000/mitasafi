import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  adminPayoutDispatchSchema, payoutMpesaReceipt, payoutRequestReference, providerPayoutDispatchReference,
  providerPayoutDispatchState, type ProviderPayoutDispatchState,
} from "@/lib/payments/provider-payout-status";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";

export const payoutReferenceLimit = 128;
const maxPage = 1_000_000;
const kenyanMobile = /^(?:\+?254|0)?[17]\d{8}$/;
const referenceSchema = z
  .string()
  .trim()
  .min(1)
  .max(payoutReferenceLimit)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  .refine((value) => !kenyanMobile.test(value.replace(/[-_]/g, "")));

const filterSchema = z.object({
  status: z.enum([
    "open",
    "pending",
    "processing",
    "completed",
    "closed",
    "review",
    "all",
  ]),
  reference: referenceSchema.optional(),
  page: z.number().int().min(1).max(maxPage),
  pageSize: z.number().int().min(1).max(100),
});

type Payout = Database["public"]["Tables"]["provider_payouts"]["Row"];

export type AdminPayoutQueueFilters = z.infer<typeof filterSchema>;
export type AdminPayoutQueueRow = {
  id: string;
  providerId: string;
  providerName: string | null;
  amount: number;
  currency: string;
  status: Payout["status"];
  method: Payout["payout_method"];
  reference: string | null;
  requestedAt: string;
  reviewRequired: boolean;
};

type AdminPayoutQueue = {
  data: AdminPayoutQueueRow[];
  total: number;
  error: string | null;
};
type PayoutLedgerEntry = {
  amount: number;
  balanceAfter: number;
  createdAt: string;
  matches: boolean;
};

export type AdminPayoutHistoryItem = {
  id: string;
  action: string;
  createdAt: string | null;
  operatorName: string | null;
  reason: string | null;
  evidenceReference: string | null;
  dispatchState: ProviderPayoutDispatchState | null;
};

export type AdminPayoutDetail =
  | { kind: "missing" }
  | { kind: "error" }
  | {
      kind: "found";
      payout: AdminPayoutQueueRow & {
        approvedAt: string | null;
        approverName: string | null;
        processedAt: string | null;
        updatedAt: string;
        reviewedAt: string | null;
        receipt: string | null;
        conversationId: string | null;
        originatorId: string | null;
        hasRecordedReceipt: boolean;
        hasTransferReference: boolean;
        destinationLastFour: string | null;
        providerErased: boolean | null;
      };
      ledger: {
        debit: PayoutLedgerEntry | null;
        reversal: PayoutLedgerEntry | null;
      } | null;
      history: AdminPayoutHistoryItem[] | null;
      dispatch: z.infer<typeof adminPayoutDispatchSchema> | null;
      issues: string[];
    };

const queueFields = `id, provider_id, amount, currency, status, payout_method, reference, requested_at, review_required,
  provider:service_providers!provider_payouts_provider_id_fkey(business_name)`;
const failedQueue: AdminPayoutQueue = {
  data: [],
  total: 0,
  error: "Couldn’t load payouts.",
};
const reviewActions = [
  "provider_payout_review_record_paid",
  "provider_payout_review_record_no_transfer",
  "provider_payout_review_add_note",
  "provider_payout_review_flag_for_review",
  "provider_payout_review_clear_flag",
  "provider_payout_dispatch_queued",
  "provider_payout_dispatch_cancelled",
  "provider_payout_dispatch_started",
  "provider_payout_dispatch_updated",
  "provider_payout_dispatch_recheck_requested",
  "provider_payout_dispatch_paid",
  "provider_payout_dispatch_returned",
];

export function parseAdminPayoutReference(value: unknown): string | undefined {
  const result = referenceSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

export function parseAdminPayoutPage(value: unknown): number {
  const page =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 1;
  return Number.isSafeInteger(page) && page > 0 && page <= maxPage ? page : 1;
}

function displayCaseReference(value: string | null): string | null {
  const normalized = value?.trim().toUpperCase();
  return normalized &&
    /^[A-Z0-9][A-Z0-9_-]{5,39}$/.test(normalized) &&
    /[A-Z]/.test(normalized) &&
    /\d/.test(normalized) &&
    !/\d{9}/.test(normalized.replace(/[_-]/g, ""))
    ? normalized
    : null;
}

function displayDarajaId(value: string | null): string | null {
  const normalized = value?.trim();
  if (!normalized) return null;
  if (
    sanitizeUUID(normalized) ||
    /^AG_\d{8}_[a-f0-9]{10,40}$/i.test(normalized)
  )
    return normalized;
  if (
    /^\d{4,16}-\d{6,16}-\d{1,5}$/.test(normalized) &&
    !kenyanMobile.test(normalized.replace(/-/g, ""))
  )
    return normalized;
  return null;
}

function maskMpesaDestination(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.trim().replace(/[\s()-]/g, "");
  return kenyanMobile.test(normalized) ? normalized.slice(-4) : null;
}

function mapQueueItem(
  row: Pick<
    Payout,
    | "id"
    | "provider_id"
    | "amount"
    | "currency"
    | "status"
    | "payout_method"
    | "reference"
    | "requested_at"
    | "review_required"
  > & { provider: { business_name: string } | null },
): AdminPayoutQueueRow {
  return {
    id: row.id,
    providerId: row.provider_id,
    providerName: row.provider?.business_name.trim() || null,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    method: row.payout_method,
    reference: payoutRequestReference(row.reference),
    requestedAt: row.requested_at,
    reviewRequired: row.review_required,
  };
}

export async function listAdminPayouts(
  input: AdminPayoutQueueFilters,
): Promise<AdminPayoutQueue> {
  const criteria = filterSchema.safeParse(input);
  if (!criteria.success) return failedQueue;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failedQueue;

    const { status, page, pageSize, reference } = criteria.data;
    const admin = createAdminClient();
    const buildQuery = (head: boolean) => {
      const query = admin
        .from("provider_payouts")
        .select(queueFields, { count: "exact", head });

      switch (status) {
        case "open":
          query.in("status", ["pending", "processing"]);
          break;
        case "closed":
          query.in("status", ["failed", "cancelled"]);
          break;
        case "review":
          query.eq("review_required", true);
          break;
        case "all":
          break;
        default:
          query.eq("status", status);
      }

      if (reference) {
        const matches = [
          "reference.eq." + reference,
          "mpesa_receipt_number.eq." + reference,
          "mpesa_conversation_id.eq." + reference,
          "mpesa_originator_id.eq." + reference,
        ];
        if (reference !== reference.toUpperCase()) {
          matches.push(
            "reference.eq." + reference.toUpperCase(),
            "mpesa_receipt_number.eq." + reference.toUpperCase(),
          );
        }
        const uuid = sanitizeUUID(reference);
        if (uuid) matches.push("id.eq." + uuid, "provider_id.eq." + uuid);
        const dispatchPayoutId = reference.match(providerPayoutDispatchReference)?.[1];
        if (dispatchPayoutId) matches.push("id.eq." + dispatchPayoutId);
        query.or(matches.join(","));
      }

      return query;
    };

    const start = (page - 1) * pageSize;
    const ascending = !["all", "closed", "completed"].includes(status);
    const { data, count, error } = await buildQuery(false)
      .order("requested_at", { ascending })
      .order("id", { ascending })
      .range(start, start + pageSize - 1);

    if (page > 1 && error?.code === "PGRST103") {
      const { count: firstCount, error: countError } = await buildQuery(true);
      if (!countError && firstCount !== null)
        return { data: [], total: firstCount, error: null };
      return failedQueue;
    }
    if (error || count === null) {
      console.error(
        "[Admin payouts] Queue read failed",
        error?.code ?? "missing-count",
      );
      return failedQueue;
    }
    return { data: (data ?? []).map(mapQueueItem), total: count, error: null };
  } catch {
    return failedQueue;
  }
}

export async function getAdminPayoutDetail(
  payoutId: string,
): Promise<AdminPayoutDetail> {
  const id = sanitizeUUID(payoutId);
  if (!id) return { kind: "missing" };

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return { kind: "error" };
    const admin = createAdminClient();
    const { data: row, error } = await admin
      .from("provider_payouts")
      .select(
        `
      ${queueFields}, approved_at, processed_at, updated_at, reviewed_at,
      mpesa_receipt_number, mpesa_conversation_id, mpesa_originator_id, mpesa_phone,
      approver:profiles!provider_payouts_approved_by_fkey(full_name),
      provider_identity:service_providers!provider_payouts_provider_id_fkey(
        profile:profiles!service_providers_user_id_fkey(erased_at:metadata->>erased_at)
      )
    `,
      )
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("[Admin payouts] Payout read failed", error.code);
      return { kind: "error" };
    }
    if (!row) return { kind: "missing" };

    const [ledgerResponse, historyResponse, dispatchResponse] = await Promise.all([
      admin
        .from("provider_wallet_ledger")
        .select("provider_id, entry_type, amount, balance_after, created_at")
        .eq("payout_id", id)
        .in("entry_type", ["debit_payout", "reversal_payout"])
        .limit(3),
      admin
        .from("audit_log")
        .select(
          `id, action, created_at, reason:details->>reason, dispatch_state:details->>outcome,
        evidence_reference:details->>evidence_reference, operator:profiles!audit_log_user_id_fkey(full_name)`,
        )
        .eq("entity_type", "provider_payout")
        .eq("entity_id", id)
        .in("action", reviewActions)
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id")
        .limit(30),
      admin.rpc("get_provider_payout_dispatch", {
        p_payout_id: id,
        p_actor_id: userId,
        p_admin: true,
      }),
    ]);
    const parsedDispatch = adminPayoutDispatchSchema.safeParse(dispatchResponse.data);
    const dispatch = !dispatchResponse.error && parsedDispatch.success ? parsedDispatch.data : null;
    if (ledgerResponse.error || historyResponse.error) {
      console.error(
        "[Admin payouts] Case context incomplete",
        ledgerResponse.error?.code,
        historyResponse.error?.code,
      );
    }

    const payout = {
      ...mapQueueItem(row),
      approvedAt: row.approved_at,
      approverName: row.approver?.full_name?.trim() || null,
      processedAt: row.processed_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at,
      receipt: payoutMpesaReceipt(row.mpesa_receipt_number),
      conversationId: displayDarajaId(row.mpesa_conversation_id),
      originatorId: displayDarajaId(row.mpesa_originator_id),
      hasRecordedReceipt: Boolean(row.mpesa_receipt_number?.trim()),
      hasTransferReference: Boolean(
        row.mpesa_conversation_id?.trim() || row.mpesa_originator_id?.trim(),
      ),
      destinationLastFour:
        row.payout_method === "mpesa"
          ? maskMpesaDestination(row.mpesa_phone)
          : null,
      providerErased: row.provider_identity?.profile
        ? Boolean(row.provider_identity.profile.erased_at)
        : null,
    };

    const issues: string[] = [];
    let ledger: Extract<AdminPayoutDetail, { kind: "found" }>["ledger"] = null;
    if (!ledgerResponse.error) {
      const debits = (ledgerResponse.data ?? []).filter(
        (entry) => entry.entry_type === "debit_payout",
      );
      const reversals = (ledgerResponse.data ?? []).filter(
        (entry) => entry.entry_type === "reversal_payout",
      );
      const toEvidence = (entries: typeof debits, amount: number) => {
        const [entry] = entries;
        if (!entry) return null;
        return {
          amount: entry.amount,
          balanceAfter: entry.balance_after,
          createdAt: entry.created_at,
          matches:
            entries.length === 1 &&
            entry.provider_id === row.provider_id &&
            entry.amount === amount,
        };
      };
      ledger = {
        debit: toEvidence(debits, -payout.amount),
        reversal: toEvidence(reversals, payout.amount),
      };
      if (!ledger.debit)
        issues.push("No wallet debit was recorded for this request.");
      if (ledger.debit && !ledger.debit.matches)
        issues.push("The wallet debit differs from this request.");
      if (ledger.reversal && !ledger.reversal.matches)
        issues.push("The wallet restoration differs from this request.");

      const openOrCompleted = ["pending", "processing", "completed"].includes(
        payout.status,
      );
      if (openOrCompleted && ledger.reversal)
        issues.push("A wallet restoration is recorded against this payout.");
      if (!openOrCompleted && ledger.debit?.matches && !ledger.reversal) {
        issues.push("The original wallet debit has no recorded restoration.");
      }
    }
    if (
      payout.method === "mpesa" &&
      payout.status === "completed" &&
      !payout.receipt
    ) {
      issues.push(
        "There’s no verifiable M-Pesa receipt on this completed record.",
      );
    }
    if (payout.method === "mpesa" && !payout.destinationLastFour) {
      issues.push("The original M-Pesa destination needs review.");
    }
    if (
      payout.status === "processing" &&
      payout.method === "mpesa" &&
      dispatch?.state === null &&
      !payout.conversationId &&
      !payout.originatorId
    ) {
      issues.push(
        "There’s no M-Pesa conversation reference on this processing record.",
      );
    }

    return {
      kind: "found",
      payout,
      ledger,
      dispatch,
      issues,
      history: historyResponse.error
        ? null
        : (historyResponse.data ?? []).map((entry) => ({
            id: entry.id,
            action: entry.action,
            createdAt: entry.created_at,
            operatorName: entry.operator?.full_name?.trim() || null,
            reason: entry.reason,
            dispatchState: providerPayoutDispatchState.safeParse(entry.dispatch_state).data ?? null,
            evidenceReference:
              entry.action === "provider_payout_review_record_paid"
                ? payoutMpesaReceipt(entry.evidence_reference)
                : displayCaseReference(entry.evidence_reference),
          })),
    };
  } catch (error) {
    console.error(
      "[Admin payouts] Case read failed",
      error instanceof Error ? error.name : "unknown",
    );
    return { kind: "error" };
  }
}
