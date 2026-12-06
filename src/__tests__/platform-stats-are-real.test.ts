/** @jest-environment node */

/**
 * The public trust bar may not carry a number nobody can trace.
 *
 * /services served "700+ Verified Providers", "4.8 Average Rating" and
 * "50,000+ Jobs Completed" to every visitor. The real figures were 6, 4.3 and
 * 104. A second component, ServiceDiscoverySection, carried a contradictory
 * "500+ Verified Providers" and was rendered by no route at all.
 *
 * Two kinds of check here. The first reads the source, because a hardcoded
 * statistic is a property of the file and nothing at runtime can catch it. The
 * second exercises getPlatformStats against a fake database, because the
 * interesting behaviour is what it does when a figure is missing.
 */

import fs from "fs";
import path from "path";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPlatformStats } from "@/lib/services/platform-stats";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
// unstable_cache would serve the first fixture to every later case.
jest.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
}));

const TRUST_BAR = "src/components/services-landing/ServicesTrustBar.tsx";

function source(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

/** Source with comments stripped: they quote the figures this removed. */
function code(relativePath: string) {
  return source(relativePath)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function fakeStats(
  row: {
    verified_providers: number;
    active_categories: number;
    average_rating: number | null;
    completed_jobs: number;
  } | null,
  error: { message: string } | null = null,
) {
  jest.mocked(createAdminClient).mockReturnValue({
    rpc: (name: string) => {
      if (name !== "get_platform_stats") {
        throw new Error(`unexpected rpc ${name}`);
      }
      return { single: async () => ({ data: row, error }) };
    },
  } as unknown as ReturnType<typeof createAdminClient>);
}

beforeEach(() => jest.clearAllMocks());

describe("the trust bar source", () => {
  it("carries no invented statistic", () => {
    const body = code(TRUST_BAR);

    // The exact strings that shipped.
    for (const invented of ["700+", "500+", "50,000+", "50k+", "20+", "4.8"]) {
      expect(body).not.toContain(invented);
    }
    // And nothing else shaped like a rounded-up claim.
    expect(body).not.toMatch(/\d[\d,]*\s*\+/);
  });

  it("reads its numbers from the database", () => {
    expect(code(TRUST_BAR)).toContain("getPlatformStats");
  });

  it("no longer ships the component that contradicted it", () => {
    expect(
      fs.existsSync(
        path.join(
          process.cwd(),
          "src/components/landing/ServiceDiscoverySection.tsx",
        ),
      ),
    ).toBe(false);
  });
});

describe("getPlatformStats", () => {
  it("formats the four real figures", async () => {
    fakeStats({
      verified_providers: 6,
      active_categories: 25,
      average_rating: 4.3,
      completed_jobs: 1104,
    });

    await expect(getPlatformStats()).resolves.toEqual([
      { value: "6", label: "Verified providers" },
      { value: "25", label: "Service categories" },
      { value: "4.3★", label: "Average rating" },
      { value: "1,104", label: "Jobs completed" },
    ]);
  });

  it("leaves out a rating nothing has been rated for", async () => {
    fakeStats({
      verified_providers: 6,
      active_categories: 25,
      average_rating: null,
      completed_jobs: 0,
    });

    const stats = await getPlatformStats();

    expect(stats.map((stat) => stat.label)).toEqual([
      "Verified providers",
      "Service categories",
    ]);
    expect(JSON.stringify(stats)).not.toContain("0");
  });

  it("says nothing at all on an empty platform", async () => {
    fakeStats({
      verified_providers: 0,
      active_categories: 0,
      average_rating: null,
      completed_jobs: 0,
    });

    await expect(getPlatformStats()).resolves.toEqual([]);
  });

  it("uses the singular for one of something", async () => {
    fakeStats({
      verified_providers: 1,
      active_categories: 1,
      average_rating: 5,
      completed_jobs: 1,
    });

    await expect(getPlatformStats()).resolves.toEqual([
      { value: "1", label: "Verified provider" },
      { value: "1", label: "Service category" },
      { value: "5.0★", label: "Average rating" },
      { value: "1", label: "Job completed" },
    ]);
  });

  it("shows nothing rather than a guess when the query fails", async () => {
    fakeStats(null, { message: "connection reset" });
    await expect(getPlatformStats()).resolves.toEqual([]);
  });
});
