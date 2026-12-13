import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { dispatchNotificationChannels } from "@/lib/notifications/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import { scheduleJob } from "@/lib/services/booking-lifecycle";

jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedProviderId: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/notifications/channels", () => ({ dispatchNotificationChannels: jest.fn() }));

const request = {
  bookingId: "84dd2128-e1c2-45e3-85c5-cf312fb1ce90",
  expectedUpdatedAt: "2026-12-13T12:45:42.118337+00:00",
  scheduledStart: "2032-12-13T09:30:00+03:00",
  scheduledEnd: "2032-12-13T11:00:00+03:00",
};

const scheduledRow = {
  outcome: "scheduled",
  notification_id: "persisted-confirmation",
  email_enabled: true,
  customer_id: "customer-user",
  provider_name: "Diani Services",
  service_id: "service-id",
  scheduled_start: "2032-12-13T06:30:00+00:00",
};
const sessionUser = { id: "provider-user" } as NonNullable<
  Awaited<ReturnType<typeof getCachedUser>>["user"]
>;
const rpc = jest.fn();
const rpcResult = jest.fn();
const readService = jest.fn();
const from = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({ user: sessionUser, error: null });
  jest.mocked(getCachedProviderId).mockResolvedValue({ providerId: "provider-id", error: null });
  jest.mocked(createAdminClient).mockReturnValue({ rpc, from } as unknown as ReturnType<typeof createAdminClient>);
  rpc.mockReturnValue({ single: rpcResult });
  rpcResult.mockResolvedValue({ data: scheduledRow, error: null });
  from.mockReturnValue({ select: () => ({ eq: () => ({ single: readService }) }) });
  readService.mockResolvedValue({ data: { name: "plumbing" }, error: null });
});

it("commits through one scoped operation and dispatches one email using the committed notice", async () => {
  await expect(scheduleJob(request)).resolves.toEqual({ success: true });

  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("schedule_provider_booking_visit", {
    p_actor_id: sessionUser.id,
    p_booking_id: request.bookingId,
    p_expected_updated_at: request.expectedUpdatedAt,
    p_scheduled_start: "2032-12-13T06:30:00.000Z",
    p_scheduled_end: "2032-12-13T08:00:00.000Z",
  });
  expect(from).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/provider/jobs/${request.bookingId}`);
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/bookings/${request.bookingId}`);
  expect(after).toHaveBeenCalledTimes(1);

  const callback = jest.mocked(after).mock.calls[0][0];
  if (typeof callback === "function") await callback();
  expect(dispatchNotificationChannels).toHaveBeenCalledTimes(1);
  expect(dispatchNotificationChannels).toHaveBeenCalledWith(
    "persisted-confirmation",
    { userId: "customer-user", userRole: "customer", type: "job_scheduled", email: true },
    {
      bookingId: request.bookingId,
      providerName: "Diani Services",
      serviceName: "plumbing",
      scheduledDate: scheduledRow.scheduled_start,
    },
  );
});

it("preserves a NULL snapshot or omitted end, and does not notify on a confirmed exact retry", async () => {
  rpcResult.mockResolvedValue({ data: { ...scheduledRow, outcome: "already_scheduled" }, error: null });
  await expect(scheduleJob({
    ...request,
    expectedUpdatedAt: null,
    scheduledEnd: undefined,
  })).resolves.toEqual({ success: true });

  expect(rpc).toHaveBeenCalledWith("schedule_provider_booking_visit", expect.objectContaining({
    p_expected_updated_at: null,
    p_scheduled_end: null,
  }));
  expect(after).not.toHaveBeenCalled();
  expect(dispatchNotificationChannels).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/provider/jobs/${request.bookingId}`);
});

it.each([
  ["capacity_unavailable", "Choose another time"],
  ["stale", "Refresh the page"],
  ["invalid_state", "current state"],
  ["invalid_window", "future start time"],
  ["not_found", "booking is unavailable"],
  ["unavailable", "provider account can’t schedule"],
])("gives useful feedback for %s and leaves notifications and caches alone", async (outcome, message) => {
  rpcResult.mockResolvedValue({ data: { outcome }, error: null });

  await expect(scheduleJob(request)).resolves.toEqual({
    success: false,
    error: expect.stringContaining(message),
  });
  expect(after).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});

it("refuses invalid times, unauthenticated callers, or missing provider profiles before calling the RPC", async () => {
  await expect(scheduleJob({ ...request, scheduledStart: "invalid" })).resolves.toMatchObject({
    success: false, error: "Invalid start date.",
  });
  await expect(scheduleJob({
    ...request, scheduledEnd: "2032-12-13T09:29:00+03:00",
  })).resolves.toMatchObject({ success: false, error: "End time must be after start time." });
  jest.mocked(getCachedUser).mockResolvedValueOnce({ user: null, error: "Not authenticated" });
  await expect(scheduleJob(request)).resolves.toMatchObject({ success: false, error: "Please sign in." });
  jest.mocked(getCachedProviderId).mockResolvedValueOnce({ providerId: null, error: null });
  await expect(scheduleJob(request)).resolves.toMatchObject({ success: false, error: "Provider profile not found." });
  expect(rpc).not.toHaveBeenCalled();
});

it("allows an exact retry after an uncertain response without dispatching a notice", async () => {
  const logs = jest.spyOn(console, "error").mockImplementation(() => {});
  rpcResult.mockResolvedValueOnce({ data: null, error: { code: "PGRST116" } })
    .mockResolvedValueOnce({ data: { ...scheduledRow, outcome: "already_scheduled" }, error: null });
  try {
    await expect(scheduleJob(request)).resolves.toEqual({
      success: false,
      error: "Couldn’t confirm the visit. Please try again.",
    });
    await expect(scheduleJob(request)).resolves.toEqual({ success: true });
    expect(after).not.toHaveBeenCalled();
  } finally {
    logs.mockRestore();
  }
});

it("refreshes the booking without dispatching email when the persisted preference is off", async () => {
  rpcResult.mockResolvedValue({
    data: { ...scheduledRow, email_enabled: false },
    error: null,
  });

  await expect(scheduleJob(request)).resolves.toEqual({ success: true });

  expect(after).not.toHaveBeenCalled();
  expect(dispatchNotificationChannels).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/bookings/${request.bookingId}`);
});
