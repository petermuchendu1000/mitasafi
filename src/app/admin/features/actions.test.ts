/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { saveAdminFeatureFlag } from "@/lib/services/admin-feature-flags";
import { changeRollout } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));
jest.mock("@/lib/services/admin-feature-flags", () => ({
  saveAdminFeatureFlag: jest.fn(),
}));

const key = "provider_comparison";
const detail = `/admin/features/${key}`;

function rolloutForm(percentage = "25", reason = "Pilot provider comparison") {
  const form = new FormData();
  form.set("enabled", "yes");
  form.set("percentage", percentage);
  form.set("reason", reason);
  return form;
}

beforeEach(() => jest.clearAllMocks());

test.each([
  rolloutForm("101"),
  rolloutForm("0.5"),
  rolloutForm("25", "Line one\nLine two"),
])("rejects invalid input before writing", async (form) => {
  expect(await changeRollout(key, 7, {}, form)).toMatchObject({
    error: expect.any(String),
  });
  expect(saveAdminFeatureFlag).not.toHaveBeenCalled();
});

test.each(["updated", "unchanged"] as const)(
  "refreshes the admin and public views for a confirmed %s save",
  async (outcome) => {
    jest.mocked(saveAdminFeatureFlag).mockResolvedValue(outcome);
    const form = rolloutForm();
    form.delete("enabled");

    await expect(changeRollout(key, 7, {}, form)).rejects.toThrow("redirect");
    expect(saveAdminFeatureFlag).toHaveBeenCalledWith({
      key,
      revision: 7,
      enabled: false,
      percentage: 25,
      reason: "Pilot provider comparison",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/features");
    expect(revalidatePath).toHaveBeenCalledWith(detail);
    expect(revalidatePath).toHaveBeenCalledWith("/services/browse");
    expect(redirect).toHaveBeenCalledWith(detail);
  },
);

test("stale edits prompt a reload without reporting a successful save", async () => {
  jest.mocked(saveAdminFeatureFlag).mockResolvedValue("stale");

  expect(await changeRollout(key, 7, {}, rolloutForm())).toMatchObject({
    stale: true,
    error: expect.any(String),
  });
  expect(revalidatePath).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});

test.each([
  { enabled: true, forgedPercentage: "12" },
  { enabled: false, forgedPercentage: null },
])(
  "saves Account data as a site-wide switch with enabled=$enabled",
  async ({ enabled, forgedPercentage }) => {
    const accountDataKey = "account_data_export";
    const accountDataDetail = `/admin/features/${accountDataKey}`;
    const form = new FormData();
    if (enabled) form.set("enabled", "yes");
    if (forgedPercentage) form.set("percentage", forgedPercentage);
    form.set("reason", "Update Account data availability");
    jest.mocked(saveAdminFeatureFlag).mockResolvedValue("updated");

    await expect(changeRollout(accountDataKey, 2, {}, form)).rejects.toThrow(
      "redirect",
    );
    expect(saveAdminFeatureFlag).toHaveBeenCalledWith({
      key: accountDataKey,
      revision: 2,
      enabled,
      percentage: 100,
      reason: "Update Account data availability",
    });
    expect(jest.mocked(revalidatePath).mock.calls).toEqual([
      ["/admin/features"],
      [accountDataDetail],
      ["/dashboard/account-data"],
      ["/dashboard/settings"],
      ["/dashboard/provider/settings"],
      ["/dashboard/landlord/settings"],
    ]);
    expect(redirect).toHaveBeenCalledWith(accountDataDetail);
  },
);
