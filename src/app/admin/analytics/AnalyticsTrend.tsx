"use client";

import { useId, useState, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { AdminAnalytics } from "@/lib/services/admin-analytics";
import {
  axisDate,
  formatCompact,
  formatCount,
  formatKes,
  fullDateRange,
} from "./analytics-view";
import styles from "./analytics.module.css";

type Bucket = AdminAnalytics["series"][number];
type TrendMode = "gross" | "activity";

function makeTicks(max: number, integer: boolean) {
  const minimum = integer ? 1 : 0.01;
  const target = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const scale =
    [1, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
      (value) => value * magnitude >= target,
    ) ?? 10;
  const step = Math.max(
    minimum,
    integer ? Math.ceil(scale * magnitude) : scale * magnitude,
  );
  return [4, 3, 2, 1, 0].map((multiple) => multiple * step);
}

function TrendData({
  data,
  mode,
  tableLabel,
}: {
  data: Bucket[];
  mode: TrendMode;
  tableLabel: string;
}) {
  const gross = mode === "gross";
  const tableId = useId();
  return (
    <details className={styles.chartData}>
      <summary>View chart data</summary>
      <div
        className={styles.tableScroll}
        role="region"
        aria-label={tableLabel}
        tabIndex={0}
      >
        <table className={styles.dataTable} aria-labelledby={tableId}>
          <caption id={tableId}>{tableLabel}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">{gross ? "Gross value" : "Requests"}</th>
              <th scope="col">{gross ? "Payments" : "Completed"}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.start}>
                <th scope="row">{fullDateRange(row.start, row.end)}</th>
                <td>
                  {gross ? formatKes(row.grossKes) : formatCount(row.requests)}
                </td>
                <td>
                  {formatCount(gross ? row.settledPayments : row.completed)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function AnalyticsTrend({
  data,
  mode,
}: {
  data: Bucket[];
  mode: TrendMode;
}) {
  const gross = mode === "gross";
  const values = data.map((row) =>
    gross ? Math.max(0, row.grossKes) : Math.max(row.requests, row.completed),
  );
  const hasValues = values.some((value) => value > 0);
  const tableLabel = gross
    ? "Gross booking value data"
    : "Booking activity data";
  return (
    <>
      {hasValues ? (
        <TrendPlot
          key={`${data[0].start}-${data.at(-1)?.end}`}
          data={data}
          mode={mode}
          values={values}
        />
      ) : (
        <p className={styles.emptyChart}>
          {gross
            ? "No settled booking payments in this period."
            : "No booking activity in this period."}
        </p>
      )}
      {data.length > 0 && (
        <TrendData data={data} mode={mode} tableLabel={tableLabel} />
      )}
    </>
  );
}

function TrendPlot({
  data,
  mode,
  values,
}: {
  data: Bucket[];
  mode: TrendMode;
  values: number[];
}) {
  const gross = mode === "gross";
  const gradientId = useId();
  const [selected, setSelected] = useState(
    values.findLastIndex((value) => value > 0),
  );
  const current = data[selected];
  const ticks = makeTicks(Math.max(...values), !gross);
  const limit = ticks[0];
  const height = 100;
  const width = 300;
  const slot = width / data.length;
  const x = (index: number) => (index + 0.5) * slot;
  const y = (value: number) => height * (1 - value / limit);
  const path = data
    .map((row, i) => `${i ? "L" : "M"}${x(i)} ${y(row.grossKes)}`)
    .join(" ");
  const first = data[0].start;
  const middle = data[Math.floor(data.length / 2)].start;
  const last = data.at(-1)?.start ?? first;

  function pointFromPointer(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left) / bounds.width;
    setSelected(
      Math.min(
        data.length - 1,
        Math.max(0, Math.floor(fraction * data.length)),
      ),
    );
  }

  return (
    <div className={styles.trend}>
      <div className={styles.readout}>
        <div aria-live="polite" aria-atomic="true">
          <p className={styles.readoutDate}>
            {fullDateRange(current.start, current.end)}
          </p>
          <p className={styles.readoutValue}>
            {gross
              ? formatKes(current.grossKes)
              : `${formatCount(current.requests)} requested · ${formatCount(current.completed)} completed`}
          </p>
        </div>
        {data.length > 1 && (
          <div className={styles.stepper}>
            <button
              type="button"
              aria-label="Previous chart period"
              disabled={selected <= 0}
              onClick={() => setSelected(selected - 1)}
            >
              <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next chart period"
              disabled={selected >= data.length - 1}
              onClick={() => setSelected(selected + 1)}
            >
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div className={styles.chartBody} aria-hidden="true">
        <div className={styles.axis}>
          {ticks.map((tick) => (
            <span key={tick}>{formatCompact(tick)}</span>
          ))}
        </div>
        <div className={styles.plotAndDates}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className={styles.plot}
            focusable="false"
            onPointerMove={(event) => {
              if (event.pointerType === "mouse") pointFromPointer(event);
            }}
            onPointerDown={pointFromPointer}
          >
            {ticks.map((tick) => (
              <line
                key={tick}
                className={styles.gridline}
                x1={0}
                x2={width}
                y1={y(tick)}
                y2={y(tick)}
              />
            ))}
            {gross ? (
              <>
                <defs>
                  <linearGradient
                    id={gradientId}
                    x1="0"
                    x2="0"
                    y1="0"
                    y2="1"
                    gradientUnits="objectBoundingBox"
                  >
                    <stop
                      offset="0%"
                      stopColor="currentColor"
                      stopOpacity=".26"
                    />
                    <stop
                      offset="100%"
                      stopColor="currentColor"
                      stopOpacity=".025"
                    />
                  </linearGradient>
                </defs>
                {data.length > 1 ? (
                  <>
                    <path
                      d={`${path} L${x(data.length - 1)} ${height} L${x(0)} ${height} Z`}
                      fill={`url(#${gradientId})`}
                    />
                    <path d={path} className={styles.areaLine} />
                  </>
                ) : (
                  <line
                    className={styles.areaLine}
                    x1={x(0) - 9}
                    x2={x(0) + 9}
                    y1={y(current.grossKes)}
                    y2={y(current.grossKes)}
                  />
                )}
                <line
                  className={styles.marker}
                  x1={x(selected)}
                  x2={x(selected)}
                  y1={y(current.grossKes)}
                  y2={height}
                />
                <line
                  className={styles.point}
                  x1={x(selected)}
                  x2={x(selected) + 0.04}
                  y1={y(current.grossKes)}
                  y2={y(current.grossKes)}
                />
              </>
            ) : (
              data.map((row, i) => {
                const barWidth = Math.min(12, slot * 0.35);
                return (
                  <g
                    key={row.start}
                    data-selected={selected === i}
                    className={styles.barGroup}
                  >
                    <rect
                      className={styles.requestBar}
                      x={x(i) - barWidth - 0.5}
                      y={y(row.requests)}
                      width={barWidth}
                      height={height - y(row.requests)}
                    />
                    <rect
                      className={styles.completedBar}
                      x={x(i) + 0.5}
                      y={y(row.completed)}
                      width={barWidth}
                      height={height - y(row.completed)}
                    />
                  </g>
                );
              })
            )}
          </svg>
          <div className={styles.dateAxis}>
            <span>{axisDate(first)}</span>
            <span>
              {middle !== first && middle !== last && axisDate(middle)}
            </span>
            <span>{last !== first && axisDate(last)}</span>
          </div>
        </div>
      </div>
      {!gross && (
        <ul className={styles.activityKey} role="list">
          <li>
            <i className={styles.requestSwatch} aria-hidden="true" /> Requests
          </li>
          <li>
            <i className={styles.completedSwatch} aria-hidden="true" />{" "}
            Completed
          </li>
        </ul>
      )}
    </div>
  );
}
