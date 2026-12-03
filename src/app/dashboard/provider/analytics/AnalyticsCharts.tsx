"use client";

import { useId, useState } from "react";
import styles from "./analytics.module.css";

type Month = {
  key: string;
  label: string;
  jobs: number | null;
  earnings: number | null;
};
type Metric = "earnings" | "jobs";
type Rating = { value: number; count: number };

const count = new Intl.NumberFormat("en-KE");
const compact = new Intl.NumberFormat("en-KE", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const currency = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const shortMonth = new Intl.DateTimeFormat("en-KE", {
  month: "short",
  timeZone: "UTC",
});
const formatEarnings = (value: number) => `KES ${currency.format(value)}`;

function axisLimit(value: number) {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const scaled = value / magnitude;
  return (scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * magnitude;
}

export function MonthlyChart({
  months,
  metric,
}: {
  months: Month[];
  metric: Metric;
}) {
  const earnings = metric === "earnings";
  const values = months.map((month) => month[metric]);
  if (values.some((value) => value === null)) {
    return (
      <p className={styles.note}>
        {earnings
          ? "Earnings trend is unavailable."
          : "Completed jobs trend is unavailable."}
      </p>
    );
  }
  if (values.every((value) => value === 0)) {
    return (
      <p className={styles.note}>
        {earnings
          ? "No settled earnings in this period."
          : "No jobs completed in this period."}
      </p>
    );
  }
  return (
    <ChartPlot
      key={months[0].key}
      months={months}
      metric={metric}
      values={values.map((value) => value ?? 0)}
    />
  );
}

function ChartPlot({
  months,
  metric,
  values,
}: {
  months: Month[];
  metric: Metric;
  values: number[];
}) {
  const [active, setActive] = useState(months.length - 1);
  const gradient = useId();
  const earnings = metric === "earnings";
  const formatValue = earnings ? formatEarnings : count.format;
  const top = earnings
    ? axisLimit(Math.max(...values))
    : Math.max(2, ...values);
  const bottom = -axisLimit(-Math.min(...values)) || 0;
  const scale = top - bottom;
  const y = (value: number) => ((top - value) / scale) * 100;
  const zero = y(0);
  const middle = earnings ? (top + bottom) / 2 : Math.ceil(top / 2);
  const ticks = [...new Set([top, middle, bottom, 0])].sort((a, b) => b - a);
  const points = values.map((value, index) => ({
    x: ((index + 0.5) / values.length) * 100,
    y: y(value),
  }));
  const line = points
    .map((point, index) => `${index ? "L" : "M"} ${point.x},${point.y}`)
    .join(" ");
  const area = `${line} L ${points.at(-1)!.x},${zero} L ${points[0].x},${zero} Z`;
  const current = months[active];
  const latest = months.at(-1)!;

  return (
    <figure className={styles.chart} data-metric={metric}>
      <div className={styles.chartReadout} aria-live="polite">
        <strong>
          {formatValue(values[active])}
          {!earnings && (values[active] === 1 ? " job" : " jobs")}
        </strong>
        <span>
          {current.label}
          {current.key === latest.key && " to date"}
        </span>
      </div>
      <div className={styles.chartBody}>
        <div className={styles.yAxis} aria-hidden="true">
          {ticks.map((value) => (
            <span key={value} style={{ top: `${y(value)}%` }}>
              {earnings ? compact.format(value) : count.format(value)}
            </span>
          ))}
        </div>
        <div>
          <div className={styles.plot}>
            <div className={styles.gridLines} aria-hidden="true">
              {ticks.map((value) => (
                <span
                  key={value}
                  data-zero={value === 0}
                  style={{ top: `${y(value)}%` }}
                />
              ))}
            </div>
            {earnings && (
              <svg
                className={styles.areaChart}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
                focusable="false"
              >
                <defs>
                  <linearGradient id={gradient} x2="0%" y2="100%">
                    <stop
                      offset="0%"
                      stopColor="currentColor"
                      stopOpacity=".21"
                    />
                    <stop
                      offset="100%"
                      stopColor="currentColor"
                      stopOpacity=".03"
                    />
                  </linearGradient>
                </defs>
                <path d={area} fill={`url(#${gradient})`} />
                <path className={styles.line} d={line} />
              </svg>
            )}
            <div
              className={styles.chartHitArea}
              style={{
                gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))`,
              }}
              role="group"
              aria-label={
                earnings ? "Monthly earnings values" : "Monthly job counts"
              }
            >
              {months.map((month, index) => (
                <button
                  key={month.key}
                  type="button"
                  className={styles.chartMonth}
                  aria-label={`${month.label}, ${formatValue(values[index])}${month.key === latest.key ? ", month to date" : ""}`}
                  aria-pressed={index === active}
                  onClick={() => setActive(index)}
                  onFocus={() => setActive(index)}
                >
                  <span className={styles.plotColumn} aria-hidden="true">
                    {earnings ? (
                      <span
                        className={styles.point}
                        style={{ top: `${points[index].y}%` }}
                      />
                    ) : (
                      <span
                        className={styles.bar}
                        style={{ height: `${100 - points[index].y}%` }}
                      />
                    )}
                  </span>
                  <span className={styles.monthLabel} aria-hidden="true">
                    {shortMonth.format(new Date(`${month.key}-01T00:00:00Z`))}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}

export function RatingChart({
  distribution,
  count: total,
  average,
}: {
  distribution: Rating[];
  count: number;
  average: number;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const choice = distribution.find((rating) => rating.value === selected);
  return (
    <div className={styles.ratingChart}>
      <div className={styles.ring}>
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <circle className={styles.ringTrack} cx="60" cy="60" r="49" />
          {distribution.map(({ value, count: ratings }, index) => {
            if (!ratings) return null;
            const share = (ratings / total) * 100;
            const preceding = distribution
              .slice(0, index)
              .reduce((sum, rating) => sum + rating.count, 0);
            return (
              <circle
                key={value}
                className={styles.ringSegment}
                data-rating={value}
                data-muted={selected !== null && selected !== value}
                cx="60"
                cy="60"
                r="49"
                pathLength="100"
                strokeDasharray={`${share} ${100 - share}`}
                strokeDashoffset={-(preceding / total) * 100}
              />
            );
          })}
        </svg>
        <div className={styles.ringValue} aria-live="polite">
          <strong>
            {choice
              ? `${Math.round((choice.count / total) * 100)}%`
              : `${average.toFixed(1)} / 5`}
          </strong>
          <span>
            {choice
              ? `${choice.value} ${choice.value === 1 ? "star" : "stars"}`
              : "Average rating"}
          </span>
        </div>
      </div>
      <div
        className={styles.legend}
        role="group"
        aria-label="Ratings by star count"
      >
        {distribution.map(({ value, count: ratings }) => (
          <button
            key={value}
            type="button"
            disabled={!ratings}
            aria-pressed={selected === value}
            onClick={() =>
              setSelected((previous) => (previous === value ? null : value))
            }
          >
            <span
              className={styles.swatch}
              data-rating={value}
              aria-hidden="true"
            />
            <span>
              {value} {value === 1 ? "star" : "stars"}
            </span>
            <strong>{count.format(ratings)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
