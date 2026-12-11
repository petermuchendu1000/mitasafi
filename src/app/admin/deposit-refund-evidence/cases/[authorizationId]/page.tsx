import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/identity/require-admin";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import { moveOutRequestedPage } from "@/lib/landlord/lease-move-out";
import styles from "../../../deposit-refund-sources/refund-sources.module.css";
import {
  hasConfiguredRefundRecoveryAccount,
  readAdminRefundCase,
} from "../../case-data";
import {
  caseDecisionLabels,
  caseStateLabels,
  refundCaseHref,
  refundCasePageSize,
  refundEvidencePath,
} from "../../case-view";
import evidenceStyles from "../../evidence.module.css";
import RefundCaseActionForm from "../../RefundCaseActionForm";
import RefundCaseRecoveryForm from "../../RefundCaseRecoveryForm";

export const metadata: Metadata = {
  title: "Refund exception case | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const local = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export default async function RefundCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ authorizationId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const admin = await requireAdmin();
  if (admin.error || !admin.userId) notFound();
  const id = depositRefundId.safeParse((await params).authorizationId);
  if (!id.success) notFound();
  const page = moveOutRequestedPage((await searchParams).page);
  const href = (number: number) =>
    refundCaseHref(id.data) + (number > 1 ? `?page=${number}` : "");
  const data = await readAdminRefundCase(admin.userId, id.data, page);
  if (data === null) notFound();
  if (data === undefined)
    return (
      <section className={styles.workspace}>
        <Link href={refundEvidencePath} className={styles.link}>
          <ArrowLeft size={16} aria-hidden="true" /> Refund payment review
        </Link>
        <h1>Refund exception case</h1>
        <p role="alert">Couldn’t load the refund case.</p>
        <a className={styles.link} href={href(page)}>
          Try again
        </a>
      </section>
    );

  const item = data.case;
  const recovery = data.dispatch_recovery;
  const closedDispatch = Boolean(data.dispatch_closed && recovery);
  const canRelease = Boolean(
    recovery &&
    data.dispatch_release_available &&
    !data.dispatch_recheck_pending &&
    !closedDispatch,
  );
  const checksAvailable = Boolean(
    data.dispatch_recheck_available &&
    hasConfiguredRefundRecoveryAccount(data.dispatch_recheck_account),
  );
  const showDispatch =
    item.dispatch_review_at ||
    recovery ||
    data.dispatch_recheck_pending ||
    data.dispatch_recheck_available ||
    data.dispatch_rechecked_at;
  const recoveryTarget = {
    authorizationId: item.authorization_id,
    statementId: item.statement_id,
    revision: item.revision,
    lastActionId: item.last_action_id,
    requestId: randomUUID(),
  };
  const next = page * refundCasePageSize < data.count && page < 40_001;
  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <Link href={refundEvidencePath} className={styles.link}>
          <ArrowLeft size={16} aria-hidden="true" /> Refund payment review
        </Link>
        <h1>Refund exception case</h1>
        <p aria-live="polite">{caseStateLabels[item.state]}</p>
        {item.state === "reopened" && (
          <p>New refund evidence requires another review.</p>
        )}
      </header>
      <section className={styles.section} aria-labelledby="case-refund-details">
        <h2 id="case-refund-details">Refund details</h2>
        <dl className={evidenceStyles.details}>
          <div>
            <dt>Refund reference</dt>
            <dd>{item.reference}</dd>
          </div>
          <div>
            <dt>Authorized amount</dt>
            <dd>{formatLeaseDepositAmount(item.amount, item.currency)}</dd>
          </div>
          <div>
            <dt>Payment evidence flagged for review</dt>
            <dd>{item.evidence_count}</dd>
          </div>
          <div>
            <dt>Automatic tracking</dt>
            <dd>
              {item.monitoring_review
                ? "Needs review"
                : "No open tracking flag"}
            </dd>
          </div>
        </dl>
        <Link
          href={`${refundEvidencePath}?statement=${item.statement_id}`}
          className={styles.link}
        >
          View this statement’s payment evidence{" "}
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </section>
      {showDispatch && (
        <section
          className={styles.section}
          aria-labelledby="case-payout-status"
        >
          <h2 id="case-payout-status">Payout status</h2>
          {recovery ? (
            <>
              <p>
                <strong>
                  {canRelease || closedDispatch
                    ? "PalPluss confirmed no transfer"
                    : "Non-send evidence needs review"}
                </strong>
              </p>
              {recovery === "EXPIRED" && (
                <p>The PalPluss approval expired before the transfer.</p>
              )}
              {recovery === "REJECTED" && (
                <p>PalPluss recorded a declined approval.</p>
              )}
              {closedDispatch ? (
                <p>
                  The payout request is closed and its payout hold was released.
                  The deposit refund is still due.
                </p>
              ) : canRelease ? (
                <p>
                  Closing releases the payout hold. The deposit refund stays
                  due. The landlord can review a separate authorization for a
                  new attempt.
                </p>
              ) : (
                <p>
                  The payout hold stays in place. Review the latest payment
                  evidence before closing this request.
                </p>
              )}
            </>
          ) : (
            <>
              <p>
                <strong>Transfer outcome unconfirmed</strong>
              </p>
              <p>
                The payout hold stays in place until provider evidence confirms
                the outcome.
              </p>
            </>
          )}
          {!recovery && data.dispatch_rechecked_at && (
            <p>
              Last inconclusive check{" "}
              <time dateTime={data.dispatch_rechecked_at}>
                {local.format(new Date(data.dispatch_rechecked_at))}
              </time>
            </p>
          )}
          {data.dispatch_recheck_pending && !closedDispatch && (
            <>
              <p role="status">PalPluss status check queued.</p>
              <p>
                The check runs when the worker for this payout account is
                available.
              </p>
              <a className={styles.link} href={href(page)}>
                Refresh payout status
              </a>
            </>
          )}
          {canRelease ? (
            <RefundCaseRecoveryForm
              key={`release-${item.revision}`}
              target={recoveryTarget}
              release
            />
          ) : (
            !data.dispatch_recheck_pending &&
            !closedDispatch &&
            (checksAvailable ? (
              <RefundCaseRecoveryForm
                key={`check-${item.revision}`}
                target={recoveryTarget}
                release={false}
              />
            ) : data.dispatch_recheck_available ? (
              <p>PalPluss checks are paused for this payout account.</p>
            ) : null)
          )}
        </section>
      )}
      {item.state !== "closed" && (
        <section
          className={styles.section}
          aria-labelledby="case-outcome-title"
        >
          <h2 id="case-outcome-title">Record an outcome</h2>
          <p>
            The payment and deposit balance continue to follow verified
            evidence.
          </p>
          <RefundCaseActionForm
            key={item.last_action_id ?? item.revision}
            target={{
              authorizationId: item.authorization_id,
              statementId: item.statement_id,
              revision: item.revision,
              lastActionId: item.last_action_id,
              requestId: randomUUID(),
            }}
          />
        </section>
      )}
      <section className={styles.section} aria-labelledby="case-history-title">
        <h2 id="case-history-title">Case history</h2>
        {data.rows.length ? (
          <ul className={evidenceStyles.list}>
            {data.rows.map((entry) => (
              <li key={entry.id} className={evidenceStyles.record}>
                <strong>{caseDecisionLabels[entry.decision]}</strong>
                <p className={evidenceStyles.caseNote}>{entry.note}</p>
                <dl className={evidenceStyles.details}>
                  <div>
                    <dt>Recorded by</dt>
                    <dd>{entry.actor_id}</dd>
                  </div>
                  <div>
                    <dt>Recorded at</dt>
                    <dd>
                      <time dateTime={entry.recorded_at}>
                        {local.format(new Date(entry.recorded_at))}
                      </time>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <p>No outcomes on this page.</p>
        )}
        {(page > 1 || next) && (
          <nav aria-label="Case history pages" className={evidenceStyles.pager}>
            {page > 1 && (
              <Link href={href(page - 1)} className={styles.link}>
                <ArrowLeft size={15} aria-hidden="true" /> Previous
              </Link>
            )}
            <span>Page {page}</span>
            {next && (
              <Link href={href(page + 1)} className={styles.link}>
                Next <ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </section>
    </section>
  );
}
