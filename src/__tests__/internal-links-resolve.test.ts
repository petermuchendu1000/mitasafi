/**
 * Every internal link must point at a route that exists.
 *
 * /terms, /privacy and /guides/tenants were linked from the footer of every
 * page on the site and none of them existed. Nothing caught it: the build was
 * clean, tsc was clean, 589 tests passed, and a dead <Link> is not a type
 * error. It surfaced only because a browser prefetched them and logged 404s.
 *
 * Twenty-nine internal links were broken, not three.
 *
 * THE SHAPE THIS IS BUILT AROUND
 *   My own first sweep found ten, because it matched only the JSX attribute
 *   form `href="/x"`. The footer and the nav build their links from data
 *   arrays using the object-property form `href: "/x"`, and that is where
 *   most of the broken ones lived. This scans BOTH, because missing one form
 *   is the mistake that made the audit wrong the first time.
 *
 * All formerly missing destinations have either been built or removed from
 * navigation. Every linked path now needs a real route.
 */

import fs from "fs";
import path from "path";

const root = process.cwd();
const APP = "src/app";

/** Every route the app serves: pages and route handlers alike. */
function existingRoutes(dir = APP, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(root, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) existingRoutes(rel, acc);
    else if (e.name === "page.tsx" || e.name === "route.ts") {
      const url =
        rel
          .replace(new RegExp(`^${APP}`), "")
          .replace(/\/(page\.tsx|route\.ts)$/, "")
          // (marketing) and similar route groups are not path segments
          .replace(/\/\([^)]*\)/g, "") || "/";
      acc.push(url || "/");
    }
  }
  return acc;
}

function routeMatcher(routes: string[]): (href: string) => boolean {
  const pats = routes.map(
    (r) =>
      new RegExp(
        "^" +
          r
            .split("/")
            .map((seg) =>
              /^\[\.\.\..+\]$/.test(seg)
                ? ".*"
                : /^\[.+\]$/.test(seg)
                  ? "[^/]+"
                  : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            )
            .join("/") +
          "$",
      ),
  );
  return (href) => pats.some((p) => p.test(href));
}

/** Both link forms, because only scanning one is how this was missed before. */
function literalInternalHrefs(source: string): string[] {
  const hrefs: string[] = [];
  for (const pattern of [/href="(\/[^"]*)"/g, /href:\s*"(\/[^"]*)"/g]) {
    for (const [, target] of source.matchAll(pattern)) {
      const href = target.split(/[#?]/)[0];
      if (href && !href.includes("${")) hrefs.push(href);
    }
  }
  return hrefs;
}

function internalLinks(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === "__tests__") continue;
        walk(rel);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        const src = fs.readFileSync(path.join(root, rel), "utf8");
        for (const href of literalInternalHrefs(src)) {
          found.set(href, [...(found.get(href) ?? []), rel]);
        }
      }
    }
  };
  walk("src");
  return found;
}

describe("internal links resolve to real routes", () => {
  const routes = existingRoutes();
  const matches = routeMatcher(routes);
  const links = internalLinks();

  it("finds routes and links to compare", () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(links.size).toBeGreaterThan(40);
  });

  it("scans both literal href forms and removes query and hash fragments", () => {
    const source = [
      '{ label: "Tenant guide", href: "/guides/tenants?from=footer" }',
      '<Link href="/privacy#measurement">Analytics preference</Link>',
    ].join("\n");

    expect(literalInternalHrefs(source)).toEqual([
      "/privacy",
      "/guides/tenants",
    ]);
  });

  it("finds existing destinations linked from the footer", () => {
    const footer = "src/components/landing/Footer.tsx";
    for (const href of ["/guides/tenants", "/help/listing-tips", "/privacy"]) {
      expect(links.get(href)).toContain(footer);
      expect(matches(href)).toBe(true);
    }
  });

  it("the three pages this test was written for now exist", () => {
    for (const r of ["/terms", "/privacy", "/guides/tenants"]) {
      expect({ route: r, exists: matches(r) }).toEqual({
        route: r,
        exists: true,
      });
    }
  });

  it("has real destinations for account access, support, and safety", () => {
    for (const route of [
      "/auth/reset-password",
      "/help",
      "/help/listing-tips",
      "/help/sign-in",
      "/safety",
      "/tenant-rights",
    ]) {
      expect({ route, exists: matches(route) }).toEqual({
        route,
        exists: true,
      });
    }
  });

  it("resolves every internal route linked in source", () => {
    const unresolved = [...links]
      .filter(([href]) => !matches(href))
      .map(([href, files]) => href + " <- " + [...new Set(files)].join(", "));
    expect(unresolved).toEqual([]);
  });
});
