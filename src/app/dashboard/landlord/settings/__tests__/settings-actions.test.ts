import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { saveLandlordSettings } from "../actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const landlordId = "00000000-0000-4000-8000-000000000001";

function database({
  startsOn = null,
  billingError = false,
  signedIn = true,
}: {
  startsOn?: string | null;
  billingError?: boolean;
  signedIn?: boolean;
} = {}) {
  const billing = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: startsOn ? { starts_on: startsOn } : null,
      error: billingError ? { message: "Read failed" } : null,
    }),
  };
  const upsert = jest.fn().mockResolvedValue({ error: null });
  const from = jest.fn((table: string) =>
    table === "landlord_rent_billing" ? billing : { upsert },
  );
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: jest.fn().mockResolvedValue({
        data: { user: signedIn ? { id: landlordId } : null },
      }),
    },
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { billing, from, upsert };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-12T09:00:00Z"));
});

afterEach(() => {
  jest.useRealTimers();
});

it("writes only active preferences without querying billing for other settings", async () => {
  const { from, upsert } = database();
  expect(await saveLandlordSettings({
    accept_partial_payment: false,
    enable_staff_access: true,
    landlord_id: "another-landlord",
    enable_chat: true,
    mpesa_fee_payer: "tenant",
    late_fee_enabled: true,
  })).toEqual({ success: true });

  expect(from.mock.calls).toEqual([["landlord_settings"]]);
  expect(upsert).toHaveBeenCalledWith(
    { landlord_id: landlordId, accept_partial_payment: false, enable_staff_access: true },
    { onConflict: "landlord_id" },
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/settings");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/users");
});

it("leaves dormant values untouched and requires an authenticated account", async () => {
  const dormant = database();
  expect(await saveLandlordSettings({ enable_chat: true })).toEqual({
    success: false,
    error: "Nothing to change.",
  });
  expect(dormant.from).not.toHaveBeenCalled();

  const signedOut = database({ signedIn: false });
  expect(await saveLandlordSettings({ accept_partial_payment: false })).toEqual({
    success: false,
    error: "You need to be signed in.",
  });
  expect(signedOut.from).not.toHaveBeenCalled();
});

it.each([true, false])("saves an explicit resident messages setting (%s)", async (enabled) => {
  const { from, upsert } = database();

  expect(await saveLandlordSettings({ lease_messaging_enabled: enabled, enable_chat: !enabled })).toEqual({ success: true });
  expect(from.mock.calls).toEqual([["landlord_settings"]]);
  expect(upsert).toHaveBeenCalledWith(
    { landlord_id: landlordId, lease_messaging_enabled: enabled },
    { onConflict: "landlord_id" },
  );
});

it.each([null, "2027-01-01"])(
  "saves the legacy summary before billing begins (%s)",
  async (startsOn) => {
    const { billing, upsert } = database({ startsOn });
    expect(await saveLandlordSettings({ overdue_summary_day_2: 15 })).toEqual({
      success: true,
    });
    expect(billing.eq).toHaveBeenCalledWith("landlord_id", landlordId);
    expect(upsert).toHaveBeenCalledWith(
      { landlord_id: landlordId, overdue_summary_day_2: 15 },
      { onConflict: "landlord_id" },
    );
    expect(revalidatePath).not.toHaveBeenCalledWith("/dashboard/landlord/users");
  },
);

it.each([
  { startsOn: "2026-12-01", error: /Open Rent overview/ },
  { billingError: true, error: /Could not check automatic rent billing/ },
])("rejects obsolete summary edits when billing has started or cannot be checked", async ({ error, ...billing }) => {
  const { upsert } = database(billing);
  expect(await saveLandlordSettings({ notify_overdue_summary: false })).toEqual({
    success: false,
    error: expect.stringMatching(error),
  });
  expect(upsert).not.toHaveBeenCalled();
});
