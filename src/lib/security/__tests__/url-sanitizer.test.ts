/**
 * The open-redirect control had no test of any kind, in any of its three
 * implementations, until this file.
 *
 * It existed three times: canonically here, and privately again as
 * `sanitizeClientRedirectUrl` in (auth)/login/page.tsx and (auth)/signup/page.tsx,
 * byte-identical to each other. The two copies were the ones actually guarding
 * the two highest-traffic entry points, and they were already weaker than the
 * canonical: no double-encoding block, no blocked-path list, no query
 * filtering, and an allowlist two entries shorter.
 *
 * These cases are written against the CANONICAL function, which is now the only
 * implementation. Each case names what it defends.
 */
import { execSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import {
  buildSafeRedirectUrl,
  sanitizeRedirectUrl,
  isValidRedirectUrl,
} from "@/lib/security/url-sanitizer";
import { propertyTeamClaimPath } from "@/lib/security/route-access";

const FALLBACK = "/dashboard";

it("keeps the exact owned repair destination across authentication", () => {
  const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";
  const repair = "d410c717-ef4b-44f4-8f8d-4dfd27dbeecb";
  const target = `/dashboard/rent?lease=${lease}&tab=repairs&repair=${repair}#repair-${repair}`;
  expect(
    sanitizeRedirectUrl(
      `/dashboard/rent?tab=repairs&lease=${lease.toUpperCase()}&repair=${repair.toUpperCase()}&extra=value#ignored`,
    ),
  ).toBe(target);
  expect(sanitizeRedirectUrl(target)).toBe(target);
  expect(
    sanitizeRedirectUrl(
      `/dashboard/rent?tab=repairs&lease=invalid&repair=${repair}&repair=${lease}`,
    ),
  ).toBe("/dashboard/rent?lease=&tab=repairs");
});

it("keeps a valid My Home selection with or without a billing period", () => {
  const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";
  const target = "/dashboard/rent?lease=" + lease;
  expect(sanitizeRedirectUrl(target + "&unrelated=drop#unknown")).toBe(target);
  expect(sanitizeRedirectUrl(target + "&period=2026-12")).toBe(
    target + "&period=2026-12#rent-payment-heading",
  );
  expect(sanitizeRedirectUrl(target + "&period=2026-13")).toBe(target);
});

it("keeps invalid and duplicated lease selections unavailable through repeated sanitization", () => {
  const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";
  const destination = sanitizeRedirectUrl(
    "/dashboard/rent?lease=" + lease + "&lease=%3Cinvalid%3E&period=2026-12",
  );
  expect(destination).toBe("/dashboard/rent?lease=");
  expect(sanitizeRedirectUrl(destination)).toBe(destination);
});

it("restores a selected repair history page after sign-in", () => {
  const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";
  const target = "/dashboard/rent?lease=" + lease + "&tab=repairs&repairPage=3";
  expect(sanitizeRedirectUrl(target)).toBe(target + "#repair-history-heading");
});

describe("sanitizeRedirectUrl rejects", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["an empty string", ""],
  ])("%s", (_label, input) => {
    expect(sanitizeRedirectUrl(input as string | null)).toBe(FALLBACK);
  });

  it.each([
    // off-site redirects: the whole point of the control
    ["a protocol-relative host", "//evil.example"],
    ["an absolute http url", "https://evil.example/path"],
    ["a javascript: payload", "javascript:alert(1)"],
    ["a data: payload", "data:text/html,<script>alert(1)</script>"],
    // traversal
    ["path traversal", "/dashboard/../../etc/passwd"],
    ["encoded traversal", "/dashboard%2F..%2Fetc"],
    // encoding games
    ["a double-encoded slash", "%252Fevil.example"],
    ["a lone percent, which throws on decode", "%"],
    // This one is the only case that actually reaches the double-encode block.
    // The two above are caught earlier -- "%252F..." decodes to "%2F..." and
    // fails startsWith("/"), and a bare "%" throws in decodeURIComponent. A
    // mutant that deleted the % check survived the suite until this was added,
    // because nothing exercised it: it needs a payload that decodes to a
    // string which starts with / AND still contains a %.
    [
      "a percent surviving one decode, on an allowed prefix",
      "/dashboard%252Fx",
    ],
    // paths that exist but must never be a redirect target
    ["an api path", "/api/payments/mpesa/health"],
    ["the auth callback", "/auth/callback"],
    ["the signout route", "/auth/signout"],
    // not on the allowlist
    ["an unknown first-party path", "/admin-tools"],
    ["a bare slash", "/"],
  ])("%s", (_label, input) => {
    expect(sanitizeRedirectUrl(input)).toBe(FALLBACK);
  });

  it("honours a caller-supplied fallback", () => {
    expect(sanitizeRedirectUrl("//evil.example", "/properties")).toBe(
      "/properties",
    );
  });
});

