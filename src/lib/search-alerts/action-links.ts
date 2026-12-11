import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { SITE_URL } from "@/lib/site/urls";

const day = 86_400;
const kinds = {
  c: "confirm-email",
  e: "unsubscribe-email",
  s: "unsubscribe-sms",
} as const;
type ActionCode = keyof typeof kinds;
export type SearchAlertAction = (typeof kinds)[ActionCode];
const codes: Record<SearchAlertAction, ActionCode> = {
  "confirm-email": "c",
  "unsubscribe-email": "e",
  "unsubscribe-sms": "s",
};
const tokenPattern =
  /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([ces])\.(\d{1,12})\.([A-Za-z0-9_-]{22})$/;

function signingKey() {
  const key =
    process.env.SEARCH_ALERT_LINK_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim();
  return key && key.length >= 16 ? key : null;
}

export function searchAlertLinksConfigured() {
  return Boolean(signingKey());
}

function mac(key: string, payload: string, email: string | null) {
  return createHmac("sha256", key)
    .update(`search-alert/action/v1\n${payload}\n${email ?? ""}`)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

export function searchAlertActionUrl(
  id: string,
  action: SearchAlertAction,
  email?: string,
  now = Date.now(),
) {
  const key = signingKey();
  if (!key || (action === "confirm-email" && !email)) return null;
  const expiry =
    action === "confirm-email" ? (Math.floor(now / (day * 1000)) + 2) * day : 0;
  const portion = `${id.toLowerCase()}.${codes[action]}.${expiry}`;
  const token = `${portion}.${mac(key, portion, action === "confirm-email" ? email!.toLowerCase() : null)}`;
  if (!tokenPattern.test(token)) return null;
  return `${SITE_URL}/search-alerts/manage?${new URLSearchParams({ key: token })}`;
}

export function parseSearchAlertAction(token: unknown, now = Date.now()) {
  if (typeof token !== "string" || token.length > 85) return null;
  const match = tokenPattern.exec(token);
  if (!match) return null;
  const [, id, code, rawExpiry, signature] = match;
  const action = kinds[code as ActionCode];
  const expiry = Number(rawExpiry);
  if (
    action === "confirm-email" ? expiry <= Math.floor(now / 1000) : expiry !== 0
  )
    return null;
  return {
    id,
    action,
    expiry,
    signature,
    portion: `${id}.${code}.${rawExpiry}`,
  };
}

export function verifySearchAlertAction(
  token: unknown,
  email?: string,
  now = Date.now(),
) {
  const action = parseSearchAlertAction(token, now);
  const key = signingKey();
  if (!action || !key || (action.action === "confirm-email" && !email))
    return null;
  const expected = mac(
    key,
    action.portion,
    action.action === "confirm-email" ? email!.toLowerCase() : null,
  );
  if (!timingSafeEqual(Buffer.from(action.signature), Buffer.from(expected)))
    return null;
  return { id: action.id, action: action.action };
}
