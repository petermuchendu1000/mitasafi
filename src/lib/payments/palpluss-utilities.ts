import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  findPalplussTransaction,
  getPalplussTransaction,
  initiatePalplussStk,
  isPalplussTestReceipt,
  PalplussApiError,
  type PalplussCollectionConfig,
  type PalplussStkTransaction,
} from "./palpluss";

const uuid = z.string().uuid();
const reference = z.string().regex(/^U[0-9A-F]{11}$/);
const phone = z.string().regex(/^254[17]\d{8}$/);
export const utilityReceiptCode = z.string().regex(/^(?=.*[A-Z])[A-Z0-9]{10}$/);
export const utilityPaymentAmount = z
  .number()
  .finite()
  .min(1)
  .max(10_000_000)
  .refine((amount) => amount === Number(amount.toFixed(2)));

const publicStatus = {
  initiating: "starting",
  pending: "pending",
  processing: "pending",
  paid: "confirmed",
  failed: "failed",
  cancelled: "cancelled",
  expired: "expired",
  review: "review",
} as const;
const checkoutRow = z.object({
  outcome: z.enum([
    "created",
    "available",
    "pending",
    "paid",
    "review",
    "price_changed",
    "unavailable",
  ]),
  invoice_id: uuid.nullish(),
  amount: z.number().finite().positive().max(9_999_999_999.99).nullish(),
  currency: z.literal("KES").nullish(),
  status: z
    .enum([
      "initiating",
      "pending",
      "processing",
      "paid",
      "failed",
      "cancelled",
      "expired",
      "review",
    ])
    .nullish(),
  attempt_id: uuid.nullish(),
  channel_id: uuid.nullish(),
  merchant_reference: reference.nullish(),
  provider_transaction_id: uuid.nullish(),
  phone: phone.nullish(),
  receipt: utilityReceiptCode.nullish(),
  paid_on: z.string().date().nullish(),
});
const pollRow = z.object({
  attempt_id: uuid,
  merchant_reference: reference,
  provider_transaction_id: uuid.nullable(),
  channel_id: uuid,
  amount: utilityPaymentAmount,
  currency: z.literal("KES"),
  phone: phone.nullish(),
});
const pollClaims = z.array(z.unknown()).max(10);
const applyResult = z.object({
  outcome: z.enum([
    "mismatch",
    "unavailable",
    "updated",
    "posted",
    "already_paid",
    "missing_evidence",
    "review",
  ]),
});

function present(row: z.infer<typeof checkoutRow>, enabled: boolean) {
  const payable = utilityPaymentAmount.safeParse(row.amount);
  const quote =
    enabled &&
    row.outcome === "available" &&
    row.channel_id &&
    payable.success &&
    row.currency
      ? { amount: payable.data, currency: row.currency }
      : null;
  const status = row.status ? publicStatus[row.status] : null;
  const attempt =
    row.attempt_id && status && row.amount
      ? {
          id: row.attempt_id,
          status,
          amount: row.amount,
          receipt: status === "confirmed" ? (row.receipt ?? null) : null,
        }
      : null;

  return {
    success: true as const,
    quote,
    attempt,
    unavailableReason:
      quote ||
      (attempt &&
        ["starting", "pending", "review", "confirmed"].includes(attempt.status))
        ? undefined
        : row.outcome === "paid"
          ? "This utility invoice is paid."
          : !enabled
            ? "Online utility payments are temporarily unavailable."
            : "Online payment is unavailable for this utility invoice.",
  };
}

async function getCheckout(actor: string, invoiceId: string) {
  const response = await createAdminClient()
    .rpc("get_utility_checkout", {
      p_actor_id: actor,
      p_invoice_id: invoiceId,
    })
    .abortSignal(AbortSignal.timeout(3_000));
  if (response.error) return null;
  if (response.data === null) return "not_found" as const;
  const found = checkoutRow.safeParse(response.data);
  return found.success && found.data.invoice_id === invoiceId
    ? found.data
    : null;
}

export async function applyUtilityPalplussTransaction(
  transaction: PalplussStkTransaction,
  signedReceipt?: string | null,
) {
  if (
    !reference.safeParse(transaction.reference).success ||
    !transaction.reference
  )
    return "unmatched";
  if (
    !transaction.channelId ||
    !utilityPaymentAmount.safeParse(transaction.amount).success
  )
    return "mismatch";
  const receipt = transaction.receipt || signedReceipt;
  const { data, error } = await createAdminClient()
    .rpc("apply_utility_payment", {
      p_merchant_reference: transaction.reference,
      p_provider_transaction_id: transaction.id,
      p_channel_id: transaction.channelId,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
      p_status: transaction.status,
      ...(receipt && { p_receipt: receipt }),
      ...(transaction.updatedAt
        ? { p_occurred_at: transaction.updatedAt }
        : {}),
    })
    .abortSignal(AbortSignal.timeout(3_000));
  const verdict = applyResult.safeParse(data);
  if (error || !verdict.success) return "unavailable";
  return verdict.data.outcome === "unavailable"
    ? "unmatched"
    : verdict.data.outcome;
}

