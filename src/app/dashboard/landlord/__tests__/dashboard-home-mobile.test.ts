/**
 * The landlord dashboard home, on a phone.
 *
 * WHY A SOURCE SCAN
 *   The page is an async server component that opens seven Supabase queries
 *   before it returns any JSX. Rendering it in jsdom would mean mocking the
 *   whole client, and what is being guarded here is not a value: it is the
 *   ORDER of two blocks, the number of grid columns, and the absence of
 *   wording. None of those have an output to assert on. The shape of the
 *   source is what carries them.
 *
 *   The measurements behind each rule were taken in Chromium at 320 and
 *   360px; they are recorded in the evidence ledger, not re-taken here.
 */

import fs from "fs";
import path from "path";

const FILE = path.join(process.cwd(), "src/app/dashboard/landlord/page.tsx");
const SOURCE = fs.readFileSync(FILE, "utf8");
const WORKSPACE = fs.readFileSync(
  path.join(process.cwd(), "src/app/dashboard/workspace.module.css"),
  "utf8",
);

/**
 * The file with every comment removed.
 *
 * Needed because the comments in this page explain what was changed and
 * quote the old wording verbatim, so a scan over the raw text would find
 * "View details" in a comment that exists only to say it is gone.
 */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(
  /^\s*\/\/.*$/gm,
  "",
);

describe("landlord dashboard home, mobile rules", () => {
  it("is reading the file it thinks it is", () => {
    // Guards against a rename quietly turning every check below green.
    expect(SOURCE).toMatch(
      /export default async function LandlordDashboardPage/,
    );
    expect(CODE.length).toBeGreaterThan(4000);
  });

  it("puts what needs the landlord above the activity feed", () => {
    // It used to sit last, under eight activity rows and six quick actions:
    // about 1,900px below the fold at 360px.
    const needs = CODE.indexOf("Needs you");
    const activity = CODE.indexOf("Recent activity");
    expect(needs).toBeGreaterThan(0);
    expect(activity).toBeGreaterThan(0);
    expect(needs).toBeLessThan(activity);
  });

  it("shows two shrinkable portfolio figures per row on a phone and four on desktop", () => {
    expect(CODE).toMatch(
      /<section\s+className=\{workspace\.divided\}\s+aria-label="Portfolio figures"/,
    );
    const figureRules = [...WORKSPACE.matchAll(/\.divided\s*\{([^}]+)\}/g)]
      .filter(([, body]) => body.includes("grid-template-columns"));
    expect(figureRules).toHaveLength(2);
    expect(figureRules[0][1]).toMatch(/display\s*:\s*grid\s*;/);
    expect(figureRules[0][1]).toMatch(
      /grid-template-columns\s*:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(figureRules[1][1]).toMatch(
      /grid-template-columns\s*:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/,
    );
    const desktop = WORKSPACE.slice(0, figureRules[1].index).match(
      /@media\s*\(min-width:\s*(\d+)px\)\s*\{[^@]*$/,
    );
    expect(Number(desktop?.[1])).toBeGreaterThanOrEqual(768);
  });

  it("makes each attention tile one target instead of a 20px text link", () => {
    expect(CODE).not.toContain("View details");
    expect(CODE).not.toContain("Review →");
  });

  it("uses no em dash in anything a landlord reads", () => {
    // The standing rule for this codebase. Comments are stripped above, so
    // this is copy only.
    expect(CODE).not.toContain("—");
  });

  it("keeps the two grid children able to shrink", () => {
    // A grid item defaults to min-width: auto, so without min-w-0 the single
    // column on a phone sized to its widest content: the track measured
    // 526px in a 360px viewport and pushed the page sideways.
    const grid = CODE.indexOf('<div className={workspace.split}>');
    expect(grid).toBeGreaterThan(0);
    const panels = CODE.slice(grid);
    expect(panels).toContain("Recent activity");
    expect(panels).toContain('aria-labelledby="portfolio-shortcuts"');
    expect(WORKSPACE).toMatch(/\.split\s*\{[^}]*min-width\s*:\s*0\s*;/);
    expect(WORKSPACE).toMatch(
      /\.split\s*>\s*\*[^{}]*\{[^}]*min-width\s*:\s*0\s*;/,
    );
    expect(WORKSPACE).toMatch(
      /\.split\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*[\d.]+fr\)\s+minmax\(0,\s*[\d.]+fr\)\s*;/,
    );
  });

  it("drops the timestamp out of its own column below sm", () => {
    // The timestamp held a column at every width, leaving the description
    // 120px at 320px wide. Measured 210px after the change.
    const timeClasses = [
      ...CODE.matchAll(
        /<(?:p|span)\s+className="([^"]+)"\s*>\s*\{relativeTime\(item\.at,\s*now\)\}/g,
      ),
    ].map(([, classes]) => classes.split(/\s+/));
    expect(timeClasses).toHaveLength(2);
    expect(timeClasses[0]).toContain("sm:hidden");
    expect(timeClasses[0]).not.toContain("hidden");
    expect(timeClasses[1]).toEqual(expect.arrayContaining(["hidden", "sm:block"]));
  });

  it("shows five activity rows", () => {
    // Was 8. At about 80px a row on a phone that was 640px of scroll
    // between the figures and the quick actions.
    //
    // mergeActivity's own tests in src/lib/landlord/__tests__/portfolio.test.ts
    // already prove the limit is applied after sorting, so what is left to
    // pin here is the number this page passes it.
    expect(CODE).toMatch(/const ACTIVITY_ROWS = 5;/);
    expect(CODE).toMatch(/mergeActivity\(\s*\[[^\]]*\],\s*ACTIVITY_ROWS,/);
    // A literal at the call site would make the constant above decorative.
    expect(CODE).not.toMatch(/mergeActivity\(\s*\[[^\]]*\],\s*\d+/);
  });

  it("does not carry the filler line back", () => {
    expect(CODE).not.toContain("what's happening with your properties");
  });
});
