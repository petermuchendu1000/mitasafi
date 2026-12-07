import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Search,
  ShieldCheck,
} from "lucide-react";
import { redirect } from "next/navigation";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { listAdminPrivacyRequests } from "@/lib/services/admin-privacy";
import {
  privacyCaseHref,
  privacyDate,
  privacyPath,
  privacyQueueHref,
  privacyReference,
  privacyStage,
  requestDeadline,
  shortPrivacyReference,
} from "./privacy-view";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy requests | MitaSafi Admin",
};

type Params = Promise<{
  status?: string | string[];
  after?: string | string[];
  case?: string | string[];
}>;

export default async function AdminPrivacyPage({
  searchParams,
}: {
  searchParams: Params;
}) {
  const filters = await searchParams;
  const status = filters.status === "completed" ? "completed" : "pending";
  const query =
    typeof filters.case === "string" && filters.case.length <= 80
      ? filters.case.trim()
      : "";
  const id = sanitizeUUID(query.replace(/^PR-/i, "").toLowerCase());
  if (id) redirect(privacyCaseHref(id));

  const after = typeof filters.after === "string" ? filters.after : null;
  const result = await listAdminPrivacyRequests(status, after);

  return (
    <section className={styles.workspace} aria-labelledby="privacy-title">
      <header className={styles.heading}>
        <h1 id="privacy-title">Privacy requests</h1>
        <p>Review and process account deletion requests.</p>
      </header>

      <div className={styles.tools}>
        <nav aria-label="Request status" className={styles.tabs}>
          <Link
            href={privacyQueueHref("pending")}
            aria-current={status === "pending" ? "page" : undefined}
          >
            Pending
          </Link>
          <Link
            href={privacyQueueHref("completed")}
            aria-current={status === "completed" ? "page" : undefined}
          >
            Completed
          </Link>
        </nav>
        <form
          action={privacyPath}
          method="get"
          role="search"
          className={styles.lookup}
          aria-label="Find a privacy request"
        >
          {status === "completed" && (
            <input type="hidden" name="status" value="completed" />
          )}
          <label className={styles.srOnly} htmlFor="case-reference">
            Request reference
          </label>
          <input
            id="case-reference"
            name="case"
            placeholder="Enter request reference"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={80}
            defaultValue={query}
            aria-describedby={
              filters.case !== undefined ? "case-lookup-error" : undefined
            }
          />
          <button type="submit" aria-label="Find request">
            <Search size={19} aria-hidden="true" />
          </button>
          {filters.case !== undefined && (
            <p id="case-lookup-error" className={styles.error} role="alert">
              Enter the full request reference.
            </p>
          )}
        </form>
      </div>

      {result.kind === "found" ? (
        result.requests.length ? (
          <ul
            className={styles.queue}
            role="list"
            aria-label={
              status === "pending" ? "Pending requests" : "Completed requests"
            }
          >
            {result.requests.map((request) => {
              const stage = privacyStage(request, result.observedAt);
              const eventDate = request.erased_at ?? request.requested_at;
              return (
                <li key={request.id}>
                  <Link
                    href={privacyCaseHref(request.id)}
                    className={styles.queueRow}
                    prefetch={false}
                  >
                    <span
                      className={styles.rowReference}
                      title={privacyReference(request.id)}
                    >
                      <span aria-hidden="true">
                        {shortPrivacyReference(request.id)}
                      </span>
                      <span className={styles.srOnly}>
                        {privacyReference(request.id)}
                      </span>
                    </span>
                    <span className={styles.status} data-tone={stage.tone}>
                      {stage.label}
                    </span>
                    <span className={styles.rowTime}>
                      {eventDate ? (
                        <>
                          {request.erased_at ? "Completed" : "Requested"}{" "}
                          <time dateTime={eventDate}>
                            {privacyDate(eventDate)}
                          </time>
                        </>
                      ) : (
                        "Request date unavailable"
                      )}
                    </span>
                    {!request.erased_at && request.requested_at && (
                      <span className={styles.rowDeadline}>
                        Target{" "}
                        <time dateTime={requestDeadline(request.requested_at)}>
                          {privacyDate(requestDeadline(request.requested_at))}
                        </time>
                      </span>
                    )}
                    <ChevronRight
                      className={styles.chevron}
                      size={18}
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className={styles.notice} role="status">
            <ShieldCheck size={22} aria-hidden="true" />
            <div>
              <h2>
                {after
                  ? "No more requests"
                  : status === "pending"
                    ? "No pending requests"
                    : "No completed requests"}
              </h2>
              {!after && (
                <p>
                  {status === "pending"
                    ? "New account deletion requests will appear here."
                    : "Processed requests will appear here."}
                </p>
              )}
            </div>
          </div>
        )
      ) : (
        <div className={styles.notice} role="status">
          <div>
            <h2>
              {result.kind === "invalid"
                ? "This request list link is invalid"
                : "Couldn’t load requests"}
            </h2>
            <a className={styles.link} href={privacyQueueHref(status)}>
              {result.kind === "invalid" ? "Back to requests" : "Try again"}
            </a>
          </div>
        </div>
      )}

      {result.kind === "found" && (after || result.next) && (
        <nav className={styles.pagination} aria-label="Request list pages">
          {after && (
            <Link className={styles.link} href={privacyQueueHref(status)}>
              <ArrowLeft size={16} aria-hidden="true" /> First page
            </Link>
          )}
          {result.next && (
            <Link
              className={styles.link}
              href={privacyQueueHref(status, result.next)}
            >
              Next page <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
