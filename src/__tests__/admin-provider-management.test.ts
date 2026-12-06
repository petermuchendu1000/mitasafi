import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getAdminProviderHistory,
  getAdminProviders,
  setAdminProviderStatus,
} from "@/lib/services/admin-providers";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/supabase/admin");

const userId = "10000000-0000-4000-8000-000000000001";
const providerId = "10000000-0000-4000-8000-000000000002";

function database() {
  const range = jest.fn();
  const rpc = jest.fn();
  const query = {
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    range,
  };
  const select = jest.fn().mockReturnValue(query);
  const from = jest.fn().mockReturnValue({ select });
  jest.mocked(createAdminClient).mockReturnValue({
    from,
    rpc,
  } as unknown as ReturnType<typeof createAdminClient>);
  return { ...query, rpc, from, select };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId, error: null });
});

it("checks admin access before using the privileged client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Forbidden" });
  await expect(
    getAdminProviders({ page: 1, query: "", status: "all" }),
  ).resolves.toMatchObject({ items: [], error: true });
  await expect(
    setAdminProviderStatus(providerId, "suspended", "Policy issue", "active"),
  ).resolves.toEqual({ success: false, error: "Admin access required." });
  await expect(getAdminProviderHistory(providerId)).resolves.toEqual({
    items: [],
    hasMore: false,
    error: true,
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("lists filtered providers and keeps availability and verification distinct", async () => {
  const { from, select, eq, range } = database();
  range.mockResolvedValue({
    count: 13,
    error: null,
    data: [
      {
        id: providerId,
        business_name: "Juja Home Care",
        primary_location: " Kiambu ",
        account_status: "suspended",
        account_status_changed_at: "2026-12-07T13:12:11.012345+00:00",
        is_active: true,
        is_verified: false,
        total_jobs_completed: 4,
        total_reviews: null,
        average_rating: null,
      },
    ],
  });
  await expect(
    getAdminProviders({ page: 2, query: "", status: "suspended" }),
  ).resolves.toEqual({
    page: 2,
    total: 13,
    totalPages: 2,
    items: [
      {
        id: providerId,
        name: "Juja Home Care",
        location: "Kiambu",
        status: "suspended",
        statusVersion: "2026-12-07T13:12:11.012345+00:00",
        available: true,
        verified: false,
        rating: null,
        reviewCount: 0,
        completedJobs: 4,
      },
    ],
  });
  expect(from).toHaveBeenCalledWith("service_providers");
  expect(select).toHaveBeenCalledWith(
    expect.stringContaining("account_status"),
    { count: "exact" },
  );
  expect(eq).toHaveBeenCalledWith("account_status", "suspended");
  expect(range).toHaveBeenCalledWith(12, 23);
});

it("searches names or locations and retains the Other status filter", async () => {
  const { or, range } = database();
  range.mockResolvedValue({ count: 0, data: [], error: null });
  await getAdminProviders({
    page: 1,
    query: '  Juja, K%_ "Care"  ',
    status: "other",
  });
  expect(or).toHaveBeenNthCalledWith(
    1,
    'business_name.ilike."%Juja, K\\\\%\\\\_ \\"Care\\"%",primary_location.ilike."%Juja, K\\\\%\\\\_ \\"Care\\"%"',
  );
  expect(or).toHaveBeenNthCalledWith(
    2,
    "account_status.is.null,account_status.not.in.(active,suspended)",
  );
});

it("validates reasons, passes the actual admin ID, and refreshes public services", async () => {
  const { rpc } = database();
  await expect(
    setAdminProviderStatus(providerId, "suspended", " ", "active"),
  ).resolves.toMatchObject({ success: false });
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockResolvedValue({ data: true, error: null });
  await expect(
    setAdminProviderStatus(
      providerId,
      "suspended",
      "  Policy issue  ",
      "active",
    ),
  ).resolves.toEqual({ success: true });
  expect(rpc).toHaveBeenCalledWith("set_service_provider_account_status", {
    p_provider_id: providerId,
    p_admin_id: userId,
    p_target_status: "suspended",
    p_reason: "Policy issue",
    p_expected_status: "active",
    p_expected_status_changed_at: undefined,
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    `/services/provider/${providerId}`,
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/notifications");
});

it("does not refresh or report success when another admin changed the status", async () => {
  const { rpc } = database();
  rpc.mockResolvedValue({ data: false, error: null });
  await expect(
    setAdminProviderStatus(providerId, "active", "Resolved", "suspended"),
  ).resolves.toMatchObject({ success: false, stale: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("loads private status decisions for one provider in bounded pages", async () => {
  const { from, eq, in: byAction, range } = database();
  range.mockResolvedValue({
    data: Array.from({ length: 9 }, (_, index) => ({
      id: `decision-${index}`,
      action:
        index === 0
          ? "provider_account_reactivated"
          : "provider_account_suspended",
      created_at: "2026-12-07T13:12:11.012345+00:00",
      details: {
        reason: "Provider gave updated details.",
        unrelated: "internal",
      },
    })),
    error: null,
  });
  const history = await getAdminProviderHistory(providerId, 2);
  expect(history.hasMore).toBe(true);
  expect(history.items).toHaveLength(8);
  expect(history.items[0]).toEqual({
    id: "decision-0",
    status: "active",
    at: "2026-12-07T13:12:11.012345+00:00",
    reason: "Provider gave updated details.",
  });
  expect(from).toHaveBeenCalledWith("audit_log");
  expect(eq).toHaveBeenCalledWith("entity_id", providerId);
  expect(byAction).toHaveBeenCalledWith("action", [
    "provider_account_suspended",
    "provider_account_reactivated",
  ]);
  expect(range).toHaveBeenCalledWith(8, 16);
});

it("forwards the exact rendered status timestamp for a stale decision check", async () => {
  const { rpc } = database();
  rpc.mockResolvedValue({ data: false, error: null });
  const timestamp = "2026-12-07T13:12:11.012345+00:00";
  await expect(
    setAdminProviderStatus(
      providerId,
      "active",
      "Resolved",
      "suspended",
      timestamp,
    ),
  ).resolves.toMatchObject({ stale: true });
  expect(rpc).toHaveBeenCalledWith(
    "set_service_provider_account_status",
    expect.objectContaining({ p_expected_status_changed_at: timestamp }),
  );
});
