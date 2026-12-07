import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { getCachedUser } from "@/lib/cache/queries";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  providerComparisonFlag,
  providerComparisonSettings,
} from "./definitions";

const accountSessionCookie = /^sb-[\w-]+-auth-token(?:\.\d+)?$/;
const bucketSize = 2 ** 32;
const rolloutReadTimeoutMs = 2_000;

async function readRolloutPercentage() {
  let settings = providerComparisonSettings();
  try {
    const { data, error } = await createAdminClient()
      .from("feature_flags")
      .select("is_enabled,rollout_percentage")
      .eq("flag_key", providerComparisonFlag.key)
      .abortSignal(AbortSignal.timeout(rolloutReadTimeoutMs))
      .maybeSingle();

    // A missing row or failed read keeps this existing, optional UI available.
    if (!error && data) settings = providerComparisonSettings(data);
  } catch {
    // A failed lookup preserves the existing browse experience.
  }
  return settings.isEnabled ? settings.rolloutPercentage : 0;
}

/**
 * Evaluate the comparison UI on the current browse request. The optional
 * feature never grants access to a provider or changes who can book one.
 */
export async function isProviderComparisonEnabled(): Promise<boolean> {
  const percentage = await readRolloutPercentage();
  if (percentage === 0) return false;
  if (percentage === 100) return true;

  try {
    const cookieStore = await cookies();
    // A cookie only tells us whether auth is worth calling. Supabase verifies
    // the account and supplies the ID that makes rollout membership stable.
    if (
      !cookieStore.getAll().some(({ name }) => accountSessionCookie.test(name))
    ) {
      return false;
    }

    const { user, error } = await getCachedUser();
    const userId = error || user?.is_anonymous ? null : sanitizeUUID(user?.id);
    if (!userId) return false;

    const bucket = createHash("sha256")
      .update(`${providerComparisonFlag.key}:${userId}`)
      .digest()
      .readUInt32BE(0);

    // An increased percentage adds accounts while keeping those already in.
    return bucket < (percentage / 100) * bucketSize;
  } catch {
    // An unverified or unavailable identity has no partial-rollout assignment.
    return false;
  }
}
