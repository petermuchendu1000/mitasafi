import type { CSSProperties } from "react";
import {
  ChevronDown,
  Clock3,
  Download,
  Monitor,
  Smartphone,
  Tablet,
  CircleHelp,
} from "lucide-react";
import {
  engagementDeviceLabels,
  engagementMetrics,
  engagementWeekdays,
  formatEngagementHour,
  marketplaceEngagementDevices,
  type EngagementMetric,
  type EngagementSurface,
} from "@/lib/analytics/engagement";
import type { MarketplaceEngagement } from "@/lib/services/admin-marketplace-engagement";
import {
  marketplaceSignalSurfaceLabels,
  type MarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { formatCount } from "../analytics-view";
import layout from "./collection.module.css";
import styles from "./engagement.module.css";

const basePath = "/admin/analytics/collection";
const axis = ["12 am", "6 am", "12 pm", "6 pm", "12 am"];
const percent = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});
const deviceIcons = {
  phone: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
  unknown: CircleHelp,
};

function PeakActivity({ report }: { report: MarketplaceEngagement }) {
  const max = Math.max(...report.week.flat());
  const peak = report.peakHour;
  return (
    <section className={layout.panel} aria-labelledby="peak-activity">
      <header className={layout.panelHeader}>
        <div>
          <h2 id="peak-activity">Busiest hours</h2>
          <p>Recorded activity by day and hour · East Africa Time</p>
        </div>
      </header>
      {peak && (
        <div className={styles.peak}>
          <Clock3 size={18} aria-hidden="true" />
          <div>
            <strong>
              {formatEngagementHour(peak.hour)}–
              {formatEngagementHour((peak.hour + 1) % 24)}
            </strong>
            <p>
              {formatCount(peak.count)} events at this hour in the selected
              period{peak.ties > 1 && ` · ${peak.ties} hours tied`}
            </p>
          </div>
        </div>
      )}
      <div className={styles.grid} aria-hidden="true">
        {report.week.map((row, weekday) => (
          <div className={styles.heatmapRow} key={weekday}>
            <span>{engagementWeekdays[weekday].short}</span>
            <div className={styles.cells}>
              {row.map((count, hour) => (
                <i
                  key={hour}
                  data-level={count > 0 ? Math.ceil((count / max) * 5) : 0}
                  title={`${engagementWeekdays[weekday].label}, ${formatEngagementHour(hour)} · ${formatCount(count)}`}
                />
              ))}
            </div>
          </div>
        ))}
        <div className={styles.heatmapRow}>
          <span />
          <div className={styles.axis}>
            {axis.map((label, index) => (
              <span key={index}>{label}</span>
            ))}
          </div>
        </div>
      </div>
      <p className={styles.legend}>
        Fewer events
        <span className={styles.cells} aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((level) => (
            <i key={level} data-level={level} />
          ))}
        </span>
        More events
      </p>
      <details className={layout.notes}>
        <summary>
          View hourly counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <p>
          Hours with zero events are omitted. A weekday can occur several times
          within the selected period.
        </p>
        <table className={layout.table}>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Hour (EAT)</th>
              <th scope="col">Events</th>
            </tr>
          </thead>
          <tbody>
            {report.week.flatMap((row, weekday) =>
              row.map(
                (count, hour) =>
                  count > 0 && (
                    <tr key={`${weekday}-${hour}`}>
                      <th scope="row">{engagementWeekdays[weekday].label}</th>
                      <td>{formatEngagementHour(hour)}</td>
                      <td>{formatCount(count)}</td>
                    </tr>
                  ),
              ),
            )}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function DeviceMix({ report }: { report: MarketplaceEngagement }) {
  let accumulated = 0;
  const segments: string[] = [];
  for (const device of marketplaceEngagementDevices) {
    const start = (accumulated / report.total) * 100;
    accumulated += report.devices[device];
    const end = (accumulated / report.total) * 100;
    segments.push(`var(--device-${device}) ${start}% ${end}%`);
  }

  return (
    <section className={layout.panel} aria-labelledby="device-mix">
      <header className={layout.panelHeader}>
        <div>
          <h2 id="device-mix">Device mix</h2>
          <p>Share of events by estimated device type.</p>
        </div>
      </header>
      <div
        className={styles.ring}
        style={{ "--device-mix": segments.join(", ") } as CSSProperties}
        aria-hidden="true"
      >
        <div>
          <strong>{formatCount(report.total)}</strong>
          <span>events</span>
        </div>
      </div>
      <dl className={styles.devices}>
        {marketplaceEngagementDevices.map((device) => {
          const count = report.devices[device];
          const Icon = deviceIcons[device];
          return (
            <div
              key={device}
              style={
                { "--device-color": `var(--device-${device})` } as CSSProperties
              }
            >
              <dt>
                <Icon size={17} aria-hidden="true" />
                {engagementDeviceLabels[device]}
              </dt>
              <dd>
                <span>{formatCount(count)}</span>
                <span>{percent.format(count / report.total)}</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

export default function EngagementReport({
  report,
  period,
  trend,
  metric,
  surface,
}: {
  report: MarketplaceEngagement | null;
  period: MarketplaceSignalsPeriod;
  trend: string;
  metric: EngagementMetric;
  surface: EngagementSurface;
}) {
  const query = new URLSearchParams({
    days: String(period),
    report: "engagement",
    metric,
    surface,
  });
  return (
    <section
      className={styles.section}
      id="engagement"
      aria-labelledby="engagement-title"
    >
      <header className={styles.heading}>
        <div>
          <h2 id="engagement-title">Devices and peak hours</h2>
          <p>See when activity peaks and how it breaks down by device type.</p>
        </div>
        {report && report.total + report.unsegmented > 0 && (
          <a
            className={layout.link}
            href={`${basePath}/export?${query}`}
            download
          >
            <Download size={17} aria-hidden="true" /> Download device and hour
            CSV
          </a>
        )}
      </header>
      <form
        className={styles.filters}
        action={`${basePath}#engagement`}
        method="get"
      >
        <input type="hidden" name="days" value={period} />
        <input type="hidden" name="trend" value={trend} />
        <label>
          Activity
          <select name="metric" defaultValue={metric} key={metric}>
            {Object.entries(engagementMetrics).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Page group
          <select name="surface" defaultValue={surface} key={surface}>
            <option value="all">All page groups</option>
            {Object.entries(marketplaceSignalSurfaceLabels).map(
              ([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ),
            )}
          </select>
        </label>
        <button type="submit">Apply</button>
      </form>
      {report ? (
        report.total > 0 ? (
          <>
            <div className={styles.panels}>
              <PeakActivity report={report} />
              <DeviceMix report={report} />
            </div>
            <p className={styles.coverage}>
              {formatCount(report.total)} events across{" "}
              {report.daysWithActivity}{" "}
              {report.daysWithActivity === 1 ? "day" : "days"} with activity.
              {report.unsegmented > 0 &&
                ` ${formatCount(report.unsegmented)} other events have daily counts only.`}
            </p>
          </>
        ) : (
          <div className={layout.panel} role="status">
            <h2>
              {report.unsegmented > 0
                ? "Daily counts only"
                : "No activity for these filters"}
            </h2>
            <p>
              {report.unsegmented > 0
                ? `${formatCount(report.unsegmented)} events were recorded without device or hour data. New activity fills these charts after the measurement update is live.`
                : "Try a longer period or another page group."}
            </p>
          </div>
        )
      ) : (
        <div className={layout.panel} role="status">
          <h2>Device and hour data unavailable</h2>
          <p>Apply the filters again to retry.</p>
        </div>
      )}
    </section>
  );
}
