import "server-only";

import { z } from "zod";
import { SITE_URL } from "@/lib/site/urls";
import { decodePalplussWebhookSecret } from "./palpluss";
import { refundEvidenceId } from "./deposit-refund-evidence";

const liveKey = z.string().regex(/^pp_live_[A-Za-z0-9._-]{12,192}$/);
const accountSchema = z
  .object({
    merchantId: refundEvidenceId,
    channelId: refundEvidenceId,
    dispatchKeyId: refundEvidenceId,
    dispatchApiKey: liveKey,
    readKeyId: refundEvidenceId,
    readApiKey: liveKey,
  })
  .strict()
  .refine(
    (account) =>
      account.dispatchKeyId !== account.readKeyId &&
      account.dispatchApiKey !== account.readApiKey,
  );

const otherAccountLists = z
  .array(
    z.object({
      merchantId: refundEvidenceId,
      channelId: refundEvidenceId.optional(),
      keyId: refundEvidenceId.optional(),
      apiKey: z.string(),
    }),
  )
  .max(8);

export type ProviderPayoutAccount = z.infer<typeof accountSchema>;

/** Private transport configuration, enabled only for the approved platform account. */
export function getProviderPayoutAccount(): ProviderPayoutAccount | null {
  const raw = process.env.PROVIDER_PAYOUT_ACCOUNT;
  if (
    process.env.PROVIDER_PAYOUT_MONITORING_ENABLED !== "true" ||
    !raw ||
    raw.length > 2_000
  )
    return null;

  try {
    const account = accountSchema.parse(JSON.parse(raw));
    const collectionKey = process.env.PALPLUSS_API_KEY?.trim();
    if (
      collectionKey === account.dispatchApiKey ||
      collectionKey === account.readApiKey
    )
      return null;

    for (const configured of [
      process.env.DEPOSIT_REFUND_DISPATCH_ACCOUNTS,
      process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS,
    ]) {
      if (!configured?.trim()) continue;
      if (configured.length > 5_000) return null;
      const others = otherAccountLists.parse(JSON.parse(configured));
      if (
        others.some(
          (other) =>
            other.merchantId === account.merchantId ||
            other.channelId === account.channelId ||
            other.keyId === account.dispatchKeyId ||
            other.keyId === account.readKeyId ||
            other.apiKey === account.dispatchApiKey ||
            other.apiKey === account.readApiKey,
        )
      )
        return null;
    }

    return account;
  } catch {
    return null;
  }
}

export const providerPayoutCallbackPath =
  "/api/payments/palpluss/provider-payout-webhook";

export function getProviderPayoutWebhookSecret() {
  const secret = process.env.PROVIDER_PAYOUT_WEBHOOK_SECRET?.trim() ?? "";
  if (!secret || secret.length > 200) return null;
  const key = decodePalplussWebhookSecret(secret);
  const collectionKey = decodePalplussWebhookSecret(
    process.env.PALPLUSS_WEBHOOK_SECRET?.trim() ?? "",
  );
  return key && !collectionKey?.equals(key) ? secret : null;
}

export function getProviderPayoutCallbackUrl() {
  if (
    process.env.PROVIDER_PAYOUT_DISPATCH_ENABLED !== "true" ||
    !getProviderPayoutWebhookSecret()
  )
    return null;

  try {
    const site = new URL(SITE_URL);
    if (
      site.protocol !== "https:" ||
      site.username ||
      site.password ||
      site.pathname !== "/" ||
      site.search ||
      site.hash
    )
      return null;
    return new URL(providerPayoutCallbackPath, site).href;
  } catch {
    return null;
  }
}

export function getProviderPayoutDispatchAccount() {
  return getProviderPayoutCallbackUrl() ? getProviderPayoutAccount() : null;
}