describe("sanitizeRedirectUrl allows", () => {
  it.each([
    ["the dashboard", "/dashboard", "/dashboard"],
    [
      "a protected verification review continuation",
      "/admin/verifications/example",
      "/admin/verifications/example",
    ],
    ["a nested dashboard path", "/dashboard/landlord", "/dashboard/landlord"],
    ["properties", "/properties", "/properties"],
    ["listings", "/listings/some-slug", "/listings/some-slug"],
    ["services", "/services", "/services"],
    ["saved", "/saved", "/saved"],
    // these two are on the canonical allowlist and were NOT on the copies'
    ["service providers", "/service-providers", "/service-providers"],
    ["onboarding", "/onboarding/provider-type", "/onboarding/provider-type"],
    // added 2026-11-30. bookings/[id]/confirmation/page.tsx has sent signed-out
    // visitors to /login?redirectTo=/bookings/{id}/confirmation since the initial
    // commit, and the path was refused, so they landed on /dashboard instead of on
    // the booking they followed a link to.
    [
      "a booking confirmation, the deep link that was broken",
      "/bookings/abc-123/confirmation",
      "/bookings/abc-123/confirmation",
    ],
  ])("%s", (_label, input, expected) => {
    expect(sanitizeRedirectUrl(input)).toBe(expected);
  });

  it("permits exactly these prefixes and no others", () => {
    // Widening the allowlist is a security change. Pinning the whole set means a
    // future addition has to be deliberate and reviewed, not a one-line slip.
    const allowed = [
      "/dashboard",
      "/admin",
      "/properties",
      "/listings",
      "/services",
      "/service-providers",
      "/saved",
      "/onboarding",
      "/bookings",
    ];
    for (const prefix of allowed) {
      expect(sanitizeRedirectUrl(prefix)).toBe(prefix);
    }
    // a representative sample of first-party paths that must still be refused
    for (const refused of [
      "/admin-tools",
      "/auth/callback",
      "/api/health",
      "/login",
    ]) {
      expect(sanitizeRedirectUrl(refused)).toBe(FALLBACK);
    }
  });
});

describe("sanitizeRedirectUrl filters query parameters", () => {
  it("keeps only the exact property team claim pathname", () => {
    expect(
      sanitizeRedirectUrl(
        `${propertyTeamClaimPath}?code=private-code#fragment`,
      ),
    ).toBe(propertyTeamClaimPath);
    expect(sanitizeRedirectUrl(`${propertyTeamClaimPath}#fragment`)).toBe(
      propertyTeamClaimPath,
    );
    expect(
      buildSafeRedirectUrl(propertyTeamClaimPath, { code: "private-code" }),
    ).toBe(propertyTeamClaimPath);
    expect(
      sanitizeRedirectUrl("/dashboard/team/%63laim?code=private-code"),
    ).toBe(FALLBACK);
    expect(
      sanitizeRedirectUrl(`${propertyTeamClaimPath}-tools?view=list`),
    ).toBe(`${propertyTeamClaimPath}-tools?view=list`);
  });

  it("keeps ordinary ones", () => {
    expect(sanitizeRedirectUrl("/properties?location=juja&maxPrice=5000")).toBe(
      "/properties?location=juja&maxPrice=5000",
    );
  });

  it("drops a parameter whose value carries angle brackets, keeping the rest", () => {
    // I first expected the %-block to fire and the whole URL to fall back. It
    // does not: decodeURIComponent consumes the %, so `decoded.includes('%')`
    // is false and the param filter is what removes the payload. Asserting the
    // behaviour the code actually has, which is the safer of the two: the
    // dangerous parameter is dropped and the harmless one survives.
    expect(
      sanitizeRedirectUrl("/properties?q=%3Cscript%3E&location=juja"),
    ).toBe("/properties?location=juja");
  });

  it("drops a parameter whose name is not a plain identifier", () => {
    expect(sanitizeRedirectUrl("/properties?a-b=1&ok=2")).toBe(
      "/properties?ok=2",
    );
  });
});

