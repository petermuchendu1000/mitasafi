/**
 * ServicesTrustBar — platform statistics strip
 *
 * Four real numbers below the hero: verified providers, service categories,
 * average rating, jobs completed. Read from the database, cached for ten
 * minutes.
 *
 * This used to be a hardcoded list. 700+ providers, 4.8 stars and 50,000+ jobs
 * were written by hand and shown to every visitor; the real figures at the time
 * were 6, 4.3 and 104. A statistic nobody can trace is worse than no statistic,
 * so a stat with no real value behind it is left out, and when fewer than two
 * survive the bar does not render at all.
 *
 * Async server component. No client JS.
 */

import { Container } from "@/components/ui/Container";
import { getPlatformStats } from "@/lib/services/platform-stats";

/**
 * Below this, a strip of one lonely number reads as an empty shelf. Showing
 * nothing is better than showing that.
 */
const MINIMUM_STATS_TO_SHOW = 2;

export async function ServicesTrustBar() {
  const stats = await getPlatformStats();

  if (stats.length < MINIMUM_STATS_TO_SHOW) return null;

  return (
    <section
      className="bg-white border-y border-gray-100"
      aria-label="Platform statistics"
    >
      <Container size="wide">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 py-8 lg:py-10">
          {stats.map(({ value, label }) => (
            <div key={label} className="text-center">
              <p className="text-2xl sm:text-3xl font-bold text-gray-900">
                {value}
              </p>
              <p className="text-sm text-gray-500 mt-1">{label}</p>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}
