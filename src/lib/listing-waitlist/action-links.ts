import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { siteUrl } from "@/lib/site/urls";

export type ListingWaitlistAction = "confirm" | "stop";
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const tokenPattern = new RegExp(
  "^(" +
    uuid +
    ")\\.(" +
    uuid +
    ")\\.([cs])\\.(\\d{1,12})\\.([A-Za-z0-9_-]{22})$",
);
const confirmationSeconds = 48 * 60 * 60;

function signingKey() {
  const key =
    process.env.LISTING_WAITLIST_LINK_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim();
  return key && key.length >= 16 ? key : null;
}

export function listingWaitlistLinksConfigured() {
  return Boolean(signingKey());
}

function signature(key: string, payload: string) {
  return createHmac("sha256", key)
    .update("listing-waitlist/action/v1\n" + payload)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

export function listingWaitlistActionUrl(
  entryId: string,
  cycleId: string,
  action: ListingWaitlistAction,
  createdAt?: string,
) {
  const key = signingKey();
  if (!key) return null;
  const created = createdAt ? Date.parse(createdAt) : NaN;
  if (action === "confirm" && !Number.isFinite(created)) return null;
  const expiry =
    action === "confirm" ? Math.floor(created / 1000) + confirmationSeconds : 0;
  const code = action === "confirm" ? "c" : "s";
  const payload = [
    entryId.toLowerCase(),
    cycleId.toLowerCase(),
    code,
    expiry,
  ].join(".");
  const token = payload + "." + signature(key, payload);
  if (!tokenPattern.test(token)) return null;
  return siteUrl(
    "/listing-waitlist/manage?" + new URLSearchParams({ key: token }),
  );
}

export function verifyListingWaitlistAction(token: unknown, now = Date.now()) {
  const key = signingKey();
  if (!key || typeof token !== "string" || token.length > 115) return null;
  const match = tokenPattern.exec(token);
  if (!match) return null;
  const [, entryId, cycleId, code, rawExpiry, received] = match;
  const expiry = Number(rawExpiry);
  if (code === "c" ? expiry <= Math.floor(now / 1000) : expiry !== 0)
    return null;
  const expected = signature(
    key,
    [entryId, cycleId, code, rawExpiry].join("."),
  );
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(received)))
    return null;
  const action: ListingWaitlistAction = code === "c" ? "confirm" : "stop";
  return { entryId, cycleId, action };
}