async function poll(
  config: PalplussCollectionConfig,
  attempt: z.infer<typeof pollRow>,
) {
  const found = attempt.provider_transaction_id
    ? await getPalplussTransaction(config, attempt.provider_transaction_id)
    : await findPalplussTransaction(
        config,
        attempt.merchant_reference,
        attempt.channel_id,
      );
  if (
    !found ||
    found.reference !== attempt.merchant_reference ||
    found.channelId !== attempt.channel_id ||
    found.amount !== attempt.amount ||
    found.currency !== attempt.currency ||
    (attempt.phone && found.phone !== attempt.phone) ||
    (config.mode !== "test" && isPalplussTestReceipt(found.receipt))
  )
    return false;

  return ["posted", "already_paid", "updated", "review"].includes(
    await applyUtilityPalplussTransaction(found),
  );
}

export async function readUtilityCheckout(
  actor: string,
  invoiceId: string,
  config: PalplussCollectionConfig | null,
) {
  const current = await getCheckout(actor, invoiceId);
  if (!current || current === "not_found") return current;

  if (
    config &&
    current.status &&
    ["initiating", "pending", "processing", "review"].includes(current.status)
  ) {
    try {
      const result = await createAdminClient()
        .rpc("claim_utility_payment_poll", {
          p_actor_id: actor,
          p_invoice_id: invoiceId,
        })
        .abortSignal(AbortSignal.timeout(2_000));
      const claimed = pollRow
        .extend({ outcome: z.literal("claimed") })
        .safeParse(result.data);
      if (
        !result.error &&
        claimed.success &&
        (await poll(config, claimed.data))
      ) {
        const fresh = await getCheckout(actor, invoiceId);
        if (fresh === "not_found") return fresh;
        return present(fresh ?? current, true);
      }
    } catch {
      // Keep the last recorded state while provider status is unavailable.
    }
  }
  return present(current, config !== null);
}

export async function startUtilityCheckout(
  actor: string,
  invoiceId: string,
  amount: number,
  number: string,
  config: PalplussCollectionConfig,
) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .rpc("prepare_utility_payment", {
      p_actor_id: actor,
      p_invoice_id: invoiceId,
      p_expected_amount: amount,
      p_phone: number,
    })
    .abortSignal(AbortSignal.timeout(3_000));
  if (error) return null;
  if (data === null) return "not_found" as const;
  const parsed = checkoutRow.safeParse(data);
  if (!parsed.success || parsed.data.invoice_id !== invoiceId) return null;
  const row = parsed.data;
  if (row.outcome === "price_changed" || row.outcome === "unavailable")
    return row.outcome;
  if (row.outcome === "created") {
    const {
      attempt_id: id,
      channel_id: channelId,
      merchant_reference: reference,
      phone: reservedPhone,
    } = row;
    if (
      !id ||
      !channelId ||
      !reference ||
      !reservedPhone ||
      reservedPhone !== number ||
      amount !== row.amount ||
      row.currency !== "KES"
    )
      return null;
    try {
      const transaction = await initiatePalplussStk(config, {
        phone: reservedPhone,
        amount: row.amount,
        reference,
        description: "Utility bill",
        channelId,
        idempotencyKey: id,
      });
      if (config.mode !== "test" && isPalplussTestReceipt(transaction.receipt))
        throw new PalplussApiError();
      const binding = await admin
        .rpc("bind_utility_payment", {
          p_attempt_id: id,
          p_provider_transaction_id: transaction.id,
          p_merchant_reference: reference,
          p_channel_id: channelId,
          p_amount: row.amount,
          p_currency: "KES",
        })
        .abortSignal(AbortSignal.timeout(3_000));
      const bound = z
        .object({ outcome: z.literal("bound") })
        .safeParse(binding.data);
      if (!binding.error && bound.success && transaction.status !== "PENDING") {
        await applyUtilityPalplussTransaction(transaction);
      }
    } catch (cause) {
      if (cause instanceof PalplussApiError && cause.definitive) {
        await admin
          .rpc("fail_utility_payment_start", { p_attempt_id: id })
          .abortSignal(AbortSignal.timeout(3_000));
      }
    }
  }
  const fresh = await getCheckout(actor, invoiceId);
  return fresh && fresh !== "not_found" ? present(fresh, true) : fresh;
}

export async function recoverPalplussUtilities(
  config: PalplussCollectionConfig,
) {
  const { data, error } = await createAdminClient()
    .rpc("claim_due_utility_payment_polls", { p_limit: 10 })
    .abortSignal(AbortSignal.timeout(3_000));
  const claimed = pollClaims.safeParse(data);
  if (error || !claimed.success) return null;
  const results = await Promise.allSettled(
    claimed.data.map((value) => {
      const attempt = pollRow.safeParse(value);
      return attempt.success ? poll(config, attempt.data) : false;
    }),
  );
  return {
    checked: results.length,
    reconciled: results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
  };
}
