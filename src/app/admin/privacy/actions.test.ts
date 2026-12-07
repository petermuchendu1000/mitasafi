/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { completeAdminPrivacyRequest } from "@/lib/services/admin-privacy";
import { completePrivacyRequest } from "./actions";
import { privacyStage, requestDeadline } from "./privacy-view";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));
jest.mock("@/lib/services/admin-privacy", () => ({
  completeAdminPrivacyRequest: jest.fn(),
}));

const id = "9de1f097-8af6-4793-8e22-2d079d5b92b7";
const requested = "2026-12-04T12:00:00.000Z";

function confirmation(value: string) {
  const form = new FormData();
  form.set("confirmation", value);
  form.set("reference", "OTHER-CASE");
  return form;
}

beforeEach(() => jest.clearAllMocks());

test("requires exact confirmation before attempting erasure", async () => {
  expect(
    await completePrivacyRequest(id, requested, {}, confirmation("erase")),
  ).toMatchObject({ error: expect.any(String) });
  expect(completeAdminPrivacyRequest).not.toHaveBeenCalled();
});

test.each(["success", "already_completed"] as const)(
  "refreshes the canonical receipt after %s",
  async (result) => {
    jest.mocked(completeAdminPrivacyRequest).mockResolvedValue(result);
    await expect(
      completePrivacyRequest(id, requested, {}, confirmation("ERASE")),
    ).rejects.toThrow("redirect");
    expect(completeAdminPrivacyRequest).toHaveBeenCalledWith({
      id,
      expectedRequest: requested,
      confirmation: "ERASE",
      reference: `PR-${id}`,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/privacy");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
    expect(redirect).toHaveBeenCalledWith(`/admin/privacy/${id}`);
  },
);

test.each(["stale", "protected_admin", "error"] as const)(
  "requires a reload after %s",
  async (result) => {
    jest.mocked(completeAdminPrivacyRequest).mockResolvedValue(result);
    expect(
      await completePrivacyRequest(id, requested, {}, confirmation("ERASE")),
    ).toMatchObject({ reload: true });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  },
);

test("uses the watchdog's 24 and 48 hour boundaries on the dashboard", () => {
  const pending = { requested_at: requested, erased_at: null };
  expect(
    privacyStage(pending, Date.parse("2026-12-05T11:59:59.999Z")).label,
  ).toBe("Pending");
  expect(
    privacyStage(pending, Date.parse("2026-12-05T12:00:00.000Z")).label,
  ).toBe("Due soon");
  expect(requestDeadline(requested)).toBe("2026-12-06T12:00:00.000Z");
  expect(
    privacyStage(pending, Date.parse(requestDeadline(requested))).label,
  ).toBe("Overdue");
  expect(
    privacyStage({ requested_at: null, erased_at: null }, Date.parse(requested))
      .label,
  ).toBe("Check request date");
});
