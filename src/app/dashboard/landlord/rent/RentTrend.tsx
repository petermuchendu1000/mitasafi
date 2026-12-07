import type { RentMonth } from "./rent-overview";
import { rentAmount, rentHistory } from "./rent-overview-view";
import styles from "./rent-overview.module.css";

export function RentTrend({
  rows,
  currency,
}: {
  rows: RentMonth[];
  currency: string;
}) {
  const months = rentHistory(rows);
  if (months.length === 0) return null;
  const max = Math.max(
    1,
    ...months.map((month) => Math.max(month.expected, month.paid)),
  );

  return (
    <section className={styles.panel} aria-labelledby="rent-trend-heading">
      <div className={styles.sectionHeader}>
        <h2 id="rent-trend-heading">Rent over the last 6 months</h2>
        <div className={styles.legend} aria-hidden="true">
          <span>
            <i /> Total rent
          </span>
          <span>
            <i data-paid="true" /> Rent covered
          </span>
        </div>
      </div>
      <div className={styles.chart} aria-hidden="true">
        {months.map((month) => (
          <div key={month.key} className={styles.chartMonth}>
            <div className={styles.bars}>
              <span style={{ height: `${(month.expected / max) * 100}%` }} />
              <span
                data-paid="true"
                style={{ height: `${(month.paid / max) * 100}%` }}
              />
            </div>
            <span>{month.label.split(" ")[0]}</span>
          </div>
        ))}
      </div>
      <details className={styles.trendDetails}>
        <summary>See monthly amounts</summary>
        <dl>
          {months.map((month) => (
            <div key={month.key}>
              <dt>{month.label}</dt>
              <dd>
                Total rent{" "}
                <strong>{rentAmount(month.expected, currency)}</strong>
              </dd>
              <dd>
                Rent covered <strong>{rentAmount(month.paid, currency)}</strong>
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
