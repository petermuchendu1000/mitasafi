import { formatDistanceStrict } from "date-fns";
import { ArrowRight, ChevronRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getVerificationQueue } from "@/lib/services/admin-verification";
import { getPendingReviewReportCount } from "@/lib/services/review-moderation";
import { queueHref } from "./verifications/queue-view";
import styles from "./admin-dashboard.module.css";

const previewSize = 5;

export default async function AdminDashboardPage() {
  const { error: authError } = await requireAdmin();
  if (authError) return null;

  const [{ data: pending, pagination, error }, reviewCount] = await Promise.all(
    [
      getVerificationQueue(1, previewSize, "pending"),
      getPendingReviewReportCount(),
    ],
  );
  const total = pagination.total;
  const now = new Date();

  return (
    <section
      className={styles.dashboard}
      aria-labelledby="admin-dashboard-title"
    >
      <header className={styles.header}>
        <h1 id="admin-dashboard-title">Admin dashboard</h1>
      </header>

      <div className={styles.workspace}>
        <div className={styles.queues}>
          <section
            className={styles.overview}
            aria-labelledby="provider-verification-title"
          >
            <h2 id="provider-verification-title">Provider verification</h2>
            {!error && (
              <p className={styles.count}>
                <strong>{total.toLocaleString("en-KE")}</strong>{" "}
                <span>awaiting review</span>
              </p>
            )}
            <nav
              className={styles.shortcuts}
              aria-label="Verification queue links"
            >
              <Link className={styles.queueLink} href={queueHref("pending")}>
                Open verification queue{" "}
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link className={styles.link} href={queueHref("rejected")}>
                Corrections requested{" "}
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            </nav>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="review-moderation-title"
          >
            <h2 id="review-moderation-title">Review moderation</h2>
            {reviewCount !== null && (
              <p className={styles.count}>
                <strong>{reviewCount.toLocaleString("en-KE")}</strong>{" "}
                <span>reports awaiting review</span>
              </p>
            )}
            <Link className={styles.queueLink} href="/admin/reviews">
              Open review reports <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="providers-title"
          >
            <h2 id="providers-title">Provider management</h2>
            <Link className={styles.queueLink} href="/admin/providers">
              Manage providers <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section className={styles.overview} aria-labelledby="catalog-title">
            <h2 id="catalog-title">Service catalog</h2>
            <Link className={styles.queueLink} href="/admin/services">
              Manage catalog <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section className={styles.overview} aria-labelledby="disputes-title">
            <h2 id="disputes-title">Booking disputes</h2>
            <Link className={styles.queueLink} href="/admin/disputes">
              Open disputes <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="payment-reconciliation-title"
          >
            <h2 id="payment-reconciliation-title">Payment reconciliation</h2>
            <Link className={styles.queueLink} href="/admin/payments">
              Review payments <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section className={styles.overview} aria-labelledby="payouts-title">
            <h2 id="payouts-title">Provider payouts</h2>
            <Link className={styles.queueLink} href="/admin/payouts">
              Review payouts <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="audit-log-title"
          >
            <h2 id="audit-log-title">Audit log</h2>
            <Link className={styles.queueLink} href="/admin/audit">
              View activity <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="analytics-title"
          >
            <h2 id="analytics-title">Platform analytics</h2>
            <Link className={styles.queueLink} href="/admin/analytics">
              View marketplace metrics{" "}
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="announcements-title"
          >
            <h2 id="announcements-title">System announcements</h2>
            <Link className={styles.queueLink} href="/admin/announcements">
              Manage announcements <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="feature-flags-title"
          >
            <h2 id="feature-flags-title">Feature flags</h2>
            <Link className={styles.queueLink} href="/admin/features">
              Manage rollouts <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section
            className={styles.overview}
            aria-labelledby="privacy-requests-title"
          >
            <h2 id="privacy-requests-title">Privacy requests</h2>
            <Link className={styles.queueLink} href="/admin/privacy">
              Review deletion requests{" "}
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
        </div>

        <section className={styles.work} aria-labelledby="next-to-review-title">
          <header className={styles.workHeader}>
            <h2 id="next-to-review-title">Next to review</h2>
            {pending.length > 0 && !error && <p>Oldest first</p>}
          </header>
          {error ? (
            <div className={styles.notice}>
              <p>Couldn’t load submissions</p>
              <form action="/admin" method="get">
                <button type="submit" className={styles.link}>
                  Try again
                </button>
              </form>
            </div>
          ) : pending.length === 0 ? (
            <div className={styles.notice}>
              <ClipboardCheck size={21} aria-hidden="true" />
              <p>No submissions need review</p>
            </div>
          ) : (
            <ul
              className={styles.cases}
              role="list"
              aria-label="Pending verification cases"
            >
              {pending.map(
                ({
                  providerId,
                  providerName,
                  businessType,
                  pendingCount,
                  submittedAt,
                }) => (
                  <li key={providerId}>
                    <Link
                      href={queueHref("pending", 1, providerId)}
                      prefetch={false}
                      className={styles.caseLink}
                    >
                      <span className={styles.identity}>
                        <strong>{providerName}</strong>
                        <span>
                          {businessType === "company"
                            ? "Registered business"
                            : businessType === "individual"
                              ? "Individual"
                              : "Provider"}
                          {pendingCount !== null &&
                            ` · ${pendingCount} ${pendingCount === 1 ? "document" : "documents"}`}
                        </span>
                      </span>
                      <time dateTime={submittedAt}>
                        {formatDistanceStrict(new Date(submittedAt), now, {
                          addSuffix: true,
                        })}
                      </time>
                      <ChevronRight
                        size={16}
                        className={styles.chevron}
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ),
              )}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
