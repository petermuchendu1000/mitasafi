/** @jest-environment node */

import { NextRequest, NextResponse } from "next/server";
import { readActiveRoles } from "@/lib/identity/roles";
import { rentalApplicationEntryHref } from "@/lib/listings/application-intent";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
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
const listingId = "cdd58d81-4954-4c0c-8905-80264b517652";
const path = "/listings/" + listingId;
const destination = rentalApplicationEntryHref(listingId);

beforeEach(() => {
  jest.clearAllMocks();
  const supabaseResponse = NextResponse.next();
  supabaseResponse.cookies.set("renter-session", "refreshed");
  jest.mocked(updateSession).mockResolvedValue({
    supabaseResponse,
    user: { id: "7b1d00cc-0a01-4eba-af11-29d43c10fc67" },
    supabase: {},
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
  jest.mocked(readActiveRoles).mockResolvedValue({ roles: [], error: null });
});

async function followLogin(redirectTo: string) {
  const login = new URL("/login", origin);
  login.searchParams.set("redirectTo", redirectTo);
  return proxy(new NextRequest(login));
}

test("returns an existing roleless session to the exact Apply intent and keeps its cookie", async () => {
  expect(sanitizeRedirectUrl(destination)).toBe(destination);
  const response = await followLogin(destination);

  expect(response.headers.get("location")).toBe(origin + destination);
  expect(response.cookies.get("renter-session")?.value).toBe("refreshed");
  expect(readActiveRoles).not.toHaveBeenCalled();
});

test.each([
  ["?openApply=false", ""],
  ["?openApply=true&openApply=true&ref=mobile", "?ref=mobile"],
  ["?openApply=false&openApply=true", ""],
  ["?openApply=true%3Fother", ""],
])(
  "does not turn ambiguous intent into an Apply continuation (%s)",
  async (query, safeQuery) => {
    expect(sanitizeRedirectUrl(path + query)).toBe(path + safeQuery);
    const response = await followLogin(path + query);
    expect(response.headers.get("location")).toBe(origin + "/signup");
  },
);
