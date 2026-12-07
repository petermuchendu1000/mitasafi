/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { isAccountDataExportEnabled } from "./account-data-export";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const maybeSingle = jest.fn();
const abortSignal = jest.fn(() => ({ maybeSingle }));
const equals = jest.fn(() => ({ abortSignal }));
const select = jest.fn(() => ({ eq: equals }));
const from = jest.fn(() => ({ select }));

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test.each([
  null,
  { is_enabled: false, rollout_percentage: 100 },
  { is_enabled: null, rollout_percentage: 100 },
  { is_enabled: true, rollout_percentage: 50 },
  { is_enabled: true, rollout_percentage: null },
])("stays off without an explicit whole activation (%j)", async (data) => {
  maybeSingle.mockResolvedValue({ data, error: null });
  await expect(isAccountDataExportEnabled()).resolves.toBe(false);
});

test("reads the current account data flag and honors a subsequent disable", async () => {
  maybeSingle.mockResolvedValueOnce({
    data: { is_enabled: true, rollout_percentage: 100 },
    error: null,
  });
  maybeSingle.mockResolvedValueOnce({
    data: { is_enabled: false, rollout_percentage: 100 },
    error: null,
  });

  await expect(isAccountDataExportEnabled()).resolves.toBe(true);
  await expect(isAccountDataExportEnabled()).resolves.toBe(false);
  expect(from).toHaveBeenCalledWith("feature_flags");
  expect(equals).toHaveBeenCalledWith("flag_key", "account_data_export");
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
});

test("stays off when the settings read fails", async () => {
  maybeSingle.mockResolvedValueOnce({
    data: { is_enabled: true, rollout_percentage: 100 },
    error: { code: "503" },
  });
  maybeSingle.mockRejectedValueOnce(new Error("Temporary failure"));

  await expect(isAccountDataExportEnabled()).resolves.toBe(false);
  await expect(isAccountDataExportEnabled()).resolves.toBe(false);
});
