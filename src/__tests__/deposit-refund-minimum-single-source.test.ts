/**
 * The KES 10 online refund floor has one source, and the page quotes it.
 *
 * THE GAP
 *
 * ea4b48c added `depositRefundOnlineMinimum = 10` in TypeScript and shows it
 * to people: DepositRefundSmallBalance renders "Online M-Pesa refunds start at
 * KES {depositRefundOnlineMinimum}" to the landlord owed the money and to the
 * renter waiting for it. The database decides the same thing separately, in
 * three shapes:
 *
 *   supported := context.currency = 'KES' AND context.amount >= 10
 *   IF NOT context.held_ok OR context.currency <> 'KES' OR context.amount < 10
 *   amount numeric(12,2) NOT NULL CHECK (amount >= 10 AND ...)
 *
 * Nothing connected the two numbers. Measured against the suite as it stood:
 * changing the TypeScript constant to 20 passed all 426 suites and 4820 tests.
 * The classification itself survives, because isSmallDepositRefund only fires
 * on status 'unsupported' and the database is what sets that. What breaks is
 * quieter: the page then tells both parties that online refunds start at KES
 * 20 when the system will happily send KES 10. Wrong guidance about money, to
 * the two people least able to check it, with nothing failing.
 *
 * The drift is one-sided, which is why it survived. Lowering the constant does
 * fail two of Codex's tests, because a KES 9.99 refund stops counting as small
 * and the support panel disappears. Raising it fails nothing at all. Every
 * test that pins the boundary writes 10 and 9.99 as literals in the test, so
 * they agree with each other rather than with the schema.
 *
 * WHAT THIS GUARDS
 *
 *   1. every floor the deposit-refund migrations declare is the same number
 *   2. that number is depositRefundOnlineMinimum
 *   3. the patterns still match something, so a reformat of the SQL cannot
 *      turn this into a test that passes by finding nothing
 *
 * It compares two files in this repository. It says nothing about what is
 * deployed: at the time of writing neither floor is live, because production
 * stops at migration 20261209010000.
 */

import fs from "fs";
import path from "path";

import { depositRefundOnlineMinimum } from "@/lib/landlord/lease-deposit-refunds";

const migrationsDir = path.join(process.cwd(), "supabase/migrations");

/** Deposit-refund migrations only. Other rails have their own floors. */
function depositRefundMigrations(): { file: string; sql: string }[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql") && f.includes("lease_deposit_refund"))
    .map((file) => ({
      file,
      sql: fs.readFileSync(path.join(migrationsDir, file), "utf8"),
    }));
}

function collect(pattern: RegExp): { file: string; value: number }[] {
  const found: { file: string; value: number }[] = [];
  for (const { file, sql } of depositRefundMigrations()) {
    for (const match of sql.matchAll(pattern)) {
      found.push({ file, value: Number(match[1]) });
    }
  }
  return found;
}

// Each shape is listed separately so a failure names which one drifted.
const shapes: { name: string; pattern: RegExp }[] = [
  {
    name: "the readiness rule that decides 'unsupported'",
    pattern:
      /supported\s*:=\s*context\.currency\s*=\s*'KES'\s*AND\s*context\.amount\s*>=\s*(\d+(?:\.\d+)?)/g,
  },
  {
    name: "the authorization guard",
    pattern: /context\.amount\s*<\s*(\d+(?:\.\d+)?)/g,
  },
  {
    name: "the stored-amount CHECK constraint",
    pattern:
      /CHECK\s*\(amount\s*>=\s*(\d+(?:\.\d+)?)\s*AND\s*amount\s*<\s*'Infinity'/g,
  },
];

describe("the online deposit refund minimum", () => {
  it.each(shapes)("is $name, and it is 10", ({ pattern }) => {
    const found = collect(pattern);

    // Without this the test would pass by matching nothing at all.
    expect(found.length).toBeGreaterThan(0);

    for (const { file, value } of found) {
      expect([file, value]).toEqual([file, depositRefundOnlineMinimum]);
    }
  });

  it("is declared by the database in more than one place, all agreeing", () => {
    const everyFloor = shapes.flatMap(({ pattern }) => collect(pattern));
    expect(everyFloor.length).toBeGreaterThanOrEqual(8);
    expect([...new Set(everyFloor.map((f) => f.value))]).toEqual([
      depositRefundOnlineMinimum,
    ]);
  });

  it("is a whole number of shillings, because the page prints it raw", () => {
    // DepositRefundSmallBalance interpolates the constant with no formatter,
    // so 10.5 would render as "KES 10.5" next to amounts that are formatted.
    expect(Number.isInteger(depositRefundOnlineMinimum)).toBe(true);
    expect(depositRefundOnlineMinimum).toBeGreaterThan(0);
  });
});
