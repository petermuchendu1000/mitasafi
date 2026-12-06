import { unstable_cache } from "next/cache";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";

export const PLATFORM_STATS_REVALIDATE_SECONDS = 600;

export interface PlatformStat {
  value: string;
  label: string;
}

/**
 * Four real numbers for the public trust bar.
 *
 * The strip on /services used to carry hand-written figures: 700+ providers,
 * 4.8 stars, 50,000+ jobs. None of them came from anywhere.
 *
 * A stat with no real value is left out rather than filled in, so a rating with
 * no reviews behind it shows nothing. The caller decides what to do with a short
 * list, which is why this returns the stats it has instead of a fixed four.
 *
 * The service role is used because anon cannot see bookings under RLS, so a
 * jobs-completed figure read as anon is always zero. get_platform_stats returns
 * four scalars and no row contents.
 */
const readPlatformStats = unstable_cache(
  async (): Promise<PlatformStat[]> => {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("get_platform_stats").single();

    if (error) throw new Error(error.message);
    if (!data) return [];

    const stats: PlatformStat[] = [];
    const whole = new Intl.NumberFormat("en-KE");

    if (data.verified_providers > 0) {
      stats.push({
        value: whole.format(data.verified_providers),
        label:
          data.verified_providers === 1
            ? "Verified provider"
            : "Verified providers",
      });
    }

    if (data.active_categories > 0) {
      stats.push({
        value: whole.format(data.active_categories),
        label:
          data.active_categories === 1
            ? "Service category"
            : "Service categories",
      });
    }

    if (data.average_rating != null) {
      stats.push({
        value: `${Number(data.average_rating).toFixed(1)}★`,
        label: "Average rating",
      });
    }

    if (data.completed_jobs > 0) {
      stats.push({
        value: whole.format(data.completed_jobs),
        label: data.completed_jobs === 1 ? "Job completed" : "Jobs completed",
      });
    }

    return stats;
  },
  ["public-platform-stats"],
  { revalidate: PLATFORM_STATS_REVALIDATE_SECONDS },
);

export const getPlatformStats = cache(async (): Promise<PlatformStat[]> => {
  try {
    return await readPlatformStats();
  } catch {
    // An empty list hides the bar. Showing nothing is the honest failure here;
    // a placeholder number is what this replaced.
    return [];
  }
});
