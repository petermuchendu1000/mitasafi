/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { publishBuildingNotice, withdrawBuildingNotice } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actorId = "d527a09f-50b8-4481-886f-396b202de2b6";
const buildingId = "143cebb0-7abe-4ba7-8bc1-188453e6a4ca";
const noticeId = "e22b329f-c6e3-4dcc-96de-f114ad30ec01";
const input = {
  requestKey: "571abb83-4143-433c-8551-ad08035fe2d3",
  title: "  Water maintenance  ",
  body: "The water supply will pause.\r\nService returns at noon.  ",
};
const getUser = jest.fn();
const rpc = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actorId } } });
  jest.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never);
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

test.each(["published", "existing"])("binds %s to the authenticated owner and refreshes the board", async (outcome) => {
  rpc.mockResolvedValueOnce({ data: { outcome, notice_id: noticeId } });

  await expect(publishBuildingNotice(buildingId, input)).resolves.toEqual({ outcome, noticeId });
  expect(rpc).toHaveBeenCalledWith("publish_building_notice", {
    p_actor: actorId,
    p_property_id: buildingId,
    p_request_key: input.requestKey,
    p_title: "Water maintenance",
    p_body: "The water supply will pause.\nService returns at noon.",
  });
  expect(revalidatePath).toHaveBeenCalledWith(`/dashboard/landlord/buildings/${buildingId}/notices`);
});

test("rejects invalid text and signed-out withdrawal before making admin requests", async () => {
  await expect(publishBuildingNotice(buildingId, { ...input, body: "x".repeat(1001) })).resolves.toEqual({ outcome: "invalid" });
  getUser.mockResolvedValueOnce({ data: { user: null } });
  await expect(withdrawBuildingNotice(buildingId, noticeId)).resolves.toEqual({ outcome: "not_available" });

  expect(createAdminClient).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("passes only exact target identifiers and never exposes diagnostic content", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "withdrawn", notice_id: noticeId } });
  rpc.mockResolvedValueOnce({ error: { message: "private-upstream-details" } });

  await expect(withdrawBuildingNotice(buildingId, noticeId)).resolves.toEqual({ outcome: "withdrawn", noticeId });
  expect(rpc).toHaveBeenCalledWith("withdraw_building_notice", {
    p_actor: actorId,
    p_property_id: buildingId,
    p_notice_id: noticeId,
  });
  await expect(publishBuildingNotice(buildingId, input)).resolves.toEqual({ outcome: "error" });
  expect(revalidatePath).toHaveBeenCalledTimes(1);
});
