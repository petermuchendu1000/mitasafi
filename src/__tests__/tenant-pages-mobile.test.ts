/**
 * The tenant and customer pages, and the listing a visitor lands on.
 *
 * Same scanning rule as the other two mobile suites: a className carrying
 * a focus ring is a control, and a control sized by padding below py-3
 * has to say min-h-[44px] out loud. See the note in
 * src/app/dashboard/landlord/__tests__/list-pages-mobile.test.ts for why
 * the rule is anchored on the ring and why py-3 is the cut-off.
 *
 * WHAT IS LEFT SMALL ON PURPOSE
 *   "Need help? Contact support@mitasafi.com" on the settings page. WCAG
 *   2.5.8 exempts a target inside a block of text, and it is the only
 *   small target left on any of these pages.
 */

import fs from "fs";
import path from "path";

const FILES = {
  shell: "src/components/dashboard/services/CustomerDashboardShell.tsx",
  profile: "src/app/dashboard/profile/ProfileEditForm.tsx",
  settings: "src/app/dashboard/settings/CustomerSettingsClient.tsx",
  notifications: "src/app/dashboard/notifications/NotificationsPageClient.tsx",
  bookings: "src/app/dashboard/bookings/page.tsx",
  reviews: "src/app/dashboard/reviews/CustomerReviewsList.tsx",
  savedProviders: "src/app/dashboard/saved-providers/SavedProvidersList.tsx",
  searches: "src/app/dashboard/searches/page.tsx",
  saved: "src/app/saved/page.tsx",
  gallery: "src/components/listings/ListingGallery.tsx",
  listingDetail: "src/app/listings/[slug]/ListingDetailClient.tsx",
  listingDetails: "src/components/listings/ListingDetails.tsx",
  priceCard: "src/components/listings/ListingPriceCard.tsx",
} as const;

type Name = keyof typeof FILES;

