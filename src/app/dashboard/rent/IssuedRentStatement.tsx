import type { Statement } from "@/lib/landlord/statement";
import Link from "next/link";
import { tenantRentPaymentPlansPath } from "@/lib/landlord/rent-payment-plans";
import { formatRentAmount, formatRentDate } from "./rent-display";
import styles from "./rent-checkout.module.css";

export function IssuedRentStatement({
  statement,
  currency,
  onViewBill,
}: {
  statement: Statement;
  currency?: string;
  onViewBill: (period: string) => void;
}) {
  const issued = statement.lines.filter((line) => line.billId).reverse();
  const earlier = statement.lines.filter((line) => !line.billId).reverse();
  const unassigned = [
    ...statement.unallocated,
    ...statement.outsidePeriodPayments,
  ];

  return (
    <section className={styles.panel} aria-labelledby="tenant-rent-statement">
      <h2 className={styles.heading} id="tenant-rent-statement">
        Rent statement
      </h2>
      {issued.length === 0 && (
        <p className={styles.copy}>No rent bills have been issued yet.</p>
      )}
      {statement.issuedBalances?.map((total) => (
        <dl className={styles.billAmounts} key={total.currency}>
          <div>
            <dt>Total rent</dt>
            <dd>{formatRentAmount(total.totalRent, total.currency)}</dd>
          </div>
          <div>
            <dt>Paid toward rent</dt>
            <dd>{formatRentAmount(total.paid, total.currency)}</dd>
          </div>
          <div>
            <dt>Still to pay</dt>
            <dd>{formatRentAmount(total.remaining, total.currency)}</dd>
          </div>
          {!!total.creditApplied && (
            <div>
              <dt>Credit applied</dt>
              <dd>{formatRentAmount(total.creditApplied, total.currency)}</dd>
            </div>
          )}
          {!!total.availableCredit && (
            <div>
              <dt>Credit available</dt>
              <dd>{formatRentAmount(total.availableCredit, total.currency)}</dd>
            </div>
          )}
          {!!total.heldCredit && (
            <div>
              <dt>Credit under review</dt>
              <dd>{formatRentAmount(total.heldCredit, total.currency)}</dd>
            </div>
          )}
        </dl>
      ))}
      {issued.length > 0 && (
        <ul className={styles.statementList}>
          {issued.map((line) => (
            <li key={line.billId}>
              <div>
                <p className={styles.state}>{line.period}</p>
                {line.dueOn && (
                  <p className={styles.copy}>
                    Due {formatRentDate(line.dueOn)}
                  </p>
                )}
                <p className={styles.copy}>
                  {line.balance > 0
                    ? `${formatRentAmount(line.balance, line.currency)} still to pay`
                    : "Paid"}
                </p>
                {!!line.creditApplied && (
                  <p className={styles.copy}>
                    {formatRentAmount(line.creditApplied, line.currency)} credit
                    applied
                  </p>
                )}
                {!!line.credit && (
                  <p className={styles.copy}>
                    {formatRentAmount(line.credit, line.currency)} overpayment
                    recorded
                  </p>
                )}
              </div>
              <div className={styles.actions}>
                <button
                  className={styles.secondary}
                  type="button"
                  onClick={() => onViewBill(line.key.replace(/-(\d)$/, "-0$1"))}
                >
                  View bill<span className="sr-only"> for {line.period}</span>
                </button>
                {line.balance > 0 && line.billId && (
                  <Link
                    className={styles.secondary}
                    href={`${tenantRentPaymentPlansPath}?${new URLSearchParams({ bill: line.billId })}`}
                  >
                    Payment plans
                    <span className="sr-only"> for {line.period}</span>
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {earlier.length > 0 && (
        <details className={styles.earlierRent}>
          <summary>Earlier rent history</summary>
          <ul className={styles.statementList}>
            {earlier.map((line) => (
              <li key={line.key}>
                <p className={styles.state}>{line.period}</p>
                <p className={styles.copy}>
                  {formatRentAmount(line.paid, currency)} paid
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
      {unassigned.length > 0 && (
        <details className={styles.earlierRent}>
          <summary>Payments outside this balance</summary>
          <ul className={styles.statementList}>
            {unassigned.map((record) => (
              <li key={record.id}>
                <div>
                  <p className={styles.state}>
                    {record.period ?? "No rent month recorded"}
                  </p>
                  {record.date && (
                    <p className={styles.copy}>{formatRentDate(record.date)}</p>
                  )}
                  {record.reference && (
                    <p className={styles.copy}>Reference {record.reference}</p>
                  )}
                </div>
                <p className={styles.copy}>
                  {formatRentAmount(record.amount, record.currency ?? currency)}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
