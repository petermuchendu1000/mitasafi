import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, FileText } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import {
  formatLeaseDepositAmount,
  tenantDepositsPath,
} from "@/lib/landlord/lease-deposits";
import {
  depositRefundHref,
  tenantDepositRefundPath,
} from "@/lib/landlord/lease-deposit-refunds";
import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import {
  moveOutCategoryLabel,
  moveOutHref,
  moveOutId,
  moveOutMaxPage,
  moveOutPageSize,
  moveOutRefundNeedsReview,
  moveOutRequestedPage,
  moveOutStatementPath,
  moveOutStatusLabel,
  tenantMoveOutPath,
  type MoveOutRecord,
  type MoveOutStatement,
} from "@/lib/landlord/lease-move-out";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import { formatRentDate } from "../../rent-display";
import controls from "../../utilities/utilities.module.css";
import { MoveOutResponseForm } from "./MoveOutResponseForm";
import styles from "./move-out.module.css";

export const metadata: Metadata = {
  title: "Move-out statements | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const localDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});

function StatementBody({
  statement,
  liveRefund = false,
}: {
  statement: MoveOutStatement;
  liveRefund?: boolean;
}) {
  const money = (value: number) =>
    formatLeaseDepositAmount(value, statement.currency);
  return (
    <div className={styles.statement}>
      <dl className={styles.numbers}>
        <div>
          <dt>Deposit held at review</dt>
          <dd>{money(statement.held)}</dd>
        </div>
        <div>
          <dt>Deductions</dt>
          <dd>{money(statement.deductions)}</dd>
        </div>
        <div className={styles.emphasis}>
          <dt>
            {statement.status === "agreed"
              ? liveRefund
                ? "Refund due"
                : "Agreed refund"
              : "Proposed refund"}
          </dt>
          <dd>{money(statement.return_amount)}</dd>
        </div>
      </dl>
      {statement.items.length > 0 ? (
        <section aria-label="Itemized deductions">
          <h3>Itemized deductions</h3>
          <ul className={styles.items}>
            {statement.items.map((item, index) => (
              <li key={index}>
                <div>
                  <h4>{moveOutCategoryLabel[item.category]}</h4>
                  <p className={styles.text}>{item.description}</p>
                  {item.evidence_reference && (
                    <p className={controls.muted}>
                      Evidence reference {item.evidence_reference}
                    </p>
                  )}
                </div>
                <strong>{money(item.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p>No deductions.</p>
      )}
      {statement.note && (
        <div>
          <h3>Landlord’s note</h3>
          <p className={styles.text}>{statement.note}</p>
        </div>
      )}
      {statement.request_reason && (
        <div>
          <h3>Your requested changes</h3>
          <p className={styles.text}>{statement.request_reason}</p>
        </div>
      )}
      <a
        className={controls.link}
        href={moveOutStatementPath(statement.lease_id, statement.id)}
      >
        <FileText size={16} aria-hidden="true" /> View statement document
        <span className="sr-only"> version {statement.version}</span>
      </a>
    </div>
  );
}

function Record({
  record,
  scoped,
  history,
  paymentState,
}: {
  record: MoveOutRecord;
  scoped: boolean;
  history: MoveOutStatement[];
  paymentState?: "confirmed" | "review" | "missing" | "unavailable";
}) {
  const statement = record.latest;
  if (!statement) return null;
  const refundNeedsReview =
    paymentState === "review" ||
    (paymentState !== "confirmed" && moveOutRefundNeedsReview(record));
  const refundSent = paymentState === "confirmed";
  const agreedPositive =
    statement.status === "agreed" && statement.return_amount > 0;
  const refundDue =
    agreedPositive && paymentState === "missing" && !refundNeedsReview;
  return (
    <li className={controls.card}>
      <div className={controls.cardHeader}>
        <div>
          <h2>{record.unit_label}</h2>
          {record.ended_on && (
            <p className={controls.muted}>
              Lease ended{" "}
              <time dateTime={record.ended_on}>
                {formatRentDate(record.ended_on)}
              </time>
            </p>
          )}
        </div>
        <strong
          className={controls.status}
          data-paid={statement.status === "agreed"}
        >
          {refundSent
            ? "Refund sent"
            : refundNeedsReview
              ? "Refund needs review"
              : moveOutStatusLabel[statement.status]}
        </strong>
      </div>
      {scoped ? (
        <>
          <p className={controls.muted}>
            Version {statement.version} ·{" "}
            <time dateTime={statement.published_at}>
              {localDate.format(new Date(statement.published_at))}
            </time>
          </p>
          <StatementBody statement={statement} liveRefund={refundDue} />
          {record.deductions_posted_at && (
            <p className={controls.muted}>
              Agreed deductions recorded on{" "}
              <time dateTime={record.deductions_posted_at}>
                {formatRentDate(record.deductions_posted_at)}
              </time>
              .{" "}
              {record.held === 0
                ? "Deposit settled."
                : `${formatLeaseDepositAmount(record.held, statement.currency)} still held.`}
            </p>
          )}
          {paymentState === "review" ? (
            <p className={controls.muted}>The payment record needs review.</p>
          ) : refundNeedsReview ? (
            <p className={controls.muted}>
              The deposit record changed after this agreement.
            </p>
          ) : paymentState === "unavailable" ? (
            <p className={controls.muted}>Couldn’t check your refund status.</p>
          ) : refundDue ? (
            <p className={controls.muted}>
              No refund payment is recorded here.
            </p>
          ) : (
            statement.status === "agreed" &&
            statement.return_amount === 0 && (
              <p className={controls.muted}>No refund due.</p>
            )
          )}
          {statement.status === "proposed" && (
            <MoveOutResponseForm id={statement.id} key={statement.id} />
          )}
          {agreedPositive &&
            (refundDue || refundSent || paymentState === "review") && (
              <Link
                href={depositRefundHref(tenantDepositRefundPath, statement.id)}
                className={controls.link}
              >
                Refund details <ArrowRight aria-hidden="true" size={16} />
              </Link>
            )}
          {history
            .filter((entry) => entry.id !== statement.id)
            .map((entry) => (
              <details className={styles.history} key={entry.id}>
                <summary>
                  Version {entry.version} · {moveOutStatusLabel[entry.status]}
                </summary>
                <StatementBody statement={entry} />
              </details>
            ))}
        </>
      ) : (
        <Link
          className={controls.link}
          href={moveOutHref(tenantMoveOutPath, record.lease_id)}
        >
          Review statement <ArrowRight size={16} aria-hidden="true" />
          <span className="sr-only"> for {record.unit_label}</span>
        </Link>
      )}
    </li>
  );
}

export default async function TenantMoveOut({
  searchParams,
}: {
  searchParams: Promise<{
    lease?: string | string[];
    page?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const parsed = moveOutId.safeParse(query?.lease);
  const lease = parsed.success ? parsed.data : undefined;
  const requested = lease ? 1 : moveOutRequestedPage(query?.page);
  const href = (page: number) => moveOutHref(tenantMoveOutPath, lease, page);
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (!user || error)
    redirect(`/login?redirectTo=${encodeURIComponent(href(requested))}`);

  const [{ data: profile }, unreadMessageCount, result] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    query?.lease !== undefined && !lease
      ? { state: "lease" as const }
      : readMoveOutSettlements({
          actor: user.id,
          side: "tenant",
          leaseId: lease,
          page: requested,
        }),
  ]);
  const data = result.state === "ready" ? result.data : null;
  const current = lease
    ? data?.rows.find((row) => row.lease_id === lease)?.latest
    : null;
  const payment =
    current?.status === "agreed" && current.return_amount > 0
      ? await readDepositRefundPayment({
          actor: user.id,
          side: "tenant",
          statementId: current.id,
        })
      : null;
  const paymentState =
    payment?.state === "ready" && current
      ? payment.data.amount === current.return_amount &&
        payment.data.currency === current.currency &&
        payment.data.lease_id === current.lease_id
        ? payment.data.status
        : "unavailable"
      : payment?.state === "missing"
        ? "missing"
        : payment
          ? "unavailable"
          : undefined;
  const more = Boolean(
    data &&
    !lease &&
    requested < moveOutMaxPage &&
    data.count > requested * moveOutPageSize,
  );
  return (
    <CustomerDashboardShell
      profile={{
        userId: user.id,
        name: profile?.full_name || user.email?.split("@")[0] || "You",
        email: profile?.email || user.email || "",
        avatarUrl: profile?.avatar_url ?? null,
        unreadMessageCount,
      }}
    >
      <article className={`${homeFont.variable} ${controls.page}`}>
        <header className={controls.heading}>
          <Link
            href={moveOutHref(tenantDepositsPath, lease)}
            className={controls.link}
          >
            <ArrowLeft size={16} aria-hidden="true" /> Security deposits
          </Link>
          <h1>Move-out statements</h1>
          <p className={controls.muted}>
            Review your deposit, any deductions and what’s due back.
          </p>
          {query?.lease !== undefined && (
            <Link href={tenantMoveOutPath} className={controls.link}>
              All statements
            </Link>
          )}
        </header>
        {!data ? (
          <section
            className={controls.card}
            aria-label="Statements unavailable"
          >
            <p>
              {result.state === "lease"
                ? "This lease is unavailable."
                : "Couldn’t load your move-out statements."}
            </p>
            {result.state === "unavailable" && (
              <a href={href(requested)} className={controls.link}>
                Try again
              </a>
            )}
          </section>
        ) : data.rows.some((row) => row.latest) ? (
          <ul className={controls.list}>
            {data.rows.map((record) => (
              <Record
                key={record.lease_id}
                record={record}
                scoped={Boolean(lease)}
                history={data.history}
                paymentState={
                  record.latest?.id === current?.id ? paymentState : undefined
                }
              />
            ))}
          </ul>
        ) : (
          <p className={controls.card}>
            {requested > 1
              ? "No statements on this page."
              : "Your landlord hasn’t shared a move-out statement yet."}
          </p>
        )}
        {data && !lease && (requested > 1 || more) && (
          <nav
            className={controls.pagination}
            aria-label="Move-out statement pages"
          >
            {requested > 1 && (
              <Link className={controls.link} href={href(requested - 1)}>
                Previous
              </Link>
            )}
            <span>Page {requested}</span>
            {more && (
              <Link className={controls.link} href={href(requested + 1)}>
                Next
              </Link>
            )}
          </nav>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
