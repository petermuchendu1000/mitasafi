/** @jest-environment node */

import { measurementDevice } from "./device-class";

test.each([
  [
    "iPhone Safari",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1",
    "phone",
  ],
  [
    "iPad mobile Safari",
    "Mozilla/5.0 (iPad; CPU OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1",
    "tablet",
  ],
  [
    "Android Firefox phone",
    "Mozilla/5.0 (Android 14; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0",
    "phone",
  ],
  [
    "Android Firefox tablet",
    "Mozilla/5.0 (Android 14; Tablet; rv:145.0) Gecko/145.0 Firefox/145.0",
    "tablet",
  ],
  [
    "Android Chrome tablet",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36",
    "tablet",
  ],
  [
    "older Windows handset",
    "Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950 XL) AppleWebKit/537.36 Mobile Safari/537.36",
    "phone",
  ],
  [
    "Windows desktop",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
    "desktop",
  ],
  [
    "Mac Safari",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.4 Safari/605.1.15",
    "desktop",
  ],
  [
    "Chromebook",
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36",
    "desktop",
  ],
  [
    "Fire TV",
    "Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Silk/120.1.7 Safari/537.36",
    "unknown",
  ],
  [
    "Smart TV",
    "Mozilla/5.0 (Linux; Android TV 13) AppleWebKit/537.36 Mobile Safari/537.36",
    "unknown",
  ],
  [
    "console",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36",
    "unknown",
  ],
  [
    "mobile crawler",
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "unknown",
  ],
  [
    "headless browser",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/145.0.0.0 Safari/537.36",
    "unknown",
  ],
  ["ambiguous agent", "Mozilla/5.0 (Unknown browser)", "unknown"],
  [
    "oversized agent",
    `Mozilla/5.0 (Windows NT 10.0) ${"x".repeat(1025)}`,
    "unknown",
  ],
])("maps %s to its coarse device class", (_, agent, expected) => {
  expect(measurementDevice(new Headers({ "user-agent": agent }))).toBe(
    expected,
  );
});

test.each([
  [{ "sec-ch-ua-platform": '"Android"', "sec-ch-ua-mobile": "?1" }, "phone"],
  [{ "sec-ch-ua-platform": '"Android"', "sec-ch-ua-mobile": "?0" }, "tablet"],
  [
    { "sec-ch-ua-platform": '"Chrome OS"', "sec-ch-ua-mobile": "?0" },
    "desktop",
  ],
  [{ "sec-ch-ua-platform": '"Windows"', "sec-ch-ua-mobile": "?1" }, "phone"],
  [{ "sec-ch-ua-mobile": "?0" }, "unknown"],
  [{ "sec-ch-ua-platform": '"Android"' }, "unknown"],
  [{ "sec-ch-ua-mobile": "unknown" }, "unknown"],
  [{}, "unknown"],
] satisfies [Record<string, string>, string][])(
  "uses only recognized low-entropy hints %j",
  (hints, expected) => {
    expect(measurementDevice(new Headers(hints))).toBe(expected);
  },
);

test("does not override a known unsupported family with mobile hints", () => {
  const headers = new Headers({
    "user-agent": "Mozilla/5.0 (Linux; Android TV 13) Mobile Safari/537.36",
    "sec-ch-ua-platform": '"Android"',
    "sec-ch-ua-mobile": "?1",
  });
  expect(measurementDevice(headers)).toBe("unknown");
});
