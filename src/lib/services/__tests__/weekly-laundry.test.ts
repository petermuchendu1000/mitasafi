/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { createWeeklyLaundryForCustomer, readWeeklyLaundryForCustomer } from "../weekly-laundry";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "2b9920e8-0de8-4a91-851d-71e5d549b32a";
const booking = "f248c780-8a3e-4280-b2a4-a9608c9fcc5b";
const series = "fa50d658-f656-472a-a346-f7b27486c086";
const rpc = jest.fn();
const startingFlag = process.env.WEEKLY_LAUNDRY_ENABLED;
const request = {
  providerServiceId: "17094bb3-e129-4c36-a615-a2c9f875745f",
  requestKey: "9238209d-cd21-46e9-b2b1-ce76ff73c675",
  address: { addressLine1: "Acacia Court", city: "Juja", saveLocation: true },
  occurrences: 4,
  quantity: 3.25,
  itemDescription: "Wash and fold",
  pickupStart: "2099-01-05T09:00:00+03:00",
  pickupEnd: "2099-01-05T10:00:00+03:00",
  returnStart: "2099-01-05T13:00:00+03:00",
  returnEnd: "2099-01-05T14:00:00+03:00",
  acknowledgedRisk: true,
};

beforeEach(() => {
  jest.resetAllMocks();
  process.env.WEEKLY_LAUNDRY_ENABLED = "true";
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
});

afterEach(() => {
  if (startingFlag === undefined) delete process.env.WEEKLY_LAUNDRY_ENABLED;
  else process.env.WEEKLY_LAUNDRY_ENABLED = startingFlag;
});

it("passes the verified actor and one inline address only to the atomic weekly request", async () => {
  rpc.mockResolvedValue({ data: { outcome: "existing", booking_id: booking, series_id: series }, error: null });
  await expect(createWeeklyLaundryForCustomer(actor, request)).resolves.toEqual({
    success: true, bookingId: booking, seriesId: series,
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("create_weekly_household_laundry", expect.objectContaining({
    p_customer_id: actor,
    p_request_key: request.requestKey,
    p_location_id: null,
    p_new_location: expect.objectContaining({ address_line1: "Acacia Court", city: "Juja", is_saved: true }),
    p_acknowledged_risk: true,
  }));
});

it("fails closed for mismatched address inputs and visits outside the agreed duration", async () => {
  await expect(createWeeklyLaundryForCustomer(actor, {
    ...request, locationId: "2433bb43-5812-4b41-84aa-234e697e00d1",
  })).resolves.toMatchObject({ success: false, status: 400 });
  await expect(createWeeklyLaundryForCustomer(actor, { ...request, occurrences: 13 }))
    .resolves.toMatchObject({ success: false, status: 400 });
  expect(rpc).not.toHaveBeenCalled();
});

it("reports a changed enrollment separately from an uncertain acknowledgement", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "conflict" }, error: null })
    .mockResolvedValueOnce({ data: null, error: { code: "NETWORK" } });
  await expect(createWeeklyLaundryForCustomer(actor, request))
    .resolves.toMatchObject({ status: 409, restartRequired: true });
  await expect(createWeeklyLaundryForCustomer(actor, request))
    .resolves.toMatchObject({ status: 503, retrySafe: true });
});

it("keeps the owner history accessible while the creation flag is paused", async () => {
  process.env.WEEKLY_LAUNDRY_ENABLED = "false";
  await expect(createWeeklyLaundryForCustomer(actor, request)).resolves.toMatchObject({ status: 503 });
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockResolvedValue({ data: [], error: null });
  await expect(readWeeklyLaundryForCustomer(actor)).resolves.toEqual([]);
  expect(rpc).toHaveBeenCalledWith("read_weekly_household_laundry", { p_customer_id: actor });
});
