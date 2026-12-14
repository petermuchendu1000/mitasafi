/**
 * Landlord dashboard — the overview.
 *
 * WHAT THIS REPLACES
 *   The page opened with:
 *
 *     // In production, these would be real database queries
 *     // For now, we'll use placeholder data to demonstrate the UI
 *     const stats = { totalProperties: 3, totalUnits: 12, occupiedUnits: 10,
 *                     occupancyRate: 83, totalTenants: 10,
 *                     rentCollected: 285000, rentExpected: 350000,
 *                     collectionRate: 81, ... };
 *
 *   — ten invented numbers, plus three invented activity entries naming a
 *   "Sunrise Apartments" and a "John Mwangi" who do not exist, plus a hardcoded
 *   "+2 this month" on the tenants tile. Every landlord who had ever signed in
 *   saw the same fiction, including one with an empty account. It is the first
 *   screen after login, and it was the least true screen in the product.
 *
 *   The "Attention Needed" alerts keyed off those invented numbers too, so the
 *   page could warn a landlord about rent arrears they did not have.
 *
 * WHAT IT DOES NOW
 *   Seven queries, all scoped to this landlord, rolled up by
 *   src/lib/landlord/portfolio.ts — which shares its period rules with the
 *   building detail page so the two cannot disagree about what is due.
 *
 * TWO THINGS WORTH KNOWING ABOUT THE NUMBERS
 *   Occupancy is counted from the unit rows, not from buildings.total_units —
 *   that is a stored counter with no trigger maintaining it.
 *
 *   Collection rate is absent, not zero, when nothing is due. A landlord with
 *   buildings but no leases yet is not collecting 0% of their rent, and the
 *   arrears alert must not fire at them.
 *
 * STILL NOT REAL ON THIS PAGE
 *   Nothing. Every figure and every row below comes from a query. The one thing
 *   removed rather than wired is the "+2 this month" trend on the tenants tile:
 *   it was a literal string, and leases carry created_at but tenancies starting
 *   and ending in a month is a different question from rows inserted in it.
 *   Rather than compute something that looks like a trend and is not one, the
 *   tile now says how many units those tenants occupy.
 */

