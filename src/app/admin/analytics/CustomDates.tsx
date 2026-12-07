import { analyticsPath } from "./analytics-view";
import styles from "./analytics.module.css";

const fields = [
  ["from", "From date"],
  ["to", "To date"],
] as const;
type DateField = (typeof fields)[number][0];

export function CustomDates({
  dates,
  issues,
  currentDate,
}: {
  dates: Record<DateField, string>;
  issues: Partial<Record<DateField, string>>;
  currentDate: string;
}) {
  return (
    <form
      method="get"
      action={analyticsPath}
      className={styles.dateForm}
      aria-label="Custom reporting dates"
    >
      <input type="hidden" name="period" value="custom" />
      {fields.map(([name, label]) => (
        <div className={styles.dateField} key={name}>
          <label htmlFor={`analytics-${name}`}>{label}</label>
          <input
            id={`analytics-${name}`}
            type="date"
            name={name}
            defaultValue={dates[name]}
            max={currentDate}
            required
            aria-invalid={Boolean(issues[name]) || undefined}
            aria-describedby={
              issues[name] ? `analytics-${name}-error` : undefined
            }
          />
          {issues[name] && (
            <p className={styles.error} id={`analytics-${name}-error`}>
              {issues[name]}
            </p>
          )}
        </div>
      ))}
      <button className={styles.apply} type="submit">
        Apply dates
      </button>
    </form>
  );
}
