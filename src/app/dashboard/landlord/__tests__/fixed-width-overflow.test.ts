/**
 * A wide fixed width that cannot shrink will overflow a phone.
 *
 * Found on production, signed in, at 360px: the "Their last 6 months" row on
 * the landlord tenant page ran 5px past the viewport and clipped the trailing
 * percentage. The row was
 *     w-20 shrink-0   month label      80px
 *     flex-1          the bar
 *     w-56 shrink-0   amount + rate   224px
 * 304px of unshrinkable width plus two gap-3 gaps is 328px, and the card's
 * padding takes the rest. The identical row on the building page was worse,
 * at w-60.
 *
 * THE RULE. Inside the dashboard, a class string must not combine `shrink-0`
 * with an UNPREFIXED width of w-40 (160px) or more. A responsive width such as
 * `sm:w-56` is fine, because below that breakpoint the element is free to
 * shrink or wrap. An element that is `hidden` by default is also fine, because
 * it is not rendered at the width that matters.
 *
 * THE THRESHOLD IS MEASURED, NOT GUESSED. Scanning the dashboard at the time
 * this was written, every legitimate `shrink-0` width was w-28 (112px) or less
 * -- icons, short labels -- and the only values at or above w-40 were the two
 * defects and one `hidden lg:block w-80`, which this rule correctly allows.
 */
import fs from "fs";
import path from "path";

const ROOTS = ["src/app/dashboard", "src/components/dashboard"];
const MIN_WIDTH = 40;

/** Widths written bare, not behind a sm:/md:/lg: prefix. */
const UNPREFIXED_WIDTH = /(?:^|[\s"'`{])w-(\d+)(?![\w./-])/g;
const HAS_SHRINK_0 = /(?:^|\s)(?:flex-)?shrink-0(?:\s|$)/;
const HIDDEN_BY_DEFAULT = /(?:^|\s)hidden(?:\s|$)/;

/** The whole rule, in one place, so the self-test exercises what the scan uses. */
export function offendingWidth(classString: string): number | null {
  if (!HAS_SHRINK_0.test(classString)) return null;
  if (HIDDEN_BY_DEFAULT.test(classString)) return null;
  let worst = 0;
  UNPREFIXED_WIDTH.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = UNPREFIXED_WIDTH.exec(classString))) {
    worst = Math.max(worst, Number.parseInt(m[1], 10));
  }
  return worst >= MIN_WIDTH ? worst : null;
}

function walk(dir: string, out: string[] = [], ext = ".tsx"): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!/^(__tests__|node_modules)$/.test(entry.name)) walk(p, out, ext);
    } else if (entry.name.endsWith(ext)) {
      out.push(p);
    }
  }
  return out;
}

const FILES = ROOTS.flatMap((r) => walk(r));
const STRINGS: { file: string; value: string }[] = [];
let scannedBytes = 0;
for (const file of FILES) {
  const src = fs.readFileSync(file, "utf8");
  scannedBytes += src.length;
  for (const m of src.matchAll(/"([^"\n]*?)"/g)) {
    if (HAS_SHRINK_0.test(m[1])) STRINGS.push({ file, value: m[1] });
  }
}

// =============================================================================
// THE SAME RULE, IN CSS
// =============================================================================
// The dashboard is moving off Tailwind utilities onto CSS modules, so a wide
// unshrinkable box is now just as likely to be declared in a stylesheet. The
// utility scan above cannot see those, and as pages migrate it sees less and
// less, so the rule is applied to both.
//
// `flex: none` and `flex: 0 0 <basis>` are the CSS spellings of shrink-0.
// MIN_WIDTH is in Tailwind units, where 1 unit is 4px, so the threshold is the
// same 160px in both arms.
const NO_SHRINK = /flex-shrink\s*:\s*0|flex\s*:\s*none|flex\s*:\s*0\s+0/;
const CSS_WIDTH = /(?:^|[\s;])(?:min-)?width\s*:\s*(\d+(?:\.\d+)?)px/g;
const CSS_MIN_PX = MIN_WIDTH * 4;

export function offendingCssWidth(body: string): number | null {
  if (!NO_SHRINK.test(body)) return null;
  CSS_WIDTH.lastIndex = 0;
  let worst = 0;
  let m: RegExpExecArray | null;
  while ((m = CSS_WIDTH.exec(body))) worst = Math.max(worst, Number(m[1]));
  return worst >= CSS_MIN_PX ? worst : null;
}

/**
 * Drops `@media (min-width: ...)` blocks, which is the CSS analogue of the
 * `sm:w-56` carve-out: above the breakpoint, the phone is not the viewport
 * under test. A `max-width` query is kept, because that one does apply.
 */
export function withoutDesktopBlocks(css: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = css.indexOf("@media", i);
    const open = at === -1 ? -1 : css.indexOf("{", at);
    if (open === -1) return out + css.slice(i);
    if (!/min-width/.test(css.slice(at, open))) {
      out += css.slice(i, open + 1);
      i = open + 1;
      continue;
    }
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth += 1;
      else if (css[j] === "}") depth -= 1;
      j += 1;
    }
    out += css.slice(i, at);
    i = j;
  }
}

const CSS_FILES = ROOTS.flatMap((r) => walk(r, [], ".css"));
const CSS_RULES: { file: string; selector: string; body: string }[] = [];
let scannedCssBytes = 0;
for (const file of CSS_FILES) {
  const src = fs.readFileSync(file, "utf8");
  scannedCssBytes += src.length;
  // Nested at-rules are skipped by [^{}], so what this yields is the flat
  // declaration blocks, which is exactly what carries the widths.
  for (const m of withoutDesktopBlocks(src).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    CSS_RULES.push({ file, selector: m[1].trim(), body: m[2] });
  }
}

