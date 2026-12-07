"use client";

import { useState } from "react";
import styles from "./analytics.module.css";

type Rating = { value: number; count: number };
const count = new Intl.NumberFormat("en-KE");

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
