import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, TriangleAlert } from "lucide-react";
import { auditHref } from "../../audit/audit-view";
import { getProviderPayoutAccount, getProviderPayoutDispatchAccount } from "@/lib/payments/provider-payout-config";
import { adminDispatchCopy } from "@/lib/payments/provider-payout-status";
import {
  getAdminPayoutDetail,
  parseAdminPayoutPage,
  parseAdminPayoutReference,
} from "@/lib/services/admin-payouts";
import {
  formatPayoutValue,
  payoutDate,
  payoutHref,
  payoutMethodLabel,
  payoutStatus,
  payoutStatusLabel,
  type PayoutQueueParams,
} from "../payout-view";
import styles from "../payouts.module.css";
import { PayoutDispatchForm } from "./PayoutDispatchForm";
import { PayoutReviewForm, type PayoutReviewOption } from "./PayoutReviewForm";

export const metadata: Metadata = { title: "Payout details | MitaSafi Admin" };

function PayoutTime({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{payoutDate(value)}</time> : "—";
}

const historyLabels: Record<string, string> = {
  provider_payout_review_add_note: "Note added",
  provider_payout_review_flag_for_review: "Flagged for review",
  provider_payout_review_clear_flag: "Review flag cleared",
  provider_payout_review_record_paid: "Recorded as paid",
  provider_payout_review_record_no_transfer: "Closed and returned to wallet",
  provider_payout_dispatch_queued: "Queued for PalPluss",
  provider_payout_dispatch_cancelled: "Stopped before sending",
  provider_payout_dispatch_started: "Started PalPluss request",
  provider_payout_dispatch_updated: "PalPluss status checked",
  provider_payout_dispatch_recheck_requested: "PalPluss recheck requested",
  provider_payout_dispatch_paid: "M-Pesa transfer confirmed",
  provider_payout_dispatch_returned: "Restored to wallet",
};

export default async function AdminPayoutDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PayoutQueueParams>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { status } = payoutStatus(query.status);
  const reference = parseAdminPayoutReference(query.reference) ?? "";
  const page = parseAdminPayoutPage(query.page);
  const backHref = payoutHref(status, reference, page);
  const detailHref = payoutHref(status, reference, page, id);
  const detail = await getAdminPayoutDetail(id);
  if (detail.kind === "missing") notFound();

  const back = <Link className={styles.inlineLink} href={backHref} prefetch={false}>
    <ArrowLeft size={17} aria-hidden="true" /> Provider payouts
  </Link>;
  if (detail.kind === "error") return (
    <section className={styles.workspace} aria-labelledby="payout-title">
      {back}
      <header className={styles.header}><h1 id="payout-title">Payout details</h1></header>
      <div className={styles.empty} role="status">
        <p>Couldn’t load this payout.</p>
        <a className={styles.inlineLink} href={detailHref}>Try again</a>
      </div>
    </section>
  );

  const { payout, ledger, issues, history, dispatch } = detail;
  const isOpen = payout.status === "pending" || payout.status === "processing";
  const dispatchState = dispatch?.state;
  const dispatchCopy = dispatchState ? adminDispatchCopy[dispatchState] : null;
  const approvalLink = dispatchState === "pending_approval" && dispatch?.approval_id
    ? `https://console.palpluss.com/approvals?request=${encodeURIComponent(dispatch.approval_id)}`
    : null;
  const automatic = !!dispatchState && dispatchState !== "blocked" && dispatchState !== "cancelled";
  const manualAllowed = !!dispatch && !automatic;
  const canQueue = dispatch?.can_queue && !!getProviderPayoutDispatchAccount();
  const canRecheck = dispatch?.can_recheck && !!getProviderPayoutAccount();
  const dispatchAction = canQueue ? "queue" : dispatch?.can_cancel ? "cancel" : canRecheck ? "recheck" : null;
  const canRecord = isOpen && payout.method === "mpesa" && payout.currency === "KES" &&
    !!payout.destinationLastFour && ledger?.debit?.matches && !ledger.reversal && manualAllowed;
  const canReturn = canRecord && !payout.hasRecordedReceipt && !payout.hasTransferReference &&
    !payout.processedAt && payout.providerErased === false;
  const options: PayoutReviewOption[] = [{ value: "add_note", label: "Add a note" }];
  if (dispatch && dispatchState !== "review") {
    options.push(payout.reviewRequired
      ? { value: "clear_flag", label: "Clear review flag" }
      : { value: "flag_for_review", label: "Flag for follow-up" });
  }
  if (canRecord) options.push({ value: "record_paid", label: "Record a completed transfer" });
  if (canReturn) options.push({ value: "record_no_transfer", label: "Close and return to wallet" });

  const method = payoutMethodLabel(payout.method);
  const walletEntries = ledger ? [
    { label: "Reserved for payout", entry: ledger.debit },
    { label: "Returned to wallet", entry: ledger.reversal },
  ] : [];

  return (
    <section className={`${styles.workspace} ${styles.detail}`} aria-labelledby="payout-title">
      {back}
      <header className={styles.header}>
        <h1 id="payout-title">Payout details</h1>
        <p>{payout.providerName ?? "Provider record unavailable"}</p>
      </header>
      <div className={styles.summary}>
        <div>
          <p className={styles.kicker}>Payout amount</p>
          <p className={styles.total}>{formatPayoutValue(payout.amount, payout.currency)}</p>
        </div>
        <p className={styles.destination}>{method}{payout.destinationLastFour && ` ending in ${payout.destinationLastFour}`}</p>
        <div className={styles.summaryStatus}>
          <span className={styles.status} data-status={payout.status}>
            {dispatchCopy && (isOpen || dispatchState === "paid" || dispatchState === "returned")
              ? dispatchCopy.label
              : payoutStatusLabel(payout.status)}
          </span>
          {payout.reviewRequired && <span className={styles.flag}>Flagged</span>}
        </div>
      </div>

      {issues.length > 0 && (
        <aside className={styles.attention} aria-labelledby="payout-attention">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <h2 id="payout-attention">Needs attention</h2>
            <ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
          </div>
        </aside>
      )}

      {payout.method === "mpesa" && (isOpen || dispatchState === "paid" || dispatchState === "returned") && (
        <section className={`${styles.panel} ${styles.dispatchPanel}`} aria-labelledby="payout-dispatch-title">
          <h2 id="payout-dispatch-title">Automatic M-Pesa transfer</h2>
          {dispatchCopy && dispatch ? <>
            <p className={styles.hint}>{dispatchCopy.next}</p>
            {dispatch.can_recheck && !canRecheck && <p className={styles.error}>PalPluss status checks are paused.</p>}
            {dispatch.reference && <dl className={styles.fields}>
              <div><dt>PalPluss reference</dt><dd>{dispatch.reference}</dd></div>
            </dl>}
            <div className={styles.dispatchLinks}>
              {approvalLink && <a className={styles.inlineLink} href={approvalLink} target="_blank" rel="noopener noreferrer">
                Open PalPluss approval <ArrowRight size={16} aria-hidden="true" />
              </a>}
              {!dispatch.can_cancel && isOpen && (
                <a className={styles.inlineLink} href={detailHref}>Refresh payout status</a>
              )}
            </div>
          </> : !dispatch ? (
            <p className={styles.error}>Couldn’t load the transfer status. <a href={detailHref}>Reload payout</a> before recording a transfer.</p>
          ) : canQueue ? (
            <p className={styles.hint}>Queue this payout for approval in PalPluss. The amount stays reserved.</p>
          ) : (
            <p className={styles.hint}>{dispatch.can_queue
              ? "Automatic transfers are paused. Use the review actions for this payout."
              : "This request needs manual review. Check the transfer and wallet records below."}</p>
          )}
          {dispatch && dispatchAction && (
            <PayoutDispatchForm key={`${dispatch.updated_at}-${dispatchAction}`}
              id={payout.id} version={dispatch.updated_at} mode={dispatchAction} reloadHref={detailHref} />
          )}
        </section>
      )}

      <div className={styles.caseGrid}>
        <div className={styles.stack}>
          <section className={styles.panel} aria-labelledby="payout-evidence">
            <h2 id="payout-evidence">Transfer record</h2>
            <dl className={styles.fields}>
              <div><dt>Payout reference</dt><dd>{payout.reference ?? payout.id}</dd></div>
              {payout.reference && <div><dt>Payout ID</dt><dd>{payout.id}</dd></div>}
              <div><dt>M-Pesa receipt</dt><dd>{payout.receipt ?? "—"}</dd></div>
              {payout.conversationId && <div><dt>M-Pesa conversation ID</dt><dd>{payout.conversationId}</dd></div>}
              {payout.originatorId && <div><dt>M-Pesa originator ID</dt><dd>{payout.originatorId}</dd></div>}
              <div><dt>Requested</dt><dd><PayoutTime value={payout.requestedAt} /></dd></div>
              {(payout.approvedAt || payout.approverName) && <div><dt>{automatic ? "Queued by admin" : "Approved by admin"}</dt><dd>
                <PayoutTime value={payout.approvedAt} />{payout.approverName && <span>{payout.approverName}</span>}
              </dd></div>}
              <div><dt>Outcome recorded</dt><dd><PayoutTime value={payout.processedAt} /></dd></div>
              {payout.reviewedAt && <div><dt>Last reviewed</dt><dd><PayoutTime value={payout.reviewedAt} /></dd></div>}
            </dl>
            <p className={styles.hint}>Times shown in East Africa Time.</p>
            <Link className={styles.inlineLink} href={payoutHref("all", payout.providerId)} prefetch={false}>
              View this provider’s payouts <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </section>

          <section className={styles.panel} aria-labelledby="wallet-ledger">
            <h2 id="wallet-ledger">Wallet entries</h2>
            {ledger ? (
              <dl className={styles.fields}>
                {walletEntries.map(({ label, entry }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{entry ? <>
                      <strong>{formatPayoutValue(entry.amount, payout.currency)}</strong>
                      <span>Balance after {formatPayoutValue(entry.balanceAfter, payout.currency)}</span>
                      <span><PayoutTime value={entry.createdAt} /></span>
                    </> : "No entry"}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className={styles.error}>Couldn’t load the wallet entries.</p>}
          </section>
        </div>

        <div className={styles.stack}>
          <PayoutReviewForm id={payout.id} version={payout.updatedAt} options={options} reloadHref={detailHref} />
          <section className={styles.panel} aria-labelledby="payout-review-history">
            <h2 id="payout-review-history">Review history</h2>
            {history === null ? <p className={styles.error}>Couldn’t load review history.</p>
              : history.length === 0 ? <p className={styles.hint}>No review activity yet.</p>
                : <ol className={styles.history} role="list">
                  {history.map((entry) => <li key={entry.id}>
                    <strong>{entry.action === "provider_payout_dispatch_updated" && entry.dispatchState
                      ? adminDispatchCopy[entry.dispatchState].label
                      : historyLabels[entry.action] ?? "Review updated"}</strong>
                    <p className={styles.hint}>
                      {entry.operatorName ?? (entry.action.startsWith("provider_payout_dispatch_") ? "MitaSafi" : "Admin")}
                      {" · "}<PayoutTime value={entry.createdAt} />
                    </p>
                    {entry.reason && <p>{entry.reason}</p>}
                    {entry.evidenceReference && <p className={styles.hint}>Reference {entry.evidenceReference}</p>}
                  </li>)}
                </ol>}
            <Link className={styles.inlineLink} href={auditHref({ reference: payout.id })} prefetch={false}>
              Audit log <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </section>
        </div>
      </div>
    </section>
  );
}
