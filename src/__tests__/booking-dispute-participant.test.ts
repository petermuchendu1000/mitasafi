/** @jest-environment node */
import { getDisputeForBooking } from "@/app/dashboard/bookings/[id]/dispute/actions";

const booking = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const participant = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const adminClient = jest.fn();
const cachedUser = jest.fn();
const participantQuery = {
  from: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  order: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};

jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: () => cachedUser(),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => participantQuery,
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminClient(),
}));
jest.mock("@/lib/notifications/triggers", () => ({}));

beforeEach(() => {
  jest.clearAllMocks();
  cachedUser.mockResolvedValue({ user: { id: participant } });
});

it("reads the public confirmation date using the participant session", async () => {
  const confirmedAt = "2026-12-11T22:10:00Z";
  participantQuery.maybeSingle.mockResolvedValue({
    data: {
      refund_status: "processed",
      refund_amount: 2400.25,
      refund_confirmed_at: confirmedAt,
    },
    error: null,
  });

  expect(await getDisputeForBooking(booking)).toMatchObject({
    dispute: {
      refund_status: "processed",
      refund_amount: 2400.25,
      refund_confirmed_at: confirmedAt,
    },
  });
  expect(participantQuery.from).toHaveBeenCalledWith("booking_disputes");
  expect(participantQuery.eq).toHaveBeenCalledWith("booking_id", booking);
  const projection = participantQuery.select.mock.calls[0][0] as string;
  expect(
    projection
      .split(",")
      .map((column) => column.trim())
      .filter((column) => column.startsWith("refund_")),
  ).toEqual([
    "refund_amount",
    "refund_status",
    "refund_review_reason",
    "refund_confirmed_at",
  ]);
  expect(projection).not.toContain("*");
  expect(adminClient).not.toHaveBeenCalled();
});

it("returns no refund details when the participant session is missing", async () => {
  cachedUser.mockResolvedValue({ user: null });

  expect(await getDisputeForBooking(booking)).toEqual({
    dispute: null,
    error: "Please sign in.",
  });
  expect(participantQuery.from).not.toHaveBeenCalled();
  expect(adminClient).not.toHaveBeenCalled();
});
