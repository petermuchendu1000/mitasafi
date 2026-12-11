import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, FileText } from "lucide-react";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  formatLeaseDepositAmount,
  landlordDepositsPath,
} from "@/lib/landlord/lease-deposits";
import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import {
  depositRefundHref,
  landlordDepositRefundPath,
} from "@/lib/landlord/lease-deposit-refunds";
import {
  landlordMoveOutPath,
  moveOutCategoryLabel,
  moveOutHref,
  moveOutId,
  moveOutMaxPage,
  moveOutPageSize,
  moveOutRefundNeedsReview,
  moveOutRequestedPage,
  moveOutStatementPath,
  moveOutStatusLabel,
  type MoveOutRecord,
  type MoveOutStatement,
} from "@/lib/landlord/lease-move-out";
import { formatRentDate } from "../../../../rent/rent-display";
import {
  MoveOutAmounts,
  MoveOutForm,
  RecordMoveOutDeductions,
} from "./MoveOutForm";
import styles from "./move-out.module.css";

export const metadata: Metadata = {
  title: "Move-out statements | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const blockedText: Record<
  NonNullable<MoveOutRecord["blocked_reason"]>,
  string
> = {
  lease_open: "A statement can be shared after the lease ends.",
  no_held_balance: "There is no remaining deposit recorded for this lease.",
  payment_review:
    "Resolve the deposit payment review before sharing a statement.",
  renter_unlinked: "Link the tenant’s account before sharing a statement.",
};

function LeaseMoveOutRecord({ record }: { record: MoveOutRecord }) {
  const {
    latest,
    held,
    currency,
    ended_on: endedOn,
    can_publish: canPublish,
    lease_id: lease,
  } = record;
  const agreed = latest?.status === "agreed" ? latest : null;
  const needsReview = moveOutRefundNeedsReview(record);
  return (
    <li className={styles.record}>
      <div className={styles.recordHeader}>
        <div>
          <h3>{record.unit_label}</h3>
          {endedOn && (
            <p className={styles.muted}>
              Lease ended{" "}
              <time dateTime={endedOn}>{formatRentDate(endedOn)}</time>
            </p>
          )}
          <p className={styles.status} data-status={latest?.status}>
            {latest
              ? moveOutStatusLabel[latest.status]
              : canPublish
                ? "Ready to prepare"
                : "Unavailable"}
          </p>
        </div>
        <div className={styles.figure}>
          <span className={styles.muted}>
            {needsReview
              ? "Agreed refund"
              : agreed
                ? agreed.return_amount > 0
                  ? "Agreed refund"
                  : "No refund due"
                : "Deposit held"}
          </span>
          <strong>
            {formatLeaseDepositAmount(
              agreed?.return_amount ?? held,
              agreed?.currency ?? currency,
            )}
          </strong>
        </div>
      </div>
      <Link
        className={styles.link}
        href={moveOutHref(landlordMoveOutPath, lease)}
      >
        {latest
          ? "View statement"
          : canPublish
            ? "Prepare statement"
            : "View lease details"}{" "}
        <ArrowRight size={16} aria-hidden="true" />
        <span className="sr-only"> for {record.unit_label}</span>
      </Link>
    </li>
  );
}

function StatementDetails({
  statement,
  active = false,
  needsReview = false,
  paymentState,
}: {
  statement: MoveOutStatement;
  active?: boolean;
  needsReview?: boolean;
  paymentState?: "confirmed" | "review" | "unavailable";
}) {
  let refundLabel = "Proposed refund";
  if (statement.status === "agreed") {
    refundLabel =
      paymentState === "confirmed"
        ? "Refund sent"
        : !active || needsReview || paymentState === "unavailable"
          ? "Agreed refund"
          : statement.return_amount > 0
            ? "Refund due"
            : "No refund due";
  }
  return (
    <div className={styles.statement}>
      <MoveOutAmounts
        held={statement.held}
        deductions={statement.deductions}
        remaining={statement.return_amount}
        currency={statement.currency}
        refundLabel={refundLabel}
      />
      {needsReview && (
        <div>
          <strong className={styles.status} data-status="refund_review">
            Refund needs review
          </strong>
          <p className={styles.muted}>
            {paymentState === "review"
              ? "A payout record needs review."
              : "Deposit records changed after this agreement."}
          </p>
        </div>
      )}
      {active &&
        !needsReview &&
        !paymentState &&
        statement.status === "agreed" &&
        statement.return_amount > 0 && (
          <p className={styles.muted}>
            The tenant agreed to this amount. The refund is still due.
          </p>
        )}
      {statement.items.length ? (
        <ul className={styles.items} aria-label="Deductions">
          {statement.items.map((item, index) => (
            <li className={styles.item} key={`${statement.id}-${index}`}>
              <div className={styles.itemHeader}>
                <strong>{moveOutCategoryLabel[item.category]}</strong>
                <strong>
                  {formatLeaseDepositAmount(item.amount, statement.currency)}
                </strong>
              </div>
              <p className={styles.longText}>{item.description}</p>
              {item.evidence_reference && (
                <p className={styles.muted}>
                  Evidence reference {item.evidence_reference}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>No deductions.</p>
      )}
      {statement.note && <p className={styles.longText}>{statement.note}</p>}
      {statement.request_reason && (
        <div className={styles.reply}>
          <strong>Tenant’s requested changes</strong>
          <p className={styles.longText}>{statement.request_reason}</p>
        </div>
      )}
      <a
        className={styles.link}
        href={moveOutStatementPath(statement.lease_id, statement.id)}
      >
        <FileText size={16} aria-hidden="true" /> Open statement copy
        <span className="sr-only"> version {statement.version}</span>
      </a>
      {active &&
        statement.status === "agreed" &&
        statement.return_amount > 0 && (
          <Link
            className={styles.link}
            href={depositRefundHref(landlordDepositRefundPath, statement.id)}
          >
            {paymentState ? "Refund status" : "Refund setup"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        )}
    </div>
  );
}

function LeaseMoveOut({
  record,
  history,
  paymentState,
}: {
  record: MoveOutRecord;
  history: MoveOutStatement[];
  paymentState?: "confirmed" | "review" | "unavailable";
}) {
  const {
    latest,
    can_publish: canPublish,
    held,
    currency,
    lease_id: lease,
    ended_on: endedOn,
    blocked_reason: blocked,
    draft_scope: draftScope,
  } = record;
  const earlier = history.filter((statement) => statement.id !== latest?.id);
  return (
    <>
      <section className={styles.panel} aria-labelledby="move-out-lease">
        <h2 id="move-out-lease">{record.unit_label}</h2>
        {endedOn && (
          <p className={styles.muted}>
            Lease ended{" "}
            <time dateTime={endedOn}>{formatRentDate(endedOn)}</time>
          </p>
        )}
        {!latest && (
          <p className={styles.muted}>
            Deposit held{" "}
            <strong>{formatLeaseDepositAmount(held, currency)}</strong>
          </p>
        )}
        {!canPublish &&
          blocked &&
          (blocked !== "no_held_balance" || !record.deductions_posted_at) && (
            <p className={styles.muted}>{blockedText[blocked]}</p>
          )}
      </section>
      {latest && (
        <section className={styles.panel} aria-labelledby="latest-move-out">
          <div className={styles.recordHeader}>
            <div>
              <h2 id="latest-move-out">Statement {latest.version}</h2>
              <p className={styles.muted}>
                Shared{" "}
                <time dateTime={latest.published_at}>
                  {formatRentDate(latest.published_at)}
                </time>
              </p>
            </div>
            <strong className={styles.status} data-status={latest.status}>
              {moveOutStatusLabel[latest.status]}
            </strong>
          </div>
          <StatementDetails
            statement={latest}
            active
            needsReview={
              paymentState === "review" ||
              (paymentState !== "confirmed" && moveOutRefundNeedsReview(record))
            }
            paymentState={paymentState}
          />
          {record.deductions_posted_at ? (
            <p className={styles.muted}>
              Agreed deductions recorded on{" "}
              <time dateTime={record.deductions_posted_at}>
                {formatRentDate(record.deductions_posted_at)}
              </time>
              .{" "}
              {held === 0
                ? "Deposit settled."
                : `${formatLeaseDepositAmount(held, latest.currency)} still held.`}
            </p>
          ) : record.can_post_deductions ? (
            <RecordMoveOutDeductions
              statement={latest.id}
              amount={latest.deductions}
              currency={latest.currency}
            />
          ) : latest.status === "agreed" && latest.deductions > 0 ? (
            <p className={styles.muted}>
              Review the deposit and payment records before recording the
              deductions.
            </p>
          ) : null}
        </section>
      )}
      {canPublish &&
        currency &&
        draftScope &&
        (!latest || latest.status === "changes_requested") && (
          <MoveOutForm
            key={`${latest?.id ?? lease}:${draftScope}`}
            lease={lease}
            draftScope={draftScope}
            held={held}
            currency={currency}
            previous={latest}
          />
        )}
      {earlier.length > 0 && (
        <section className={styles.panel} aria-labelledby="move-out-history">
          <h2 id="move-out-history">Earlier statements</h2>
          <div className={styles.history}>
            {earlier.map((statement) => (
              <details key={statement.id}>
                <summary>
                  Version {statement.version}{" "}
                  <span className={styles.muted}>
                    · {moveOutStatusLabel[statement.status]}
                  </span>
                </summary>
                <StatementDetails statement={statement} />
              </details>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export default async function LandlordMoveOutPage({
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
  const selected = moveOutId.safeParse(query?.lease);
  const lease = selected.success ? selected.data : null;
  const page = lease ? 1 : moveOutRequestedPage(query?.page);
  const href = (index: number) =>
    moveOutHref(landlordMoveOutPath, lease, index);
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(href(page))}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const result =
    query?.lease !== undefined && !lease
      ? { state: "lease" as const }
      : await readMoveOutSettlements({
          actor: session.user.id,
          side: "landlord",
          leaseId: lease,
          page,
        });
  const report = result.state === "ready" ? result.data : null;
  const record = lease && report?.rows.find((row) => row.lease_id === lease);
  const agreement =
    record &&
    record.latest?.status === "agreed" &&
    record.latest.return_amount > 0
      ? record.latest
      : null;
  const payment = agreement
    ? await readDepositRefundPayment({
        actor: session.user.id,
        side: "landlord",
        statementId: agreement.id,
      })
    : null;
  const paymentState =
    payment?.state === "ready"
      ? agreement &&
        payment.data.amount === agreement.return_amount &&
        payment.data.currency === agreement.currency &&
        payment.data.lease_id === lease
        ? payment.data.status
        : "unavailable"
      : payment?.state === "unavailable"
        ? "unavailable"
        : undefined;
  const hasNext = Boolean(
    report && page < moveOutMaxPage && report.count > page * moveOutPageSize,
  );

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <Link
          className={styles.link}
          href={moveOutHref(landlordDepositsPath, lease)}
        >
          <ArrowLeft size={16} aria-hidden="true" /> Security deposits
        </Link>
        <h1>Move-out statements</h1>
        <p className={styles.muted}>
          Show the tenant how their deposit is worked out.
        </p>
        {query?.lease !== undefined && (
          <Link className={styles.link} href={landlordMoveOutPath}>
            All move-out statements
          </Link>
        )}
      </header>
      {!report ? (
        <section className={styles.panel} aria-labelledby="move-out-error">
          <h2 id="move-out-error">
            {result.state === "lease"
              ? "Lease unavailable"
              : "Couldn’t load move-out statements"}
          </h2>
          {result.state === "unavailable" && (
            <a className={styles.link} href={href(page)}>
              Try again
            </a>
          )}
        </section>
      ) : record ? (
        <LeaseMoveOut
          record={record}
          history={report.history}
          paymentState={paymentState}
        />
      ) : (
        <section
          className={styles.panel}
          id="move-out-leases"
          aria-labelledby="move-out-leases-heading"
        >
          <h2 id="move-out-leases-heading">Leases</h2>
          {report.rows.length > 0 ? (
            <ul className={styles.records}>
              {report.rows.map((row) => (
                <LeaseMoveOutRecord record={row} key={row.lease_id} />
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>
              {page > 1
                ? "No leases on this page."
                : lease
                  ? "There is no move-out deposit record for this lease."
                  : "No ended leases with a deposit to review."}
            </p>
          )}
          {(page > 1 || hasNext) && (
            <nav className={styles.pages} aria-label="Move-out pages">
              {page > 1 && (
                <Link
                  className={styles.link}
                  href={`${href(page - 1)}#move-out-leases`}
                >
                  Previous
                </Link>
              )}
              <span className={styles.muted}>Page {page}</span>
              {hasNext && (
                <Link
                  className={styles.link}
                  href={`${href(page + 1)}#move-out-leases`}
                >
                  Next
                </Link>
              )}
            </nav>
          )}
        </section>
      )}
    </article>
  );
}
