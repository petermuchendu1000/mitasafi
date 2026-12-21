const PHONE_INPUT = /^\+?[0-9][0-9 ()-]{7,30}$/;
const COMPACT_PHONE = /^\+?[0-9]+$/;
const KENYAN_LOCAL = /^0[17][0-9]{8}$/;
const KENYAN_BARE = /^[17][0-9]{8}$/;
const KENYAN_COUNTRY_CODE = /^254[17][0-9]{8}$/;
const CANONICAL_DIGITS = /^[0-9]{8,15}$/;

function matchesEntire(value: string, pattern: RegExp): boolean {
  return pattern.exec(value)?.[0] === value;
}

/**
 * Mirror public.home_journey_canonical_phone(text).
 *
 * Kenyan local, bare national and 254 forms share one E.164 key. Other
 * international numbers must start with + or 00 so a bare national number is
 * never guessed to include a country code. Only spaces, parentheses and
 * hyphens are accepted as formatting.
 */
export function canonicalizeHomeJourneyPhone(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;

  const phone = value.replace(/^ +/, "").replace(/ +$/, "");
  if (phone.length > 32 || !matchesEntire(phone, PHONE_INPUT)) return null;

  const compact = phone.replace(/[ ()-]/g, "");
  if (!matchesEntire(compact, COMPACT_PHONE)) return null;

  const hasPlus = compact.startsWith("+");
  const digits = hasPlus ? compact.slice(1) : compact;
  if (hasPlus && digits.startsWith("00")) return null;

  const isKenyanLocal = matchesEntire(digits, KENYAN_LOCAL);
  const isKenyanBare = matchesEntire(digits, KENYAN_BARE);
  const isKenyanCountryCode = matchesEntire(digits, KENYAN_COUNTRY_CODE);
  if (
    !digits.startsWith("00") &&
    !isKenyanLocal &&
    !isKenyanBare &&
    !isKenyanCountryCode &&
    !hasPlus
  ) {
    return null;
  }

  let canonicalDigits = digits;
  if (digits.startsWith("00")) {
    canonicalDigits = digits.slice(2);
  } else if (isKenyanLocal || isKenyanBare) {
    canonicalDigits = `254${digits.slice(-9)}`;
  }

  if (
    !matchesEntire(canonicalDigits, CANONICAL_DIGITS) ||
    canonicalDigits.startsWith("0")
  ) {
    return null;
  }
  return `+${canonicalDigits}`;
}
