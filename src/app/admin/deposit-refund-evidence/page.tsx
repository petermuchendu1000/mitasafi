import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Search } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import { moveOutRequestedPage } from "@/lib/landlord/lease-move-out";
import { createAdminClient } from "@/lib/supabase/admin";
import styles from "../deposit-refund-sources/refund-sources.module.css";
import { refundSourcesPath } from "../deposit-refund-sources/source-view";
import { payoutPath } from "../payouts/payout-view";
import {
  refundCaseFilter,
  refundCaseHref,
  refundCaseList,
  refundCasePageSize,
  refundEvidencePath,
  type RefundCaseFilter,
} from "./case-view";
import evidenceStyles from "./evidence.module.css";
import RefundCases from "./RefundCases";

export const metadata: Metadata = {
  title: "Refund payment review | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const base = refundEvidencePath;
const pageSize = 25;
const local = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});
const reasons = {
  source_changed: "Funding account changed",
  authorization_changed: "Authorization changed",
  deposit_changed: "Deposit balance changed",
  recipient_changed: "Recipient details changed",
  identity_conflict: "Receipt or transaction already recorded",
  additional_transfer: "Additional transfer reported",
  provider_reversed: "Provider reported a reversal",
  reversal_without_payment: "Reversal arrived without an earlier payment",
};
const report = z.object({
  count: z.number().int().nonnegative(),
  rows: z
    .array(
      z.object({
        id: depositRefundId,
        statement_id: depositRefundId,
        transaction_id: depositRefundId,
        status: z.enum(["SUCCESS", "REVERSED"]),
        rationale: z.string().refine((value) => Object.hasOwn(reasons, value)),
        occurred_at: z.string().datetime({ offset: true }),
        reversal_applied: z.boolean(),
        amount: z.number().finite().min(10),
        currency: z.literal("KES"),
        reference: z
          .string()
          .max(39)
          .refine(
            (value) =>
              value.startsWith("DF-") &&
              depositRefundId.safeParse(value.slice(3)).success,
          ),
      }),
    )
    .max(pageSize),
});
const monitoringReport = z.object({
  count: z.number().int().nonnegative(),
  rows: z
    .array(
      z
        .object({
          authorization_id: depositRefundId,
          statement_id: depositRefundId,
          state: z.enum(["review", "returned"]),
          observed_at: z.string().datetime({ offset: true }),
          amount: z.number().finite().min(10),
          currency: z.literal("KES"),
          reference: z.string().max(39),
        })
        .refine((row) => row.reference === `DF-${row.authorization_id}`),
    )
    .max(pageSize),
});

