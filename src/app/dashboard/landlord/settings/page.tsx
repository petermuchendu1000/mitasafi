/**
 * Landlord settings.
 *
 * SEVEN TABS, AND WHY EACH ONE IS HERE
 *   General      the feature switches, each marked with whether it is in force
 *   Caretakers   the people who look after the blocks, and what they may see
 *   Late fee     the default policy applied to new leases
 *   Notifications what MitaSafi would tell you, and tell your tenants
 *   Billing      who carries the transaction fee
 *   Bank         what MitaSafi does and does not do with your money
 *   Integrations what is connected
 *
 * IF THE MIGRATION IS NOT APPLIED YET
 *   landlord_settings and property_staff ship in 20260356000000, applied to
 *   production separately. Missing them is handled rather than thrown: the
 *   profile section still works and the rest says plainly it is not switched
 *   on, instead of a 500.
 */

import type { Metadata } from "next";
import { readAccountErasureRequest } from "@/lib/erasure/request-status";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import { createClient } from "@/lib/supabase/server";
import { SettingsClient } from "./SettingsClient";

export const metadata: Metadata = {
  title: "Settings | MitaSafi",
};

const MISSING_TABLE = new Set(["42P01", "PGRST205", "PGRST106"]);

export default async function LandlordSettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const userId = user?.id ?? "";

  const [
    { data: profile },
    { data: prefs },
    { data: settings, error: settingsError },
    { data: lateFeeRules },
    { data: buildings },
    { data: payouts },
    { data: sampleUnitRow },
    showAccountData,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "full_name, email, phone, primary_role, is_verified, verification_level, created_at, requested_at:metadata->deletion_requested_at",
      )
      .eq("id", userId)
      .maybeSingle(),
    supabase
      .from("user_preferences")
      .select("email_notifications, sms_notifications, push_notifications")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("landlord_settings")
      .select("*")
      .eq("landlord_id", userId)
      .maybeSingle(),
    supabase
      .from("late_fee_rules")
      .select("*")
      .eq("landlord_id", userId)
      .order("created_at", { ascending: true }),
    supabase
      .from("buildings")
      .select("id, name")
      .eq("landlord_id", userId)
      .order("name"),
    supabase
      .from("landlord_payout_methods")
      .select("*")
      .eq("landlord_id", userId)
      .order("created_at", { ascending: true }),
    // One real unit, so the preview shows the reference a tenant will type
    // rather than a placeholder.
    supabase
      .from("units")
      .select("unit_number")
      .eq("landlord_id", userId)
      .limit(1)
      .maybeSingle(),
    isAccountDataExportEnabled(),
  ]);

  const settingsMissing = MISSING_TABLE.has(settingsError?.code ?? "");

  return (
    <SettingsClient
      settingsMissing={settingsMissing}
      showAccountData={showAccountData}
      profile={{
        fullName: profile?.full_name ?? "",
        email: profile?.email ?? user?.email ?? "",
        phone: profile?.phone ?? "",
        role: profile?.primary_role ?? "landlord",
        isVerified: profile?.is_verified ?? false,
        verificationLevel: profile?.verification_level ?? null,
        memberSince: profile?.created_at ?? null,
        closureRequest: profile
          ? readAccountErasureRequest(profile.requested_at)
          : null,
      }}
      channels={{
        email_notifications: prefs?.email_notifications ?? true,
        sms_notifications: prefs?.sms_notifications ?? true,
        push_notifications: prefs?.push_notifications ?? true,
      }}
      settings={(settings as Record<string, unknown> | null) ?? null}
      lateFeeRules={(lateFeeRules ?? []).map((r) => ({
        id: r.id,
        enabled: r.enabled,
        fee_type: r.fee_type,
        amount: r.amount === null ? null : Number(r.amount),
        percentage: r.percentage === null ? null : Number(r.percentage),
        grace_period_days: r.grace_period_days,
        applies_to: r.applies_to,
        all_properties: r.all_properties,
        building_ids: r.building_ids ?? [],
      }))}
      buildings={(buildings ?? []).map((b) => ({ id: b.id, name: b.name }))}
      payoutDestinations={
        (payouts ??
          []) as unknown as import("@/lib/landlord/payment-instructions").PayoutDestination[]
      }
      sampleUnit={sampleUnitRow?.unit_number ?? null}
    />
  );
}
