/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { getAdminOverview } from "../admin-overview";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "ecfc4c6d-aa64-432b-aa61-a3a676c92cf9";
const providerId = "2808ab3c-ec48-45d0-a9a6-519c310dba69";
const submittedAt = "2026-12-13T08:30:00+03:00";
const pendingRequest = {
  id: "2808ab3c-ec48-45d0-a9a6-519c310dba70",
  requested_at: null,
  erased_at: null,
};
const review = {
  status: "pending",
  submitted_at: submittedAt,
  provider: {
    id: providerId,
    business_name: "Kijani Plumbing",
    business_type: "company",
    email: "provider@example.invalid",
    profile: { full_name: "Profile Name" },
  },
};

function countHeaders(count: number) {
  return { "Content-Range": `*/${count}` };
}

function stubSupabase(
  responses: {
    verification?: Response;
    disputes?: Response;
    reviews?: Response;
    privacy?: Response;
    payouts?: Response;
  } = {},
) {
  const requests: { url: URL; method: string | undefined; headers: Headers }[] =
    [];
  jest.mocked(createAdminClient).mockReturnValue(
    createClient<Database>("https://example.test", "fake-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          requests.push({
            url,
            method: init?.method,
            headers: new Headers(init?.headers),
          });
          switch (url.pathname) {
            case "/rest/v1/provider_verification_reviews":
              return (
                responses.verification ??
                Response.json([review], { headers: countHeaders(8) })
              );
            case "/rest/v1/provider_documents":
              return Response.json([{ provider_id: providerId }]);
            case "/rest/v1/booking_disputes":
              return (
                responses.disputes ??
                new Response(null, { headers: countHeaders(4) })
              );
            case "/rest/v1/review_reports":
              return (
                responses.reviews ??
                new Response(null, { headers: countHeaders(2) })
              );
            case "/rest/v1/rpc/list_admin_privacy_requests":
              return responses.privacy ?? Response.json([pendingRequest]);
            case "/rest/v1/provider_payouts":
              return (
                responses.payouts ??
                new Response(null, { headers: countHeaders(1) })
              );
            default:
              throw new Error("Unexpected request");
          }
        },
      },
    }),
  );
  return requests;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
});

it("denies access before starting privileged queue reads", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });

  await expect(getAdminOverview()).resolves.toEqual({ kind: "denied" });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("links to the exact queue filters and includes only the verification preview", async () => {
  const requests = stubSupabase();

  await expect(getAdminOverview()).resolves.toEqual({
    kind: "authorized",
    verification: {
      count: 8,
      href: "/admin/verifications",
      cases: [
        {
          providerId,
          providerName: "Kijani Plumbing",
          businessType: "company",
          pendingCount: 1,
          submittedAt,
          href: `/admin/verifications/${providerId}`,
        },
      ],
    },
    reviews: { count: 2, href: "/admin/reviews" },
    disputes: { count: 4, href: "/admin/disputes" },
    privacy: { count: 1, href: "/admin/privacy" },
    payouts: { count: 1, href: "/admin/payouts?status=review" },
  });

  const requestFor = (table: string) =>
    requests.find(({ url }) => url.pathname === `/rest/v1/${table}`);
  const verification = requestFor("provider_verification_reviews");
  expect(verification?.url.searchParams.get("limit")).toBe("5");
  expect(verification?.url.searchParams.get("status")).toBe("in.(pending)");
  expect(verification?.url.searchParams.get("order")).toBe(
    "submitted_at.asc,provider_id.asc",
  );
  const disputes = requestFor("booking_disputes");
  expect(disputes?.method).toBe("HEAD");
  expect(disputes?.headers.get("Prefer")).toBe("count=exact");
  expect(disputes?.url.searchParams.get("status")).toBe(
    "in.(open,investigating)",
  );
  expect(disputes?.url.searchParams.get("select")).toBe(
    "id,booking:bookings!booking_disputes_booking_id_fkey!inner(id)",
  );
  const payouts = requestFor("provider_payouts");
  expect(payouts?.method).toBe("HEAD");
  expect(payouts?.url.searchParams.get("review_required")).toBe("eq.true");
  expect(payouts?.url.searchParams.get("select")).toBe("id");
  expect(requestFor("review_reports")?.url.searchParams.get("status")).toBe(
    "eq.pending",
  );
});

it("preserves exact zeroes and shows an empty verification sample", async () => {
  stubSupabase({
    verification: Response.json([], { headers: countHeaders(0) }),
    disputes: new Response(null, { headers: countHeaders(0) }),
    reviews: new Response(null, { headers: countHeaders(0) }),
    privacy: Response.json([]),
    payouts: new Response(null, { headers: countHeaders(0) }),
  });

  await expect(getAdminOverview()).resolves.toMatchObject({
    verification: { count: 0, cases: [] },
    reviews: { count: 0 },
    disputes: { count: 0 },
    privacy: { count: 0 },
    payouts: { count: 0 },
  });
});

it("preserves healthy metrics when counts are missing or denied", async () => {
  stubSupabase({
    verification: Response.json([]),
    reviews: new Response(null, { status: 403 }),
    privacy: Response.json({ malformed: "schema" }),
    payouts: new Response(null),
  });

  await expect(getAdminOverview()).resolves.toMatchObject({
    verification: { count: null, cases: null, href: "/admin/verifications" },
    reviews: { count: null, href: "/admin/reviews" },
    disputes: { count: 4, href: "/admin/disputes" },
    privacy: { count: null, href: "/admin/privacy" },
    payouts: { count: null, href: "/admin/payouts?status=review" },
  });
});

it("reports the confirmed privacy minimum after one bounded read", async () => {
  const requests = stubSupabase({
    privacy: Response.json(
      Array.from({ length: 26 }, (_, index) => ({
        ...pendingRequest,
        id: `2808ab3c-ec48-45d0-a9a6-${String(index).padStart(12, "0")}`,
      })),
    ),
  });

  await expect(getAdminOverview()).resolves.toMatchObject({
    privacy: { count: 25, href: "/admin/privacy", isMinimum: true },
  });
  expect(
    requests.filter(({ url }) =>
      url.pathname.endsWith("/rpc/list_admin_privacy_requests"),
    ),
  ).toHaveLength(1);
});

it("fails just the affected metric when its source throws", async () => {
  stubSupabase();
  jest.mocked(createAdminClient).mockImplementationOnce(() => {
    throw new Error("Service client not available");
  });

  await expect(getAdminOverview()).resolves.toMatchObject({
    verification: { count: 8 },
    reviews: { count: 2 },
    disputes: { count: null },
    privacy: { count: 1 },
    payouts: { count: 1 },
  });
});
