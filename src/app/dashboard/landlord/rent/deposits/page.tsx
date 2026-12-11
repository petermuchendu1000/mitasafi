import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { readLeaseDeposits } from "@/lib/landlord/lease-deposit-report";
import {
  formatLeaseDepositAmount,
  landlordDepositsPath,
  leaseDepositId,
  leaseDepositMaxPage,
  leaseDepositPageSize,
  leaseDepositReceiptPath,
  leaseDepositStatusLabel,
  type LeaseDeposit,
} from "@/lib/landlord/lease-deposits";
import {
  landlordMoveOutPath,
  moveOutHref,
} from "@/lib/landlord/lease-move-out";
import { formatRentDate } from "../../../rent/rent-display";
import styles from "./deposits.module.css";

export const metadata: Metadata = {
  title: "Security deposits | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

function depositHref(leaseId: string | null, page = 1) {
  const query = new URLSearchParams();
  if (leaseId) query.set("lease", leaseId);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `${landlordDepositsPath}?${search}` : landlordDepositsPath;
}

function DepositRow({ row }: { row: LeaseDeposit }) {
  const {
    currency,
    amount,
    held,
    refunded,
    deducted = 0,
    receipt,
    paid_on: paidOn,
  } = row;
  const recordedByLandlord = !receipt && held + refunded + deducted > 0;
  const needsReview = row.status === "review" || row.needs_review;

  return (
    <li className={styles.record}>
      <div className={styles.recordHeader}>
        <div className={styles.home}>
          <h3>{row.unit_label}</h3>
          {row.lease_start && (
            <p className={styles.muted}>
              Lease {row.lease_end ? "from" : "started"}{" "}
              <time dateTime={row.lease_start}>
                {formatRentDate(row.lease_start)}
              </time>
              {row.lease_end && (
                <>
                  {" to "}
                  <time dateTime={row.lease_end}>
                    {formatRentDate(row.lease_end)}
                  </time>
                </>
              )}
            </p>
          )}
          <p className={styles.status} data-status={row.status}>
            {leaseDepositStatusLabel[row.status]}
          </p>
        </div>
        <div className={styles.amount}>
          <span className={styles.muted}>Deposit</span>
          <strong>{formatLeaseDepositAmount(amount, currency)}</strong>
          {!currency && (
            <span className={styles.muted}>Currency unavailable</span>
          )}
        </div>
      </div>
      {(deducted > 0 ||
        refunded > 0 ||
        (held > 0 && held !== amount) ||
        paidOn) && (
        <dl className={styles.details}>
          {(deducted > 0 || refunded > 0 || (held > 0 && held !== amount)) && (
            <div>
              <dt>Still held</dt>
              <dd>{formatLeaseDepositAmount(held, currency)}</dd>
            </div>
          )}
          {refunded > 0 && (
            <div>
              <dt>Previously refunded</dt>
              <dd>{formatLeaseDepositAmount(refunded, currency)}</dd>
            </div>
          )}
          {deducted > 0 && (
            <div>
              <dt>Agreed deductions recorded</dt>
              <dd>{formatLeaseDepositAmount(deducted, currency)}</dd>
            </div>
          )}
          {paidOn && (
            <div>
              <dt>Received</dt>
              <dd>
                <time dateTime={paidOn}>{formatRentDate(paidOn)}</time>
              </dd>
            </div>
          )}
        </dl>
      )}
      {recordedByLandlord && (
        <p className={styles.muted}>Recorded by landlord</p>
      )}
      {row.status === "pending" && (
        <p className={styles.muted}>
          {row.can_pay
            ? "Tenant can pay by M-Pesa."
            : "Online payment unavailable."}
        </p>
      )}
      {receipt && paidOn && (
        <a className={styles.link} href={leaseDepositReceiptPath(row.lease_id)}>
          <ReceiptText size={16} aria-hidden="true" /> View receipt
          <span className="sr-only"> for {row.unit_label}</span>
        </a>
      )}
      {(held > 0 ||
        refunded > 0 ||
        deducted > 0 ||
        row.status === "refunded") && (
        <Link
          className={styles.link}
          href={moveOutHref(landlordMoveOutPath, row.lease_id)}
        >
          Move-out statement
          <span className="sr-only"> for {row.unit_label}</span>
        </Link>
      )}
      {needsReview && (
        <div className={styles.review}>
          {row.status !== "review" && <strong>Payment needs review</strong>}
          <p className={styles.muted}>
            Wait for payment confirmation before asking the tenant to pay again.
          </p>
          <Link className={styles.link} href="/dashboard/landlord/help">
            Get payment help
          </Link>
        </div>
      )}
    </li>
  );
}

export default async function LandlordSecurityDeposits({
  searchParams,
}: {
  searchParams: Promise<{
    lease?: string | string[];
    page?: string | string[];
  }>;
}) {
  const [session, roles, query] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
    searchParams,
  ]);
  const lease = leaseDepositId.safeParse(query?.lease);
  const leaseId = lease.success ? lease.data : null;
  const requestedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = requestedPage <= leaseDepositMaxPage ? requestedPage : 1;
  const href = depositHref(leaseId, page);
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(href)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const result =
    query?.lease !== undefined && !leaseId
      ? { state: "lease" as const }
      : await readLeaseDeposits({
          actor: session.user.id,
          side: "landlord",
          leaseId,
          page,
        });
  const report = result.state === "ready" ? result.data : null;
  const hasNext = Boolean(
    report &&
    page < leaseDepositMaxPage &&
    report.count > leaseDepositPageSize * page,
  );

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <Link className={styles.link} href="/dashboard/landlord/rent">
          <ArrowLeft size={16} aria-hidden="true" /> Rent overview
        </Link>
        <h1>Security deposits</h1>
        <p className={styles.muted}>Track deposits agreed on your leases.</p>
        <Link
          className={styles.link}
          href={moveOutHref(landlordMoveOutPath, leaseId)}
        >
          Move-out statements
        </Link>
        {query?.lease !== undefined && (
          <Link className={styles.link} href={landlordDepositsPath}>
            All deposits
          </Link>
        )}
      </header>

      {report ? (
        <>
          {report.count > 0 && report.held_totals.length > 0 && (
            <section className={styles.totals} aria-labelledby="deposits-total">
              <h2 id="deposits-total">Deposits held</h2>
              <ul aria-label="Amount held by currency">
                {report.held_totals.map(
                  ({ currency: totalCurrency, held: heldAmount }) => (
                    <li key={totalCurrency}>
                      {formatLeaseDepositAmount(heldAmount, totalCurrency)}
                    </li>
                  ),
                )}
              </ul>
              <p className={styles.muted}>
                Includes amounts recorded by landlords.
              </p>
            </section>
          )}
          <section
            id="deposit-records"
            className={styles.panel}
            aria-labelledby="deposits-records-heading"
          >
            <h2 id="deposits-records-heading">Deposit records</h2>
            {report.rows.length ? (
              <ul className={styles.records}>
                {report.rows.map((row) => (
                  <DepositRow key={row.lease_id} row={row} />
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>
                {page > 1
                  ? "No deposit records on this page."
                  : leaseId
                    ? "This lease has no security deposit."
                    : "None of your leases have a security deposit yet."}
              </p>
            )}
            {(page > 1 || hasNext) && (
              <nav className={styles.pages} aria-label="Deposit pages">
                {page > 1 && (
                  <Link
                    className={styles.link}
                    href={`${depositHref(leaseId, page - 1)}#deposit-records`}
                  >
                    Previous
                  </Link>
                )}
                <span className={styles.muted}>Page {page}</span>
                {hasNext && (
                  <Link
                    className={styles.link}
                    href={`${depositHref(leaseId, page + 1)}#deposit-records`}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      ) : (
        <section className={styles.panel} aria-labelledby="deposits-error">
          <h2 id="deposits-error">
            {result.state === "lease"
              ? "Lease unavailable"
              : "Couldn’t load security deposits"}
          </h2>
          {result.state === "lease" ? (
            <Link className={styles.link} href="/dashboard/landlord/leases">
              View your leases
            </Link>
          ) : (
            <a className={styles.link} href={href}>
              Try again
            </a>
          )}
        </section>
      )}
    </article>
  );
}
