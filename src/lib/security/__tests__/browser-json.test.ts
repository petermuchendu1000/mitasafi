/** @jest-environment node */
import { trustedBrowserRequest } from "../browser-json";

function request(
  origin?: string,
  fetchSite?: string,
  url = "https://rentals.example.invalid/api/search-alerts",
) {
  return new Request(url, {
    method: "POST",
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(fetchSite ? { "Sec-Fetch-Site": fetchSite } : {}),
    },
  });
}

const canonicalRedirect = { allowSameSiteCanonicalHost: true };

describe("trustedBrowserRequest", () => {
  it("preserves the existing same-origin and non-browser behavior by default", () => {
    expect(
      trustedBrowserRequest(
        request("https://rentals.example.invalid", "same-origin"),
      ),
    ).toBe(true);
    expect(trustedBrowserRequest(request())).toBe(true);
  });

  it("keeps same-site requests rejected for endpoints that do not opt in", () => {
    expect(
      trustedBrowserRequest(
        request("https://www.rentals.example.invalid", "same-site"),
      ),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request("https://rentals.example.invalid", "same-site"),
      ),
    ).toBe(false);
  });

  it("accepts only the www and apex pair when canonical redirects are enabled", () => {
    expect(
      trustedBrowserRequest(
        request("https://www.rentals.example.invalid", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(true);
    expect(
      trustedBrowserRequest(
        request("https://rentals.example.invalid", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(true);
    expect(
      trustedBrowserRequest(
        request(
          "https://rentals.example.invalid",
          "same-site",
          "https://www.rentals.example.invalid/api/search-alerts",
        ),
        canonicalRedirect,
      ),
    ).toBe(true);
  });

  it("rejects foreign, lookalike and cross-site origins even when opted in", () => {
    expect(
      trustedBrowserRequest(
        request("https://foreign.example.invalid", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request("https://app.rentals.example.invalid", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request(
          "https://www.rentals.example.invalid.evil.example",
          "same-site",
        ),
        canonicalRedirect,
      ),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request("https://rentals.example.invalid", "cross-site"),
        canonicalRedirect,
      ),
    ).toBe(false);
  });

  it("does not trust an unverifiable assertion, an origin path or another scheme", () => {
    expect(
      trustedBrowserRequest(request(undefined, "same-site"), canonicalRedirect),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request("https://rentals.example.invalid/path", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(false);
    expect(
      trustedBrowserRequest(
        request("http://rentals.example.invalid", "same-site"),
        canonicalRedirect,
      ),
    ).toBe(false);
  });
});
