import "server-only";

import { createRateLimiter, getClientIp } from "@/lib/security/rate-limit";
import { SITE_URL } from "@/lib/site/urls";
import { journeyEnabledValue, journeyPreferenceHeader } from "./journey";
import { analyticsOptedOut } from "./signals";

const maxBytes = 128;
const clientLimit = createRateLimiter({
  name: "marketplace-signals",
  max: 90,
  windowMs: 60_000,
});
const machineLimit = createRateLimiter({
  name: "marketplace-signals-machine",
  max: 3000,
  windowMs: 60_000,
});

type MeasurementSource =
  | "baseline"
  | "journey"
  | "demand"
  | "experience"
  | "growth"
  | "provider_touch"
  | "rental_touch";
type MeasurementFailure = "throttled" | "write_failed";
const lastFailure = new Map<
  `${MeasurementSource}:${MeasurementFailure}`,
  number
>();

export function logMeasurementFailure(
  source: MeasurementSource,
  reason: MeasurementFailure,
) {
  const key = `${source}:${reason}` as const;
  const now = Date.now();
  const previous = lastFailure.get(key);
  if (previous !== undefined && now - previous < 60_000) return;
  lastFailure.set(key, now);
  console.warn("[Marketplace measurement]", { source, reason });
}

export function skipMeasurement(headers: Headers) {
  return (
    headers.get("sec-gpc") === "1" ||
    headers.get("dnt") === "1" ||
    analyticsOptedOut(headers.get("cookie"))
  );
}

export function allowsJourneyMeasurement(headers: Headers) {
  return (
    headers.get(journeyPreferenceHeader) === journeyEnabledValue &&
    !skipMeasurement(headers)
  );
}

export function hasMeasurementQuota(headers: Headers) {
  // Temporary rate-limit state stays in this process. Request identifiers
  // and headers never reach the measurement database.
  return (
    clientLimit.check(getClientIp(headers)).allowed &&
    machineLimit.check("all").allowed
  );
}

export function sameMeasurementOrigin(request: Request) {
  const header = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!header || (fetchSite && fetchSite !== "same-origin")) return false;

  try {
    const browser = new URL(header);
    const server = new URL(request.url);
    if (
      browser.origin !== header ||
      !["http:", "https:"].includes(browser.protocol)
    )
      return false;
    if (header === server.origin || header === SITE_URL) return true;
    // Next may use the bound hostname as the URL origin behind Fly's proxy.
    return (
      browser.host === request.headers.get("host")?.toLowerCase() &&
      (fetchSite === "same-origin" || browser.protocol === server.protocol)
    );
  } catch {
    return false;
  }
}

export function isMeasurementJson(headers: Headers) {
  return (
    headers.get("content-type")?.split(";")[0].trim().toLowerCase() ===
    "application/json"
  );
}

export async function readMeasurementPayload(
  body: ReadableStream<Uint8Array> | null,
  limit = maxBytes,
) {
  if (!body) return null;
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
