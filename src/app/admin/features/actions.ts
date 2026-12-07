"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  getFeatureFlagDefinition,
  type FeatureFlagKey,
} from "@/lib/feature-flags/definitions";
import { saveAdminFeatureFlag } from "@/lib/services/admin-feature-flags";
import { featureHref, featuresPath } from "./feature-view";

export type RolloutState = { error?: string; stale?: boolean; saved?: boolean };

export async function changeRollout(
  key: FeatureFlagKey,
  revision: number,
  _previous: RolloutState,
  form: FormData,
): Promise<RolloutState> {
  const definition = getFeatureFlagDefinition(key);
  if (!definition) return { error: "This feature is unavailable." };

  const percentage =
    definition.mode === "rollout"
      ? form.get("percentage")
      : String(definition.defaultPercentage);
  const reason = form.get("reason");
  if (
    typeof percentage !== "string" ||
    !/^\d{1,3}$/.test(percentage) ||
    Number(percentage) > 100
  ) {
    return { error: "Enter a whole percentage from 0 to 100." };
  }
  if (
    typeof reason !== "string" ||
    !reason.trim() ||
    reason.trim().length > 300 ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(reason.trim())
  ) {
    return { error: "Enter a reason of up to 300 characters on one line." };
  }
  const outcome = await saveAdminFeatureFlag({
    key,
    revision,
    enabled: form.get("enabled") === "yes",
    percentage: Number(percentage),
    reason,
  });
  if (outcome === "updated" || outcome === "unchanged") {
    revalidatePath(featuresPath);
    revalidatePath(featureHref(key));
    for (const path of definition.affectedPaths) revalidatePath(path);
    if (definition.mode === "switch") return { saved: true };
    redirect(featureHref(key));
  }
  if (outcome === "stale" || outcome === "not_found") {
    return {
      error:
        definition.mode === "rollout"
          ? "This rollout changed while you were editing. Reload the saved settings before trying again."
          : "This feature changed while you were editing. Reload to see its current status.",
      stale: true,
    };
  }
  if (outcome === "denied")
    return { error: "Your admin session couldn’t be verified. Sign in again." };
  return {
    error:
      definition.mode === "rollout"
        ? "Couldn’t confirm the update. Reload to check the current rollout."
        : "Couldn’t confirm the update. Reload to check the current status.",
    stale: true,
  };
}
