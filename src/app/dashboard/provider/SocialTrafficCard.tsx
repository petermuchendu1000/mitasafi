import { getSocialClickStats } from "@/lib/services/social-analytics";
import styles from "./provider-home.module.css";

const platformNames: Record<string, string> = {
  website: "Website",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  twitter: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};

export async function SocialTrafficCard({
  providerId,
}: {
  providerId: string;
}) {
  const stats = await getSocialClickStats(providerId, 30);

  if (stats.totalClicks === 0 && stats.changePercent === null) return null;

  const maxClicks = Math.max(1, ...stats.daily.map(({ clicks }) => clicks));

  return (
    <section
      className={`${styles.panel} ${styles.traffic}`}
      aria-labelledby="traffic-title"
    >
      <div className={styles.panelHeader}>
        <div>
          <h2 id="traffic-title">Social traffic</h2>
          <p>Last 30 days</p>
        </div>
      </div>
      <p className={styles.trafficTotal}>
        <strong className={styles.metricValue}>
          {stats.totalClicks.toLocaleString("en-KE")}
        </strong>
        <span>{stats.totalClicks === 1 ? "link click" : "link clicks"}</span>
      </p>
      {stats.totalClicks > 0 && (
        <div className={styles.trafficChart} aria-hidden="true">
          {stats.daily.map(({ date, clicks }) => (
            <div
              key={date}
              style={{ height: `${(clicks / maxClicks) * 100}%` }}
            />
          ))}
        </div>
      )}
      <dl className={styles.platforms}>
        {stats.byPlatform.map(({ platform, clicks }) => (
          <div key={platform}>
            <dt>{platformNames[platform] || platform}</dt>
            <dd>{clicks.toLocaleString("en-KE")}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
