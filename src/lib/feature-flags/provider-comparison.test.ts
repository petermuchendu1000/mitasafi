/** @jest-environment node */

import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { providerComparisonFlag } from "./definitions";
import { isProviderComparisonEnabled } from "./provider-comparison";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/headers", () => ({ cookies: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const maybeSingle = jest.fn();
const abortSignal = jest.fn(() => ({ maybeSingle }));
const eq = jest.fn(() => ({ abortSignal }));
const select = jest.fn(() => ({ eq }));
const from = jest.fn(() => ({ select }));
const getAll = jest.fn();

const includedAccount = "00000000-0000-4000-8000-000000000002";
const excludedAccount = "00000000-0000-4000-8000-000000000001";
const accountCookie = {
  name: "sb-local-project-auth-token.0",
  value: "fixture",
};

function setRollout(enabled: boolean | null, percentage: number | null) {
  maybeSingle.mockResolvedValue({
    data: { is_enabled: enabled, rollout_percentage: percentage },
    error: null,
  });
}

function setUser(id: string, anonymous = false) {
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id, is_anonymous: anonymous } as User,
    error: null,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(cookies)
    .mockResolvedValue({ getAll } as unknown as Awaited<
      ReturnType<typeof cookies>
    >);
  getAll.mockReturnValue([]);
  setRollout(true, 100);
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: null, error: "No session" });
});

test("reads only registered rollout fields and leaves guests in a full rollout", async () => {
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);
  expect(from).toHaveBeenCalledWith("feature_flags");
  expect(select).toHaveBeenCalledWith("is_enabled,rollout_percentage");
  expect(eq).toHaveBeenCalledWith("flag_key", providerComparisonFlag.key);
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(cookies).not.toHaveBeenCalled();
  expect(getCachedUser).not.toHaveBeenCalled();
});

test.each([
  [false, 100],
  [false, null],
  [true, 0],
] as const)(
  "hides an off flag or zero rollout without looking up auth (%s, %s)",
  async (enabled, percentage) => {
    setRollout(enabled, percentage);
    getAll.mockReturnValue([accountCookie]);
    await expect(isProviderComparisonEnabled()).resolves.toBe(false);
    expect(cookies).not.toHaveBeenCalled();
    expect(getCachedUser).not.toHaveBeenCalled();
  },
);

test("keeps the existing comparison UI when configuration is missing or unavailable", async () => {
  maybeSingle
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: null, error: { code: "503" } })
    .mockRejectedValueOnce(new Error("Offline"));
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(isProviderComparisonEnabled()).resolves.toBe(true);
  }
  expect(getCachedUser).not.toHaveBeenCalled();
});

test("keeps the default for an incomplete legacy row", async () => {
  setRollout(true, null);
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);
  expect(getCachedUser).not.toHaveBeenCalled();
});

test("preserves a valid legacy percentage when enabled was unset", async () => {
  setRollout(null, 25);
  getAll.mockReturnValue([accountCookie]);
  setUser(excludedAccount);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
});

test("excludes logged-out visitors without attempting verification in a partial rollout", async () => {
  setRollout(true, 50);
  getAll.mockReturnValue([
    { name: "sb-local-project-auth-token-code-verifier", value: "fixture" },
    { name: "landing-theme", value: "fixture" },
  ]);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  expect(getCachedUser).not.toHaveBeenCalled();
});

test("keeps a named account's assignment consistent and increases coverage monotonically", async () => {
  getAll.mockReturnValue([accountCookie]);
  setUser(includedAccount);
  setRollout(true, 5);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  setRollout(true, 10);
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);
  setRollout(true, 50);
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);

  setUser(excludedAccount);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  setRollout(true, 90);
  await expect(isProviderComparisonEnabled()).resolves.toBe(true);
});

test("requires a verified, named account for a partial rollout", async () => {
  setRollout(true, 50);
  getAll.mockReturnValue([accountCookie]);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  setUser(includedAccount, true);
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  setUser("invalid-identity");
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
  jest
    .mocked(getCachedUser)
    .mockRejectedValueOnce(new Error("Auth unavailable"));
  await expect(isProviderComparisonEnabled()).resolves.toBe(false);
});
