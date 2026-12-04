/**
 * What a provider is allowed to charge, in one place.
 *
 * The price is stored at `custom_pricing->>'amount'` on provider_services, and
 * the database accepts only one shape there:
 *
 *   provider_services_custom_price_format_check
 *     CHECK (custom_pricing IS NULL
 *            OR (custom_pricing->>'amount') IS NULL
 *            OR (custom_pricing->>'amount') ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$')
 *
 * Before this module the app checked only "a finite number above zero", in the
 * wizard, in the edit form and in the server action. A price of 83.333, which
 * is an ordinary hourly or per-square-metre rate, passed all three and was
 * then refused by the database. The provider saw "Couldn't save your changes.
 * Try again." with nothing naming the decimals, so retrying could not work.
 *
 * WHY THE TEST RUNS ON String(price). The number is serialized on its way in,
 * and that text is what the constraint sees: JSON.stringify emits exactly what
 * String() does for a finite number, PostgreSQL parses that text into numeric
 * at the scale written, and ->> renders it back unchanged. So a price whose
 * String() matches the pattern is one the database will accept, and the two
 * rules cannot drift apart by rounding.
 *
 * Values JavaScript renders in exponent form, such as 1e21, do not match and
 * are refused here, which is the safe direction: the database would store
 * those as 22 digits and refuse them too.
 */

/** The same pattern the CHECK uses, against the text the number serializes to. */
const STORED_PRICE = /^\d{1,8}(\.\d{1,2})?$/;

/**
 * The largest price the column's 8 digits and 2 decimals can hold.
 *
 * This overlaps the {1,8} in the pattern on purpose, and the overlap is total:
 * the smallest number with nine integer digits is 100000000, which is above
 * this ceiling, so the ceiling always refuses such a price first and the digit
 * count in the pattern can never be the thing that rejects one. Widening the
 * pattern to {1,9} is therefore untestable, which was confirmed by mutation.
 * Both are kept because the pattern is a copy of the constraint and should
 * stay a copy, while this constant exists to say the limit out loud in a
 * message. If the column ever widens, change both.
 */
export const MAX_SERVICE_PRICE = 99_999_999.99;

const MAX_LABEL = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format(MAX_SERVICE_PRICE);

/**
 * Returns a message to show the provider, or null when the price is storable.
 * Quote-only listings have no price, so callers skip this for those.
 */
export function servicePriceError(price: unknown): string | null {
  if (typeof price !== "number" || !Number.isFinite(price)) {
    return "Enter a price in KES.";
  }
  if (price <= 0) return "Enter a price greater than zero.";
  if (price > MAX_SERVICE_PRICE) return `Enter a price up to KES ${MAX_LABEL}.`;
  if (!STORED_PRICE.test(String(price))) {
    return "Enter a price with at most two decimal places.";
  }
  return null;
}
