/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rentBillingStartOptions } from "./billing-setup-dates";
import { enableRentBilling } from "./billing-actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const rpc = jest.fn();
const getUser = jest.fn();
const actorId = "10000000-0000-4000-8000-000000000001";
function request(month: string) {
  const form = new FormData();
  form.set("firstMonth", month);
  return form;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-31T21:30:00Z"));
  getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

afterEach(() => jest.useRealTimers());

test("offers current and next months in Nairobi, including year rollover", async () => {
  expect(rentBillingStartOptions("2026-12-31")).toEqual([
    "2026-12-01",
    "2027-01-01",
  ]);
  expect(await enableRentBilling({}, request("2026-12-01"))).toHaveProperty(
    "error",
  );
  expect(rpc).not.toHaveBeenCalled();
});

test("accepts the owner's persisted schedule and refreshes the rent overview", async () => {
  rpc.mockResolvedValueOnce({ data: { starts_on: "2027-02-01" }, error: null });
  expect(await enableRentBilling({}, request("2027-02-01"))).toEqual({
    startsOn: "2027-02-01",
  });
  expect(rpc).toHaveBeenCalledWith("activate_landlord_rent_billing", {
    p_actor_id: actorId,
    p_first_period: "2027-02-01",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/rent");
});

test("does not call the private billing RPC without a verified session", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect(await enableRentBilling({}, request("2027-01-01"))).toEqual({
    error: "Sign in to turn on rent billing.",
  });
  expect(rpc).not.toHaveBeenCalled();
});

test("shows a retry message when the database refuses activation", async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect(await enableRentBilling({}, request("2027-01-01"))).toEqual({
    error: "Couldn’t turn on rent billing. Try again.",
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});
