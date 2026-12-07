/**
 * Customer Settings Server Actions
 *
 * Manages notification preferences for service customers (tenants).
 * Reuses the same `user_preferences` table as the provider settings,
 * since preferences are user-level, not role-level.
 *
 * Security model:
 * - Auth via getCachedUser()
 * - User-scoped client enforces RLS (user_preferences + profiles have policies)
 * - Whitelist validation on input (only boolean preference keys)
 * - { success, error? } return pattern
 *
 * DB table: user_preferences (upsert on first write)
 */

"use server";

import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/cache/queries";
import { revalidatePath } from "next/cache";
import { submitAccountErasureRequest } from "@/lib/erasure/request";

// =============================================================================
// TYPES
// =============================================================================

export interface NotificationPreferences {
  email_notifications: boolean;
  sms_notifications: boolean;
  push_notifications: boolean;
}

interface ActionResult {
  success: boolean;
  error?: string;
}

// Allowed preference keys — whitelist for input validation
const ALLOWED_PREFERENCE_KEYS = new Set<keyof NotificationPreferences>([
  "email_notifications",
  "sms_notifications",
  "push_notifications",
]);

// =============================================================================
// GET NOTIFICATION PREFERENCES
// =============================================================================

/**
 * Fetch the authenticated user's notification channel preferences.
 * Returns server-defined defaults if no row exists yet (lazy init via upsert).
 */
export async function getCustomerNotificationPreferences(): Promise<
  NotificationPreferences & { error?: string }
> {
  const defaults: NotificationPreferences = {
    email_notifications: true,
    sms_notifications: true,
    push_notifications: true,
  };

  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { ...defaults, error: "Not authenticated" };
    }

    const supabase = await createClient();

    const { data, error } = await supabase
      .from("user_preferences")
      .select("email_notifications, sms_notifications, push_notifications")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      console.error("[CustomerSettings] Failed to fetch preferences:", error);
      return { ...defaults, error: error.message };
    }

    // No row yet → return defaults (row created on first update via upsert)
    if (!data) {
      return defaults;
    }

    return {
      email_notifications: data.email_notifications ?? true,
      sms_notifications: data.sms_notifications ?? true,
      push_notifications: data.push_notifications ?? true,
    };
  } catch (err) {
    console.error(
      "[CustomerSettings] Unexpected error fetching preferences:",
      err,
    );
    return {
      ...defaults,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// UPDATE NOTIFICATION PREFERENCES
// =============================================================================

/**
 * Update one or more notification channel preferences.
 * Uses UPSERT to create the user_preferences row on first toggle.
 * Input is validated: only known boolean keys are persisted.
 */
export async function updateCustomerNotificationPreferences(
  preferences: Partial<NotificationPreferences>,
): Promise<ActionResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    // Whitelist filter: only persist known boolean preference keys
    const sanitized: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(preferences)) {
      if (
        ALLOWED_PREFERENCE_KEYS.has(key as keyof NotificationPreferences) &&
        typeof value === "boolean"
      ) {
        sanitized[key] = value;
      }
    }

    if (Object.keys(sanitized).length === 0) {
      return { success: false, error: "No valid preferences provided" };
    }

    const supabase = await createClient();

    const { error } = await supabase
      .from("user_preferences")
      .upsert({ user_id: user.id, ...sanitized }, { onConflict: "user_id" });

    if (error) {
      console.error("[CustomerSettings] Failed to update preferences:", error);
      return { success: false, error: error.message };
    }

    revalidatePath("/dashboard/settings");
    return { success: true };
  } catch (err) {
    console.error(
      "[CustomerSettings] Unexpected error updating preferences:",
      err,
    );
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// DELETE ACCOUNT REQUEST
// =============================================================================

export async function requestAccountDeletion(
  confirmation: string,
): Promise<ActionResult> {
  return submitAccountErasureRequest(confirmation);
}
