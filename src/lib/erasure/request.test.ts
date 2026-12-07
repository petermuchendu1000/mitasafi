/** @jest-environment node */

import type { User } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestAccountDeletion } from "@/app/dashboard/settings/actions";
import { requestLandlordAccountDeletion } from "@/app/dashboard/landlord/settings/actions";
import { requestProviderAccountDeletion } from "@/app/dashboard/provider/settings/actions";

jest.mock("server-only", () => ({}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const id = "29eb7392-cdc6-4a91-bc3b-c00b052aee2a";
const rpc = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id } as User, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test.each([
  requestAccountDeletion,
  requestLandlordAccountDeletion,
  requestProviderAccountDeletion,
])(
  "%p registers a request for the verified session account",
  async (action) => {
    rpc.mockResolvedValue({ data: "requested", error: null });

    expect(await action("DELETE")).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("request_my_account_erasure", {
      p_subject_id: id,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/privacy");
  },
);

it("treats a previous submission as a successful request", async () => {
  rpc.mockResolvedValue({ data: "already_requested", error: null });
  expect(await requestProviderAccountDeletion("DELETE")).toEqual({
    success: true,
  });
});

it("refuses requests without confirmation or a verified session", async () => {
  expect(await requestLandlordAccountDeletion("delete")).toMatchObject({
    success: false,
  });
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: null, error: "No session" });
  expect(await requestAccountDeletion("DELETE")).toMatchObject({
    success: false,
  });
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id, is_anonymous: true } as User,
    error: null,
  });
  expect(await requestProviderAccountDeletion("DELETE")).toMatchObject({
    success: false,
  });
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});
