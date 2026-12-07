import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { homeFont } from "@/components/landing/home-font";
import {
  rentIssue,
  rentIssueId,
  rentIssuePath,
  rentIssueReasons,
  rentIssueStatus,
  rentIssuesOwnerPath,
} from "@/lib/payments/rent-reversals";
import { formatRentAmount, formatRentDate } from "../../rent-display";
import styles from "../rent-issues.module.css";
import { IssueForm } from "./IssueForm";

export const metadata: Metadata = {
  title: "Rent payment issue | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const requestTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export default async function RentIssuePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = rentIssueId.safeParse((await params).id);
  if (!id.success) notFound();
  const { user, error: authError } = await getCachedUser();
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(rentIssuePath(id.data))}`);

  const { data, error } = await createAdminClient().rpc(
    "get_tenant_rent_reversal",
    {
      p_actor_id: user.id,
      p_attempt_id: id.data,
    },
  );
  if (!error && !data) notFound();
  const record = rentIssue.safeParse(data);
  if (
    error ||
    !record.success ||
    record.data.attempt_id !== id.data.toLowerCase()
  ) {
    return (
      <main className={`${homeFont.variable} ${styles.page}`}>
        <h1>Payment issue unavailable</h1>
        <a className={styles.link} href={rentIssuePath(id.data)}>
          Try again
        </a>
      </main>
    );
  }

  const payment = record.data;
  const issue = payment.request;
  const receipt = `/api/payments/rent/receipts/${payment.attempt_id}`;
  return (
    <main className={`${homeFont.variable} ${styles.page}`}>
      <nav className={styles.navigation} aria-label="Payment navigation">
        <a
          className={styles.link}
          href={payment.can_manage ? rentIssuesOwnerPath : "/dashboard/rent"}
        >
          {payment.can_manage ? "Payment issues" : "My home"}
        </a>
        <a className={styles.link} href={receipt}>
          View receipt
        </a>
      </nav>
      <header className={styles.heading}>
        <h1>
          {issue
            ? "Payment issue"
            : payment.can_request
              ? "Report a payment issue"
              : "Payment issues"}
        </h1>
        <p>
          {formatRentAmount(payment.amount, payment.currency)} · Paid{" "}
          {formatRentDate(payment.paid_on)}
        </p>
      </header>
      {issue ? (
        <section className={styles.panel} aria-labelledby="issue-status">
          <h2 id="issue-status">{rentIssueStatus[issue.status]}</h2>
          <p>{rentIssueReasons[issue.reason]}</p>
          <ol className={styles.timeline} aria-label="Case history">
            {issue.history.map((entry) => (
              <li key={entry.id}>
                <span>{rentIssueStatus[entry.action]}</span>
                <time dateTime={entry.created_at}>
                  {requestTime.format(new Date(entry.created_at))}
                </time>
              </li>
            ))}
          </ol>
          {issue.status === "closed" && (
            <p>
              {issue.submitted_at
                ? "Check the original M-Pesa account for any return of funds."
                : "Your landlord closed this report without sending a reversal request."}
            </p>
          )}
        </section>
      ) : payment.can_request ? (
        <section className={styles.panel} aria-labelledby="report-issue">
          <h2 id="report-issue">Tell your landlord</h2>
          <p>
            Your landlord can check the payment and contact Palpluss if a
            reversal is needed.
          </p>
          <IssueForm attemptId={payment.attempt_id} step="report" />
        </section>
      ) : (
        <p>No issue has been reported for this payment.</p>
      )}

      {payment.can_manage && issue && (
        <section className={styles.panel} aria-labelledby="manage-issue">
          <h2 id="manage-issue">Palpluss case</h2>
          {issue.status === "requested" && (
            <p>
              Submit a reversal through Palpluss Console or support within 48
              hours of the original transaction. Check that time in Palpluss,
              then record the case reference here.
            </p>
          )}
          <dl className={styles.details}>
            <div>
              <dt>Payment started</dt>
              <dd>
                {requestTime.format(new Date(payment.attempt_started_at))}
              </dd>
            </div>
            {payment.provider_transaction_id && (
              <div>
                <dt>Palpluss transaction</dt>
                <dd>
                  <code>{payment.provider_transaction_id}</code>
                </dd>
              </div>
            )}
            {payment.merchant_reference && (
              <div>
                <dt>Payment reference</dt>
                <dd>
                  <code>{payment.merchant_reference}</code>
                </dd>
              </div>
            )}
            {issue.case_reference && (
              <div>
                <dt>Palpluss case reference</dt>
                <dd>
                  <code>{issue.case_reference}</code>
                </dd>
              </div>
            )}
          </dl>
          {issue.status !== "closed" && (
            <IssueForm
              key={issue.status}
              attemptId={payment.attempt_id}
              step={issue.status}
            />
          )}
        </section>
      )}
    </main>
  );
}
