import {
  claimPropertyTeamInvite,
  switchPropertyTeamClaimAccount,
} from "./actions";

const actor = "57a5f061-136f-4f13-9e93-87bff5ecce70";
const assignment = "e0066fbc-41cd-4f6a-9609-de8cea14a5e6";
const formatted = "aa11-bb22-cc33-dd44 ee55-ff66-0011-2233";
const loginPath = "/login?redirectTo=%2Fdashboard%2Fteam%2Fclaim";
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
    throw new Error(path);
  },
}));

function claim(code?: string) {
  const form = new FormData();
  if (code !== undefined) form.set("code", code);
  form.set("actor_id", "untrusted-actor");
  return claimPropertyTeamInvite({ status: "idle" }, form);
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({
    data: { status: "linked", staff_id: assignment },
    error: null,
  });
});

it("returns unsigned or invalid sessions to the bare claim continuation", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  getUser.mockResolvedValueOnce({
    data: { user: { id: actor } },
    error: { message: "session rejected" },
  });
  await expect(claim(formatted)).rejects.toThrow(loginPath);
  await expect(claim(formatted)).rejects.toThrow(loginPath);
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  undefined,
  "ABCD",
  "F".repeat(31) + "Ｇ",
  "\uFB00" + "F".repeat(30),
  "-".repeat(33) + "F".repeat(32),
])(
  "rejects an invalid code before using the privileged client",
  async (code) => {
    await expect(claim(code)).resolves.toEqual({ status: "format" });
    expect(rpc).not.toHaveBeenCalled();
  },
);

it("claims for the authenticated identity and refreshes both sides of the assignment", async () => {
  await expect(claim(` ${formatted} `)).resolves.toEqual({
    status: "linked",
    href: `/dashboard/team?assignment=${assignment}`,
  });
  expect(rpc).toHaveBeenCalledWith("claim_property_staff_invite", {
    p_actor_id: actor,
    p_code: "AA11BB22CC33DD44EE55FF6600112233",
  });
  expect(refresh.mock.calls).toEqual([
    ["/dashboard/team"],
    ["/dashboard"],
    ["/dashboard/landlord/users"],
  ]);
});

it.each(["invalid", "phone_required", "unavailable"])(
  "returns %s without disclosing RPC metadata or opening an assignment",
  async (status) => {
    rpc.mockResolvedValue({
      data: { status, staff_id: assignment, detail: "private" },
      error: null,
    });
    await expect(claim(formatted)).resolves.toEqual({ status });
    expect(refresh).not.toHaveBeenCalled();
  },
);

it("safely handles a malformed success response or transport errors", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "linked", staff_id: "https://example.com" },
    error: null,
  });
  rpc.mockResolvedValueOnce({
    data: null,
    error: { message: "private details" },
  });
  rpc.mockRejectedValueOnce(new Error("private details"));
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(claim(formatted)).resolves.toEqual({ status: "unavailable" });
  }
  expect(refresh).not.toHaveBeenCalled();
});

it("ends only the current session and keeps the private code out of the redirect", async () => {
  await expect(switchPropertyTeamClaimAccount()).rejects.toThrow(loginPath);
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
});

it("lets the person retry an unsuccessful account switch", async () => {
  signOut.mockRejectedValue(new Error("private details"));
  await expect(switchPropertyTeamClaimAccount()).resolves.toMatch(
    /couldn’t sign you out/i,
  );
});
