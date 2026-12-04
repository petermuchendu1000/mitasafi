/**
 * The price rule has to agree with the column, not approximate it.
 *
 * provider_services stores the price at custom_pricing->>'amount' and
 * provider_services_custom_price_format_check accepts only
 *   ^[0-9]{1,8}(\.[0-9]{1,2})?$
 * on that text. The pattern below is copied from the live constraint, read
 * with pg_get_constraintdef, and the suite asserts the module agrees with it
 * rather than re-stating the module's own opinion back to itself.
 *
 * The cases are the ones that were run against the live database: 1500.555,
 * 83.333 and 100000000 each make the constraint expression return false, and
 * 1500 and 1500.50 make it return true.
 */
import {
  MAX_SERVICE_PRICE,
  servicePriceError,
} from "@/lib/services/service-price";

/** Copied from the deployed constraint. */
const DB_PATTERN = /^[0-9]{1,8}(\.[0-9]{1,2})?$/;

/** What the database will see, which is what the number serializes to. */
const stored = (price: number) => String(price);

describe("the shape the column accepts", () => {
  it.each([1500, 1500.5, 0.01, 1, 99_999_999, 99_999_999.99, 1234567.89])(
    "accepts %p",
    (price) => {
      expect(servicePriceError(price)).toBeNull();
    },
  );

  it.each([
    [1500.555, "two decimal places"],
    [83.333, "two decimal places"],
    // Above zero, so what is wrong with it is the third decimal.
    [0.001, "two decimal places"],
    [100_000_000, "up to KES"],
    [1e21, "up to KES"],
    [0, "greater than zero"],
    [-5, "greater than zero"],
  ])("refuses %p", (price, fragment) => {
    const message = servicePriceError(price);
    expect(message).not.toBeNull();
    expect(message).toContain(fragment);
  });

  it.each([
    [null, "Enter a price in KES."],
    [undefined, "Enter a price in KES."],
    ["1500", "Enter a price in KES."],
    [NaN, "Enter a price in KES."],
    [Infinity, "Enter a price in KES."],
  ])("refuses %p, which is not a number it can store", (price, message) => {
    expect(servicePriceError(price)).toBe(message);
  });
});

describe("the rule and the constraint cannot drift apart", () => {
  // Spot cases prove particular values. This proves the equivalence itself:
  // across a wide spread, a price the module accepts is one the constraint
  // accepts, and a price it refuses is one the constraint would refuse.
  const sample: number[] = [];
  for (const base of [0, 1, 7, 99, 1500, 123456, 9_999_999, 99_999_999]) {
    for (const cents of [0, 0.01, 0.1, 0.5, 0.99, 0.005, 0.333, 0.555]) {
      sample.push(Number((base + cents).toFixed(10)));
    }
  }
  sample.push(0.001, 100_000_000, 100_000_000.01, 1e21, 0.1 + 0.2);

  it("covers enough ground to mean something", () => {
    expect(sample.length).toBeGreaterThanOrEqual(60);
    // Both verdicts must occur, or an agreement check is vacuous.
    expect(sample.some((p) => servicePriceError(p) === null)).toBe(true);
    expect(sample.some((p) => servicePriceError(p) !== null)).toBe(true);
  });

  /**
   * The property that matters is containment, not equality: every price the
   * app accepts must be one the column accepts, so a save cannot fail at the
   * database. The app is deliberately stricter in one direction, below.
   */
  it("never accepts a price the constraint would refuse", () => {
    const wouldFailInTheDatabase = sample.filter(
      (price) =>
        servicePriceError(price) === null && !DB_PATTERN.test(stored(price)),
    );
    expect(wouldFailInTheDatabase).toEqual([]);
  });

  it("is stricter than the constraint only where it means to be", () => {
    // The column would store a zero or a negative quite happily. A service
    // priced at nothing is not a listing, so the app refuses those and this
    // is the only place the two rules part company.
    const stricter = sample.filter(
      (price) =>
        servicePriceError(price) !== null && DB_PATTERN.test(stored(price)),
    );
    expect(stricter).toEqual([0]);
    expect(servicePriceError(0)).toBe("Enter a price greater than zero.");
    expect(DB_PATTERN.test(stored(0))).toBe(true);
  });

  it("names the largest storable price correctly", () => {
    expect(DB_PATTERN.test(stored(MAX_SERVICE_PRICE))).toBe(true);
    // One cent more is 9 integer digits once rounded, which the column cannot
    // hold, so the ceiling is not arbitrary.
    expect(servicePriceError(MAX_SERVICE_PRICE)).toBeNull();
    expect(servicePriceError(MAX_SERVICE_PRICE + 0.01)).not.toBeNull();
  });

  it("refuses a float that does not render to shillings and cents", () => {
    // The classic one. Before this rule it passed every check in the app and
    // was then refused by the database.
    expect(stored(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(DB_PATTERN.test(stored(0.1 + 0.2))).toBe(false);
    expect(servicePriceError(0.1 + 0.2)).toBe(
      "Enter a price with at most two decimal places.",
    );
  });
});
