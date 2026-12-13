/** @jest-environment node */

import { NextRequest, NextResponse } from "next/server";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import { customerServicesOverviewPath } from "@/lib/tenant/account-link";
import { updateSession } from "@/lib/supabase/middleware";
import { proxy } from "@/proxy";

jest.mock("@/lib/supabase/middleware", () => ({ updateSession: jest.fn() }));

const path = "/dashboard/rent";
const origin = "https://mitasafi.example.test";
const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";

beforeEach(() => {
  jest.mocked(updateSession).mockResolvedValue({
    supabaseResponse: NextResponse.next(),
    user: null,
    supabase: null,
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
});

it.each([
  ["?lease=" + lease, "?lease=" + lease],
  [
    "?lease=" + lease + "&period=2026-12",
    "?lease=" + lease + "&period=2026-12#rent-payment-heading",
  ],
  [
    "?tab=repairs&lease=" + lease + "&repairPage=2",
    "?lease=" + lease + "&tab=repairs&repairPage=2#repair-history-heading",
  ],
  ["?lease=invalid&lease=" + lease, "?lease="],
])("preserves the My Home selection %s through sign-in", async (query, expected) => {
  const response = await proxy(new NextRequest(origin + path + query));

  expect(response.status).toBe(307);
  const login = new URL(response.headers.get("location")!);
  expect(login.pathname).toBe("/login");
  const destination = login.searchParams.get("redirectTo");
  expect(destination).toBe(path + expected);
  expect(sanitizeRedirectUrl(destination)).toBe(path + expected);
});

it.each([
  [customerServicesOverviewPath + "&unrelated=drop", customerServicesOverviewPath],
  ["/dashboard?view=services", "/dashboard?view=services"],
  ["/dashboard?view=services&view=services", "/dashboard"],
  ["/dashboard?view=services&activeRole=landlord&activeRole=tenant", "/dashboard?view=services"],
])("keeps a recognized Services continuation for %s", async (input, expected) => {
  const response = await proxy(new NextRequest(origin + input));

  expect(response.status).toBe(307);
  const login = new URL(response.headers.get("location")!);
  expect(login.pathname).toBe("/login");
  const destination = login.searchParams.get("redirectTo");
  expect(destination).toBe(expected);
  expect(sanitizeRedirectUrl(destination)).toBe(expected);
});

it.each([
  customerServicesOverviewPath,
  "/dashboard/rent?lease=" + lease,
  "/dashboard/rent?lease=",
])("restores an explicit destination for a session already signed in at %s", async (destination) => {
  const sessionResponse = NextResponse.next();
  sessionResponse.cookies.set("session-test", "refreshed");
  jest.mocked(updateSession).mockResolvedValueOnce({
    supabaseResponse: sessionResponse,
    user: { id: "resident-test" },
    supabase: null,
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
  const login = new URL("/login", origin);
  login.searchParams.set("redirectTo", destination);

  const response = await proxy(new NextRequest(login));

  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe(origin + destination);
  expect(response.cookies.get("session-test")?.value).toBe("refreshed");
});
