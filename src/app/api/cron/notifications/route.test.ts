/** @jest-environment node */

import { NextRequest } from "next/server";
import { sendNotificationEmail } from "@/lib/email";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

jest.mock("@/lib/email", () => ({ sendNotificationEmail: jest.fn() }));
jest.mock("@/lib/security/cron-auth", () => ({
  authorizeCronRequest: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const lease = {
  id: "lease",
  landlord_id: "owner",
  tenant_id: "tenant",
  unit_id: "unit",
  status: "active",
  start_date: "2026-06-01",
  end_date: "2026-12-22",
  monthly_rent: 5000,
  rent_due_day: 5,
  grace_period_days: 3,
};

function useBillingRecord(startsOn?: string, error?: string) {
  jest.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => ({
      select: (columns: string) => {
        const records: Record<string, unknown[]> = {
          leases:
            columns === "landlord_id" ? [{ landlord_id: "owner" }] : [lease],
          tenants: [
            {
              id: "tenant",
              full_name: "Renter",
              email: "tenant@example.invalid",
            },
          ],
        };
        const result = Object.assign(
          Promise.resolve({ data: records[table] ?? [] }),
          {
            eq: () => result,
            in: () => result,
            limit: () => result,
            single: async () => ({ data: { email: "owner@example.invalid" } }),
            maybeSingle: async () => ({
              data: startsOn ? { starts_on: startsOn } : null,
              error: error ? { message: error } : null,
            }),
          },
        );
        return result;
      },
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-04T21:30:00Z"));
  jest
    .mocked(authorizeCronRequest)
    .mockReturnValue({ authorized: true, reason: "bearer-match" });
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  ["unactivated landlord", undefined, undefined, true],
  ["billing starting next month", "2027-01-01", undefined, true],
  ["billing started this month", "2026-12-01", undefined, false],
  [
    "billing state temporarily unavailable",
    undefined,
    "connection lost",
    false,
  ],
] as const)(
  "plans notices for %s",
  async (_case, startsOn, error, legacyRent) => {
    useBillingRecord(startsOn, error);
    const response = await GET(
      new NextRequest(
        "https://example.invalid/api/cron/notifications?dryRun=1",
      ),
    );
    expect(response.status).toBe(200);
    const { byKind } = await response.json();
    expect(byKind.lease_expiring).toBe(2);
    expect(byKind.invoice_due_day).toBe(legacyRent ? 1 : undefined);
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  },
);
