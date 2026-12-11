import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { withdrawApplication } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const applicant = "30000000-0000-4000-8000-000000000001";
const application = "30000000-0000-4000-8000-000000000002";
const otherApplication = "30000000-0000-4000-8000-000000000003";
const getUser = jest.fn();
const from = jest.fn();
const update = jest.fn();
const eq = jest.fn();
const select = jest.fn();
const maybeSingle = jest.fn();

function confirmation() {
  const form = new FormData();
  form.set("withdraw", "confirm");
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: applicant } }, error: null });
  from.mockReturnValue({ update });
  update.mockReturnValue({ eq });
  eq.mockReturnValue({ eq, select });
  select.mockReturnValue({ maybeSingle });
  maybeSingle.mockResolvedValue({
    data: { id: application, status: "withdrawn" },
    error: null,
  });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

it.each(["new", "reviewing", "shortlisted", "approved"])(
  "withdraws a %s application only as its authenticated applicant",
  async (status) => {
    await expect(
      withdrawApplication(application, status, {}, confirmation()),
    ).resolves.toEqual({ withdrawn: true });
    expect(from).toHaveBeenCalledWith("rental_applications");
    expect(update).toHaveBeenCalledWith({ status: "withdrawn" });
    expect(eq.mock.calls).toEqual([
      ["id", application],
      ["applicant_id", applicant],
      ["status", status],
    ]);
    expect(select).toHaveBeenCalledWith("id,status");
  expect(jest.mocked(revalidatePath).mock.calls).toEqual([
      ["/dashboard/applications"],
      ["/dashboard/landlord/applications"],
    ]);
  },
);

it("requires a valid id and an eligible displayed status and explicit confirmation", async () => {
  await expect(
    withdrawApplication("missing", "reviewing", {}, confirmation()),
  ).resolves.toMatchObject({ reason: "changed" });
  await expect(
    withdrawApplication(application, "rejected", {}, confirmation()),
  ).resolves.toMatchObject({ reason: "changed" });
  await expect(
    withdrawApplication(application, "withdrawn", {}, confirmation()),
  ).resolves.toMatchObject({ reason: "changed" });
  await expect(
    withdrawApplication(application, "new", {}, new FormData()),
  ).resolves.toMatchObject({ error: expect.stringContaining("Confirm") });
  expect(createClient).not.toHaveBeenCalled();
});

it("requires authentication before reading or writing application records", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(
    withdrawApplication(application, "new", {}, confirmation()),
  ).resolves.toMatchObject({ reason: "sign-in" });
  expect(from).not.toHaveBeenCalled();
});

it("returns the same safe refresh message for a missing row or a concurrent change", async () => {
  maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  const missing = await withdrawApplication(
    otherApplication,
    "reviewing",
    {},
    confirmation(),
  );
  expect(missing).toMatchObject({ reason: "changed" });
  maybeSingle.mockResolvedValueOnce({
    data: null,
    error: { code: "P0001", message: "internal trigger detail" },
  });
  await expect(
    withdrawApplication(application, "reviewing", {}, confirmation()),
  ).resolves.toEqual(missing);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("reports a transport failure or mismatched mutation result without claiming success", async () => {
  maybeSingle.mockRejectedValueOnce(new Error("transient"));
  const failed = await withdrawApplication(
    application,
    "reviewing",
    {},
    confirmation(),
  );
  expect(failed).toEqual({
    error: expect.stringContaining("couldn’t confirm"),
  });
  maybeSingle.mockResolvedValueOnce({
    data: { id: otherApplication, status: "withdrawn" },
    error: null,
  });
  await expect(
    withdrawApplication(application, "reviewing", {}, confirmation()),
  ).resolves.toEqual(failed);
  expect(revalidatePath).not.toHaveBeenCalled();
});
