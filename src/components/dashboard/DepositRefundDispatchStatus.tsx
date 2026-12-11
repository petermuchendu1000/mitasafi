import { Clock3 } from "lucide-react";
import Link from "next/link";
import type { DepositRefundDispatch } from "@/lib/landlord/lease-deposit-refund-dispatch";
import styles from "./deposit-refund-tracking.module.css";

const statuses = {
  queued: [
    "Payout request queued",
    "MitaSafi will check the refund details before requesting the payout.",
  ],
  sending: [
    "Requesting payout",
    "MitaSafi is sending the request to Palpluss.",
  ],
  pending_approval: [
    "Awaiting Palpluss approval",
    "The refund is due while the payout waits for approval.",
  ],
  submitted: [
    "Payout submitted",
    "MitaSafi is checking the transfer before issuing the refund receipt.",
  ],
  review: [
    "Payout request needs review",
    "The refund stays due while the provider records are checked.",
  ],
  blocked: [
    "Payout request closed",
    "The refund is still due. Review the payout setup before trying again.",
  ],
} satisfies Record<
  NonNullable<DepositRefundDispatch["state"]>,
  [string, string]
>;

export function DepositRefundDispatchStatus({
  dispatch,
  owner,
  refreshHref,
}: {
  dispatch: DepositRefundDispatch;
  owner: boolean;
  refreshHref: string;
}) {
  if (!dispatch.state) return null;
  const [title, description] = statuses[dispatch.state];
  const approval =
    owner && dispatch.state === "pending_approval" && dispatch.approval_id;
  return (
    <div className={styles.tracking} role="group" aria-label="Payout request">
      <Clock3 size={16} aria-hidden="true" className={styles.icon} />
      <div className={styles.content}>
        <p className={styles.title}>{title}</p>
        <p className={styles.detail}>{description}</p>
        <div className={styles.links}>
          {approval && (
            <a
              href={`https://console.palpluss.com/approvals?request=${approval}`}
            >
              Review in Palpluss
            </a>
          )}
          {owner && dispatch.state === "review" && (
            <Link href="/dashboard/landlord/help">Get refund help</Link>
          )}
          <a href={refreshHref}>Refresh payout status</a>
        </div>
      </div>
    </div>
  );
}
