/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { saveRentDelivery } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/notifications/rent-provider", () => ({
  enabledRentNoticeChannels: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const rpc = jest.fn();
const getUser = jest.fn();

function fields(...channels: string[]) {
  const form = new FormData();
  channels.forEach((channel) => form.append("channel", channel));
  form.set("p_actor_id", "foreign-user");
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(enabledRentNoticeChannels).mockReturnValue(["email"]);
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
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

test("persists a single explicit configured choice against the signed actor", async () => {
  rpc.mockResolvedValue({
    data: {
      channel: "email",
      notices: [],
      available_channels: ["in_app", "email"],
    },
    error: null,
  });
  expect(await saveRentDelivery({}, fields("email"))).toEqual({
    savedChannel: "email",
  });
  expect(rpc).toHaveBeenCalledWith("set_my_rent_notice_channel", {
    p_actor_id: actor,
    p_channel: "email",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent/updates");
});

test("rejects wrong, duplicate, or unavailable options without writing", async () => {
  for (const values of [["unknown"], ["email", "in_app"], ["whatsapp"], []]) {
    expect(await saveRentDelivery({}, fields(...values))).toHaveProperty(
      "error",
    );
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("lets the signed renter return to in-app delivery even with all providers off", async () => {
  jest.mocked(enabledRentNoticeChannels).mockReturnValue([]);
  rpc.mockResolvedValue({
    data: { channel: "in_app", available_channels: ["in_app"], notices: [] },
    error: null,
  });
  expect(await saveRentDelivery({}, fields("in_app"))).toEqual({
    savedChannel: "in_app",
  });
  expect(rpc).toHaveBeenCalledWith("set_my_rent_notice_channel", {
    p_actor_id: actor,
    p_channel: "in_app",
  });
});

test("requires a valid session and current verified-contact consent at save time", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect(await saveRentDelivery({}, fields("email"))).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await saveRentDelivery({}, fields("email"))).toMatchObject({
    error: expect.stringContaining("unavailable"),
  });
  rpc.mockResolvedValueOnce({
    data: { channel: "in_app", available_channels: ["in_app"], notices: [] },
    error: null,
  });
  expect(await saveRentDelivery({}, fields("email"))).toHaveProperty("error");
  expect(revalidatePath).not.toHaveBeenCalled();
});
