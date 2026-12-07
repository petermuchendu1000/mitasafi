import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  findPalplussTransaction,
  getPalplussTransaction,
  initiatePalplussStk,
  PalplussApiError,
  type PalplussCollectionConfig,
  type PalplussStkTransaction,
} from "./palpluss";

const uuid = z.string().uuid();
const row = z.object({
  outcome: z.string().optional(),
  attempt_id: uuid.nullish(),
  id: uuid.nullish(),
  merchant_reference: z.string().nullish(),
  channel_id: uuid.nullish(),
  provider_transaction_id: uuid.nullish(),
  receipt: z.string().nullish(),
  status: z.string().nullish(),
  amount: z.number().nullish(),
  attempt_amount: z.number().nullish(),
  currency: z.string().nullish(),
  period_year: z.number().int().nullish(),
  period_month: z.number().int().nullish(),
  attempt_period_year: z.number().int().nullish(),
  attempt_period_month: z.number().int().nullish(),
  phone: z.string().nullish(),
});
type AttemptRow = z.infer<typeof row>;
type PublicStatus =
  | "starting"
  | "pending"
  | "confirmed"
  | "failed"
  | "cancelled"
  | "expired"
  | "review";

const visibleStatus: Record<string, PublicStatus> = {
  initiating: "starting",
  pending: "pending",
  processing: "pending",
  paid: "confirmed",
  failed: "failed",
  cancelled: "cancelled",
  expired: "expired",
  review: "review",
};

function period(year?: number | null, month?: number | null) {
  return year && month && month >= 1 && month <= 12
    ? `${year}-${String(month).padStart(2, "0")}`
    : null;
}

function present(leaseId: string, value: AttemptRow, enabled: boolean) {
  const month = period(value.period_year, value.period_month);
  const attemptMonth = period(
    value.attempt_period_year ?? value.period_year,
    value.attempt_period_month ?? value.period_month,
  );
  const id = value.attempt_id ?? value.id;
  const status = value.status ? visibleStatus[value.status] : null;
  const attemptAmount = value.attempt_amount ?? value.amount;
  const hasQuote =
    enabled &&
    value.outcome === "available" &&
    Boolean(value.channel_id) &&
    month &&
    value.currency === "KES" &&
    typeof value.amount === "number" &&
    value.amount >= 1;
  return {
    success: true as const,
    quote: hasQuote
      ? {
          leaseId,
          period: month,
          amount: value.amount!,
          currency: "KES" as const,
        }
      : null,
    attempt:
      id && status && attemptMonth && typeof attemptAmount === "number"
        ? {
            id,
            status,
            amount: attemptAmount,
            period: attemptMonth,
            receipt: value.receipt ?? null,
          }
        : null,
    unavailableReason: hasQuote
      ? undefined
      : value.outcome === "already_paid"
        ? "This month’s rent is paid."
        : !enabled
          ? "Online rent payments are temporarily unavailable."
          : value.outcome === "unsupported_amount"
            ? "This rent balance is outside the online payment limits."
            : "Online payments are not ready for this lease.",
  };
}

async function checkout(actor: string, leaseId: string) {
  const { data, error } = await createAdminClient().rpc(
    "get_tenant_rent_checkout",
    { p_actor_id: actor, p_lease_id: leaseId },
  );
  const parsed = row.safeParse(data);
  if (error || !parsed.success) return null;
  return parsed.data;
}

export async function applyRentPalplussTransaction(
  transaction: PalplussStkTransaction,
  signedReceipt?: string | null,
) {
  if (!transaction.reference || !/^R[0-9A-F]{11}$/.test(transaction.reference))
    return "unmatched";
  const { data, error } = await createAdminClient()
    .rpc("apply_tenant_rent_payment", {
      p_provider_transaction_id: transaction.id,
      p_merchant_reference: transaction.reference,
      p_status: transaction.status,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
      p_receipt: transaction.receipt ?? signedReceipt ?? null,
      p_occurred_at: transaction.updatedAt,
      p_channel_id: transaction.channelId,
    })
    .abortSignal(AbortSignal.timeout(2_600));
  const verdict = row.safeParse(data);
  if (error || !verdict.success || !verdict.data.outcome) return "unavailable";
  return verdict.data.outcome === "unavailable"
    ? "unmatched"
    : verdict.data.outcome;
}

