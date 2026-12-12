/** @jest-environment node */

import { NextRequest, NextResponse } from "next/server";
import { readActiveRoles, type RoleName } from "@/lib/identity/roles";
import {
  propertyTeamClaimPath,
  propertyTeamPath,
} from "@/lib/security/route-access";
import { updateSession } from "@/lib/supabase/middleware";
import { proxy } from "@/proxy";

jest.mock("@/lib/supabase/middleware", () => ({ updateSession: jest.fn() }));
jest.mock("@/lib/identity/roles", () => ({
  ...jest.requireActual<typeof import("@/lib/identity/roles")>(
    "@/lib/identity/roles",
  ),
  readActiveRoles: jest.fn(),
}));

const origin = "https://mitasafi.example.test";
const assignment = "cb55d208-9e6d-42f9-a380-f8508496fc9c";
const destination = `${propertyTeamPath}?assignment=${assignment}&properties=2&repairs=3`;

function session(hasUser: boolean, roles: RoleName[] = []) {
  const supabaseResponse = NextResponse.next();
  supabaseResponse.cookies.set("team-session", "refreshed");
  jest.mocked(updateSession).mockResolvedValue({
    supabaseResponse,
    user: hasUser ? { id: "9dd68613-55d9-4b86-bd83-9a70d621da65" } : null,
    supabase: {},
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
  jest.mocked(readActiveRoles).mockResolvedValue({
    roles: roles.map((role) => ({ role, isVerified: false })),
    error: null,
  });
}

beforeEach(() => jest.clearAllMocks());

it("preserves the selected assignment and pages through sign-in", async () => {
  session(false);
  const response = await proxy(new NextRequest(origin + destination));
  const login = new URL(response.headers.get("location")!);
  expect(login.origin).toBe(origin);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("redirectTo")).toBe(destination);
  expect(response.cookies.get("team-session")?.value).toBe("refreshed");
});

it("keeps the workspace target while discarding unrelated or invalid selectors", async () => {
  session(false);
  const supplied = `${propertyTeamPath}?assignment=invalid&properties=0&repairs=2&repairs=3&redirectTo=https://example.invalid`;
  const response = await proxy(new NextRequest(origin + supplied));
  const login = new URL(response.headers.get("location")!);
  expect(login.searchParams.get("redirectTo")).toBe(propertyTeamPath);
});

it("keeps only canonical workspace query data in an explicit sign-in link", async () => {
  session(true);
  const login = new URL("/login", origin);
  login.searchParams.set(
    "redirectTo",
    `${propertyTeamPath}?assignment=${assignment.toUpperCase()}&properties=2&repairs=1#hint?repairs=3`,
  );
  const response = await proxy(new NextRequest(login));
  expect(response.headers.get("location")).toBe(
    `${origin}${propertyTeamPath}?assignment=${assignment}&properties=2`,
  );
});

const roleCases: [RoleName[]][] = [
  [[]],
  [["landlord"]],
  [["service_provider"]],
  [["admin"]],
];
it.each(roleCases)(
  "returns the signed-in account with roles %j to its explicit workspace destination",
  async (roles) => {
    session(true, roles);
    const login = new URL("/login", origin);
    login.searchParams.set("redirectTo", destination);
    const response = await proxy(new NextRequest(login));
    expect(response.headers.get("location")).toBe(origin + destination);
    expect(response.cookies.get("team-session")?.value).toBe("refreshed");
  },
);

it("lets the page check the assignment of a signed-in roleless account", async () => {
  session(true);
  const response = await proxy(new NextRequest(origin + destination));
  expect(response.status).toBe(200);
  expect(response.headers.has("location")).toBe(false);
  expect(readActiveRoles).not.toHaveBeenCalled();
});

it("keeps the ordinary role check for a lookalike route", async () => {
  session(true);
  const response = await proxy(
    new NextRequest(`${origin}${propertyTeamPath}-settings`),
  );
  expect(response.headers.get("location")).toBe(`${origin}/signup`);
});

it("redirects a signed-out team invite to login with the bare claim path", async () => {
  session(false);
  const response = await proxy(
    new NextRequest(
      `${origin}${propertyTeamClaimPath}?code=private-code#fragment`,
    ),
  );
  const login = new URL(response.headers.get("location")!);
  expect(login.pathname).toBe("/login");
  expect(Object.fromEntries(login.searchParams)).toEqual({
    redirectTo: propertyTeamClaimPath,
  });
  expect(response.cookies.get("team-session")?.value).toBe("refreshed");
});

it.each(["/login", "/signup"])(
  "ignores marketplace role hints on signed-in claim entry through %s",
  async (authPath) => {
    session(true, ["admin"]);
    const url = new URL(authPath, origin);
    url.searchParams.set(
      "redirectTo",
      `${propertyTeamClaimPath}?code=private-code#fragment`,
    );
    url.searchParams.set("role", "landlord");
    url.searchParams.set("showWarning", "true");
    const response = await proxy(new NextRequest(url));
    expect(response.headers.get("location")).toBe(
      origin + propertyTeamClaimPath,
    );
    expect(response.cookies.get("team-session")?.value).toBe("refreshed");
    expect(readActiveRoles).not.toHaveBeenCalled();
  },
);

it("allows the exact claim without roles and strips unused URL parameters", async () => {
  session(true);
  const response = await proxy(new NextRequest(origin + propertyTeamClaimPath));
  expect(response.status).toBe(200);
  expect(response.headers.has("location")).toBe(false);

  const flight = await proxy(
    new NextRequest(`${origin}${propertyTeamClaimPath}?_rsc=next-cache-key`),
  );
  expect(flight.status).toBe(200);
  expect(flight.headers.has("location")).toBe(false);

  const dirty = await proxy(
    new NextRequest(`${origin}${propertyTeamClaimPath}?code=private-code`),
  );
  expect(dirty.headers.get("location")).toBe(origin + propertyTeamClaimPath);
  expect(readActiveRoles).not.toHaveBeenCalled();
});

it.each([`${propertyTeamClaimPath}-tools`, `${propertyTeamClaimPath}/history`])(
  "keeps role checks for %s",
  async (path) => {
    session(true);
    const response = await proxy(new NextRequest(origin + path));
    expect(response.headers.get("location")).toBe(`${origin}/signup`);
    expect(readActiveRoles).toHaveBeenCalledTimes(1);
  },
);
