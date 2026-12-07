import { render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import LandlordRentPayments from "./page";

jest.mock("next/navigation", () => ({
  redirect: (destination: string): never => {
    throw new Error(`Redirect to ${destination}`);
  },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/payments/palpluss", () => ({
  getPalplussCollectionConfig: () => null,
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const owner = "10000000-0000-4000-8000-000000000001";
const tenant = "10000000-0000-4000-8000-000000000002";
const lease = "10000000-0000-4000-8000-000000000003";
const otherLease = "10000000-0000-4000-8000-000000000004";
const verifiedAttempt = "10000000-0000-4000-8000-000000000005";
const legacyAttempt = "10000000-0000-4000-8000-000000000006";
const pendingAttempt = "10000000-0000-4000-8000-000000000007";
const baseAttempt = {
  lease_id: lease,
  period_year: 2027,
  period_month: 1,
  amount: 5500,
  currency: "KES",
  review_reason: null,
  created_at: "2026-12-31T20:58:00Z",
};

function query(data: unknown, error: unknown = null) {
  const result = Promise.resolve({ data, error });
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    range: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockReturnThis(),
    then: result.then.bind(result),
  };
}

function fixture({
  attempts = query([]),
  attention = query([]),
  receipts = query([]),
  leases = query([]),
} = {}) {
  const channel = query({ enabled: true });
  let attemptQueries = 0;
  const adminFrom = jest.fn((table: string) => {
    if (table === "tenant_rent_payment_attempts")
      return attemptQueries++ === 0 ? attempts : attention;
    if (table === "landlord_palpluss_channels") return channel;
    if (table === "tenant_rent_receipts") return receipts;
    throw new Error(`Unexpected table ${table}`);
  });
  const clientFrom = jest.fn().mockReturnValue(leases);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from: adminFrom } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(createClient)
    .mockResolvedValue({ from: clientFrom } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  return {
    attempts,
    attention,
    channel,
    receipts,
    leases,
    adminFrom,
    clientFrom,
  };
}

async function show(view?: string, page?: string) {
  const element = await LandlordRentPayments({
    searchParams: Promise.resolve({ view, page }),
  });
  return render(element);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-31T21:30:00Z"));
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: owner },
    error: null,
  } as Awaited<ReturnType<typeof getCachedUser>>);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
});

afterEach(() => jest.useRealTimers());

test("keeps the service-role activity query behind landlord authorization", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  await expect(show()).rejects.toThrow("Redirect to /dashboard");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("uses only scoped paid attempts for receipts and owner-visible tenants for statements", async () => {
  const data = fixture({
    attempts: query([
      {
        ...baseAttempt,
        id: verifiedAttempt,
        status: "paid",
        review_reason: "unexpected_reversal",
      },
      {
        ...baseAttempt,
        id: legacyAttempt,
        status: "paid",
        lease_id: otherLease,
      },
      { ...baseAttempt, id: pendingAttempt, status: "pending", lease_id: null },
      {
        ...baseAttempt,
        id: "10000000-0000-4000-8000-000000000008",
        status: "review",
        review_reason: "ownership_changed",
      },
    ]),
    attention: query([{ id: verifiedAttempt }]),
    receipts: query([
      {
        attempt_id: verifiedAttempt,
        paid_on: "2027-01-01",
      },
      {
        attempt_id: pendingAttempt,
        paid_on: "2027-01-01",
      },
      { attempt_id: legacyAttempt, paid_on: "2027-01-04" },
    ]),
    leases: query([
      {
        id: lease,
        tenant: { id: tenant, full_name: "Test tenant", created_by: owner },
        unit: { unit_number: "2", building: { name: "Acacia" } },
      },
    ]),
  });
  await show();

  expect(data.attempts.eq).toHaveBeenCalledWith("landlord_id", owner);
  expect(data.channel.eq).toHaveBeenCalledWith("landlord_id", owner);
  expect(data.attention.eq).toHaveBeenCalledWith("landlord_id", owner);
  expect(data.attention.or).toHaveBeenCalledWith(
    "status.eq.review,review_reason.not.is.null",
  );
  expect(data.receipts.in).toHaveBeenCalledWith("attempt_id", [
    verifiedAttempt,
  ]);
  expect(data.leases.eq).toHaveBeenCalledWith("landlord_id", owner);
  expect(data.leases.in).toHaveBeenCalledWith("id", [lease, otherLease]);
  expect(screen.getByRole("link", { name: "Receipt" })).toHaveAttribute(
    "href",
    `/api/payments/rent/receipts/${verifiedAttempt}`,
  );
  expect(screen.getByRole("link", { name: "Rent statement" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/tenants/${tenant}/statement?lease=${lease}`,
  );
  expect(
    screen.getByText(
      "Needs attention. The payment provider reported a reversal.",
    ),
  ).toBeVisible();
  expect(screen.getByText("Confirmation is taking longer.")).toBeVisible();
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Received 1 Jan 2027");
  expect(rows[1]).toHaveTextContent("Requested 31 Dec 2026");
  expect(within(rows[1]).queryByRole("link")).not.toBeInTheDocument();
  expect(rows[3]).toHaveTextContent(
    "The lease or payment account changed before confirmation.",
  );
  expect(within(rows[3]).queryByText("Test tenant")).not.toBeInTheDocument();
  expect(within(rows[3]).queryByRole("link")).not.toBeInTheDocument();
});

test("separates review from the original routine outcomes URL", async () => {
  let data = fixture();
  const review = await show("review");
  expect(data.attempts.or).toHaveBeenCalledWith(
    "status.eq.review,review_reason.not.is.null",
  );
  expect(data.attempts.in).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Needs attention" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByText("No payments need attention.")).toBeVisible();
  review.unmount();

  data = fixture();
  await show("other");
  expect(data.attempts.in).toHaveBeenCalledWith("status", [
    "failed",
    "cancelled",
    "expired",
  ]);
  expect(data.attempts.is).toHaveBeenCalledWith("review_reason", null);
  expect(screen.getByRole("link", { name: "Not completed" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/reconcile?view=other#payments",
  );
});

test("keeps retry and pagination scoped to the selected payment view", async () => {
  const data = fixture({
    attempts: query(null, { message: "Storage unavailable" }),
  });
  await show("processing", "3");
  expect(data.attempts.in).toHaveBeenCalledWith("status", [
    "initiating",
    "pending",
    "processing",
  ]);
  expect(data.attempts.is).toHaveBeenCalledWith("review_reason", null);
  expect(data.attempts.range).toHaveBeenCalledWith(40, 60);
  expect(screen.getByRole("link", { name: "Reload activity" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/reconcile?view=processing&page=3#payments",
  );
  expect(screen.queryByText("Storage unavailable")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Payment activity pages" }),
  ).not.toBeInTheDocument();
});