function strip(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const CODE = Object.fromEntries(
  Object.entries(FILES).map(([name, rel]) => [
    name,
    strip(fs.readFileSync(path.join(process.cwd(), rel), "utf8")),
  ]),
) as Record<Name, string>;

/** Padding that cannot reach 44px. py-3 is 44 around text-sm, 48 around text-base. */
const TOO_SHORT = /\bpy-(0|0\.5|1|1\.5|2|2\.5)\b/;

describe("tenant pages and the listing detail", () => {
  it("is reading all of them", () => {
    for (const name of Object.keys(FILES) as Name[]) {
      expect(CODE[name].length).toBeGreaterThan(500);
    }
  });

  it.each(Object.keys(FILES) as Name[])(
    "%s sizes every focusable control it styles",
    (name) => {
      const small = [
        ...CODE[name].matchAll(/"([^"]*focus(?:-visible)?:ring[^"]*)"/g),
      ]
        .map((m) => m[1])
        .filter((cls) => !cls.includes("sr-only"))
        .filter((cls) => TOO_SHORT.test(cls) && !/min-h-\[44px\]/.test(cls));
      expect(small).toEqual([]);
    },
  );

  // The gallery, price card and mobile action bar use CSS modules.
  //
  // Follow the styles that size the controls and prevent long prices from overflowing.
  const CSS = {
    gallery: fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/listings/listing-gallery.module.css",
      ),
      "utf8",
    ),
    price: fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/listings/listing-price.module.css",
      ),
      "utf8",
    ),
    detail: fs.readFileSync(
      path.join(
        process.cwd(),
        "src/app/listings/[slug]/listing-detail.module.css",
      ),
      "utf8",
    ),
  };

  /**
   * Every rule in a stylesheet, as a selector list and a body.
   *
   * This used to read one line at a time, which assumed a rule's selectors and
   * its declarations shared that line. Prettier gives each selector its own
   * line once a rule names more than one, so when the gallery's 44px rule grew
   * from three selectors to five it became six lines, and the line reader
   * found a body with no selectors attached. Two tests went red on a reformat
   * that changed no style at all, which is the opposite of what they are for.
   * Reading blocks keeps the subject the contract rather than the line breaks.
   *
   * The pattern cannot cross a brace, so a rule nested in a media query is
   * found on its own and the @media wrapper is skipped, which is what the
   * callers want.
   */
  function rules(css: string) {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, list, body]) => ({
      selectors: list
        .split(",")
        .map((one) => one.trim())
        .filter(Boolean),
      body,
    }));
  }

  /** The min-height / min-width the rules naming `selector` declare, in px. */
  function minBox(css: string, selector: string) {
    const matching = rules(css).filter((rule) =>
      rule.selectors.includes(selector),
    );
    const read = (prop: string) => {
      for (const rule of matching) {
        const found = rule.body.match(new RegExp(`${prop}:\\s*(\\d+)px`));
        if (found) return Number(found[1]);
      }
      return null;
    };
    return { h: read("min-height"), w: read("min-width") };
  }

  describe("the photo carousel", () => {
    it("gives every control a 44px box", () => {
      for (const control of [
        ".photoControl",
        ".viewPhotos",
        ".viewerControl",
      ]) {
        expect(minBox(CSS.gallery, control).h).toBe(44);
      }
      // The round ones need the width too, or min-height alone gives a pill.
      expect(minBox(CSS.gallery, ".photoControl").w).toBe(44);
      expect(minBox(CSS.gallery, ".viewerControl").w).toBe(44);
    });

    it("covers the filmstrip and the category chips, not just the arrows", () => {
      // One rule must name all of them, so a mutant that drops a single
      // selector from it is caught rather than silently covered by a second
      // rule somewhere else in the file.
      const declaring = rules(CSS.gallery).filter((rule) =>
        /min-height:\s*44px/.test(rule.body),
      );
      expect(declaring).toHaveLength(1);
      expect(declaring[0].selectors.sort()).toEqual(
        [
          ".categories button",
          ".filmstrip button",
          ".photoControl",
          ".viewPhotos",
          ".viewerControl",
        ].sort(),
      );
    });

    it("says which photo is the current one", () => {
      expect(CODE.gallery).toMatch(/aria-current=\{viewerIndex === index/);
    });

    it("sizes both arrows and the button that opens the viewer", () => {
      expect(
        CODE.gallery.match(/className=\{styles\.photoControl\}/g),
      ).toHaveLength(2);
      expect(CODE.gallery).toContain("className={styles.viewPhotos}");
    });
  });

  describe("the price card", () => {
    it("gives every action a 44px box", () => {
      expect(minBox(CSS.price, ".actions button").h).toBe(44);
    });

    it("lets a long price shrink instead of widening the card", () => {
      // The old bar came to 412px in a 360px viewport because the price
      // could not shrink. Whatever replaces it must not repeat that.
      expect(CSS.price).toMatch(/\.card\s*\{[^}]*min-width:\s*0/);
      expect(CSS.price).toMatch(/\.amount\s*\{[^}]*overflow-wrap:\s*anywhere/);
    });
  });

  describe("the mobile action bar", () => {
    it("lets the price shrink and keeps the actions touch-sized", () => {
      expect(CODE.listingDetail).toContain("className={styles.mobileBar}");
      expect(CODE.listingDetail).toContain("className={styles.mobileActions}");
      const detailRules = rules(CSS.detail);
      const stylesFor = (selector: string) =>
        detailRules
          .filter((rule) => rule.selectors.includes(selector))
          .map((rule) => rule.body)
          .join("\n");

      expect(stylesFor(".mobileBar")).toMatch(
        /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*auto\)/,
      );
      expect(stylesFor(".mobilePrice")).toMatch(/min-width:\s*0\s*;/);
      expect(stylesFor(".mobilePrice strong")).toMatch(
        /overflow-wrap:\s*anywhere/,
      );
      expect(stylesFor(".mobileActions")).toMatch(/min-width:\s*0\s*;/);
      expect(
        minBox(CSS.detail, ".mobileBar button").h ?? 0,
      ).toBeGreaterThanOrEqual(44);
    });
  });

  it("gives every customer navigation row a 44px target in both sidebars", () => {
    const navigation = CODE.shell.match(
      /<nav\b[^>]*aria-label="Account navigation"[^>]*>([\s\S]*?)<\/nav>/,
    )?.[1] ?? "";
    expect(CODE.shell.match(/<AccountNavigation\b/g)).toHaveLength(2);
    expect(navigation).toContain("navItems.map(");
    const links = [...navigation.matchAll(/<Link\b([^>]*)>/g)];
    expect(links).toHaveLength(1);
    expect(links[0][1]).toMatch(/href=\{item\.href\}/);
    expect(links[0][1]).toMatch(/(?:^|["\s])min-h-(?:11|\[44px\])(?:["\s]|$)/);
  });

  it("keeps the notification switch a switch", () => {
    // The 44px box went on the button and the 24px pill stayed a pill.
    // Putting the height on the button would have made it a lozenge.
    expect(CODE.settings).toMatch(
      /grid min-h-\[44px\] min-w-\[44px\] place-items-center/,
    );
    expect(CODE.settings).toMatch(/h-6 w-11 items-center rounded-full/);
    expect(CODE.settings).toMatch(/role="switch"/);
  });

  describe("tab rows with no focus ring", () => {
    /**
     * Neither of these declares a ring, so the rule at the top of this
     * file cannot see them, and a mutant that put py-2 back on the
     * notification filters passed. Named explicitly instead.
     */
    it("sizes the notification filters", () => {
      expect(CODE.notifications).toMatch(
        /px-4 min-h-\[44px\] text-sm font-medium rounded-md/,
      );
      expect(CODE.notifications).not.toMatch(
        /px-4 py-2 text-sm font-medium rounded-md/,
      );
    });

    /**
     * The bookings tabs moved from Tailwind utilities to bookings.module.css
     * in "Redesign My bookings for mobile". The requirement did not move: the
     * tab row is still a row of controls and each one still needs a 44px box.
     *
     * Asserted against the stylesheet that now sizes them, and by reading the
     * declared lengths rather than matching a class string. That is stronger
     * than the utility pin it replaces: it fails if the box shrinks below 44
     * in either axis, if the anchor stops being a flex box, or if the tab row
     * stops using the rule at all.
     */
    it("sizes the bookings tabs", () => {
      const css = fs.readFileSync(
        path.join(
          process.cwd(),
          "src/app/dashboard/bookings/bookings.module.css",
        ),
        "utf8",
      );
      // The markup is <nav className={styles.filters}><Link/>…</nav>, so the
      // rule that sizes one tab is `.filters a`.
      const rule = /\.filters\s+a\s*\{([^}]*)\}/.exec(css);
      expect(rule).not.toBeNull();
      const body = rule![1];
      const px = (prop: string): number => {
        const found = new RegExp(`${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`).exec(
          body,
        );
        return found ? Number(found[1]) : 0;
      };
      expect(px("min-height")).toBeGreaterThanOrEqual(44);
      expect(px("min-width")).toBeGreaterThanOrEqual(44);
      expect(body).toMatch(/display\s*:\s*inline-flex/);
      // Vacuous unless the tab row actually carries the class.
      expect(CODE.bookings).toMatch(/className=\{styles\.filters\}/);
    });
  });
});
