import type { AdminFlag } from "@/lib/services/admin-feature-flags";
import { rolloutAudience, rolloutDate, rolloutState } from "./feature-view";
import styles from "./features.module.css";

export function RolloutMeter({ percentage }: { percentage: number }) {
  return (
    <div className={styles.meter} aria-hidden="true">
      <svg viewBox="0 0 100 5" preserveAspectRatio="none" focusable="false">
        <rect width="100" height="5" className={styles.meterTrack} />
        <rect width={percentage} height="5" className={styles.meterValue} />
      </svg>
    </div>
  );
}

export function CurrentRollout({ flag }: { flag: AdminFlag }) {
  const effective = flag.enabled ? flag.percentage : 0;
  return (
    <section className={styles.panel} aria-labelledby="current-rollout">
      <header>
        <h2 id="current-rollout">Current rollout</h2>
      </header>
      <div className={styles.currentValue}>
        <strong>{effective}%</strong>
        <span className={styles.state} data-live={effective > 0}>
          {rolloutState(flag.enabled, flag.percentage)}
        </span>
      </div>
      <RolloutMeter percentage={effective} />
      <p className={styles.muted}>
        {rolloutAudience(flag.enabled, flag.percentage)}
      </p>
      {!flag.enabled && (
        <p className={styles.muted}>Saved rollout {flag.percentage}%</p>
      )}
      {flag.updatedAt && (
        <p className={styles.time}>
          Updated{" "}
          <time dateTime={flag.updatedAt}>{rolloutDate(flag.updatedAt)}</time>
        </p>
      )}
    </section>
  );
}
