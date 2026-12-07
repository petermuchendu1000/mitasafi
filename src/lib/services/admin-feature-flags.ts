import "server-only";

import { z } from "zod";
import {
  featureFlagSettings,
  getFeatureFlagDefinition,
  type FeatureFlagKey,
} from "@/lib/feature-flags/definitions";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

const flagKey = z.custom<FeatureFlagKey>(
  (key) =>
    typeof key === "string" && getFeatureFlagDefinition(key) !== undefined,
);
const revision = z.number().int().min(1).max(2_147_483_647);
const rollout = z.number().int().min(0).max(100);
const versionTime = z.string().datetime({ offset: true });
const columnList =
  "id,flag_key,is_enabled,rollout_percentage,revision,updated_at";

const settingRow = z.object({
  id: z.string().uuid(),
  flag_key: flagKey,
  is_enabled: z.boolean().nullable(),
  rollout_percentage: rollout.nullable(),
  revision,
  updated_at: versionTime.nullable(),
});

export type AdminFlag = {
  key: z.infer<typeof flagKey>;
  enabled: boolean;
  percentage: number;
  revision: number;
  updatedAt: string | null;
};

const historyFlag = z
  .enum(["true", "false"])
  .transform((value) => value === "true");
const historyPercentage = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(rollout);
const historyRow = z.object({
  id: z.string().uuid(),
  created_at: versionTime.nullable(),
  previous_enabled: historyFlag,
  previous_rollout: historyPercentage,
  enabled: historyFlag,
  rollout: historyPercentage,
  reason: z.string().trim().min(1),
});

export type FlagChange = z.infer<typeof historyRow>;
type FeatureFlagResult =
  | { kind: "missing" | "error" }
  | {
      kind: "found";
      flag: AdminFlag;
      changes: FlagChange[] | null;
      hasOlderChanges: boolean;
    };

const maxHistory = 20;

export async function getAdminFeatureFlag(
  key: string,
  includeHistory = false,
): Promise<FeatureFlagResult> {
  const definition = getFeatureFlagDefinition(key);
  if (!definition) return { kind: "missing" };
  try {
    const { userId, error } = await requireAdmin();
    if (error || !userId) return { kind: "error" };
    const client = createAdminClient();
    const row = await client
      .from("feature_flags")
      .select(columnList)
      .eq("flag_key", key)
      .maybeSingle();
    if (row.error) {
      console.error(
        "[Admin features] Configuration unavailable",
        row.error.code,
      );
      return { kind: "error" };
    }
    if (!row.data) return { kind: "missing" };
    const parsed = settingRow.safeParse(row.data);
    if (!parsed.success) return { kind: "error" };
    const value = parsed.data;
    const settings = featureFlagSettings(definition, value);
    const flag = {
      key: value.flag_key,
      enabled: settings.isEnabled,
      percentage: settings.rolloutPercentage,
      revision: value.revision,
      updatedAt: value.updated_at,
    };
    if (!includeHistory)
      return { kind: "found", flag, changes: [], hasOlderChanges: false };

    const history = await client
      .from("audit_log")
      .select(
        `id,created_at,
      previous_enabled:details->>previous_enabled,previous_rollout:details->>previous_rollout,
      enabled:details->>enabled,rollout:details->>rollout,reason:details->>reason`,
      )
      .eq("entity_type", "feature_flag")
      .eq("entity_id", value.id)
      .eq("action", "feature_flag_updated")
      .order("created_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(maxHistory + 1);
    const changes = z.array(historyRow).safeParse(history.data);
    return {
      kind: "found",
      flag,
      changes:
        !history.error && changes.success
          ? changes.data.slice(0, maxHistory)
          : null,
      hasOlderChanges: changes.success && changes.data.length > maxHistory,
    };
  } catch {
    return { kind: "error" };
  }
}

export const flagChangeSchema = z.object({
  key: flagKey,
  revision,
  enabled: z.boolean(),
  percentage: rollout,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u),
});

export async function saveAdminFeatureFlag(
  input: z.infer<typeof flagChangeSchema>,
) {
  const checked = flagChangeSchema.safeParse(input);
  if (!checked.success) return "invalid" as const;
  const { key, revision, enabled, percentage, reason } = checked.data;
  const definition = getFeatureFlagDefinition(key);
  if (
    !definition ||
    (definition.mode === "switch" &&
      percentage !== definition.defaultPercentage)
  ) {
    return "invalid" as const;
  }
  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return "denied" as const;
    const { data, error } = await createAdminClient().rpc(
      "update_admin_feature_flag",
      {
        p_admin_id: userId,
        p_flag_key: key,
        p_expected_revision: revision,
        p_enabled: enabled,
        p_rollout_percentage: percentage,
        p_reason: reason,
      },
    );
    if (error) {
      console.error("[Admin features] Update failed", error.code);
      return "error" as const;
    }
    if (
      data === "updated" ||
      data === "unchanged" ||
      data === "stale" ||
      data === "not_found"
    )
      return data;
  } catch {
    return "error" as const;
  }
  return "error" as const;
}
