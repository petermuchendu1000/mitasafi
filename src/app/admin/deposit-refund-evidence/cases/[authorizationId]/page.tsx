import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/identity/require-admin";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import { moveOutRequestedPage } from "@/lib/landlord/lease-move-out";
import { createAdminClient } from "@/lib/supabase/admin";
import styles from "../../../deposit-refund-sources/refund-sources.module.css";
import {
  caseDecisionLabels,
  caseStateLabels,
  refundCaseDetail,
  refundCaseHref,
  refundCasePageSize,
  refundEvidencePath,
} from "../../case-view";
import evidenceStyles from "../../evidence.module.css";
import RefundCaseActionForm from "../../RefundCaseActionForm";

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

async function read(actor: string, id: string, page: number) {
  try {
    const response = await createAdminClient()
      .rpc("get_admin_lease_deposit_refund_case", {
        p_actor_id: actor,
        p_authorization_id: id,
        p_offset: (page - 1) * refundCasePageSize,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (response.error) return undefined;
    if (response.data === null) return null;
    const parsed = refundCaseDetail.safeParse(response.data);
    if (parsed.success && parsed.data.case.authorization_id === id)
      return parsed.data;
  } catch {
    return undefined;
  }
}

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
  const data = await read(admin.userId, id.data, page);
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
          {item.dispatch_review_at && (
            <div>
              <dt>Payout request</dt>
              <dd>Needs review</dd>
            </div>
          )}
        </dl>
        <Link
          href={`${refundEvidencePath}?statement=${item.statement_id}`}
          className={styles.link}
        >
          View this statement’s payment evidence{" "}
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </section>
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