async function poll(config: PalplussCollectionConfig, attempt: AttemptRow) {
  const reference = attempt.merchant_reference;
  const channelId = attempt.channel_id;
  if (!reference || !channelId) return false;
  const transaction = attempt.provider_transaction_id
    ? await getPalplussTransaction(config, attempt.provider_transaction_id)
    : await findPalplussTransaction(config, reference, channelId);
  if (
    !transaction ||
    transaction.reference !== reference ||
    (transaction.channelId && transaction.channelId !== channelId) ||
    (attempt.phone && attempt.phone !== transaction.phone)
  )
    return false;
  const id = attempt.attempt_id ?? attempt.id;
  if (
    !attempt.provider_transaction_id &&
    transaction.channelId === channelId &&
    id
  ) {
    await createAdminClient().rpc("bind_tenant_rent_payment", {
      p_attempt_id: id,
      p_provider_transaction_id: transaction.id,
      p_merchant_reference: reference,
      p_channel_id: channelId,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
    });
  }
  return (await applyRentPalplussTransaction(transaction)) !== "unavailable";
}

export async function readRentCheckout(
  actor: string,
  leaseId: string,
  config: PalplussCollectionConfig | null,
) {
  const current = await checkout(actor, leaseId);
  if (!current) return null;
  if (
    config &&
    current.status &&
    ["initiating", "pending", "processing", "review"].includes(current.status)
  ) {
    try {
      const { data } = await createAdminClient().rpc(
        "claim_tenant_rent_payment_poll",
        { p_actor_id: actor, p_lease_id: leaseId },
      );
      const claimed = row.safeParse(data);
      if (
        claimed.success &&
        claimed.data.outcome === "claimed" &&
        (await poll(config, claimed.data))
      ) {
        return present(
          leaseId,
          (await checkout(actor, leaseId)) ?? current,
          true,
        );
      }
    } catch {
      // The ledger stays in its last known state when provider lookup is unavailable.
    }
  }
  return present(leaseId, current, config !== null);
}

export async function startRentCheckout(
  actor: string,
  leaseId: string,
  year: number,
  month: number,
  amount: number,
  phone: string,
  config: PalplussCollectionConfig,
) {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("prepare_tenant_rent_payment", {
    p_actor_id: actor,
    p_lease_id: leaseId,
    p_period_year: year,
    p_period_month: month,
    p_expected_amount: amount,
    p_phone: phone,
  });
  const prepared = row.safeParse(data);
  if (error || !prepared.success) return null;
  const current = prepared.data;
  if (!["created", "existing", "already_paid"].includes(current.outcome ?? ""))
    return current.outcome ?? "unavailable";
  const attempt = current.attempt_id ?? current.id;
  if (
    current.outcome === "created" &&
    attempt &&
    current.channel_id &&
    current.merchant_reference &&
    current.amount === amount
  ) {
    try {
      const response = await initiatePalplussStk(config, {
        phone: current.phone ?? phone,
        amount,
        reference: current.merchant_reference,
        description: "Rent payment",
        channelId: current.channel_id,
        idempotencyKey: attempt,
      });
      const { data: binding, error: bindError } = await admin.rpc(
        "bind_tenant_rent_payment",
        {
          p_attempt_id: attempt,
          p_provider_transaction_id: response.id,
          p_merchant_reference: current.merchant_reference,
          p_channel_id: current.channel_id,
          p_amount: amount,
          p_currency: "KES",
        },
      );
      if (
        !bindError &&
        row.safeParse(binding).data?.outcome === "bound" &&
        response.status !== "PENDING"
      )
        await applyRentPalplussTransaction(response);
    } catch (error) {
      if (error instanceof PalplussApiError && error.definitive) {
        await admin.rpc("fail_tenant_rent_payment_start", {
          p_attempt_id: attempt,
        });
      }
    }
  }
  const fresh = await checkout(actor, leaseId);
  return fresh ? present(leaseId, fresh, true) : null;
}

export async function recoverPalplussRent(config: PalplussCollectionConfig) {
  const { data, error } = await createAdminClient().rpc(
    "claim_due_tenant_rent_payment_polls",
    { p_limit: 10 },
  );
  const claimed = z.array(row).max(10).safeParse(data);
  if (error || !claimed.success) return null;
  const results = await Promise.allSettled(
    claimed.data.map((attempt) => poll(config, attempt)),
  );
  return {
    checked: results.length,
    reconciled: results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
  };
}
