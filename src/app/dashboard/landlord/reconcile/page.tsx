import type { Metadata } from "next";
import { ArrowUpRight, CircleAlert, ReceiptText } from "lucide-react";
import { redirect } from "next/navigation";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { homeFont } from "@/components/landing/home-font";
import { hasRole } from "@/lib/identity/roles";
import { rentSettlementPath } from "@/lib/landlord/rent-settlements";
import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import { rentIssuesOwnerPath } from "@/lib/payments/rent-reversals";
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
const months = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const days = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});
const inProgressStatuses = ["initiating", "pending", "processing"];
const reviewFilter = "status.eq.review,review_reason.not.is.null";
// The background payment poll switches to a slower cadence after 15 minutes.
const firstCheckWindow = 15 * 60 * 1000;
const views = {
  all: { label: "All", empty: "Tenant payments will appear here." },
  paid: { label: "Received", empty: "No payments received yet." },
  processing: {
    label: "In progress",
    empty: "No payments are in progress.",
  },
  review: {
    label: "Needs attention",
    empty: "No payments need attention.",
  },
  other: {
    label: "Not completed",
    empty: "No failed, cancelled or expired payments.",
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
  review: "Needs attention",
};
const reviewNotes: Record<string, string> = {
  receipt_conflict: "We couldn’t match the receipt to this payment.",
  missing_evidence: "We’re waiting for complete payment confirmation.",
  ownership_changed:
    "The lease or payment account changed before confirmation.",
  unexpected_reversal: "The payment provider reported a reversal.",
  evidence_mismatch: "The payment provider sent conflicting details.",
};

function href(view: keyof typeof views, page = 1) {
  return `${path}?view=${view}${page > 1 ? `&page=${page}` : ""}#payments`;
}

async function readPaymentActivity(
  ownerId: string,
  view: keyof typeof views,
  page: number,
) {
  const admin = createAdminClient();
  const offset = (page - 1) * count;
  let listing = admin
    .from("tenant_rent_payment_attempts")
    .select(
      "id,lease_id,period_year,period_month,amount,currency,status,review_reason,created_at",
    )
    .eq("landlord_id", ownerId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + count);
  if (view === "paid") listing = listing.eq("status", "paid");
  if (view === "processing") {
    listing = listing
      .in("status", inProgressStatuses)
      .is("review_reason", null);
  }
  if (view === "review") listing = listing.or(reviewFilter);
  if (view === "other") {
    listing = listing
      .in("status", ["failed", "cancelled", "expired"])
      .is("review_reason", null);
  }
  const [records, channel, attention] = await Promise.all([
    listing,
    admin
      .from("landlord_palpluss_channels")
      .select("enabled")
      .eq("landlord_id", ownerId)
      .lte("verified_at", "now")
      .maybeSingle(),
    view === "review"
      ? null
      : admin
          .from("tenant_rent_payment_attempts")
          .select("id")
          .eq("landlord_id", ownerId)
          .or(reviewFilter)
          .limit(1),
  ]);
  const rows = (records.data ?? []).slice(0, count);
  const leaseIds = [
    ...new Set(rows.flatMap(({ lease_id }) => (lease_id ? [lease_id] : []))),
  ];
  const leases = leaseIds.length
    ? await (await createClient())
        .from("leases")
        .select(
          "id,tenant:tenants!leases_tenant_id_fkey(id,full_name,created_by),unit:units!leases_unit_id_fkey(unit_number,building:buildings!units_building_id_fkey(name))",
        )
        .eq("landlord_id", ownerId)
        .in("id", leaseIds)
    : null;
  const leasesById = new Map(
    (leases?.data ?? []).map((lease) => [lease.id, lease]),
  );
  // Receipt downloads require both ownership of the attempt and current ownership of its lease.
  const paidIds = rows.flatMap(({ id, lease_id, status }) =>
    status === "paid" && lease_id && leasesById.has(lease_id) ? [id] : [],
  );
  const receipts = paidIds.length
    ? await admin
        .from("tenant_rent_receipts")
        .select("attempt_id,paid_on")
        .in("attempt_id", paidIds)
    : null;
  return {
    rows,
    leasesById,
    receiptsById: new Map(
      (receipts?.data ?? []).map((receipt) => [receipt.attempt_id, receipt]),
    ),
    enabled: Boolean(getPalplussCollectionConfig() && channel.data?.enabled),
    hasNext: (records.data?.length ?? 0) > count,
    attentionAvailable: Boolean(attention?.data?.length),
    activityError: Boolean(records.error),
    channelError: Boolean(channel.error),
    detailsError: Boolean(leases?.error || receipts?.error),
    checkedAt: Date.now(),
  };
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
    query.view === "review" ||
    query.view === "other"
      ? query.view
      : "all";
  const page =
    typeof query.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const {
    rows,
    leasesById,
    receiptsById,
    enabled,
    hasNext,
    attentionAvailable,
    activityError,
    channelError,
    detailsError,
    checkedAt,
  } = await readPaymentActivity(user.id, view, page);
  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <div>
          <h1>Rent payments</h1>
          <p>Follow online rent payments from request to receipt.</p>
        </div>
        <div className={styles.actions}>
          <a className={styles.link} href={rentSettlementPath}>
            Rent settlements
          </a>
          <a className={styles.link} href={rentIssuesOwnerPath}>
            Payment issues
          </a>
          <a className={styles.link} href={rent}>
            Rent overview <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
      </header>
      <section className={styles.panel} aria-labelledby="collection-status">
        <h2 id="collection-status">
          {channelError
            ? "Could not check payment setup"
            : enabled
              ? "Automatic collection is active"
              : "Online payments are unavailable"}
        </h2>
        <p>
          {channelError
            ? "You can still check recent payment activity below."
            : enabled
              ? "Confirmed M-Pesa payments update rent balances automatically."
              : "Online collection requires a verified Palpluss destination."}
        </p>
      </section>
      <section
        className={styles.panel}
        id="payments"
        aria-labelledby="recent-payments"
      >
        <h2 id="recent-payments">Payment activity</h2>
        <nav aria-label="Payment status" className={styles.tabs}>
          {(Object.keys(views) as (keyof typeof views)[]).map((key) => (
            <a
              href={href(key)}
              key={key}
              aria-current={view === key ? "page" : undefined}
            >
              {views[key].label}
              {key === "review" && attentionAvailable && (
                <CircleAlert
                  size={14}
                  className={styles.attention}
                  role="img"
                  aria-label="Payments need attention"
                />
              )}
            </a>
          ))}
        </nav>
        {activityError ? (
          <p role="status">
            Could not load payments.{" "}
            <a className={styles.link} href={href(view, page)}>
              Reload activity
            </a>
          </p>
        ) : rows.length ? (
          <>
            {detailsError && (
              <p className={styles.partial} role="status">
                Some payment details could not load.{" "}
                <a className={styles.link} href={href(view, page)}>
                  Retry
                </a>
              </p>
            )}
            <ul className={styles.rows}>
              {rows.map((payment) => {
                const lease = payment.lease_id
                  ? leasesById.get(payment.lease_id)
                  : undefined;
                const tenant =
                  payment.review_reason === "ownership_changed"
                    ? undefined
                    : lease?.tenant;
                const property = [
                  lease?.unit?.building?.name,
                  lease?.unit?.unit_number && `Unit ${lease.unit.unit_number}`,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const statementHref =
                  lease && tenant?.created_by === user.id
                    ? `/dashboard/landlord/tenants/${tenant.id}/statement?lease=${lease.id}`
                    : undefined;
                const receipt =
                  payment.status === "paid" && lease
                    ? receiptsById.get(payment.id)
                    : undefined;
                const requestedAt = new Date(payment.created_at);
                const needsAttention =
                  payment.status === "review" || Boolean(payment.review_reason);
                const delayed =
                  !needsAttention &&
                  inProgressStatuses.includes(payment.status) &&
                  checkedAt - requestedAt.getTime() >= firstCheckWindow;
                const note = needsAttention
                  ? (payment.review_reason &&
                      reviewNotes[payment.review_reason]) ||
                    "Payment details need checking."
                  : delayed
                    ? "Confirmation is taking longer."
                    : undefined;
                const currencyFormat = new Intl.NumberFormat("en-KE", {
                  style: "currency",
                  currency: payment.currency,
                });
                return (
                  <li key={payment.id}>
                    <div className={styles.details}>
                      <strong className={styles.amount}>
                        {currencyFormat.format(payment.amount)}
                      </strong>
                      <span>
                        {tenant?.full_name || property || "Rental lease"}
                      </span>
                      {tenant?.full_name && property && <span>{property}</span>}
                    </div>
                    <div className={styles.status}>
                      <strong
                        className={
                          payment.status === "review"
                            ? styles.attention
                            : undefined
                        }
                      >
                        {labels[payment.status] ?? "Checking status"}
                      </strong>
                      <span>
                        {months.format(
                          new Date(
                            Date.UTC(
                              payment.period_year,
                              payment.period_month - 1,
                            ),
                          ),
                        )}{" "}
                        rent
                      </span>
                    </div>
                    <div className={styles.date}>
                      {receipt ? "Received " : "Requested "}
                      <time dateTime={receipt?.paid_on ?? payment.created_at}>
                        {days.format(
                          receipt
                            ? new Date(`${receipt.paid_on}T00:00:00Z`)
                            : requestedAt,
                        )}
                      </time>
                    </div>
                    {note && (
                      <div className={styles.note}>
                        {needsAttention && (
                          <CircleAlert
                            size={16}
                            className={styles.attention}
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {needsAttention && payment.status !== "review"
                            ? "Needs attention. "
                            : ""}
                          {note}
                        </span>
                      </div>
                    )}
                    {(receipt || statementHref) && (
                      <div className={styles.actions}>
                        {receipt && (
                          <a
                            className={styles.link}
                            href={`/api/payments/rent/receipts/${payment.id}`}
                          >
                            <ReceiptText size={16} aria-hidden="true" /> Receipt
                          </a>
                        )}
                        {statementHref && (
                          <a className={styles.link} href={statementHref}>
                            Rent statement{" "}
                            <ArrowUpRight size={16} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <div className={styles.empty}>
            <ReceiptText size={20} aria-hidden="true" />
            <p>
              {page === 1 ? views[view].empty : "No payments on this page."}
            </p>
          </div>
        )}
        {!activityError && (page > 1 || hasNext) && (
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
