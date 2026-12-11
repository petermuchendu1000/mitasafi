import { Check, ChevronDown, CircleHelp, Clock } from "lucide-react";
import { DISPUTE_REASONS, DISPUTE_RESOLUTIONS } from "@/lib/constants/disputes";
import type {
  BookingDispute,
  DisputeStatus,
  RefundStatus,
} from "@/types/bookings";
import styles from "./dispute.module.css";

const statuses: Record<
  DisputeStatus,
  { title: string; note: string; icon: typeof Check }
> = {
  open: {
    title: "Issue received",
    note: "MitaSafi has your report. Check back here for updates.",
    icon: Check,
  },
  investigating: {
    title: "Under review",
    note: "MitaSafi is reviewing what happened. Updates will appear here.",
    icon: Clock,
  },
  resolved: {
    title: "Issue resolved",
    note: "MitaSafi has finished reviewing this issue.",
    icon: Check,
  },
  closed: {
    title: "Issue closed",
    note: "MitaSafi has closed this report.",
    icon: CircleHelp,
  },
};

type RefundDisplay = { label: string; amountLabel: string; note?: string };

const refundStates: Record<RefundStatus, RefundDisplay> = {
  pending: { label: "Under review", amountLabel: "Proposed refund" },
  approved: {
    label: "Approved",
    amountLabel: "Approved amount",
    note: "Waiting for payment confirmation.",
  },
  rejected: { label: "Declined", amountLabel: "Proposed refund" },
  processed: {
    label: "Previously recorded",
    amountLabel: "Recorded amount",
    note: "Payment confirmation is unavailable for this record.",
  },
};

const confirmedRefund: RefundDisplay = {
  label: "Payment confirmed",
  amountLabel: "Refunded amount",
};

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});

export function DisputeStatusView({
  dispute,
  photos = [],
}: {
  dispute: BookingDispute;
  photos?: (string | null)[];
}) {
  const status = statuses[dispute.status] ?? statuses.open;
  const Icon = status.icon;
  const finished = dispute.status === "resolved" || dispute.status === "closed";
  const refundStatus = dispute.refund_status;
  const confirmedAt =
    refundStatus === "processed" &&
    dispute.refund_confirmed_at &&
    Number.isFinite(Date.parse(dispute.refund_confirmed_at))
      ? dispute.refund_confirmed_at
      : null;
  const refund = confirmedAt
    ? confirmedRefund
    : refundStatus && Object.hasOwn(refundStates, refundStatus)
      ? refundStates[refundStatus]
      : null;
  const refundReviewReason = dispute.refund_review_reason?.trim();
  const receivedAt =
    dispute.created_at && Number.isFinite(Date.parse(dispute.created_at))
      ? dispute.created_at
      : null;
  const decidedAt =
    dispute.resolved_at && Number.isFinite(Date.parse(dispute.resolved_at))
      ? dispute.resolved_at
      : null;
  const stages =
    dispute.status === "closed"
      ? ["Received", "Under review", "Closed"]
      : ["Received", "Under review", "Resolved"];
  const currentStage = finished
    ? 2
    : dispute.status === "investigating"
      ? 1
      : 0;

  return (
    <section className={styles.status} aria-label="Report details">
      <header>
        <h2>
          <Icon size={21} aria-hidden="true" /> {status.title}
        </h2>
        <p>{status.note}</p>
      </header>
      {(refund || (finished && dispute.resolution)) && (
        <div className={styles.outcome}>
          {finished && dispute.resolution && (
            <>
              <h3>Outcome</h3>
              <p>{dispute.resolution}</p>
            </>
          )}
          {refund && (
            <>
              <p>
                <strong>Refund</strong> · {refund.label}
              </p>
              {dispute.refund_amount !== null && (
                <p>
                  {refund.amountLabel} · KES{" "}
                  {dispute.refund_amount.toLocaleString("en-KE")}
                </p>
              )}
              {confirmedAt && (
                <p>
                  Confirmed{" "}
                  <time dateTime={confirmedAt}>
                    {dateFormat.format(new Date(confirmedAt))}
                  </time>
                </p>
              )}
              {refund.note && <p>{refund.note}</p>}
              {refundReviewReason && <p>{refundReviewReason}</p>}
            </>
          )}
        </div>
      )}
      <div>
        <h3>Progress</h3>
        <ol className={styles.progress}>
          {stages.map((stage, index) => (
            <li
              key={stage}
              aria-current={index === currentStage ? "step" : undefined}
              data-complete={index < currentStage}
            >
              <span>
                {stage}
                {index === 0 && receivedAt && (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={receivedAt}>
                      {dateFormat.format(new Date(receivedAt))}
                    </time>
                  </>
                )}
                {index === 2 && decidedAt && (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={decidedAt}>
                      {dateFormat.format(new Date(decidedAt))}
                    </time>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <details className={styles.reportDetails}>
        <summary>
          What was reported{" "}
          <ChevronDown
            size={17}
            className={styles.chevron}
            aria-hidden="true"
          />
        </summary>
        <dl>
          <div>
            <dt>Reason</dt>
            <dd>{DISPUTE_REASONS[dispute.dispute_type]}</dd>
          </div>
          <div>
            <dt>What happened</dt>
            <dd className={styles.description}>{dispute.description}</dd>
          </div>
          {dispute.desired_resolution && (
            <div>
              <dt>Requested outcome</dt>
              <dd>{DISPUTE_RESOLUTIONS[dispute.desired_resolution]}</dd>
            </div>
          )}
          {photos.length > 0 && (
            <div>
              <dt>Photos</dt>
              <dd>
                <ul className={styles.evidence}>
                  {photos.map((url, index) => (
                    <li key={index}>
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open attached photo ${index + 1} in a new tab`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`Attached photo ${index + 1}`}
                            loading="lazy"
                          />
                        </a>
                      ) : (
                        `Photo ${index + 1} unavailable`
                      )}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      </details>
    </section>
  );
}
