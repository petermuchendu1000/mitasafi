import type { Metadata } from "next";
import { ArrowUpRight, ReceiptText } from "lucide-react";
import { redirect } from "next/navigation";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { homeFont } from "@/components/landing/home-font";
import { hasRole } from "@/lib/identity/roles";
import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import styles from "./rent-payments.module.css";

export const metadata: Metadata = {
  title: "Rent payments | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";
const path = "/dashboard/landlord/reconcile";
const rent = "/dashboard/landlord/rent";
const count = 20;
const amounts = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
});
const months = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const days = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});
const views = {
  all: { label: "All", statuses: [] },
  paid: { label: "Received", statuses: ["paid"] },
  processing: {
    label: "In progress",
    statuses: ["initiating", "pending", "processing"],
  },
  other: {
    label: "Other outcomes",
    statuses: ["failed", "cancelled", "expired", "review"],
  },
};
const labels: Record<string, string> = {
  initiating: "Starting",
  pending: "Awaiting approval",
  processing: "Confirming",
  paid: "Received",
  failed: "Failed",
  cancelled: "Cancelled",
  expired: "Expired",
  review: "Confirmation pending",
};

function href(view: string, page = 1) {
  return `${path}?view=${view}${page > 1 ? `&page=${page}` : ""}#payments`;
}

export default async function LandlordRentPayments({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; page?: string }>;
}) {
  const [{ user, error: authError }, { roles, error: roleError }, query] =
    await Promise.all([getCachedUser(), getCachedRoles(), searchParams]);
  if (!user || authError) redirect(`/login?redirectTo=${path}`);
  if (roleError || !hasRole(roles, "landlord")) redirect("/dashboard");
  const view =
    query.view === "paid" ||
    query.view === "processing" ||
    query.view === "other"
      ? query.view
      : "all";
  const page =
    typeof query.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const admin = createAdminClient();
  const offset = (page - 1) * count;
  let listing = admin
    .from("tenant_rent_payment_attempts")
    .select(
      "id,lease_id,period_year,period_month,amount,status,receipt,created_at",
    )
    .eq("landlord_id", user.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + count);
  if (view !== "all") listing = listing.in("status", views[view].statuses);
  const [records, channel] = await Promise.all([
    listing,
    admin
      .from("landlord_palpluss_channels")
      .select("enabled")
      .eq("landlord_id", user.id)
      .lte("verified_at", "now")
      .maybeSingle(),
  ]);
  const rows = (records.data ?? []).slice(0, count);
  const ids = [
    ...new Set(rows.flatMap(({ lease_id }) => (lease_id ? [lease_id] : []))),
  ];
  const supabase = await createClient();
  const leases = ids.length
    ? await supabase
        .from("leases")
        .select(
          "id,tenant:tenants!leases_tenant_id_fkey(full_name),unit:units!leases_unit_id_fkey(unit_number,building:buildings!units_building_id_fkey(name))",
        )
        .eq("landlord_id", user.id)
        .in("id", ids)
    : null;
  const leaseLabels = new Map(
    (leases?.data ?? []).map(({ id, unit, tenant }) => [
      id,
      [
        unit?.building?.name,
        unit?.unit_number && `Unit ${unit.unit_number}`,
        tenant?.full_name,
      ]
        .filter(Boolean)
        .join(" · "),
    ]),
  );
  const enabled = Boolean(
    getPalplussCollectionConfig() && channel.data?.enabled,
  );
  const hasNext = (records.data?.length ?? 0) > count;
  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <div>
          <h1>Rent payments</h1>
          <p>Track rent paid through Palpluss.</p>
        </div>
        <a className={styles.link} href={rent}>
          Rent collection <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </header>
      <section className={styles.panel} aria-labelledby="collection-status">
        <h2 id="collection-status">
          {channel.error
            ? "Could not check payment setup"
            : enabled
              ? "Automatic collection is active"
              : "Online payments are unavailable"}
        </h2>
        <p>
          {enabled
            ? "Confirmed M-Pesa payments appear here and update the tenant’s rent balance automatically."
            : "A verified Palpluss destination is required before tenants can pay online."}
        </p>
      </section>
      <section
        className={styles.panel}
        id="payments"
        aria-labelledby="recent-payments"
      >
        <h2 id="recent-payments">Payment activity</h2>
        <nav aria-label="Payment status" className={styles.tabs}>
          {Object.entries(views).map(([key, item]) => (
            <a
              href={href(key)}
              key={key}
              aria-current={view === key ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        {records.error ? (
          <p role="status">
            Could not load payments.{" "}
            <a className={styles.link} href={href(view, page)}>
              Reload activity
            </a>
          </p>
        ) : rows.length ? (
          <ul className={styles.rows}>
            {rows.map((payment) => (
              <li key={payment.id}>
                <div>
                  <strong>{amounts.format(payment.amount)}</strong>
                  <span>
                    {(payment.lease_id && leaseLabels.get(payment.lease_id)) ||
                      "Rental lease"}
                  </span>
                </div>
                <div>
                  <strong>{labels[payment.status] ?? "Checking status"}</strong>
                  <span>
                    {months.format(
                      new Date(
                        Date.UTC(payment.period_year, payment.period_month - 1),
                      ),
                    )}
                  </span>
                </div>
                <div>
                  <span>{days.format(new Date(payment.created_at))}</span>
                  {payment.receipt && (
                    <span className={styles.receipt}>{payment.receipt}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className={styles.empty}>
            <ReceiptText size={20} aria-hidden="true" />
            <p>
              {view === "all" && page === 1
                ? "Tenant payments will appear here."
                : "No payments on this view."}
            </p>
          </div>
        )}
        {(page > 1 || hasNext) && (
          <nav
            aria-label="Payment activity pages"
            className={styles.pagination}
          >
            {page > 1 && (
              <a className={styles.link} href={href(view, page - 1)}>
                Previous
              </a>
            )}
            <span>Page {page}</span>
            {hasNext && (
              <a className={styles.link} href={href(view, page + 1)}>
                Next
              </a>
            )}
          </nav>
        )}
      </section>
    </article>
  );
}