describe("a documented quirk, pinned so a change to it is deliberate", () => {
  it("rejects any path CONTAINING /api/, not only one starting with it", () => {
    // BLOCKED_PATHS uses includes(), not startsWith(). A legitimate page under
    // a path segment called "api" would therefore be refused. Recording the
    // behaviour rather than silently changing it.
    expect(sanitizeRedirectUrl("/properties/api/listing")).toBe(FALLBACK);
  });
});

describe("there is only one implementation of this control", () => {
  const files = execSync(
    'git ls-files --cached --others --exclude-standard -z "src/*"',
  )
    .toString()
    .split("\0")
    .filter(
      (f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__") && existsSync(f),
    );

  it("scanned enough to be meaningful", () => {
    // Measured when written: 704 ts/tsx under src, ~590 excluding tests.
    expect(files.length).toBeGreaterThanOrEqual(400);
  });

  it("only the shared module declares a redirect sanitizer", () => {
    const offenders = files.filter((f) =>
      /function\s+sanitize\w*RedirectUrl|const\s+sanitize\w*RedirectUrl\s*=/.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(offenders).toEqual(["src/lib/security/url-sanitizer.ts"]);
  });

  it("login and signup import it rather than defining it", () => {
    for (const f of [
      "src/app/(auth)/login/page.tsx",
      "src/app/(auth)/signup/page.tsx",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain(
        'import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer"',
      );
      // no DECLARATION of the old private copy. Checking for the bare name
      // would trip on the comment that explains why it is gone.
      expect(src).not.toMatch(/function\s+sanitizeClientRedirectUrl/);
    }
  });
});

describe("isValidRedirectUrl agrees with the sanitizer", () => {
  it.each([
    ["/dashboard", true],
    ["/service-providers", true],
    ["//evil.example", false],
    ["/admin", true],
    ["/admin-tools", false],
    [null, false],
  ])("%s -> %s", (input, expected) => {
    expect(isValidRedirectUrl(input as string | null)).toBe(expected);
  });
});

it("preserves encoded provider search filters through repeated sign-in redirects", () => {
  const original =
    "/admin/providers?q=Juja+%26+Kiambu%3A+100%25&status=suspended&page=2";
  expect(sanitizeRedirectUrl(original)).toBe(original);
  expect(sanitizeRedirectUrl(sanitizeRedirectUrl(original))).toBe(original);
});

it("keeps provider directory continuation within its supported search fields", () => {
  expect(
    sanitizeRedirectUrl(
      "/admin/providers?q=Garden+care&status=deleted&page=9999999&extra=1#ignored",
    ),
  ).toBe("/admin/providers?q=Garden+care");
  expect(
    sanitizeRedirectUrl("/admin/providers?q=%3Coffer%3E&status=active"),
  ).toBe("/admin/providers?status=active");
});

it("preserves catalog search and entry selection through admin sign-in", () => {
  const editId = "10000000-0000-4000-8000-000000000001";
  const url = `/admin/services?kind=subcategory&q=Home+%26+garden&status=published&page=2&edit=${editId}`;
  expect(sanitizeRedirectUrl(url)).toBe(url);
  expect(
    sanitizeRedirectUrl("/admin/services?kind=category&edit=unknown&new=1"),
  ).toBe("/admin/services?kind=category&new=1");
});

it("keeps typed user filters and the exact account across admin sign-in", () => {
  const id = "24f9a706-94f9-4489-9302-e50537ed684c";
  expect(sanitizeRedirectUrl("/admin/users?q=Ada%40example.test&category=staff&status=active&page=2&next=%2Fother"))
    .toBe("/admin/users?q=Ada%40example.test&category=staff&status=active&page=2");
  expect(sanitizeRedirectUrl("/admin/users/" + id + "?category=renter&page=12#ignore"))
    .toBe("/admin/users/" + id + "?category=renter&page=12");
  expect(sanitizeRedirectUrl("/admin/users?q=first&q=second&category=bogus&status=erased&page=10001"))
    .toBe("/admin/users?status=erased");
  expect(sanitizeRedirectUrl("/admin/users?q=%3Cscript%3E&category=unassigned"))
    .toBe("/admin/users?category=unassigned");
});

it("preserves a specific provider account, ignoring unrelated list filters", () => {
  const id = "71072b33-835d-4d3e-a428-51bf0b824be2";
  expect(sanitizeRedirectUrl("/admin/providers?provider=" + id + "&q=irrelevant&page=2"))
    .toBe("/admin/providers?provider=" + id);
  expect(sanitizeRedirectUrl("/admin/providers?provider=invalid&status=active"))
    .toBe("/admin/providers?status=active");
});
