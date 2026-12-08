"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  refundSourceId,
  refundSourceReference,
  refundSourcesPath,
} from "./source-view";

const target = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("verify"),
    landlordId: refundSourceId,
    sourceId: refundSourceId.nullable(),
  }),
  z.object({
    action: z.literal("suspend"),
    landlordId: refundSourceId,
    sourceId: refundSourceId,
    merchantId: refundSourceId,
  }),
]);

const result = z.object({
  outcome: z.enum([
    "verified",
    "suspended",
    "duplicate",
    "conflict",
    "unavailable",
    "invalid",
  ]),
  id: refundSourceId.optional(),
});

export type RefundSourceTarget = z.infer<typeof target>;
export type RefundSourceState = { error?: string; success?: string };

const uncertain = {
  error:
    "Couldn’t confirm the change. Refresh to check the current funding account.",
};

export async function reviewDepositRefundSource(
  scope: RefundSourceTarget,
  _state: RefundSourceState,
  form: FormData,
): Promise<RefundSourceState> {
  const parsed = target.safeParse(scope);
  if (!parsed.success) return uncertain;
  const { action, landlordId, sourceId } = parsed.data;
  if (form.getAll("confirm").length !== 1 || form.get("confirm") !== "yes") {
    return {
      error:
        action === "suspend"
          ? "Confirm the suspension."
          : "Confirm the funding authorization.",
    };
  }

  let merchantId: string;
  let reference: string | undefined;
  if (parsed.data.action === "verify") {
    const merchant = refundSourceId.safeParse(form.get("merchant"));
    if (!merchant.success || form.getAll("merchant").length !== 1)
      return { error: "Enter the Palpluss merchant UUID." };
    const evidence = refundSourceReference.safeParse(form.get("reference"));
    if (!evidence.success || form.getAll("reference").length !== 1)
      return {
        error:
          "Enter a provider verification reference using letters, numbers, dots, hyphens or underscores.",
      };
    merchantId = merchant.data;
    reference = evidence.data;
  } else {
    merchantId = parsed.data.merchantId;
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return {
        error: "Your admin session couldn’t be verified. Sign in again.",
      };

    const response = await createAdminClient()
      .rpc("review_lease_deposit_refund_source", {
        p_actor_id: userId,
        p_landlord_id: landlordId,
        p_merchant_id: merchantId,
        p_action: action,
        ...(sourceId && { p_expected_source_id: sourceId }),
        ...(reference && { p_verification_reference: reference }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const saved = result.safeParse(response.data);
    if (response.error || !saved.success) return uncertain;

    switch (saved.data.outcome) {
      case "verified":
      case "suspended":
      case "duplicate":
        if (
          !saved.data.id ||
          (action === "suspend" && saved.data.id !== sourceId) ||
          (saved.data.outcome !== "duplicate" &&
            saved.data.outcome !==
              (action === "verify" ? "verified" : "suspended"))
        )
          return uncertain;
        revalidatePath(refundSourcesPath);
        return {
          success:
            action === "verify"
              ? "Funding account verified."
              : "Funding account suspended.",
        };
      case "conflict":
        return {
          error:
            "The current source changed or this merchant is already linked. Refresh and review the account again.",
        };
      case "unavailable":
        return {
          error:
            "This landlord or funding account is no longer available. Refresh to check its status.",
        };
      case "invalid":
        return {
          error: "Check the merchant UUID and provider verification reference.",
        };
    }
  } catch {
    return uncertain;
  }
}
