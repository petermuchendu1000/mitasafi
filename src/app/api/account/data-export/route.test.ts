/** @jest-environment node */

import { getCachedUser } from "@/lib/cache/queries";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/feature-flags/account-data-export", () => ({
  isAccountDataExportEnabled: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "http://localhost:4000";
const userId = "8d22faf4-c6fd-4305-b3f5-529f56668b99";
const range = { from: "2025-06-10", to: "2025-06-11" };
const archive = {
  format_version: 1,
  generated_at: "2025-06-12T01:30:00+00:00",
  activity_dates: { ...range, time_zone: "Africa/Nairobi" },
  sections: { customer: { service_bookings: [] } },
};
const response = jest.fn();
const rpc = jest.fn(() => ({ abortSignal: response }));
const payload = { sections: ["customer"], ...range };

function send(body: unknown = payload, caller = origin) {
  return new Request(`${origin}/api/account/data-export`, {
    method: "POST",
    headers: { origin: caller, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isAccountDataExportEnabled).mockResolvedValue(true);
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: userId } as NonNullable<
      Awaited<ReturnType<typeof getCachedUser>>["user"]
    >,
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  response.mockResolvedValue({ data: archive, error: null });
});

test("refuses a direct download while the export is off, including an already-open tab", async () => {
  jest.mocked(isAccountDataExportEnabled).mockResolvedValue(false);

  const response = await POST(send());
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.has("content-disposition")).toBe(false);
  expect(getCachedUser).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

test("downloads the exact requested archive for the verified user with private headers", async () => {
  const download = await POST(send());
  expect(download.status).toBe(200);
  expect(download.headers.get("content-disposition")).toMatch(
    /^attachment; filename="mitasafi-account-data-/,
  );
  expect(download.headers.get("cache-control")).toContain("no-store");
  expect(await download.json()).toEqual(archive);
  expect(rpc).toHaveBeenCalledWith("build_account_data_export", {
    p_user_id: userId,
    p_sections: ["customer"],
    p_from: range.from,
    p_to: range.to,
  });
});

test("denies cross-origin and signed-out requests before reaching the export database", async () => {
  expect((await POST(send(payload, "https://example.invalid"))).status).toBe(
    403,
  );
  expect(getCachedUser).not.toHaveBeenCalled();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: null, error: "Not authenticated" });
  const signedOut = await POST(send());
  expect(signedOut.status).toBe(401);
  expect(signedOut.headers.get("cache-control")).toContain("no-store");
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  { caller: "http://127.0.0.1:4000", host: "127.0.0.1:4000" },
  {
    caller: "https://preview.example.invalid",
    host: "preview.example.invalid",
    fetchSite: "same-origin",
  },
])(
  "accepts the browser origin $caller when Next uses an internal URL",
  async ({ caller, host, fetchSite }) => {
    const request = send(payload, caller);
    request.headers.set("host", host);
    if (fetchSite) request.headers.set("sec-fetch-site", fetchSite);
    expect((await POST(request)).status).toBe(200);
  },
);

test.each(["cross-site", "same-site"])(
  "denies a %s browser before checking its session",
  async (fetchSite) => {
    const request = send();
    request.headers.set("sec-fetch-site", fetchSite);
    expect((await POST(request)).status).toBe(403);
    expect(getCachedUser).not.toHaveBeenCalled();
  },
);

test.each([
  { ...payload, userId: "another-account" },
  { sections: ["customer", "customer"] },
  { sections: ["tenant-notes"] },
  { sections: [] },
  { sections: ["customer"], from: "2025-02-30" },
  { sections: ["customer"], from: range.to, to: range.from },
  { sections: ["customer"], to: "9999-12-31" },
  { sections: ["customer"], extra: "x".repeat(2049) },
])(
  "rejects an invalid or oversized selection without a database call",
  async (input) => {
    expect((await POST(send(input))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  },
);

test("returns a manageable error instead of a partial file when the range is too large", async () => {
  response.mockResolvedValue({
    data: null,
    error: { code: "54000", message: "private diagnostic" },
  });
  const result = await POST(send());
  expect(result.status).toBe(413);
  expect(result.headers.get("content-disposition")).toBeNull();
  expect(await result.json()).toEqual({ code: "too_large" });
});

test("rejects an unexpected section in the database archive", async () => {
  response.mockResolvedValue({
    data: { ...archive, sections: { ...archive.sections, landlord: {} } },
    error: null,
  });
  const result = await POST(send());
  expect(result.status).toBe(503);
  expect(result.headers.get("content-disposition")).toBeNull();
});
