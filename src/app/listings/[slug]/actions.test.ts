import { revalidatePath } from "next/cache";
import { notifyApplicationSubmitted } from "@/lib/notifications/emit";
import { createClient } from "@/lib/supabase/server";
import { submitRentalApplication } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/notifications/emit", () => ({ notifyApplicationSubmitted: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const input = {
  listingId: "33a56e88-1c9d-47b7-84ff-c8efc43d91e4",
  fullName: " Example Applicant ",
  phone: "0712345678",
  email: null,
  occupation: null,
  employer: null,
  monthlyIncome: null,
  householdSize: null,
  moveInDate: null,
  leaseMonths: null,
  message: null,
};
const applicationId = "f128be2d-690e-43fb-bd4e-6a2c22b7f443";

function mockInsert(
  data: { id: string } | null,
  error: { code: string } | null = null,
  listing: { status: string; intent: string | null } = { status: "active", intent: "rent" },
) {
  const query = {
    insert: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error }),
  };
  const listingQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { id: input.listingId, ...listing },
      error: null,
    }),
  };
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: "applicant" } } }) },
    from: jest.fn((table: string) => table === "listings" ? listingQuery : query),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return query;
}

beforeEach(() => jest.clearAllMocks());

it("returns only the confirmed application identifier and refreshes both views", async () => {
  const insert = mockInsert({ id: applicationId });

  await expect(submitRentalApplication(input)).resolves.toEqual({ success: true, applicationId });
  expect(insert.select).toHaveBeenCalledWith("id");
  expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({
    listing_id: input.listingId,
    full_name: "Example Applicant",
  }));
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/applications");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/applications");
  expect(notifyApplicationSubmitted).toHaveBeenCalledTimes(1);
});

it.each([
  { status: "active", intent: "sale" },
  { status: "archived", intent: "rent" },
])("rejects a $intent $status listing before inserting an application", async (listing) => {
  const insert = mockInsert({ id: applicationId }, null, listing);

  await expect(submitRentalApplication(input)).resolves.toEqual({
    success: false,
    error: "This listing is not accepting rental applications.",
  });
  expect(insert.insert).not.toHaveBeenCalled();
  expect(notifyApplicationSubmitted).not.toHaveBeenCalled();
});

it.each([null, { code: "23505" }])("offers existing application history after an unconfirmed or duplicate insert", async (error) => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  mockInsert(null, error);

  try {
    await expect(submitRentalApplication(input)).resolves.toMatchObject({
      success: false,
      checkApplications: true,
    });
    expect(notifyApplicationSubmitted).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