describe("the rule itself can fail", () => {
  // Without this, a broken regex would report a clean codebase forever.
  it.each([
    ["w-56 shrink-0 text-xs text-gray-600 text-right tabular-nums", 56],
    ["w-60 shrink-0 text-xs", 60],
    ["shrink-0 w-40", 40],
    ["flex-shrink-0 w-96 p-2", 96],
  ])("flags %s", (cls, expected) => {
    expect(offendingWidth(cls)).toBe(expected);
  });

  it.each([
    ["w-20 shrink-0 text-xs text-gray-500"], // a short label, fits
    ["w-28 shrink-0 text-xs"], // the widest legitimate case found
    ["hidden lg:block w-80 flex-shrink-0"], // not rendered on a phone
    ["sm:w-56 sm:shrink-0 ml-auto text-xs"], // responsive, free to wrap below sm
    ["w-56 text-xs"], // wide but allowed to shrink
    ["h-56 shrink-0"], // a height, not a width
  ])("does not flag %s", (cls) => {
    expect(offendingWidth(cls)).toBeNull();
  });
});

describe("no dashboard element is both wide and unshrinkable on a phone", () => {
  /**
   * WHY THIS NO LONGER COUNTS CLASS STRINGS. It used to require 150 of them,
   * measured at 206 when written. The mobile redesigns moved page after page
   * off Tailwind utilities onto CSS modules and the count fell to 149, so the
   * floor failed while the rule it guards still held: 208 files, zero
   * offenders. The number was tracking how much Tailwind was left, not whether
   * the scan works, and it would have had to be lowered again after every
   * redesign until it reached zero and guarded nothing.
   *
   * What the guard is for is the walk going quiet -- a renamed directory, a
   * changed extension, a readdir that returns nothing -- and that is what it
   * now asserts: the files are found, their bytes are actually read, and both
   * arms of the rule have something to look at.
   */
  it("scanned enough to be meaningful", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(180);
    expect(scannedBytes).toBeGreaterThan(1_000_000);
    expect(CSS_FILES.length).toBeGreaterThanOrEqual(10);
    expect(scannedCssBytes).toBeGreaterThan(50_000);
    expect(CSS_RULES.length).toBeGreaterThanOrEqual(300);
    // The two files the rule was written for are still in the walk, so a root
    // that stops matching them cannot pass.
    expect(FILES).toContain(
      path.normalize(
        "src/app/dashboard/landlord/tenants/[id]/TenantProfile.tsx",
      ),
    );
    expect(FILES).toContain(
      path.normalize(
        "src/app/dashboard/landlord/buildings/[id]/BuildingDetail.tsx",
      ),
    );
  });

  it("has no offenders in the class strings", () => {
    const bad = STRINGS.flatMap(({ file, value }) => {
      const w = offendingWidth(value);
      return w === null ? [] : [`${file}: w-${w} with shrink-0 -> "${value}"`];
    });
    expect(bad).toEqual([]);
  });

  it("has no offenders in the stylesheets", () => {
    const bad = CSS_RULES.flatMap(({ file, selector, body }) => {
      const w = offendingCssWidth(body);
      return w === null ? [] : [`${file}: ${selector} -> ${w}px, unshrinkable`];
    });
    expect(bad).toEqual([]);
  });
});

describe("the CSS arm of the rule can fail", () => {
  // Same reason as the self-test above: without these, a broken regex would
  // report clean stylesheets forever.
  it.each([
    ["width: 200px; flex-shrink: 0;", 200],
    ["flex: none; min-width: 224px;", 224],
    ["flex: 0 0 auto; width: 160px;", 160],
  ])("flags %s", (body, expected) => {
    expect(offendingCssWidth(body)).toBe(expected);
  });

  it.each([
    ["width: 44px; flex-shrink: 0;"], // a touch target, fits
    ["width: 240px;"], // wide but allowed to shrink
    ["min-width: 0; flex: none;"], // the shrink-enabling idiom
    ["height: 200px; flex-shrink: 0;"], // a height, not a width
    ["width: 100%; flex: none;"], // not a fixed px width
  ])("does not flag %s", (body) => {
    expect(offendingCssWidth(body)).toBeNull();
  });

  it("ignores a wide box that only applies above a breakpoint", () => {
    const css =
      "@media (min-width: 600px) { .wide { width: 300px; flex: none; } }";
    expect(withoutDesktopBlocks(css).trim()).toBe("");
  });

  it("keeps a max-width block, which does apply on a phone", () => {
    const css =
      "@media (max-width: 600px) { .wide { width: 300px; flex: none; } }";
    expect(withoutDesktopBlocks(css)).toContain("width: 300px");
  });
});

describe("the two rows that overflowed now wrap", () => {
  it.each([
    ["src/app/dashboard/landlord/tenants/[id]/TenantProfile.tsx", "sm:w-56"],
    ["src/app/dashboard/landlord/buildings/[id]/BuildingDetail.tsx", "sm:w-60"],
  ])("%s", (file, responsiveWidth) => {
    const src = fs.readFileSync(file, "utf8");
    // the row wraps instead of overflowing
    expect(src).toContain("flex flex-wrap items-center gap-x-3 gap-y-2");
    // the bar takes its own line below sm, and rejoins the row from sm up
    expect(src).toContain(
      "order-last h-6 w-full bg-gray-100 rounded-md overflow-hidden relative sm:order-none sm:w-auto sm:flex-1",
    );
    // the amount column is only fixed-width from sm up
    expect(src).toContain(responsiveWidth);
    expect(src).not.toContain(`${responsiveWidth.replace("sm:", "")} shrink-0`);
  });
});
