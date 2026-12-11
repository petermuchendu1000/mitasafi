import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { recordApplicationDecision } from "../actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const applicationId = "f128be2d-690e-43fb-bd4e-6a2c22b7f443";
const landlordId = "99e07eae-cc96-4094-8566-c6aafc195318";

function mockWrite(data: { id: string; status: string } | null) {
  const result = { data, error: null };
  const query = {
    ...result,
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue(result),
  };
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: landlordId } } }) },
    from: jest.fn().mockReturnValue(query),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return query;
}

beforeEach(() => jest.clearAllMocks());

it("reports a stale application instead of claiming a zero-row decision succeeded", async () => {
  mockWrite(null);
  const result = await recordApplicationDecision(applicationId, "reviewing", "approved", "Example note");

  expect(result).toMatchObject({ success: false, stale: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("confirms the persisted decision with the displayed status and owner as guards", async () => {
  const query = mockWrite({ id: applicationId, status: "approved" });

  await expect(recordApplicationDecision(applicationId, "reviewing", "approved", " Example note ")).resolves.toEqual({ success: true });
  expect(query.update).toHaveBeenCalledWith({ status: "approved", landlord_notes: "Example note" });
  expect(query.eq.mock.calls).toEqual([
    ["id", applicationId],
    ["landlord_id", landlordId],
    ["status", "reviewing"],
  ]);
  expect(query.select).toHaveBeenCalledWith("id, status");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/applications");
});
