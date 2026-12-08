import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ReceiptText } from "lucide-react";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordUtilitiesPath,
  utilityCategoryLabel,
  utilityInvoiceId,
  utilityInvoiceList,
  utilityMeasureLabel,
  utilityPageSize,
  utilityReceiptPath,
  utilityStatusLabel,
  type UtilityInvoice,
} from "@/lib/landlord/utility-invoices";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import {
  IssueUtilityInvoiceForm,
  VoidUtilityInvoiceForm,
} from "./UtilityInvoiceForms";
import { utilityDateLimits } from "./utility-draft";
import styles from "./utilities.module.css";

export const metadata: Metadata = {
  title: "Utility invoices | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const units = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 3 });
const count = new Intl.NumberFormat("en-KE");
const maxPage = 40_001;

function utilityHref(leaseId: string | null, page = 1) {
  const query = new URLSearchParams();
  if (leaseId) query.set("lease", leaseId);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `${landlordUtilitiesPath}?${search}` : landlordUtilitiesPath;
}

async function readUtilityInvoices(
  actor: string,
  leaseId: string | null,
  page: number,
) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_utility_invoices", {
        p_actor_id: actor,
        p_side: "landlord",
        p_limit: utilityPageSize,
        p_offset: (page - 1) * utilityPageSize,
        ...(leaseId ? { p_lease_id: leaseId } : {}),
      })
      .abortSignal(AbortSignal.timeout(10_000));
    if (!error && data === null && leaseId) return { state: "lease" as const };
    const parsed = utilityInvoiceList.safeParse(data);
    if (error || !parsed.success) return { state: "error" as const };
    const { rows, eligible_leases: eligible } = parsed.data;
    if (
      rows.length > utilityPageSize ||
      (leaseId &&
        (rows.some((row) => row.lease_id !== leaseId) ||
          eligible.some((row) => row.id !== leaseId)))
    ) {
      return { state: "error" as const };
    }
    return { state: "ready" as const, data: parsed.data };
  } catch {
    return { state: "error" as const };
  }
}

function UtilityHistoryRow({
  row,
  reloadHref,
}: {
  row: UtilityInvoice;
  reloadHref: string;
}) {
  return (
    <li className={styles.invoice}>
      <div>
        <h3>{utilityCategoryLabel[row.category]}</h3>
        <p className={styles.muted}>{formatRentMonth(row.period)}</p>
        <p className={styles.muted}>{row.unit_label}</p>
      </div>
      <div className={styles.statusAmount}>
        <strong>{formatRentAmount(row.amount)}</strong>
        <p className={styles.status} data-status={row.status}>
          {utilityStatusLabel[row.status]}
        </p>
        {row.status === "paid" && row.needs_review && (
          <p className={styles.status} data-status="review">
            Needs review
          </p>
        )}
      </div>
      <dl className={`${styles.details} ${styles.invoiceDetails}`}>
        <div>
          <dt>Due</dt>
          <dd>
            <time dateTime={row.due_on}>{formatRentDate(row.due_on)}</time>
          </dd>
        </div>
        {row.previous !== null && row.current !== null && row.rate !== null && (
          <>
            <div>
              <dt>Meter readings</dt>
              <dd>
                {units.format(row.previous)} → {units.format(row.current)}{" "}
                {utilityMeasureLabel[row.category]}
              </dd>
            </div>
            <div>
              <dt>Rate</dt>
              <dd>
                {formatRentAmount(row.rate)} per{" "}
                {utilityMeasureLabel[row.category]}
              </dd>
            </div>
          </>
        )}
        {row.status === "paid" && row.paid_on && (
          <div>
            <dt>Paid on</dt>
            <dd>
              <time dateTime={row.paid_on}>{formatRentDate(row.paid_on)}</time>
            </dd>
          </div>
        )}
      </dl>
      {row.status === "paid" && row.receipt && (
        <a className={styles.link} href={utilityReceiptPath(row.id)}>
          <ReceiptText size={16} aria-hidden="true" /> View receipt{" "}
          <span className={styles.receipt}>{row.receipt}</span>
        </a>
      )}
      {row.status === "unpaid" && (
        <VoidUtilityInvoiceForm id={row.id} reloadHref={reloadHref} />
      )}
    </li>
  );
}

