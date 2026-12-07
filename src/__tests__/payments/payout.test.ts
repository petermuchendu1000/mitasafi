/**
 * @jest-environment node
 */

/**
 * Where a provider's money is actually sent.
 *
 * WHY THIS FILE EXISTS
 *
 * src/lib/payments/payout.ts had NO test of any kind. payoutPhone is the only
 * validation standing between a client-supplied string and a real M-Pesa
 * payout destination:
 *
 *   - requestPayout is a Server Action and PayoutForm is a client component,
 *     so mpesaPhone arrives from the browser
 *   - it is passed to request_provider_payout as p_mpesa_phone
 *   - that SQL function validates only the amount and the balance, and inserts
 *     the phone verbatim
 *   - provider_payouts has no CHECK constraint on mpesa_phone
 *
 * So nothing downstream re-checks it. Found by mutation testing: changing
 *
 *   return match ? `254${match[1]}` : null;
 * to
 *   return match ? `254${match[1]}` : phone;
 *
 * left the entire suite green -- 2521 of 2521 tests passed. With that defect, a
 * string that matches nothing is passed straight through as the destination.
 *
 * THE INVARIANT: payoutPhone either returns a canonical 254[17]XXXXXXXX MSISDN
 * or it returns null. It never returns its input. A refusal is recoverable; a
 * payout to an attacker-chosen string is not.
 */

import {
  payoutPhone,
  payoutAmountError,
  formatPayoutAmount,
  displayPayoutPhone,
  minimumPayout,
  maximumPayout,
} from "@/lib/payments/payout";

describe("payoutPhone refuses anything it cannot canonicalise", () => {
  // The mutation target. Every one of these must be null, and specifically must
  // NOT be the input echoed back.
  it.each([
    ["an obvious non-number", "notaphone"],
    ["an empty string", ""],
    ["whitespace only", "   "],
    ["a forbidden Safaricom prefix (8)", "0812345678"],
    ["a forbidden prefix (2)", "0212345678"],
    ["one digit short", "071234567"],
    ["one digit long", "07123456789"],
    ["the wrong country code", "+255712345678"],
    ["a country code with a bad prefix", "254812345678"],
    ["a doubled country code", "0254712345678"],
    ["letters inside the digits", "07a2345678"],
    ["an SQL-shaped string", "'; DROP TABLE provider_payouts; --"],
  ])("returns null for %s", (_label, input) => {
    const result = payoutPhone(input);
    expect(result).toBeNull();
    expect(result).not.toBe(input);
  });

  it("never returns a value that is not a canonical MSISDN", () => {
    // The property, stated directly: for ANY input, the output is either null
    // or exactly 12 digits beginning 2547 or 2541. This is what the mutant
    // violates, whatever the specific input.
    const inputs = [
      "notaphone",
      "0812345678",
      "+255712345678",
      "0712345678",
      "254112345678",
      "",
      "0",
      "+",
    ];
    for (const input of inputs) {
      const result = payoutPhone(input);
      if (result !== null) expect(result).toMatch(/^254[17]\d{8}$/);
    }
  });
});

describe("payoutPhone canonicalises every shape a Kenyan number is written in", () => {
  it.each([
    ["a local 07 number", "0712345678", "254712345678"],
    ["a local 01 number", "0112345678", "254112345678"],
    ["no prefix at all", "712345678", "254712345678"],
    ["a bare country code", "254712345678", "254712345678"],
    ["a plus country code", "+254712345678", "254712345678"],
    ["spaces", "0712 345 678", "254712345678"],
    ["dashes", "0712-345-678", "254712345678"],
    ["brackets and dashes", "(0712)-345-678", "254712345678"],
    ["surrounding whitespace", "  0712345678  ", "254712345678"],
  ])("maps %s to the canonical form", (_label, input, expected) => {
    expect(payoutPhone(input)).toBe(expected);
  });

  it("is idempotent, so re-submitting a stored destination is stable", () => {
    const once = payoutPhone("0712345678");
    expect(once).not.toBeNull();
    expect(payoutPhone(once as string)).toBe(once);
  });
});

describe("payoutAmountError holds both ends of the range", () => {
  it("accepts the exact minimum and rejects a cent below it", () => {
    expect(payoutAmountError(minimumPayout)).toBeNull();
    expect(payoutAmountError(minimumPayout - 0.01)).toBe(
      "Minimum payout is KES 100.",
    );
  });

  it("accepts the exact maximum and rejects a cent above it", () => {
    expect(payoutAmountError(maximumPayout, maximumPayout)).toBeNull();
    expect(payoutAmountError(maximumPayout + 0.01, maximumPayout)).toBe(
      `You can request up to ${formatPayoutAmount(maximumPayout)}.`,
    );
  });

  it("clamps to the balance when the balance is the lower bound", () => {
    // Requesting more than is held is the case that would overdraw a wallet.
    expect(payoutAmountError(500, 400)).toBe(
      `You can request up to ${formatPayoutAmount(400)}.`,
    );
    expect(payoutAmountError(400, 400)).toBeNull();
  });

  it.each([
    ["three decimal places", 100.001],
    ["not a number", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
  ])("rejects %s", (_label, amount) => {
    expect(payoutAmountError(amount)).toBe(
      "Enter an amount with up to two decimal places.",
    );
  });

  it("allows two decimal places, including values that float badly", () => {
    expect(payoutAmountError(100.1)).toBeNull();
    expect(payoutAmountError(100.07)).toBeNull();
    expect(payoutAmountError(1000.29)).toBeNull();
  });
});

describe("display helpers", () => {
  it("formats to two decimals", () => {
    expect(formatPayoutAmount(100)).toBe("KES 100.00");
    expect(formatPayoutAmount(1234.5)).toMatch(/234\.50$/);
  });

  it("renders a canonical MSISDN as a readable Kenyan number", () => {
    expect(displayPayoutPhone("254712345678")).toBe("+254 712 345 678");
  });
});
