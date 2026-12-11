/**
 * Customer Settings Page
 *
 * Server component that fetches notification preferences, then renders
 * the interactive CustomerSettingsClient component.
 *
 * Follows the same server→client handoff pattern as provider/settings/page.tsx.
 */

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCachedUser } from "@/lib/cache/queries";
import { getAccountErasureRequest } from "@/lib/erasure/request";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import { getCustomerNotificationPreferences } from "./actions";
import { CustomerSettingsClient } from "./CustomerSettingsClient";
import {
  CustomerDashboardShell,
  type CustomerShellProfile,
} from "@/components/dashboard/services";
import {
  getCustomerUnreadMessageCount,
  getCustomerProfile,
} from "@/lib/services/dashboard";

export const metadata: Metadata = {
  title: "Settings | MitaSafi",
};

export default async function CustomerSettingsPage() {
  // ── Auth ────────────────────────────────────────────────────────────────
  const { user, error: authError } = await getCachedUser();
  if (authError || !user) {
    redirect("/login?redirectTo=/dashboard/settings");
  }

  // ── Data (parallel fetch) ───────────────────────────────────────────────
  const [
    preferences,
    unreadMessageCount,
    profileResult,
    closureRequest,
    showAccountData,
  ] = await Promise.all([
    getCustomerNotificationPreferences(),
    getCustomerUnreadMessageCount(user.id),
    getCustomerProfile(user.id),
    getAccountErasureRequest(user.id),
    isAccountDataExportEnabled(),
  ]);

  const profile = profileResult.profile;
  const google =
    user.identities?.some((identity) => identity.provider === "google") ??
    (user.app_metadata.provider === "google" ||
      (Array.isArray(user.app_metadata.providers) &&
        user.app_metadata.providers.includes("google")));
  const verifiedPhone =
    user.phone_confirmed_at &&
    user.phone &&
    /^\+?254[17]\d{8}$/.test(user.phone)
      ? user.phone.slice(-4)
      : null;

  // Build shell profile
  const shellProfile: CustomerShellProfile = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "User",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <CustomerDashboardShell profile={shellProfile}>
      <CustomerSettingsClient
        signInMethods={{ google, phoneLastFour: verifiedPhone }}
        closureRequest={closureRequest}
        showAccountData={showAccountData}
        initialPreferences={{
          email_notifications: preferences.email_notifications,
          sms_notifications: preferences.sms_notifications,
          push_notifications: preferences.push_notifications,
        }}
      />
    </CustomerDashboardShell>
  );
}
