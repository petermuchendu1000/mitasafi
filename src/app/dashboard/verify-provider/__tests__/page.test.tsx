import { render, screen } from "@testing-library/react";
import ProviderVerifyPage from "../page";

const bookingId = "9a219398-0541-4b63-9d1d-e0fdef4630ad";
const anotherBookingId = "102d090c-c8ad-4219-b64b-72d9b71e192c";
const bookingPath = `/dashboard/provider/jobs/${bookingId}`;

const getUser = jest.fn();
const lookup = jest.fn();
const proof = jest.fn();
const redirect = jest.fn((href: string): never => {
  throw new Error(href);
});

jest.mock("next/navigation", () => ({
  redirect: (href: string) => redirect(href),
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: () => ({ roles: [{ role: "service_provider" }] }),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: () => getUser() },
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        maybeSingle: () => lookup(table, filters),
      };
      return query;
    },
  }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        not: () => query,
        limit: () => query,
        maybeSingle: () => proof(table, filters),
      };
      return query;
    },
  }),
}));
jest.mock("../PhoneVerificationForm", () => ({
  PhoneVerificationForm: () => <p>Enter code</p>,
}));
jest.mock("../IdentityVerificationForm", () => ({
  IdentityVerificationForm: ({ bookingId }: { bookingId?: string }) => (
    <p>Document upload for {bookingId}</p>
  ),
}));
jest.mock("../RejectedVerificationView", () => ({
  RejectedVerificationView: ({ bookingId }: { bookingId?: string }) => (
    <h1>Resubmit verification for {bookingId}</h1>
  ),
}));

type ReviewStatus = "pending" | "rejected" | "approved";

function mockProvider(status?: ReviewStatus) {
  lookup.mockImplementation(
    (table: string, filters: Record<string, string>) => {
      const rows: Record<string, unknown> = {
        service_providers: {
          id: "provider",
          phone: null,
          business_type: "individual",
          is_verified: status === "approved",
          account_status: "active",
        },
        profiles: { phone: null },
        provider_verification_reviews: status
          ? { status, booking_id: bookingId }
          : null,
        bookings:
          filters.id === bookingId && filters.provider_id === "provider"
            ? { id: bookingId }
            : null,
      };
      return { data: rows[table] };
    },
  );
}

function loadPage(booking?: string) {
  return ProviderVerifyPage({ searchParams: Promise.resolve({ booking }) });
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "owner" } } });
  proof.mockResolvedValue({ data: null });
  mockProvider();
});

it("keeps the booking in the login return URL when the session ends", async () => {
  getUser.mockResolvedValue({ data: { user: null } });
  await expect(loadPage(bookingId)).rejects.toThrow("/login");
  expect(redirect).toHaveBeenCalledWith(
    `/login?redirectTo=${encodeURIComponent(`/dashboard/verify-provider?booking=${bookingId}`)}`,
  );
});

it("starts phone verification and links back to the owned booking", async () => {
  render(await loadPage(bookingId));
  expect(
    screen.getByRole("heading", { name: "Verify your phone" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to booking" })).toHaveAttribute(
    "href",
    bookingPath,
  );
  expect(proof).toHaveBeenCalledWith("phone_verifications", {
    user_id: "owner",
    status: "verified",
  });
});

it("never shows a return link to someone else’s booking", async () => {
  render(await loadPage(anotherBookingId));
  expect(lookup).toHaveBeenCalledWith("bookings", {
    id: anotherBookingId,
    provider_id: "provider",
  });
  expect(screen.queryByRole("link", { name: "Back to booking" })).toBeNull();
  expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
    "href",
    "/dashboard/provider",
  );
});

it("passes the owned booking to document upload after private proof", async () => {
  proof.mockResolvedValue({ data: { id: "proof" } });
  render(await loadPage(bookingId));
  expect(
    screen.getByRole("heading", { name: "Verify your identity" }),
  ).toBeVisible();
  expect(screen.getByText(`Document upload for ${bookingId}`)).toBeVisible();
});

it("retains the stored booking while review is pending", async () => {
  mockProvider("pending");
  render(await loadPage());
  expect(
    screen.getByRole("heading", { name: "Verification under review" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to booking" })).toHaveAttribute(
    "href",
    bookingPath,
  );
});

it("passes the stored booking to the rejected verification form", async () => {
  mockProvider("rejected");
  proof.mockResolvedValue({ data: { id: "proof" } });
  render(await loadPage());
  expect(
    screen.getByRole("heading", {
      name: `Resubmit verification for ${bookingId}`,
    }),
  ).toBeVisible();
});

it("redirects back to the stored owned booking after approval", async () => {
  mockProvider("approved");
  await expect(loadPage()).rejects.toThrow(bookingPath);
  expect(redirect).toHaveBeenCalledWith(bookingPath);
});
