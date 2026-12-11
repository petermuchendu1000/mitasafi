import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, ReceiptText } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import { readLeaseDeposits } from "@/lib/landlord/lease-deposit-report";
import { moveOutHref, tenantMoveOutPath } from "@/lib/landlord/lease-move-out";
import {
  formatLeaseDepositAmount,
  leaseDepositId,
  leaseDepositMaxPage,
  leaseDepositPageSize,
  leaseDepositReceiptPath,
  leaseDepositStatusLabel,
  tenantDepositsPath,
  type LeaseDeposit,
} from "@/lib/landlord/lease-deposits";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import { LeaseMpesaCheckout } from "../LeaseMpesaCheckout";
import { formatRentDate } from "../rent-display";
import styles from "../utilities/utilities.module.css";

export const metadata: Metadata = {
  title: "Security deposits | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

function DepositCard({ deposit }: { deposit: LeaseDeposit }) {
  const {
    lease_id: id,
    amount,
    currency,
    status,
    held,
    refunded,
    deducted = 0,
    receipt,
    paid_on: paidOn,
  } = deposit;
  const isHeld = status === "held" || status === "partially_refunded";
  const showCheckout =
    deposit.can_pay || (deposit.can_check ?? status === "processing");
  const legacy =
    !receipt && (isHeld || status === "refunded" || status === "settled");
  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div>
          <h2>{deposit.unit_label}</h2>
          {deposit.lease_start && (
            <p className={styles.muted}>
              Lease from{" "}
              <time dateTime={deposit.lease_start}>
                {formatRentDate(deposit.lease_start)}
              </time>
            </p>
          )}
        </div>
        <div className={styles.figure}>
          <strong>{formatLeaseDepositAmount(amount, currency)}</strong>
          <p className={styles.status} data-paid={isHeld}>
            {leaseDepositStatusLabel[status]}
          </p>
        </div>
      </div>
      {!currency && <p className={styles.muted}>Currency unavailable</p>}
      {legacy && <p className={styles.muted}>Recorded by your landlord.</p>}
      {deposit.needs_review && status !== "review" && (
        <p className={styles.muted}>A payment update needs review.</p>
      )}
      {(deducted > 0 || refunded > 0) && (
        <dl className={styles.details}>
          {refunded > 0 && (
            <div>
              <dt>Recorded refund</dt>
              <dd>{formatLeaseDepositAmount(refunded, currency)}</dd>
            </div>
          )}
          {deducted > 0 && (
            <div>
              <dt>Agreed deductions recorded</dt>
              <dd>{formatLeaseDepositAmount(deducted, currency)}</dd>
            </div>
          )}
          <div>
            <dt>Currently held</dt>
            <dd>{formatLeaseDepositAmount(held, currency)}</dd>
          </div>
        </dl>
      )}
      {deducted > 0 && (
        <Link className={styles.link} href={moveOutHref(tenantMoveOutPath, id)}>
          Move-out statement <ArrowRight size={16} aria-hidden="true" />
          <span className="sr-only"> for {deposit.unit_label}</span>
        </Link>
      )}
      {receipt && paidOn && (
        <>
          <p className={styles.muted}>
            Paid <time dateTime={paidOn}>{formatRentDate(paidOn)}</time>
          </p>
          <a className={styles.link} href={leaseDepositReceiptPath(id)}>
            <ReceiptText size={16} aria-hidden="true" /> View deposit receipt
            <span className="sr-only"> for {deposit.unit_label}</span>
          </a>
        </>
      )}
      {showCheckout && (
        <LeaseMpesaCheckout
          kind="deposit"
          id={id}
          amount={amount}
          processing={!deposit.can_pay}
        />
      )}
      {status === "pending" && !deposit.can_pay && (
        <p className={styles.muted}>
          Online payment isn’t available for this lease.
        </p>
      )}
      {status === "review" && !showCheckout && (
        <Link className={styles.link} href="/contact">
          Contact support
        </Link>
      )}
    </li>
  );
}

export default async function TenantDeposits({
  searchParams,
}: {
  searchParams: Promise<{
    lease?: string | string[];
    page?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const requested =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = requested <= leaseDepositMaxPage ? requested : 1;
  const lease = leaseDepositId.safeParse(query?.lease);
  const leaseId = lease.success ? lease.data : undefined;
  const valid = query?.lease === undefined || lease.success;
  const href = (index: number) => {
    const params = new URLSearchParams({
      ...(leaseId && { lease: leaseId }),
      ...(index > 1 && { page: String(index) }),
    });
    return params.size ? `${tenantDepositsPath}?${params}` : tenantDepositsPath;
  };

  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(href(page))}`);

  const [{ data: profile }, unreadMessageCount, result] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    valid
      ? readLeaseDeposits({ actor: user.id, side: "tenant", leaseId, page })
      : { state: "lease" as const },
  ]);
  const report = result.state === "ready" ? result.data : null;
  const more = Boolean(
    report &&
    page < leaseDepositMaxPage &&
    report.count > page * leaseDepositPageSize,
  );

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
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link
            href={
              leaseId
                ? `/dashboard/rent?${new URLSearchParams({ lease: leaseId })}`
                : "/dashboard/rent"
            }
            className={styles.link}
          >
            <ArrowLeft size={16} aria-hidden="true" /> My home
          </Link>
          <h1>Security deposits</h1>
          <p className={styles.muted}>See your deposit balance and receipt.</p>
          <Link href={tenantMoveOutPath} className={styles.link}>
            Move-out statements <ArrowRight aria-hidden="true" size={16} />
          </Link>
          {(leaseId || !valid) && (
            <Link href={tenantDepositsPath} className={styles.link}>
              All deposits
            </Link>
          )}
        </header>
        {!report ? (
          <section className={styles.card} aria-label="Deposits unavailable">
            <p>
              {result.state === "lease"
                ? "This lease is unavailable."
                : "Couldn’t load your security deposits."}
            </p>
            {result.state === "unavailable" && (
              <a className={styles.link} href={href(page)}>
                Try again
              </a>
            )}
          </section>
        ) : report.rows.length ? (
          <ul className={styles.list}>
            {report.rows.map((deposit) => (
              <DepositCard deposit={deposit} key={deposit.lease_id} />
            ))}
          </ul>
        ) : (
          <p className={styles.card}>
            {page > 1
              ? "No deposits on this page."
              : "There’s no security deposit on record."}
          </p>
        )}
        {report && (page > 1 || more) && (
          <nav
            className={styles.pagination}
            aria-label="Security deposit pages"
          >
            {page > 1 && (
              <Link className={styles.link} href={href(page - 1)}>
                <ArrowLeft size={16} aria-hidden="true" /> Previous
              </Link>
            )}
            <span>Page {page}</span>
            {more && (
              <Link className={styles.link} href={href(page + 1)}>
                Next <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
