import Link from "next/link";
import { Clock3, CircleX, Undo2 } from "lucide-react";
import type { DepositRefundNonSend } from "@/lib/landlord/lease-deposit-refunds";
import type {
  DepositRefundMonitoring,
  DepositRefundMonitoringResult,
} from "@/lib/landlord/lease-deposit-refund-monitoring";
import styles from "./deposit-refund-tracking.module.css";

const checkTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function DepositRefundReturned({
  at,
  detail,
}: {
  at: string;
  detail?: string;
}) {
  return (
    <div
      className={styles.tracking}
      role="group"
      aria-label="Previous transfer"
    >
      <Undo2 size={16} aria-hidden="true" className={styles.icon} />
      <div className={styles.content}>
        <p className={styles.title}>Previous transfer returned</p>
        <p className={styles.detail}>
          Returned on{" "}
          <time dateTime={at}>{checkTime.format(new Date(at))}</time>
        </p>
        {detail && <p className={styles.detail}>{detail}</p>}
      </div>
    </div>
  );
}

export function DepositRefundNotSent({
  reason,
  detail,
  owner,
}: {
  reason: DepositRefundNonSend;
  detail?: string;
  owner: boolean;
}) {
  return (
    <div className={styles.tracking} role="group" aria-label="Previous payout">
      <CircleX size={16} aria-hidden="true" className={styles.icon} />
      <div className={styles.content}>
        <p className={styles.title}>Previous payout wasn’t sent</p>
        {reason === "EXPIRED" && (
          <p className={styles.detail}>
            The PalPluss approval expired before the transfer.
          </p>
        )}
        <p className={styles.detail}>
          {owner
            ? "The tenant’s refund is still due."
            : "Your refund is still due."}
        </p>
        {detail && <p className={styles.detail}>{detail}</p>}
      </div>
    </div>
  );
}

const observations = {
  not_found: {
    title: "Waiting for a Palpluss transfer",
    description: "No matching transfer was found at the last check.",
  },
  pending: {
    title: "Palpluss transfer pending",
    description:
      "Palpluss found the transfer. We’re waiting for enough information to confirm it.",
  },
  reconciled: {
    title: "Payment update found",
    description: "Refresh to see the latest refund record.",
  },
  review: {
    title: "Refund check needs review",
    description:
      "The provider records need to be checked before this refund can be confirmed.",
  },
  unavailable: {
    title: "Palpluss check unavailable",
    description: "Palpluss could not be checked at the last attempt.",
  },
} satisfies Record<
  DepositRefundMonitoring["provider_observation"],
  { title: string; description: string }
>;

export function DepositRefundTracking({
  tracking,
  refreshHref,
  owner,
}: {
  tracking: DepositRefundMonitoringResult;
  refreshHref: string;
  owner: boolean;
}) {
  const observation =
    tracking.state === "ready" ? tracking.data.provider_observation : null;
  const checkedAt =
    tracking.state === "ready" ? tracking.data.last_checked_at : null;
  const copy = observation
    ? observations[observation]
    : tracking.state === "disabled"
      ? { title: "Automatic tracking is off" }
      : tracking.state === "unavailable"
        ? { title: "Refund status couldn’t load" }
        : { title: "No provider check recorded" };
  const refresh =
    tracking.state === "unavailable" ||
    observation === "unavailable" ||
    observation === "reconciled";

  return (
    <div className={styles.tracking} aria-label="Refund tracking" role="group">
      <Clock3 size={16} aria-hidden="true" className={styles.icon} />
      <div className={styles.content}>
        <p className={styles.title}>{copy.title}</p>
        {"description" in copy && (
          <p className={styles.detail}>{copy.description}</p>
        )}
        {checkedAt && (
          <p className={styles.detail}>
            Last checked{" "}
            <time dateTime={checkedAt}>
              {checkTime.format(new Date(checkedAt))}
            </time>
          </p>
        )}
        {(refresh || (owner && observation === "review")) && (
          <div className={styles.links}>
            {refresh && <a href={refreshHref}>Refresh status</a>}
            {owner && observation === "review" && (
              <Link href="/dashboard/landlord/help">Get refund help</Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
