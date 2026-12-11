import { claimTenantHome, switchTenantClaimAccount } from "./actions";
import { tenantClaimLoginPath } from "@/lib/tenant/account-link";

const actor = "f93fda75-2024-4fc1-a306-a6b2f2d06440";
const lease = "11385ae8-4c18-4221-a0d5-88664bf527fb";
const getUser = jest.fn();
const signOut = jest.fn();
const rpc = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser, signOut } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("next/cache", () => ({
  revalidatePath: (path: string) => refresh(path),
}));
jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));

function claim(code: string) {
  const form = new FormData();
  form.set("code", code);
  // A caller cannot override the account selected by the authenticated session.
  form.set("actor_id", "untrusted-actor");
  return claimTenantHome({ status: "idle" }, form);
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actor } } });
  rpc.mockResolvedValue({
    data: { status: "linked", lease_id: lease },
    error: null,
  });
  signOut.mockResolvedValue({ error: null });
});

test("anonymous claims return to sign-in without sending a code to the database", async () => {
  getUser.mockResolvedValue({ data: { user: null } });
  await expect(claim("ABCD-EFGH-JKLM-NPQR")).rejects.toThrow(
    tenantClaimLoginPath,
  );
  expect(rpc).not.toHaveBeenCalled();
});

test.each(["0000-EFGH-JKLM-NPQR", "ABCD", "AßCD-EFGH-JKLM-PQR"])(
  "rejects malformed codes before invoking the claim function",
  async (code) => {
    await expect(claim(code)).resolves.toEqual({ status: "format" });
    expect(rpc).not.toHaveBeenCalled();
  },
);

test("claims for the authenticated account and opens the invited lease", async () => {
  await expect(claim(" abcd-efgh-jklm-npqr ")).resolves.toEqual({
    status: "linked",
    href: `/dashboard/rent?lease=${lease}`,
  });
  expect(rpc).toHaveBeenCalledWith("claim_tenant_account", {
    p_actor_id: actor,
    p_code: "ABCDEFGHJKLMNPQR",
  });
  expect(refresh).toHaveBeenCalledWith("/dashboard/rent");
});

test.each(["invalid", "rate_limited", "email_required", "unavailable"])(
  "reports %s without returning invitation data or opening a home",
  async (status) => {
    rpc.mockResolvedValue({
      data: { status, token: "not for this response", lease_id: lease },
      error: null,
    });
    await expect(claim("ABCD-EFGH-JKLM-NPQR")).resolves.toEqual({ status });
    expect(refresh).not.toHaveBeenCalled();
  },
);

test("an absent or invalid selected lease can only open My home", async () => {
  rpc.mockResolvedValue({
    data: { status: "linked", lease_id: "https://example.com" },
    error: null,
  });
  await expect(claim("ABCD-EFGH-JKLM-NPQR")).resolves.toEqual({
    status: "linked",
    href: "/dashboard/rent",
  });
});

test("signs out the current session and keeps the renter's continuation", async () => {
  await expect(switchTenantClaimAccount()).rejects.toThrow(
    tenantClaimLoginPath,
  );
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
});

test("lets the renter retry if ending the session fails", async () => {
  signOut.mockResolvedValue({ error: { message: "internal details" } });
  await expect(switchTenantClaimAccount()).resolves.toMatch(
    /couldn’t sign you out/i,
  );
});
