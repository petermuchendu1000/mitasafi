import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { DashboardHeader, SavedSearchesList } from "@/components/dashboard";
import type { UserRole } from "@/types/db-helpers";
import { getCachedRoles } from "@/lib/cache/queries";
import { primaryRoleOf, productRoles } from "@/lib/identity/roles";
import { searchAlertSmsConfigured } from "@/lib/search-alerts/delivery-provider";
import { savedSearchColumns, type SavedSearch } from "@/lib/search-alerts/view";

export const metadata: Metadata = {
  title: "Saved searches | MitaSafi",
  description: "Manage your saved rental searches and alerts.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default async function SavedSearchesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    redirect(`/login?redirectTo=${encodeURIComponent("/dashboard/searches")}`);

  const [{ data: profile }, { roles }, { data: searches, error }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("full_name,avatar_url")
        .eq("id", user.id)
        .maybeSingle(),
      getCachedRoles(),
      supabase
        .from("search_alerts")
        .select(savedSearchColumns)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .returns<SavedSearch[]>(),
    ]);
  const userRoles: { role: UserRole; is_verified: boolean }[] = productRoles(
    roles,
  ).map((role) => ({ role: role.role, is_verified: role.isVerified }));

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/properties"
            className="inline-flex min-h-11 items-center rounded text-xl font-bold text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            MitaSafi
          </Link>
          <DashboardHeader
            userName={
              profile?.full_name || user.email?.split("@")[0] || "Account"
            }
            userEmail={user.email ?? ""}
            avatarUrl={profile?.avatar_url}
            currentRole={primaryRoleOf(roles) ?? "tenant"}
            allRoles={userRoles}
          />
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-gray-200 pb-5">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-gray-950">
              Saved searches
            </h1>
            <p className="text-sm leading-relaxed text-gray-600">
              Manage alerts for rentals that match your searches.
            </p>
          </div>
          <Link
            href="/properties"
            className="action-primary inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <Plus size={16} aria-hidden="true" />
            New search
          </Link>
        </div>
        {error ? (
          <section
            className="space-y-2 rounded-xl border border-gray-200 bg-white p-5"
            aria-labelledby="saved-search-error"
          >
            <h2
              id="saved-search-error"
              className="text-lg font-semibold text-gray-900"
            >
              We couldn’t load your saved searches
            </h2>
            <Link
              href="/dashboard/searches"
              className="inline-flex min-h-11 items-center rounded text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              Try again
            </Link>
          </section>
        ) : (
          <SavedSearchesList
            searches={searches ?? []}
            smsAvailable={searchAlertSmsConfigured()}
          />
        )}
      </main>
    </div>
  );
}