export default async function LandlordUtilityInvoices({
  searchParams,
}: {
  searchParams?: Promise<{
    page?: string | string[];
    lease?: string | string[];
  }>;
} = {}) {
  const [session, roles, query] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
    searchParams,
  ]);
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(landlordUtilitiesPath)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const target = utilityInvoiceId.safeParse(query?.lease);
  const leaseId = target.success ? target.data.toLowerCase() : null;
  const requestedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = requestedPage <= maxPage ? requestedPage : 1;
  const result =
    query?.lease !== undefined && !leaseId
      ? { state: "lease" as const }
      : await readUtilityInvoices(session.user.id, leaseId, page);
  const report = result.state === "ready" ? result.data : null;
  const hasNext = Boolean(
    page < maxPage && report && report.count > page * utilityPageSize,
  );
  const limits = utilityDateLimits();
  const reloadHref = utilityHref(leaseId, page);

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <Link className={styles.link} href="/dashboard/landlord/rent">
          <ArrowLeft size={16} aria-hidden="true" /> Rent overview
        </Link>
        <h1>Utility invoices</h1>
        <p className={styles.muted}>
          Bill and track utilities separately from rent.
        </p>
        <div className={styles.actions}>
          <Link
            className={styles.link}
            href={`${landlordUtilitiesPath}/schedules${report && leaseId ? `?${new URLSearchParams({ lease: leaseId })}` : ""}`}
          >
            Monthly billing <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {query?.lease !== undefined && (
            <Link className={styles.link} href={landlordUtilitiesPath}>
              All leases
            </Link>
          )}
        </div>
      </header>

      {!report ? (
        <section className={styles.panel} aria-labelledby="utilities-error">
          <h2 id="utilities-error">
            {result.state === "lease"
              ? "Lease unavailable"
              : "Couldn’t load utility invoices"}
          </h2>
          {result.state === "lease" ? (
            <p className={styles.muted}>
              Choose one of your leases to view its utility invoices.
            </p>
          ) : (
            <a className={styles.link} href={reloadHref}>
              Try again
            </a>
          )}
        </section>
      ) : (
        <>
          <section
            className={styles.panel}
            aria-label="Issue a utility invoice"
          >
            {report.eligible_leases.length ? (
              <IssueUtilityInvoiceForm
                key={leaseId ?? "all"}
                leases={report.eligible_leases}
                selectedLease={leaseId}
                initiallyOpen={Boolean(leaseId) || report.count === 0}
                month={limits.month}
                lastDue={limits.lastDue}
                reloadHref={utilityHref(leaseId)}
              />
            ) : (
              <>
                <h2>New utility invoice</h2>
                <p className={styles.muted}>
                  You need an active lease with a linked tenant to issue an
                  invoice.
                </p>
              </>
            )}
          </section>
          <section
            id="utility-invoices"
            className={styles.panel}
            aria-labelledby="utility-history-heading"
          >
            <h2 id="utility-history-heading">Issued invoices</h2>
            {report.rows.length > 0 ? (
              <ul className={styles.invoices}>
                {report.rows.map((row) => (
                  <UtilityHistoryRow
                    key={row.id}
                    row={row}
                    reloadHref={`${reloadHref}#utility-invoices`}
                  />
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>
                {report.count > 0
                  ? "No invoices on this page."
                  : "No utility invoices yet."}
              </p>
            )}
            {(page > 1 || hasNext) && (
              <nav className={styles.pages} aria-label="Invoice pages">
                {page > 1 && (
                  <Link
                    className={styles.link}
                    href={`${utilityHref(leaseId, page - 1)}#utility-invoices`}
                  >
                    Previous
                  </Link>
                )}
                <span className={styles.muted}>Page {count.format(page)}</span>
                {hasNext && (
                  <Link
                    className={styles.link}
                    href={`${utilityHref(leaseId, page + 1)}#utility-invoices`}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      )}
    </article>
  );
}