async function read(
  actor: string,
  statementId: string | undefined,
  page: number,
) {
  try {
    const response = await createAdminClient()
      .rpc("get_admin_lease_deposit_refund_evidence", {
        p_actor_id: actor,
        p_offset: (page - 1) * pageSize,
        ...(statementId && { p_statement_id: statementId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const data = report.safeParse(response.data);
    return !response.error &&
      data.success &&
      (!statementId ||
        data.data.rows.every((row) => row.statement_id === statementId))
      ? data.data
      : null;
  } catch {
    return null;
  }
}

async function readMonitoring(
  actor: string,
  statementId: string | undefined,
  page: number,
) {
  try {
    const response = await createAdminClient()
      .rpc("get_admin_lease_deposit_refund_monitoring", {
        p_actor_id: actor,
        p_offset: (page - 1) * pageSize,
        ...(statementId && { p_statement_id: statementId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const data = monitoringReport.safeParse(response.data);
    return !response.error &&
      data.success &&
      (!statementId ||
        data.data.rows.every((row) => row.statement_id === statementId))
      ? data.data
      : null;
  } catch {
    return null;
  }
}

async function readCases(
  actor: string,
  statementId: string | undefined,
  filter: RefundCaseFilter,
  page: number,
) {
  try {
    const response = await createAdminClient()
      .rpc("get_admin_lease_deposit_refund_cases", {
        p_actor_id: actor,
        p_state: filter,
        p_offset: (page - 1) * refundCasePageSize,
        ...(statementId && { p_statement_id: statementId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const data = refundCaseList.safeParse(response.data);
    return !response.error &&
      data.success &&
      data.data.rows.every(
        (row) =>
          (!statementId || row.statement_id === statementId) &&
          (filter === "all" ||
            (filter === "closed") === (row.state === "closed")),
      )
      ? data.data
      : null;
  } catch {
    return null;
  }
}

function RefundMonitoring({
  report,
  page,
  href,
}: {
  report: z.infer<typeof monitoringReport> | null;
  page: number;
  href: (page: number) => string;
}) {
  const next = report && page * pageSize < report.count && page < 40_001;
  return (
    <section
      className={styles.section}
      aria-labelledby="refund-monitoring-title"
    >
      <h2 id="refund-monitoring-title">Automatic tracking</h2>
      {!report ? (
        <div>
          <p>Couldn’t load automatic tracking.</p>
          <a className={styles.link} href={href(page)}>
            Try tracking again
          </a>
        </div>
      ) : (
        <>
          {report.rows.length ? (
            <ul className={evidenceStyles.list}>
              {report.rows.map((row) => (
                <li
                  key={row.authorization_id}
                  className={evidenceStyles.record}
                >
                  <div className={evidenceStyles.top}>
                    <h3>
                      {row.state === "returned"
                        ? "Funds returned to funding wallet"
                        : "Needs review"}
                    </h3>
                    <strong>
                      <span className="sr-only">Authorized amount </span>
                      {formatLeaseDepositAmount(row.amount, row.currency)}
                    </strong>
                  </div>
                  <dl className={evidenceStyles.details}>
                    <div>
                      <dt>Refund reference</dt>
                      <dd>{row.reference}</dd>
                    </div>
                    <div>
                      <dt>Statement ID</dt>
                      <dd>{row.statement_id}</dd>
                    </div>
                    <div>
                      <dt>
                        {row.state === "returned"
                          ? "Return recorded"
                          : "Last checked"}
                      </dt>
                      <dd>
                        <time dateTime={row.observed_at}>
                          {local.format(new Date(row.observed_at))}
                        </time>
                      </dd>
                    </div>
                  </dl>
                  {row.state === "review" && (
                    <Link
                      className={styles.link}
                      href={refundCaseHref(row.authorization_id)}
                      aria-label={`Open review case for ${row.reference}`}
                    >
                      Open review case{" "}
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {page === 1
                ? "No returned funds or checks needing review."
                : "No tracking results on this page."}
            </p>
          )}
          {(page > 1 || next) && (
            <nav
              aria-label="Automatic tracking pages"
              className={evidenceStyles.pager}
            >
              {page > 1 && (
                <Link className={styles.link} href={href(page - 1)}>
                  <ArrowLeft size={15} aria-hidden="true" /> Previous
                </Link>
              )}
              <span>Page {page}</span>
              {next && (
                <Link className={styles.link} href={href(page + 1)}>
                  Next <ArrowRight size={15} aria-hidden="true" />
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}

export default async function AdminRefundEvidence({
  searchParams,
}: {
  searchParams: Promise<{
    statement?: string | string[];
    page?: string | string[];
    monitoringPage?: string | string[];
    casePage?: string | string[];
    cases?: string | string[];
  }>;
}) {
  const admin = await requireAdmin();
  if (admin.error || !admin.userId) notFound();
  const query = await searchParams;
  const statement = depositRefundId.safeParse(query?.statement);
  const invalid = query?.statement !== undefined && !statement.success;
  const id = statement.success ? statement.data : undefined;
  const page = moveOutRequestedPage(query?.page);
  const monitoringPage = moveOutRequestedPage(query?.monitoringPage);
  const casePage = moveOutRequestedPage(query?.casePage);
  const caseFilter = refundCaseFilter.safeParse(query?.cases);
  const filter = caseFilter.success ? caseFilter.data : "open";
  const href = (
    number: number,
    trackPage = monitoringPage,
    refundPage = casePage,
    refundFilter = filter,
  ) => {
    const params = new URLSearchParams({
      ...(id && { statement: id }),
      ...(number > 1 && { page: String(number) }),
      ...(trackPage > 1 && { monitoringPage: String(trackPage) }),
      ...(refundPage > 1 && { casePage: String(refundPage) }),
      ...(refundFilter !== "open" && { cases: refundFilter }),
    }).toString();
    return params ? `${base}?${params}` : base;
  };
  const [data, monitoring, cases] = invalid
    ? [null, null, null]
    : await Promise.all([
        read(admin.userId, id, page),
        readMonitoring(admin.userId, id, monitoringPage),
        readCases(admin.userId, id, filter, casePage),
      ]);
  const next = data && page * pageSize < data.count && page < 40_001;
  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <nav
          aria-label="Refund administration"
          className="flex flex-wrap items-center gap-x-6"
        >
          <Link href={payoutPath} className={styles.link} prefetch={false}>
            <ArrowLeft size={16} aria-hidden="true" /> Provider payouts
          </Link>
          <Link href={refundSourcesPath} className={styles.link} prefetch={false}>
            Deposit refund funding <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </nav>
        <h1>Refund payment review</h1>
        <p>Compare flagged payout records with verified provider evidence.</p>
      </header>
      <form action={base} className={styles.search} role="search">
        <label htmlFor="refund-statement">Move-out statement ID</label>
        <div className={styles.searchControls}>
          <input
            id="refund-statement"
            name="statement"
            type="search"
            defaultValue={id}
            maxLength={36}
            required
            autoComplete="off"
          />
          <button className={styles.secondary} type="submit">
            <Search size={16} aria-hidden="true" /> Find
          </button>
        </div>
        {(id || invalid) && (
          <Link href={base} className={styles.link}>
            All flagged payouts
          </Link>
        )}
      </form>
      {!invalid && (
        <RefundCases
          report={cases}
          filter={filter}
          page={casePage}
          href={(refundPage, refundFilter) =>
            href(page, monitoringPage, refundPage, refundFilter)
          }
        />
      )}
      {invalid ? (
        <p role="alert">Enter one complete statement ID.</p>
      ) : !data ? (
        <div>
          <p>Couldn’t load flagged payouts.</p>
          <a href={href(page)} className={styles.link}>
            Try again
          </a>
        </div>
      ) : (
        <section className={styles.section} aria-label="Flagged payouts">
          {data.rows.length ? (
            <ul className={evidenceStyles.list}>
              {data.rows.map((row) => (
                <li key={row.id} className={evidenceStyles.record}>
                  <div className={evidenceStyles.top}>
                    <h2>{reasons[row.rationale as keyof typeof reasons]}</h2>
                    <strong>
                      {formatLeaseDepositAmount(row.amount, row.currency)}
                    </strong>
                  </div>
                  <dl className={evidenceStyles.details}>
                    <div>
                      <dt>Provider status</dt>
                      <dd>
                        {row.status === "REVERSED"
                          ? "Reversed"
                          : "Successful transfer reported"}
                      </dd>
                    </div>
                    <div>
                      <dt>Provider time</dt>
                      <dd>
                        <time dateTime={row.occurred_at}>
                          {local.format(new Date(row.occurred_at))}
                        </time>
                      </dd>
                    </div>
                    <div>
                      <dt>Refund reference</dt>
                      <dd>{row.reference}</dd>
                    </div>
                    <div>
                      <dt>Statement ID</dt>
                      <dd>{row.statement_id}</dd>
                    </div>
                    <div>
                      <dt>Provider transaction ID</dt>
                      <dd>{row.transaction_id}</dd>
                    </div>
                    <div>
                      <dt>Accounting</dt>
                      <dd>
                        {row.reversal_applied
                          ? "Held balance restored"
                          : "Balances require review"}
                      </dd>
                    </div>
                  </dl>
                  <Link
                    className={styles.link}
                    href={refundCaseHref(row.reference.slice(3))}
                    aria-label={`Open review case for ${row.reference}`}
                  >
                    Open review case <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {page === 1
                ? "No flagged payouts found."
                : "No flagged payouts on this page."}
            </p>
          )}
          {(page > 1 || next) && (
            <nav
              aria-label="Flagged payment pages"
              className={evidenceStyles.pager}
            >
              {page > 1 && (
                <Link className={styles.link} href={href(page - 1)}>
                  <ArrowLeft size={15} aria-hidden="true" /> Previous
                </Link>
              )}
              <span>Page {page}</span>
              {next && (
                <Link className={styles.link} href={href(page + 1)}>
                  Next <ArrowRight size={15} aria-hidden="true" />
                </Link>
              )}
            </nav>
          )}
        </section>
      )}
      {!invalid && (
        <RefundMonitoring
          report={monitoring}
          page={monitoringPage}
          href={(trackPage) => href(page, trackPage)}
        />
      )}
    </section>
  );
}
