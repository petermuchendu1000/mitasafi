import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getProviderWithProfile } from "@/lib/cache/queries";
import { getAccountErasureRequest } from "@/lib/erasure/request";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import { getNotificationPreferences } from "./actions";
import { SettingsClient } from "./SettingsClient";
import styles from "./settings.module.css";

export const metadata: Metadata = {
  title: "Settings | MitaSafi Provider",
  robots: { index: false, follow: false },
};

const settingsPath = "/dashboard/provider/settings";

export default async function SettingsPage() {
  const { user } = await getCachedUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(settingsPath)}`);

  const [{ data }, { error, ...preferences }, closureRequest, showAccountData] =
    await Promise.all([
      getProviderWithProfile(user.id),
      getNotificationPreferences(),
      getAccountErasureRequest(user.id),
      isAccountDataExportEnabled(),
    ]);
  if (!data?.hasProviderRole) return null;

  const { provider } = data;
  const visibility =
    provider.account_status === "active" && provider.is_active
      ? "visible"
      : provider.account_status === "deactivated" && !provider.is_active
        ? "paused"
        : provider.account_status === "pending_verification"
          ? "in-review"
          : provider.account_status === "rejected"
            ? "resubmit"
            : provider.account_status === "pending"
              ? "needs-verification"
              : "hidden";

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="settings-title"
    >
      <header className={headerStyles.heading}>
        <Link href="/dashboard/provider" className={headerStyles.back}>
          <ArrowLeft size={16} aria-hidden="true" /> Dashboard
        </Link>
        <h1 id="settings-title">Settings</h1>
      </header>
      <SettingsClient
        closureRequest={closureRequest}
        showAccountData={showAccountData}
        initialPreferences={error ? null : preferences}
        signInPhone={user.phone ? `+${user.phone.replace(/^\+/, "")}` : null}
        signInEmail={user.email ?? null}
        visibility={visibility}
      />
    </article>
  );
}
