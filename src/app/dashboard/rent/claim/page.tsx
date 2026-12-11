import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import {
  tenantClaimLoginPath,
  tenantHomePath,
} from "@/lib/tenant/account-link";
import { ClaimHomeForm } from "./ClaimHomeForm";

export const metadata: Metadata = {
  title: "Link your home | MitaSafi",
  robots: { index: false },
};

export default async function ClaimHomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(tenantClaimLoginPath);

  const [{ data: profile }, unreadMessageCount] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
  ]);

  return (
    <CustomerDashboardShell
      profile={{
        userId: user.id,
        name: profile?.full_name || user.email?.split("@")[0] || "You",
        email: profile?.email || user.email || "",
        avatarUrl: profile?.avatar_url ?? null,
        unreadMessageCount,
      }}
    >
      <div className="max-w-lg space-y-3">
        <Link
          href={tenantHomePath}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <ArrowLeft size={16} aria-hidden="true" /> My home
        </Link>
        <ClaimHomeForm email={user.email ?? null} />
      </div>
    </CustomerDashboardShell>
  );
}
