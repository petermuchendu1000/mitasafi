/**
 * Customer Dashboard Home
 *
 * Server component that serves as the main entry point for authenticated users:
 *   1. Redirects providers → /dashboard/provider
 *   2. Redirects landlords → /dashboard/landlord
 *   3. Opens My Home for linked residents, with an explicit Services view
 *
 * Customer dashboard includes:
 *   - Active bookings widget (top 3 with status + next action)
 *   - Quick actions (browse, bookings, messages, saved)
 *   - Upcoming schedule (next 3 confirmed/scheduled)
 *   - Spend summary (this month + all-time)
 *   - Activity feed (last 10 notifications)
 *
 * Data fetching: All queries run in parallel via getCustomerDashboardData()
 * for minimum latency. Shell profile data fetched in parallel.
 */

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readOwnedRows } from "@/lib/supabase/read-owned-rows";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import type { UserRole } from "@/types/db-helpers";
import { getPrimaryRoleByHierarchy } from "@/types/db-helpers";
import { getCustomerDashboardData } from "@/lib/services/dashboard";
import { getCachedRoles } from "@/lib/cache/queries";
import { productRoles, normalizeRoleParam } from "@/lib/identity/roles";
import { propertyTeamPath } from "@/lib/security/route-access";
import { tenantHomePath } from "@/lib/tenant/account-link";
import { applicationsPath } from "./applications/history";
import {
  CustomerDashboardShell,
  ActiveBookingsWidget,
  QuickActions,
  UpcomingSchedule,
  SpendSummary,
  ActivityFeed,
  type CustomerShellProfile,
} from "@/components/dashboard/services";

interface DashboardPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  const params = await searchParams;
  const servicesRequested = params.view === "services";
  const activeRoleParam =
    typeof params.activeRole === "string" ? params.activeRole : undefined;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // ── Profile & Roles ───────────────────────────────────────────────────

  const [{ data: profileData }, { roles }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email, phone, avatar_url, primary_role")
      .eq("id", user.id)
      .single(),
    getCachedRoles(),
  ]);

  const profile = profileData as {
    id: string;
    email: string;
    full_name: string | null;
    phone: string | null;
    avatar_url: string | null;
    primary_role: string | null;
  } | null;

  // Mapped back to this page's local shape so its consumers are untouched.
  // productRoles excludes 'admin', which user_roles can hold but this page's
  // role-switcher is not a place to switch into.
  const userRoles: { role: UserRole; is_verified: boolean }[] = productRoles(
    roles,
  ).map((r) => ({ role: r.role, is_verified: r.isVerified }));

  if (userRoles.length === 0) {
    const { data: homes } = await supabase.from("tenant_self").select("id").limit(1);
    if (homes?.length && !servicesRequested) redirect(tenantHomePath);

    if (!homes?.length) {
      const { data: applications } = await supabase
        .from("rental_applications")
        .select("id")
        .eq("applicant_id", user.id)
        .limit(1);
      if (applications?.length) redirect(applicationsPath);

      const { data: assignments } = await supabase
        .from("property_staff")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "active")
        .limit(1);
      redirect(assignments?.length ? propertyTeamPath : "/signup");
    }
  }

  // ── Role Routing ──────────────────────────────────────────────────────

  const allRoles = userRoles.map((r) => r.role);

  // Two checks, not one cast: normalizeRoleParam validates the URL value
  // against the one alias map, and the membership test then confirms the user
  // actually holds it. The previous form cast the raw parameter to UserRole in
  // order to look it up, so the type was asserted before anything checked it.
  const requestedRole = normalizeRoleParam(activeRoleParam);
  const primaryRole = allRoles.length
    ? requestedRole && allRoles.includes(requestedRole)
      ? requestedRole
      : getPrimaryRoleByHierarchy(allRoles)
    : null;

  if (primaryRole === "landlord") {
    redirect("/dashboard/landlord");
  }
  if (primaryRole === "service_provider") {
    redirect("/dashboard/provider");
  }

  if (primaryRole === "tenant" && !servicesRequested) {
    const linkedRows = await readOwnedRows((after) => {
      const query = supabase.from("tenant_self").select("id").order("id").limit(200);
      return after ? query.gt("id", after) : query;
    });
    const tenantIds = linkedRows?.flatMap(({ id }) => id ? [id] : []) ?? [];

    if (tenantIds.length) {
      const day = formatCivil(nairobiToday());
      const { data: currentLeases } = await supabase
        .from("leases")
        .select("id")
        .in("tenant_id", tenantIds)
        .eq("status", "active")
        .lte("start_date", day)
        .or("end_date.is.null,end_date.gte." + day)
        .limit(1);
      if (currentLeases?.length) redirect(tenantHomePath);
    }
  }

  // ── Customer Dashboard Data ───────────────────────────────────────────

  const dashboardData = await getCustomerDashboardData(user.id);
  const userName = profile?.full_name || user.email?.split("@")[0] || "User";

  // Shell profile for sidebar
  const shellProfile: CustomerShellProfile = {
    userId: user.id,
    name: userName,
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount: dashboardData.unreadMessageCount,
  };

  // ── Render ────────────────────────────────────────────────────────────

  return (
    <CustomerDashboardShell profile={shellProfile}>
      {/* Welcome */}
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
          Welcome back, {userName.split(" ")[0]}!
        </h1>
        <p className="text-gray-500 mt-1">
          Here&apos;s what&apos;s happening with your services
        </p>
      </div>

      {/* Quick Actions */}
      <div className="mb-6">
        <QuickActions
          unreadMessageCount={dashboardData.unreadMessageCount}
          savedProvidersCount={dashboardData.savedProvidersCount}
          activeBookingsCount={dashboardData.activeBookingsCount}
        />
      </div>

      {/* Main Grid: Active Bookings + Upcoming Schedule */}
      <div className="grid lg:grid-cols-3 gap-6 mb-6">
        <div className="lg:col-span-2">
          <ActiveBookingsWidget
            bookings={dashboardData.activeBookings}
            totalCount={dashboardData.activeBookingsCount}
          />
        </div>
        <div>
          <UpcomingSchedule bookings={dashboardData.upcomingBookings} />
        </div>
      </div>

      {/* Spend Summary + Activity Feed */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div>
          <SpendSummary data={dashboardData.spendSummary} />
        </div>
        <div className="lg:col-span-2">
          <ActivityFeed events={dashboardData.recentActivity} />
        </div>
      </div>
    </CustomerDashboardShell>
  );
}
