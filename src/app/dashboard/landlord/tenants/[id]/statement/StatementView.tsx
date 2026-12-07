"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  Download,
  Printer,
} from "lucide-react";
import { useState } from "react";
import { leaseStatusLabels } from "@/lib/landlord/labels";
import type {
  OtherPayment,
  StatementRentPayment,
} from "@/lib/landlord/statement";
import {
  allocationLabel,
  amountLabel,
  dateLabel,
  depositLabel,
  hasDepositRecords,
  leaseLabel,
  paymentMethod,
  statementCsv,
  type StatementEntry,
} from "./statement-document";
import styles from "./statement.module.css";

const visiblePaymentCount = 8;

function MonthlyRent({ entry }: { entry: StatementEntry }) {
  const { statement, currency } = entry;
  if (statement.lines.length === 0) {
    return (
      <section className={styles.section} aria-labelledby="monthly-rent">
        <h2 id="monthly-rent">Monthly rent</h2>
        <p className={styles.muted}>
          {statement.billingEndUnknown
            ? "The lease end date is missing. Confirmed payments are shown below."
            : "Monthly totals appear once a confirmed rent payment is linked to a month."}
        </p>
      </section>
    );
  }

  return (
    <section className={styles.section} aria-labelledby="monthly-rent">
      <h2 id="monthly-rent">Monthly rent</h2>
      <p className={styles.muted}>
        Each balance includes the earlier months shown here.
      </p>
      <table className={styles.table}>
        <caption className="sr-only">
          Rent, payments and balance after each month
        </caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Rent</th>
            <th scope="col">Paid</th>
            <th scope="col">Balance</th>
          </tr>
        </thead>
        <tbody>
          {statement.lines.map((line) => (
            <tr key={line.key}>
              <th scope="row">{line.period}</th>
              <td>{amountLabel(line.charged, currency)}</td>
              <td>{amountLabel(line.paid, currency)}</td>
              <td data-credit={line.balance < 0 || undefined}>
                {amountLabel(line.balance, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ol
        className={styles.mobileMonths}
        aria-label="Rent, payments and balance after each month"
      >
        {statement.lines.map((line) => (
          <li key={line.key}>
            <p className={styles.monthTitle}>{line.period}</p>
            <dl>
              <div>
                <dt>Rent</dt>
                <dd>{amountLabel(line.charged, currency)}</dd>
              </div>
              <div>
                <dt>Paid</dt>
                <dd>{amountLabel(line.paid, currency)}</dd>
              </div>
              <div>
                <dt>Balance</dt>
                <dd data-credit={line.balance < 0 || undefined}>
                  {amountLabel(line.balance, currency)}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PaymentGroup({
  title,
  items,
  currency,
  note,
}: {
  title: string;
  items: (OtherPayment | StatementRentPayment)[];
  currency?: string | null;
  note?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const overflow = items.length - visiblePaymentCount;

  return (
    <div className={styles.group}>
      <h3>{title}</h3>
      {note && <p className={styles.muted}>{note}</p>}
      <ul className={styles.records} data-collapsed={!expanded || undefined}>
        {items.map((payment) => {
          const period = "period" in payment ? payment.period : null;
          const reason =
            "reason" in payment ? allocationLabel(payment.reason) : null;
          const method = paymentMethod(payment.method);
          return (
            <li key={payment.id}>
              <div className={styles.recordMain}>
                <strong>
                  {payment.label}
                  {period && <span> · {period}</span>}
                </strong>
                <time dateTime={payment.date || undefined}>
                  {dateLabel(payment.date)}
                </time>
              </div>
              <div className={styles.recordAmount}>
                <strong>{amountLabel(payment.amount, currency)}</strong>
                {method && <span>{method}</span>}
              </div>
              {(payment.receipt || payment.paymentReference || reason) && (
                <div className={styles.reference}>
                  {payment.receipt && (
                    <span>
                      M-Pesa receipt <code>{payment.receipt}</code>
                    </span>
                  )}
                  {payment.paymentReference &&
                    payment.paymentReference !== payment.receipt && (
                      <span>
                        Reference <code>{payment.paymentReference}</code>
                      </span>
                    )}
                  {reason && <span>{reason}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {overflow > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : `Show all ${items.length}`}
          <ChevronDown aria-hidden="true" size={15} />
        </button>
      )}
    </div>
  );
}

export function StatementView({
  tenantName,
  tenantHref,
  generatedOn,
  statements,
}: {
  tenantName: string;
  tenantHref?: string;
  generatedOn: string;
  statements: StatementEntry[];
}) {
  const [leaseId, setLeaseId] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState("");
  const entry =
    statements.find(({ lease }) => lease.id === leaseId) ?? statements[0];
  if (!entry) return null;

  const { lease, statement, currency } = entry;
  const unassigned = [
    ...statement.unallocated,
    ...statement.outsidePeriodPayments,
  ];
  const paymentCount =
    statement.rentPayments.length +
    unassigned.length +
    statement.depositPayments.length +
    statement.other.length;
  const hasDeposit = hasDepositRecords(entry);
  const hasRentBalance = statement.lines.length > 0;

  function download() {
    const csv = statementCsv(entry, tenantName, generatedOn);
    const url = URL.createObjectURL(
      new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" }),
    );
    const link = document.createElement("a");
    const unit =
      lease.unit_label.replace(/[^a-z\d]+/gi, "-").replace(/^-|-$/g, "") ||
      "lease";
    link.href = url;
    link.download = `rent-statement-${unit}-${generatedOn}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setFeedback("CSV download started.");
  }

  return (
    <article className={styles.page}>
      {tenantHref && (
        <Link className={styles.back} href={tenantHref}>
          <ArrowLeft aria-hidden="true" size={16} /> Tenant profile
        </Link>
      )}
      <div className={styles.heading}>
        <div>
          <h1>Rent statement</h1>
          <p className={styles.identity}>{tenantName}</p>
          <p className={styles.muted}>
            As of <time dateTime={generatedOn}>{dateLabel(generatedOn)}</time>
          </p>
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={download}>
            <Download aria-hidden="true" size={17} /> Download CSV
          </button>
          <button
            type="button"
            aria-label="Print or save as PDF"
            onClick={() => window.print()}
          >
            <Printer aria-hidden="true" size={17} /> Print / PDF
          </button>
        </div>
      </div>
      <p className="sr-only" role="status">
        {feedback}
      </p>
      {statements.length > 1 && (
        <div className={styles.picker}>
          <label htmlFor="statement-lease">Lease</label>
          <select
            id="statement-lease"
            value={lease.id}
            onChange={(event) => {
              setLeaseId(event.target.value);
              setFeedback("");
            }}
          >
            {statements.map((item) => (
              <option key={item.lease.id} value={item.lease.id}>
                {leaseLabel(item.lease)} · {dateLabel(item.lease.start_date)}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className={styles.report} key={lease.id}>
        <section className={styles.overview} aria-labelledby="statement-unit">
          <div className={styles.leaseHeader}>
            <div>
              <h2 id="statement-unit">{leaseLabel(lease)}</h2>
              <p className={styles.muted}>
                {dateLabel(lease.start_date)} –{" "}
                {lease.end_date
                  ? dateLabel(lease.end_date)
                  : statement.billingEndUnknown
                    ? "End date unavailable"
                    : "Open-ended"}
              </p>
              {entry.agreedEndDate && (
                <p className={styles.muted}>
                  Original end date {dateLabel(entry.agreedEndDate)}
                </p>
              )}
            </div>
            <span className={styles.status}>
              {leaseStatusLabels[entry.status] ?? "Status unavailable"}
            </span>
          </div>
          {hasRentBalance && (
            <p className={styles.muted}>
              Statement period {statement.from} to {statement.to}
            </p>
          )}
          {hasRentBalance ? (
            <dl className={styles.summary}>
              <div
                className={styles.balance}
                data-credit={statement.closingBalance < 0 || undefined}
              >
                <dt>
                  {statement.closingBalance < 0
                    ? "Rent credit"
                    : "Still to pay"}
                </dt>
                <dd>
                  {amountLabel(Math.abs(statement.closingBalance), currency)}
                </dd>
              </div>
              <div>
                <dt>Total rent</dt>
                <dd>{amountLabel(statement.totalCharged, currency)}</dd>
              </div>
              <div>
                <dt>Paid so far</dt>
                <dd>{amountLabel(statement.totalPaid, currency)}</dd>
              </div>
            </dl>
          ) : (
            <p className={styles.noBalance}>Rent balance unavailable</p>
          )}
          <div className={styles.overviewFoot}>
            <p className={styles.muted}>
              {amountLabel(lease.monthly_rent, currency)} per month · Due on day{" "}
              {lease.rent_due_day}
              {!currency && " · Currency unavailable"}
            </p>
            {paymentCount > 0 && (
              <a className={styles.jump} href="#payment-records">
                Payment records <ArrowDown aria-hidden="true" size={14} />
              </a>
            )}
          </div>
        </section>

        <MonthlyRent entry={entry} />

        <section className={styles.section} aria-labelledby="payment-records">
          <h2 id="payment-records">Payment records</h2>
          {paymentCount === 0 && (
            <p className={styles.muted}>
              There are no confirmed payments on this lease yet.
            </p>
          )}
          <PaymentGroup
            title="Rent applied to this statement"
            items={statement.rentPayments}
            currency={currency}
          />
          <PaymentGroup
            title="Rent outside this balance"
            items={unassigned}
            currency={currency}
            note="These confirmed payments are listed separately from the monthly balance."
          />
          <PaymentGroup
            title="Deposit payments"
            items={statement.depositPayments}
            currency={currency}
          />
          <PaymentGroup
            title="Other transactions"
            items={statement.other}
            currency={currency}
          />
          {statement.unconfirmedCount > 0 && (
            <p className={styles.muted}>
              {statement.unconfirmedCount}{" "}
              {statement.unconfirmedCount === 1
                ? "unconfirmed payment is"
                : "unconfirmed payments are"}{" "}
              excluded from the balance.
            </p>
          )}
        </section>

        {hasDeposit && (
          <section
            className={styles.section}
            aria-labelledby="statement-deposit"
          >
            <h2 id="statement-deposit">Security deposit</h2>
            <dl className={styles.deposit}>
              <div>
                <dt>Amount on lease</dt>
                <dd>{amountLabel(statement.depositHeld, currency)}</dd>
              </div>
              <div>
                <dt>Recorded status</dt>
                <dd>{depositLabel(entry.depositStatus)}</dd>
              </div>
              {typeof entry.depositRefunded === "number" &&
                entry.depositRefunded > 0 && (
                  <div>
                    <dt>Refund on lease</dt>
                    <dd>{amountLabel(entry.depositRefunded, currency)}</dd>
                  </div>
                )}
            </dl>
          </section>
        )}
        <p className={styles.footer}>
          Prepared by MitaSafi from this lease and its payment records.
        </p>
      </div>
    </article>
  );
}
