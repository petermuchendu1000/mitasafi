import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleAlert, ShieldCheck } from "lucide-react";
import { getAdminPrivacyCase } from "@/lib/services/admin-privacy";
import { ConfirmErasure } from "../ConfirmErasure";
import {
  privacyCaseHref,
  privacyDate,
  privacyPath,
  privacyQueueHref,
  privacyReference,
  privacyStage,
  requestDeadline,
} from "../privacy-view";
import styles from "../privacy.module.css";

export const metadata: Metadata = {
  title: "Account deletion request | MitaSafi Admin",
};

const removedLabels = {
  saved_items: "Saved items",
  search_history: "Search activity",
  notifications: "Notifications",
  personal_records: "Other personal records",
};
const anonymisedLabels = {
  account: "Account profile",
  providers: "Provider profiles",
  listings: "Listings archived",
  inquiries: "Inquiries with contact details cleared",
  address_notes: "Address access notes cleared",
};
const retainedLabels = {
  bookings: "Bookings",
  payments: "Payment records",
  reviews: "Reviews",
  disputes: "Disputes",
  booking_media: "Booking attachments",
  booked_addresses: "Booked addresses",
  tenant_records: "Tenant records",
};

function CountGroup<Key extends string>({
  title,
  values,
  labels,
}: {
  title: string;
  values: Record<Key, number>;
  labels: Record<Key, string>;
}) {
  const fields = (Object.keys(labels) as Key[]).filter(
    (key) => values[key] > 0,
  );
  return (
    <section className={styles.countGroup}>
      <h3>{title}</h3>
      {fields.length ? (
        <dl>
          {fields.map((key) => (
            <div key={key}>
              <dt>{labels[key]}</dt>
              <dd>{values[key].toLocaleString("en-KE")}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>None found</p>
      )}
    </section>
  );
}

export default async function AdminPrivacyCasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getAdminPrivacyCase(id);
  if (result.kind === "not_found") notFound();

  const request = result.kind === "found" ? result.request : null;
  const stage =
    result.kind === "found"
      ? privacyStage(result.request, result.observedAt)
      : null;
  const completed = Boolean(request?.erased_at);
  const counts = completed ? request?.report : request?.preview;

  return (
    <section className={styles.workspace} aria-labelledby="request-title">
      <Link
        className={styles.link}
        href={completed ? privacyQueueHref("completed") : privacyPath}
      >
        <ArrowLeft size={16} aria-hidden="true" /> Privacy requests
      </Link>
      <header className={styles.heading}>
        <h1 id="request-title">Account deletion request</h1>
        {request && (
          <p className={styles.reference}>{privacyReference(request.id)}</p>
        )}
      </header>

      {request && stage ? (
        <>
          <section className={styles.panel} aria-labelledby="status-title">
            <header className={styles.statusHeader}>
              <h2 id="status-title">Request status</h2>
              <span className={styles.status} data-tone={stage.tone}>
                {stage.label}
              </span>
            </header>
            <dl className={styles.timing}>
              <div>
                <dt>Requested</dt>
                <dd>
                  {request.requested_at ? (
                    <time dateTime={request.requested_at}>
                      {privacyDate(request.requested_at)}
                    </time>
                  ) : (
                    "Date unavailable"
                  )}
                </dd>
              </div>
              {request.erased_at ? (
                <div>
                  <dt>Completed</dt>
                  <dd>
                    <time dateTime={request.erased_at}>
                      {privacyDate(request.erased_at)}
                    </time>
                  </dd>
                </div>
              ) : (
                request.requested_at && (
                  <div>
                    <dt>Target</dt>
                    <dd>
                      <time dateTime={requestDeadline(request.requested_at)}>
                        {privacyDate(requestDeadline(request.requested_at))}
                      </time>
                    </dd>
                  </div>
                )
              )}
            </dl>
          </section>

          {counts && (
            <section className={styles.panel} aria-labelledby="impact-title">
              <header>
                <h2 id="impact-title">
                  {completed ? "Completion summary" : "Erasure preview"}
                </h2>
                {!completed && (
                  <p>
                    Counts reflect the account now and may change before
                    processing.
                  </p>
                )}
              </header>
              <div className={styles.countGrid}>
                <CountGroup
                  title={completed ? "Removed" : "Will be removed"}
                  values={counts.removed}
                  labels={removedLabels}
                />
                <CountGroup
                  title={
                    completed
                      ? "Anonymised or archived"
                      : "Will be anonymised or archived"
                  }
                  values={counts.anonymised}
                  labels={anonymisedLabels}
                />
                <CountGroup
                  title={completed ? "Retained" : "Will stay on file"}
                  values={counts.retained}
                  labels={retainedLabels}
                />
              </div>
            </section>
          )}

          {completed ? (
            !counts && (
              <div className={styles.notice} role="status">
                <CircleAlert size={21} aria-hidden="true" />
                <div>
                  <h2>Completion summary unavailable</h2>
                  <p>Check the audit log for the original erasure record.</p>
                  <Link
                    className={styles.link}
                    href="/admin/audit?action=account_erased"
                  >
                    Open audit log
                  </Link>
                </div>
              </div>
            )
          ) : request.protected_admin ? (
            <div className={styles.notice} role="status">
              <ShieldCheck size={21} aria-hidden="true" />
              <div>
                <h2>Protected admin account</h2>
                <p>
                  Use the existing operator workflow to review admin access
                  before processing this request.
                </p>
              </div>
            </div>
          ) : !request.requested_at ? (
            <div className={styles.notice} role="status">
              <CircleAlert size={21} aria-hidden="true" />
              <div>
                <h2>Request date needs review</h2>
                <p>
                  Verify the original request before processing it through the
                  operator workflow.
                </p>
              </div>
            </div>
          ) : !counts ? (
            <div className={styles.notice} role="status">
              <CircleAlert size={21} aria-hidden="true" />
              <div>
                <h2>Erasure preview unavailable</h2>
                <a className={styles.link} href={privacyCaseHref(id)}>
                  Reload request
                </a>
              </div>
            </div>
          ) : (
            <ConfirmErasure
              id={request.id}
              requestedAt={request.requested_at}
            />
          )}
        </>
      ) : (
        <div className={styles.notice} role="status">
          <div>
            <h2>Couldn’t load this request</h2>
            <a className={styles.link} href={privacyCaseHref(id)}>
              Try again
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
