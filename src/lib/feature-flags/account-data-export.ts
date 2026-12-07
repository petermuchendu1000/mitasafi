import "server-only";

import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountDataExportFlag, featureFlagSettings } from "./definitions";

export const isAccountDataExportEnabled = cache(async () => {
  try {
    const { data, error } = await createAdminClient()
      .from("feature_flags")
      .select("is_enabled,rollout_percentage")
      .eq("flag_key", accountDataExportFlag.key)
      .abortSignal(AbortSignal.timeout(2_000))
      .maybeSingle();

    // Require an explicit saved activation. A missing migration, a read
    // failure, or an invalid setting never opens the export.
    return !error && featureFlagSettings(accountDataExportFlag, data).isEnabled;
  } catch {
    return false;
  }
});
