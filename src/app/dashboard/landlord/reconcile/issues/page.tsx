import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { homeFont } from "@/components/landing/home-font";
import {
  rentIssueList,
  rentIssuePath,
  rentIssueReasons,
  rentIssueStatus,
  rentIssuesOwnerPath,
} from "@/lib/payments/rent-reversals";
import { formatRentAmount, formatRentDate } from "../../../rent/rent-display";
import styles from "../../../rent/issues/rent-issues.module.css";

export const metadata: Metadata = {
  title: "Rent payment issues | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const pageSize = 20;

function issueListPath(status: "open" | "closed", page = 1) {
  return `${rentIssuesOwnerPath}?status=${status}${page > 1 ? `&page=${page}` : ""}`;
}

export default async function LandlordRentIssues({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const [{ user, error: authError }, { roles, error: roleError }, query] =
    await Promise.all([getCachedUser(), getCachedRoles(), searchParams]);
  if (!user || authError)
    redirect(`/login?redirectTo=${encodeURIComponent(rentIssuesOwnerPath)}`);
  if (roleError || !hasRole(roles, "landlord")) redirect("/dashboard");

  const status = query.status === "closed" ? "closed" : "open";
  const page =
    query.page && /^[1-9]\d{0,2}$/.test(query.page) ? Number(query.page) : 1;
  const { data, error } = await createAdminClient().rpc(
    "list_landlord_rent_reversals",
    {
      p_actor_id: user.id,
      p_status: status,
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    },
  );
  const result = rentIssueList.safeParse(data);
  const ready = !error && result.success;
  const items = ready ? result.data.items : [];
  const hasNext = ready && page * pageSize < result.data.total;

  return (
    <article className={`${homeFont.variable} ${styles.page} ${styles.queue}`}>
      <header className={styles.heading}>
        <a className={styles.link} href="/dashboard/landlord/reconcile">
          Rent payments
        </a>
        <h1>Payment issues</h1>
        <p>Review issues tenants reported about confirmed M-Pesa payments.</p>
      </header>
      <section className={styles.panel} aria-label="Reported payment issues">
        <nav className={styles.tabs} aria-label="Case status">
          <a
            href={issueListPath("open")}
            aria-current={status === "open" ? "page" : undefined}
          >
            Open
          </a>
          <a
            href={issueListPath("closed")}
            aria-current={status === "closed" ? "page" : undefined}
          >
            Closed
          </a>
        </nav>
        {!ready ? (
          <p role="status">
            Couldn’t load payment issues.{" "}
            <a className={styles.link} href={issueListPath(status, page)}>
              Try again
            </a>
          </p>
        ) : items.length ? (
          <ul className={styles.issues}>
            {items.map(
              ({ attempt_id, amount, currency, request }) =>
                request && (
                  <li key={attempt_id}>
                    <a href={rentIssuePath(attempt_id)}>
                      <div>
                        <strong>{formatRentAmount(amount, currency)}</strong>
                        <small>{rentIssueReasons[request.reason]}</small>
                        <time dateTime={request.requested_at}>
                          {formatRentDate(request.requested_at)}
                        </time>
                      </div>
                      <div className={styles.status}>
                        <small className={styles.status}>
                          {rentIssueStatus[request.status]}
                        </small>
                        <ChevronRight
                          size={16}
                          aria-hidden="true"
                          className="ml-auto"
                        />
                      </div>
                    </a>
                  </li>
                ),
            )}
          </ul>
        ) : (
          <p>
            {status === "open"
              ? "No open payment issues."
              : "No closed payment issues."}
          </p>
        )}
        {ready && (page > 1 || hasNext) && (
          <nav
            className={`${styles.navigation} ${styles.pagination}`}
            aria-label="Issue pages"
          >
            {page > 1 && (
              <a className={styles.link} href={issueListPath(status, page - 1)}>
                Previous
              </a>
            )}
            <span>Page {page}</span>
            {hasNext && (
              <a className={styles.link} href={issueListPath(status, page + 1)}>
                Next
              </a>
            )}
          </nav>
        )}
      </section>
    </article>
  );
}
