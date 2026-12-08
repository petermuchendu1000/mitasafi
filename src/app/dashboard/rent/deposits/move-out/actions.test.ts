/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { respondToMoveOut } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "09104b46-2743-44e9-b2da-053058723ba6";
const statement = "1ddbeb78-0b76-4b24-8050-d1eed095fbb3";
const database = jest.fn();
const rpc = jest.fn();

function form(action: string, reason?: string) {
  const values = new FormData();
  values.set("action", action);
  if (reason !== undefined) values.set("reason", reason);
  values.set("p_actor_id", "injected identity");
  return values;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: actor } }, error: null }),
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: database });
});

test("uses the signed-in actor and retains a normalized private reason on only the chosen version", async () => {
  database.mockResolvedValueOnce({
    data: { outcome: "changes_requested", id: statement },
    error: null,
  });
  expect(
    await respondToMoveOut(
      statement,
      {},
      form("request_changes", "  Review keys.\r\nI returned both.  "),
    ),
  ).toEqual({ message: "Your request was shared with your landlord." });
  expect(rpc).toHaveBeenCalledWith("decide_lease_move_out_settlement", {
    p_actor_id: actor,
    p_statement_id: statement,
    p_action: "request_changes",
    p_reason: "Review keys.\nI returned both.",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/deposits/move-out",
  );
});

test("rejects invalid reviews and gives stale versions a refresh path", async () => {
  expect(
    await respondToMoveOut(statement, {}, form("request_changes", " ")),
  ).toHaveProperty("error");
  expect(
    await respondToMoveOut(
      statement,
      {},
      form("accept", "comment on acceptance"),
    ),
  ).toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  database.mockResolvedValueOnce({ data: { outcome: "changed" }, error: null });
  expect(await respondToMoveOut(statement, {}, form("accept"))).toEqual({
    error:
      "The lease or deposit details changed. Request an updated statement before accepting.",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/rent/deposits/move-out",
  );
});

test("keeps disputed or unknown response failures generic", async () => {
  database.mockResolvedValueOnce({
    data: { outcome: "unavailable", id: statement },
    error: null,
  });
  expect(await respondToMoveOut(statement, {}, form("accept"))).toHaveProperty(
    "error",
    expect.stringContaining("Couldn’t confirm"),
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});
