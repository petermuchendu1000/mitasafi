/** Landlord profile, property preferences and reference settings. */

import type { Metadata } from "next";
import { readAccountErasureRequest } from "@/lib/erasure/request-status";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import { legacyOverdueSummaryStatus } from "@/lib/landlord/rent-status";
import { createClient } from "@/lib/supabase/server";
import { SettingsClient } from "./SettingsClient";

export const metadata: Metadata = {
  title: "Settings | MitaSafi",
};

export default async function LandlordSettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const userId = user?.id ?? "";

  const [
    { data: profile },
    { data: prefs, error: prefsError },
    { data: settings, error: settingsError },
    { data: lateFeeRules, error: lateFeesError },
    { data: buildings },
    { data: payouts, error: payoutsError },
    { data: sampleUnitRow },
    { data: billing, error: billingError },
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
    // Use a unit in the reference preview when one is available.
    supabase
      .from("units")
      .select("unit_number")
      .eq("landlord_id", userId)
      .limit(1)
      .maybeSingle(),
    supabase
      .from("landlord_rent_billing")
      .select("starts_on")
      .eq("landlord_id", userId)
      .maybeSingle(),
    isAccountDataExportEnabled(),
  ]);

  const settingsMissing = Boolean(settingsError);

  return (
    <SettingsClient
      settingsMissing={settingsMissing}
      overdueSummaryStatus={legacyOverdueSummaryStatus(
        billing?.starts_on ?? null,
        Boolean(billingError),
      )}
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
      channels={
        prefsError
          ? null
          : {
              email_notifications: prefs?.email_notifications ?? true,
              sms_notifications: prefs?.sms_notifications ?? true,
              push_notifications: prefs?.push_notifications ?? true,
            }
      }
      settings={(settings as Record<string, unknown> | null) ?? null}
      lateFeeRules={
        lateFeesError
          ? null
          : (lateFeeRules ?? []).map((r) => ({
              id: r.id,
              enabled: r.enabled,
              fee_type: r.fee_type,
              amount: r.amount === null ? null : Number(r.amount),
              percentage: r.percentage === null ? null : Number(r.percentage),
              grace_period_days: r.grace_period_days,
              applies_to: r.applies_to,
              all_properties: r.all_properties,
              building_ids: r.building_ids ?? [],
            }))
      }
      buildings={(buildings ?? []).map((b) => ({ id: b.id, name: b.name }))}
      payoutDestinations={
        payoutsError
          ? null
          : ((payouts ??
              []) as unknown as import("@/lib/landlord/payment-instructions").PayoutDestination[])
      }
      sampleUnit={sampleUnitRow?.unit_number ?? null}
    />
  );
}