import { createClient } from "@/lib/supabase/server";
import {
  Users,
  Wallet,
  Clock,
  FileText,
  Wrench,
  AlertCircle,
  Megaphone,
  Home,
  MessageSquare,
  CalendarClock,
  ChevronRight,
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import {
  rollUpPortfolio,
  mergeActivity,
  relativeTime,
  endsWithin,
  LIVE_LEASE_STATUSES,
  type ActivityItem,
  type PortfolioLease,
} from "@/lib/landlord/portfolio";
import { formatKes, formatKesCompact } from "@/lib/landlord/labels";
import workspace from "../workspace.module.css";

/**
 * How many rows the activity feed shows.
 *
 * Five, not eight. This is a summary on the way to somewhere else, and on a
 * phone each row is about 80px: eight of them were 640px of scroll between
 * the figures and the quick actions. A landlord who wants the full history
 * goes to the page the row links to.
 *
 * The number is named rather than written at the call site so a test can
 * assert on it, and so the next person changing it reads this first.
 */
const ACTIVITY_ROWS = 5;

/** PostgREST returns numeric as a string; null must not quietly become 0. */
function num(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

interface LeaseRow {
  id: string;
  unit_id: string;
  tenant_id: string;
  status: string;
  start_date: string;
  end_date: string | null;
  monthly_rent: number | string | null;
  created_at: string | null;
  tenants: { full_name: string } | null;
}

interface PaymentRow {
  id: string;
  lease_id: string;
  amount: number | string | null;
  payment_type: string;
  period_year: number | null;
  period_month: number | null;
  payment_date: string;
  confirmed_at: string | null;
}

export default async function LandlordDashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const landlordId = user?.id ?? "";

  const [
    { data: profileData },
    { data: buildingRows },
    { data: unitRows },
    { data: maintenanceRows },
    { data: inquiryRows },
    billing,
  ] = await Promise.all([
    supabase
      .from("profiles")
      // Filtered by `user.id` and not by the `landlordId` alias below on
      // purpose. src/__tests__/profile-read-scope.test.ts refuses a profiles
      // read scoped by anything but the caller's own identity, and it is right
      // to: `landlordId` is a name that could later be assigned from a route
      // param, at which point this becomes a cross-user read of a table that
      // holds email and phone. The alias is fine for the landlord's OWN rows
      // in the tables below; it is not fine here.
      .select("full_name")
      .eq("id", user?.id ?? "")
      .maybeSingle(),
    supabase
      .from("buildings")
      .select("id, name, status")
      .eq("landlord_id", landlordId),
    supabase
      .from("units")
      .select("id, building_id, unit_number, status")
      .eq("landlord_id", landlordId),
    supabase
      // prettier-ignore
      .from("maintenance_requests")
      .select("id, unit_id, title, status, urgency, reported_at")
      .eq("landlord_id", landlordId)
      .order("reported_at", { ascending: false })
      .limit(200),
    supabase
      .from("inquiries")
      .select("id, name, status, created_at, listing_id")
      .eq("landlord_id", landlordId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("landlord_rent_billing")
      .select("starts_on")
      .eq("landlord_id", landlordId)
      .maybeSingle(),
  ]);

  const buildings = buildingRows ?? [];
  const units = unitRows ?? [];
  const maintenance = maintenanceRows ?? [];
  const inquiries = inquiryRows ?? [];

  const unitIds = units.map((u) => u.id);
  const { data: leaseRows } = unitIds.length
    ? await supabase
        .from("leases")
        // prettier-ignore
        .select(
          "id, unit_id, tenant_id, status, start_date, end_date, monthly_rent, created_at, tenants ( full_name )",
        )
        .eq("landlord_id", landlordId)
        .in("unit_id", unitIds)
    : { data: [] };

  const leases = (leaseRows ?? []) as unknown as LeaseRow[];
  const leaseIds = leases.map((l) => l.id);

  const { data: paymentRows } = leaseIds.length
    ? await supabase
        .from("payments")
        // prettier-ignore
        .select(
          "id, lease_id, amount, payment_type, period_year, period_month, payment_date, confirmed_at",
        )
        .in("lease_id", leaseIds)
        .eq("status", "confirmed")
        .order("payment_date", { ascending: false })
        .limit(500)
    : { data: [] };

  const payments = (paymentRows ?? []) as PaymentRow[];

  // ---------------------------------------------------------------- rollup

  const today = nairobiToday();
  const usesRentBills = Boolean(
    billing.error ||
    (billing.data && billing.data.starts_on <= formatCivil(today)),
  );
  const now = new Date();
  const period = { year: today.year, month: today.month };

  const portfolioLeases: PortfolioLease[] = leases.map((l) => ({
    id: l.id,
    tenant_id: l.tenant_id,
    unit_id: l.unit_id,
    status: l.status,
    start_date: l.start_date,
    end_date: l.end_date,
    monthly_rent: num(l.monthly_rent),
  }));

  const stats = rollUpPortfolio({
    buildingCount: buildings.filter((b) => b.status !== "archived").length,
    units: units.map((u) => ({
      id: u.id,
      building_id: u.building_id,
      status: u.status ?? "vacant",
    })),
    leases: portfolioLeases,
    payments: payments.map((p) => ({
      lease_id: p.lease_id,
      amount: num(p.amount),
      payment_type: p.payment_type,
      period_year: p.period_year,
      period_month: p.period_month,
    })),
    maintenance: maintenance.map((m) => ({
      status: m.status ?? "open",
      urgency: m.urgency ?? "normal",
    })),
    inquiryStatuses: inquiries.map((i) => i.status ?? "new"),
    period,
  });

  // ------------------------------------------------------------- lookups

  const buildingName = new Map(buildings.map((b) => [b.id, b.name]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const leaseById = new Map(leases.map((l) => [l.id, l]));

  /** "A101, Riverside Court" — as much of it as is actually known. */
  function whereIs(unitId: string | null | undefined): string {
    if (!unitId) return "";
    const unit = unitById.get(unitId);
    if (!unit) return "";
    const name = unit.building_id ? buildingName.get(unit.building_id) : null;
    return name ? `${unit.unit_number}, ${name}` : unit.unit_number;
  }

  function buildingHref(unitId: string | null | undefined): string | null {
    if (!unitId) return null;
    const unit = unitById.get(unitId);
    if (!unit?.building_id) return null;
    return `/dashboard/landlord/buildings/${unit.building_id}`;
  }

  // ------------------------------------------------------------ activity

  const paymentActivity: ActivityItem[] = payments.slice(0, 20).map((p) => {
    const lease = leaseById.get(p.lease_id);
    const place = whereIs(lease?.unit_id);
    const who = lease?.tenants?.full_name;
    return {
      id: `payment:${p.id}`,
      kind: "payment",
      // Short on purpose. These titles sit next to a relative timestamp in a
      // column that is 360px wide on a phone, and "Rent payment received"
      // wrapped to two lines to say what "Rent received" says in one.
      title:
        p.payment_type === "rent"
          ? "Rent received"
          : `${p.payment_type.replace(/_/g, " ")} received`,
      description: [place, who, formatKes(num(p.amount))]
        .filter(Boolean)
        .join(" · "),
      at: p.confirmed_at ?? `${p.payment_date}T00:00:00Z`,
      href: buildingHref(lease?.unit_id),
    };
  });

  const maintenanceActivity: ActivityItem[] = maintenance
    .slice(0, 20)
    .map((m) => ({
      id: `maintenance:${m.id}`,
      kind: "maintenance" as const,
      title: "Repair reported",
      description: [m.title, whereIs(m.unit_id)].filter(Boolean).join(" · "),
      at: m.reported_at ?? "",
      href: buildingHref(m.unit_id),
    }));

  const leaseActivity: ActivityItem[] = leases
    .filter((l) => LIVE_LEASE_STATUSES.includes(l.status))
    .map((l) => ({
      id: `lease:${l.id}`,
      kind: "lease" as const,
      title: "New lease",
      description: [l.tenants?.full_name, whereIs(l.unit_id)]
        .filter(Boolean)
        .join(" · "),
      at: l.created_at ?? "",
      href: buildingHref(l.unit_id),
    }));

  const inquiryActivity: ActivityItem[] = inquiries.slice(0, 20).map((i) => ({
    id: `inquiry:${i.id}`,
    kind: "inquiry" as const,
    title: "Inquiry",
    description: i.name,
    at: i.created_at ?? "",
    href: "/dashboard/inquiries",
  }));

  const activity = mergeActivity(
    [paymentActivity, maintenanceActivity, leaseActivity, inquiryActivity],
    ACTIVITY_ROWS,
  );

  const activityStyle: Record<
    ActivityItem["kind"],
    { icon: typeof Wallet; bg: string; color: string }
  > = {
    payment: { icon: Wallet, bg: "bg-success-100", color: "text-success-600" },
    maintenance: {
      icon: Wrench,
      bg: "bg-orange-100",
      color: "text-orange-600",
    },
    lease: { icon: FileText, bg: "bg-blue-100", color: "text-blue-600" },
    inquiry: {
      icon: MessageSquare,
      bg: "bg-teal-100",
      color: "text-teal-600",
    },
  };

  // Leases ending inside the notice window a landlord can still act in.
  const expiring = leases
    .filter(
      (l) =>
        LIVE_LEASE_STATUSES.includes(l.status) &&
        endsWithin(l.end_date, today, 60),
    )
    .sort((a, b) => (a.end_date ?? "").localeCompare(b.end_date ?? ""));

  const firstName =
    (profileData as { full_name: string | null } | null)?.full_name?.split(
      " ",
    )[0] || "there";

  const hasNothing = buildings.length === 0 && units.length === 0;

  return (
    <div className={workspace.home}>
      <header className={workspace.headline}>
        <div className="min-w-0">
          <h1 className={workspace.heading}>Property overview</h1>
          {hasNothing && (
            <p className={workspace.description}>
              {firstName !== "there" && `Hi ${firstName}. `}Add a building to start tracking its units and rent.
            </p>
          )}
        </div>
        <div className={workspace.actions}>
          <Link href="/dashboard/landlord/listings/new" className={workspace.secondary}>
            <Megaphone size={17} aria-hidden="true" /> List a vacancy
          </Link>
          <Link href="/dashboard/landlord/buildings/new" className={workspace.primary}>
            <Home size={17} aria-hidden="true" /> Add building
          </Link>
        </div>
      </header>

      <section className={workspace.divided} aria-label="Portfolio figures">
        <Link href="/dashboard/landlord/buildings">
          <p className={workspace.metricLabel}>Units</p>
          <p className={workspace.metricValue}>{stats.totalUnits}</p>
          <p className={workspace.metricLabel}>
            {stats.buildings} {stats.buildings === 1 ? "building" : "buildings"}, {stats.vacantUnits} vacant
            {stats.unavailableUnits > 0 && `, ${stats.unavailableUnits} closed`}
          </p>
          {stats.totalUnits > 0 && <p className={workspace.metricLabel}>{stats.occupancyRate}% occupied</p>}
        </Link>
        <Link href="/dashboard/landlord/tenants">
          <p className={workspace.metricLabel}>Active tenants</p>
          <p className={workspace.metricValue}>{stats.activeTenants}</p>
          <p className={workspace.metricLabel}>
            {stats.activeTenants === 0 ? "No active leases" : `Across ${stats.occupiedUnits} ${stats.occupiedUnits === 1 ? "unit" : "units"}`}
          </p>
        </Link>
        <Link href="/dashboard/landlord/rent">
          <p className={workspace.metricLabel}>{usesRentBills ? "Bills and balances" : "Rent this month"}</p>
          <p className={workspace.metricValue}>
            {usesRentBills ? "Rent overview" : stats.collectionRate === null ? "No rent due" : formatKesCompact(stats.rentCollected)}
          </p>
          {!usesRentBills && stats.collectionRate !== null && (
            <p className={workspace.metricLabel}>{stats.collectionRate}% of {formatKesCompact(stats.rentExpected)} collected</p>
          )}
        </Link>
        <div>
          <p className={workspace.metricLabel}>Open tasks</p>
          <p className={workspace.metricValue}>{stats.openMaintenance + stats.unansweredInquiries}</p>
          <div className="flex flex-wrap gap-x-4">
            {stats.openMaintenance > 0 && (
              <Link href="/dashboard/landlord/maintenance" className={workspace.textAction}>
                {stats.openMaintenance} {stats.openMaintenance === 1 ? "repair" : "repairs"}
              </Link>
            )}
            {stats.unansweredInquiries > 0 && (
              <Link href="/dashboard/inquiries" className={workspace.textAction}>
                {stats.unansweredInquiries} {stats.unansweredInquiries === 1 ? "inquiry" : "inquiries"}
              </Link>
            )}
            {stats.openMaintenance === 0 && stats.unansweredInquiries === 0 && (
              <p className={workspace.metricLabel}>No open tasks</p>
            )}
          </div>
        </div>
      </section>

      {/* Attention needed.

          This used to sit at the bottom of the page, under eight activity
          rows and six quick actions. On a phone that put the only two things
          asking the landlord to act about 1,900px below the fold. It now
          comes straight after the figures it follows from, on every width.

          Each tile is one link rather than a paragraph with a small text
          link in the corner: the whole tile is the target, which is how it
          reads on a phone anyway, and "View details" and "Review" were
          20px-tall tap targets saying nothing the tile did not.

          Each of these is derived, so none of them can fire at a landlord
          who does not have the problem. */}
      {((!usesRentBills && stats.rentOutstanding > 0) ||
        stats.urgentMaintenance > 0 ||
        expiring.length > 0) && (
        <div className="space-y-2">
          <h2 className="font-semibold text-gray-900">Needs you</h2>

          {!usesRentBills && stats.rentOutstanding > 0 && (
            <Link
              href="/dashboard/landlord/rent"
              className="flex items-center gap-3 p-4 bg-orange-50 border border-orange-200 rounded-xl hover:bg-orange-100 transition-colors"
            >
              <AlertCircle className="w-5 h-5 text-orange-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-orange-800">
                  {formatKes(stats.rentOutstanding)} rent unpaid
                </p>
                <p className="text-sm text-orange-700">
                  {stats.collectionRate}% of {formatKes(stats.rentExpected)}{" "}
                  paid
                </p>
              </div>
              <ChevronRight className="w-5 h-5 text-orange-400 shrink-0" />
            </Link>
          )}

          {stats.urgentMaintenance > 0 && (
            <Link
              href="/dashboard/landlord/maintenance"
              className="flex items-center gap-3 p-4 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 transition-colors"
            >
              <Wrench className="w-5 h-5 text-blue-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-blue-800">
                  {stats.urgentMaintenance} urgent repair
                  {stats.urgentMaintenance === 1 ? "" : "s"}
                </p>
                <p className="text-sm text-blue-700">
                  {stats.openMaintenance} open in all
                </p>
              </div>
              <ChevronRight className="w-5 h-5 text-blue-400 shrink-0" />
            </Link>
          )}

          {expiring.length > 0 && (
            <Link
              href="/dashboard/landlord/leases"
              className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl hover:bg-amber-100 transition-colors"
            >
              <CalendarClock className="w-5 h-5 text-amber-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-amber-900">
                  {expiring.length} lease{expiring.length === 1 ? "" : "s"} end
                  {expiring.length === 1 ? "s" : ""} within 60 days
                </p>
                {/* Unit names only. The old version listed the tenant in
                    brackets and a raw 2026-01-15 after an em dash, three of
                    them joined by dots, which on a phone was four lines of
                    small amber text nobody reads. The dates are on the page
                    this links to. */}
                <p className="text-sm text-amber-800 truncate">
                  {expiring
                    .slice(0, 3)
                    .map((l) => whereIs(l.unit_id))
                    .filter(Boolean)
                    .join(", ")}
                  {expiring.length > 3
                    ? ` and ${expiring.length - 3} more`
                    : ""}
                </p>
              </div>
              <ChevronRight className="w-5 h-5 text-amber-400 shrink-0" />
            </Link>
          )}
        </div>
      )}

      <div className={workspace.split}>
        {/* Recent activity */}
        {/* min-w-0 is load-bearing. A grid item defaults to
            min-width: auto, so the single column on a phone was sized to
            the widest content inside it: the track became 526px in a 360px
            viewport and pushed the whole page sideways. With it the item
            can shrink and the truncate below actually truncates. */}
        <div className="min-w-0 border-y border-gray-200 bg-white">
          <div className="px-5 py-4 border-b border-gray-100">
            <h2 className="font-semibold text-gray-900">Recent activity</h2>
          </div>
          {activity.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-gray-100 flex items-center justify-center">
                <Clock className="w-7 h-7 text-gray-400" />
              </div>
              <p className="font-medium text-gray-900 mb-1">Nothing yet</p>
              <p className="text-sm text-gray-500 max-w-sm mx-auto">
                Payments, repairs, leases and inquiries land here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {activity.map((item) => {
                const style = activityStyle[item.kind];
                const ActivityIcon = style.icon;
                const body = (
                  <>
                    <div className={cn("p-2 rounded-lg shrink-0", style.bg)}>
                      <ActivityIcon className={cn("w-4 h-4", style.color)} />
                    </div>
                    {/* The timestamp held a column of its own at every
                        width. At 320px that left the description 120px to
                        live in, so every row read "A101, Riverside Court ·
                        Br…" and the feed told the landlord nothing. Below
                        sm: the time goes under the text and the description
                        gets the full row. */}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-gray-900">{item.title}</p>
                      <p className="text-sm text-gray-500 truncate">
                        {item.description}
                      </p>
                      <p className="sm:hidden text-sm text-gray-600 mt-0.5">
                        {relativeTime(item.at, now)}
                      </p>
                    </div>
                    <span className="hidden sm:block text-sm text-gray-600 whitespace-nowrap">
                      {relativeTime(item.at, now)}
                    </span>
                  </>
                );
                return item.href ? (
                  <Link
                    key={item.id}
                    href={item.href}
                    className="px-4 sm:px-5 py-4 flex items-start gap-3 sm:gap-4 hover:bg-gray-50 transition-colors"
                  >
                    {body}
                  </Link>
                ) : (
                  <div
                    key={item.id}
                    className="px-4 sm:px-5 py-4 flex items-start gap-3 sm:gap-4"
                  >
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <section className={workspace.rows} aria-labelledby="portfolio-shortcuts">
          <h2 id="portfolio-shortcuts" className="px-5 py-4 text-lg font-semibold">Manage properties</h2>
          {[
            { label: "All tenants", href: "/dashboard/landlord/tenants", icon: Users, count: stats.activeTenants },
            { label: "Inquiries", href: "/dashboard/inquiries", icon: MessageSquare, count: stats.unansweredInquiries },
            {
              label: "Rent overview",
              href: "/dashboard/landlord/rent",
              icon: Wallet,
              count: !usesRentBills && stats.rentOutstanding > 0 ? formatKesCompact(stats.rentOutstanding) : null,
            },
            { label: "Maintenance", href: "/dashboard/landlord/maintenance", icon: Wrench, count: stats.openMaintenance },
          ].map(({ label, href, icon: Icon, count }) => (
            <Link key={href} href={href} className="flex min-h-12 items-center gap-3 px-5 py-2 text-sm font-semibold">
              <Icon size={18} aria-hidden="true" className="shrink-0 text-[var(--workspace-accent)]" />
              <span className="min-w-0 flex-1">{label}</span>
              {count ? <span className="tabular-nums text-[var(--workspace-muted)]">{count}</span> : null}
              <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-[var(--workspace-muted)]" />
            </Link>
          ))}
        </section>
      </div>
    </div>
  );
}
