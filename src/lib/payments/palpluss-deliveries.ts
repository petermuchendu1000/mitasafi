import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { applyBookingPalplussTransaction } from "@/lib/services/palpluss-booking-collections";
import {
  getPalplussTransaction,
  isPalplussTestReceipt,
  parsePalplussTransaction,
  type PalplussCollectionConfig,
  type PalplussStkTransaction,
} from "./palpluss";
import { applyRentPalplussTransaction } from "./palpluss-rent";
import { applyUtilityPalplussTransaction } from "./palpluss-utilities";
import { applyDepositPalplussTransaction } from "./palpluss-deposits";

const recordCollection = {
  R: applyRentPalplussTransaction,
  U: applyUtilityPalplussTransaction,
  B: applyBookingPalplussTransaction,
  D: applyDepositPalplussTransaction,
};

export async function savePalplussDelivery(
  id: string,
  signed: PalplussStkTransaction,
) {
  const evidence = {
    id: signed.id,
    type: signed.type,
    status: signed.status,
    amount: signed.amount,
    currency: signed.currency,
    external_reference: signed.reference,
    mpesa_receipt: signed.receipt,
    tenant_id: signed.tenantId,
    channel_id: signed.channelId,
    updated_at: signed.updatedAt,
  };
  const { error } = await createAdminClient()
    .from("palpluss_webhook_deliveries")
    .upsert({ id, evidence }, { onConflict: "id", ignoreDuplicates: true })
    .abortSignal(AbortSignal.timeout(1_300));
  return !error;
}

export async function processPalplussDelivery(
  config: PalplussCollectionConfig,
  id: string,
  signed: PalplussStkTransaction,
) {
  const recorded = await getPalplussTransaction(config, signed.id);
  if (
    signed.reference !== recorded.reference ||
    signed.amount !== recorded.amount ||
    signed.currency !== recorded.currency ||
    (signed.channelId &&
      recorded.channelId &&
      signed.channelId !== recorded.channelId) ||
    (signed.tenantId &&
      recorded.tenantId &&
      signed.tenantId !== recorded.tenantId) ||
    (signed.phone && recorded.phone && signed.phone !== recorded.phone)
  )
    return false;
  if (recorded.status === "PENDING" || recorded.status === "PROCESSING")
    return false;
  const signedReceipt =
    signed.status === "SUCCESS" && recorded.status === "SUCCESS"
      ? signed.receipt
      : null;
  if (signedReceipt && recorded.receipt && signedReceipt !== recorded.receipt)
    return false;
  if (
    config.mode === "live" &&
    [signedReceipt, recorded.receipt].some(isPalplussTestReceipt)
  )
    return false;
  if (recorded.status === "SUCCESS" && !recorded.receipt && !signedReceipt)
    return false;
  const prefix = recorded.reference?.[0] as
    | keyof typeof recordCollection
    | undefined;
  const isLeasePayment = prefix === "R" || prefix === "U" || prefix === "D";
  const transaction = {
    ...recorded,
    updatedAt:
      recorded.updatedAt ??
      (isLeasePayment && recorded.status !== signed.status
        ? null
        : signed.updatedAt),
  };
  const process = prefix && recordCollection[prefix];
  const outcome = process
    ? await process(transaction, signedReceipt)
    : "unmatched";
  if (
    ![
      "posted",
      "linked",
      "already_paid",
      "updated",
      "review",
      "settled",
      "failed",
      "duplicate",
      "unmatched",
    ].includes(outcome)
  )
    return false;
  const { error } = await createAdminClient()
    .from("palpluss_webhook_deliveries")
    .update({ completed_at: new Date().toISOString(), evidence: null })
    .eq("id", id)
    .is("completed_at", null)
    .abortSignal(AbortSignal.timeout(1_300));
  return !error;
}

export async function recoverPalplussDeliveries(
  config: PalplussCollectionConfig,
) {
  const { data, error } = await createAdminClient().rpc(
    "claim_palpluss_webhook_deliveries",
    { p_limit: 6 },
  );
  if (error) return null;
  const rows = data ?? [];
  const results = await Promise.allSettled(
    rows.map(({ id, evidence }) => {
      const signed = parsePalplussTransaction(evidence);
      return signed ? processPalplussDelivery(config, id, signed) : false;
    }),
  );
  return {
    checked: rows.length,
    reconciled: results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
  };
}
