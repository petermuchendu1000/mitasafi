/**
 * @jest-environment node
 */

/**
 * An unreadable Daraja result code is not a success.
 *
 * WHY THIS FILE EXISTS
 *
 * src/lib/payments/result-codes.ts had NO test of any kind, and it is the
 * foundation the settlement veto stands on. Both authenticity checks in
 * payments-internal.ts decide whether to credit a provider's wallet by
 * comparing parseStkResultCode(...) against 0, and processPaymentCallback
 * reaches queryStkPushStatus WITHOUT requireMatchingCheckout, so the non-strict
 * branch hands back whatever ResultCode the payload carried.
 *
 * Found by mutation testing: changing
 *
 *   if (code === undefined || code === null) return null;
 * to
 *   if (code === undefined || code === null) return 0;
 *
 * left the entire suite green -- 2521 of 2521 tests passed with that defect in
 * place. With it, any response body that simply OMITS ResultCode reads as
 * M-Pesa confirming success, and the only thing standing between a forged POST
 * and minted wallet balance stops standing.
 *
 * THE INVARIANT: null means "unknown", and unknown is never success and never
 * failure. Absent, blank and non-integer are all unknown.
 *
 * The asymmetry is the point. A wrong "unknown" delays a settlement by one
 * poll. A wrong "0" credits money that was never paid.
 */

import {
  parseStkResultCode,
  TERMINAL_STK_FAILURE_CODES,
} from "@/lib/payments/result-codes";

describe("parseStkResultCode treats anything unreadable as unknown", () => {
  // These four are the mutation target. Each must be null, and emphatically
  // not 0, because 0 is how both callers spell "M-Pesa confirmed the charge".
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty string", ""],
    ["whitespace only", "   "],
  ])("returns null for %s, never 0", (_label, input) => {
    const parsed = parseStkResultCode(input);
    expect(parsed).toBeNull();
    expect(parsed).not.toBe(0);
  });

  it.each([
    ["a word", "pending"],
    ["a decimal string", "1.5"],
    ["a numeric fraction", 1.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a number with trailing text", "0abc"],
  ])("returns null for %s", (_label, input) => {
    expect(parseStkResultCode(input)).toBeNull();
  });

  it("does not let a non-integer collapse into success", () => {
    // 0.0 IS an integer in JS and is a legitimate success; 0.5 is not a code.
    expect(parseStkResultCode(0.5)).toBeNull();
    expect(parseStkResultCode("0.5")).toBeNull();
  });
});

describe("parseStkResultCode reads both Daraja spellings of the same code", () => {
  // The two endpoints disagree about the type: the STK callback sends a JSON
  // number, stkpushquery sends a string. Success must be recognised either way,
  // because comparing the string form against 0 silently never matches, which
  // is the defect that once hid every success in the polling code.
  it("reads success as 0 whether it arrived as a number or a string", () => {
    expect(parseStkResultCode(0)).toBe(0);
    expect(parseStkResultCode("0")).toBe(0);
    expect(parseStkResultCode(" 0 ")).toBe(0);
  });

  it("preserves real failure codes in both forms", () => {
    expect(parseStkResultCode(1032)).toBe(1032);
    expect(parseStkResultCode("1032")).toBe(1032);
    expect(parseStkResultCode("1019")).toBe(1019);
  });

  it("keeps negative integers rather than discarding them", () => {
    // Not known to be sent, but a negative is still a readable integer and
    // silently turning it into null would be inventing a verdict.
    expect(parseStkResultCode(-1)).toBe(-1);
  });
});

describe("TERMINAL_STK_FAILURE_CODES stays conservative", () => {
  // Widening this set is a double-charge. A code listed here closes the
  // payment, which releases booking_payments_one_open_per_booking and puts the
  // booking into payment_failed, which initiatePayment accepts for a new charge.
  it("contains exactly the four definitely-dead codes", () => {
    expect([...TERMINAL_STK_FAILURE_CODES].sort((a, b) => a - b)).toEqual([
      1, 1019, 1032, 2001,
    ]);
  });

  it.each([
    ["1001, transaction in process", 1001],
    ["1037, request in progress", 1037],
  ])("does NOT treat %s as terminal — it can still settle", (_label, code) => {
    expect(TERMINAL_STK_FAILURE_CODES.has(code)).toBe(false);
  });

  it("does not treat success as a failure", () => {
    expect(TERMINAL_STK_FAILURE_CODES.has(0)).toBe(false);
  });
});
