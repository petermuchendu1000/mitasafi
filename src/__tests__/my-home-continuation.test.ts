/** @jest-environment node */

import { NextRequest, NextResponse } from "next/server";
import { isRoleIndependentAccountRoute } from "@/lib/security/route-access";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import { customerServicesOverviewPath } from "@/lib/tenant/account-link";
import { updateSession } from "@/lib/supabase/middleware";
import { proxy } from "@/proxy";

jest.mock("@/lib/supabase/middleware", () => ({ updateSession: jest.fn() }));

const path = "/dashboard/rent";
const origin = "https://mitasafi.example.test";
const lease = "c721addf-2fe9-4ded-98a0-1a4c8407d991";
const booking = "/dashboard/bookings/b7246fcd-2c9d-446e-a92d-0f25e63f1953";
const noticeCursor = "571abb83-4143-433c-8551-ad08035fe2d3";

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
  `/dashboard/rent/building-notices/${lease}`,
  `/dashboard/rent/building-notices/${lease}?before=${noticeCursor}`,
  `/dashboard/landlord/buildings/${lease}/notices?before=${noticeCursor}`,
  `/dashboard/rent/messages/${lease}?before=${noticeCursor}`,
  `/dashboard/landlord/leases/${lease}/messages?before=${noticeCursor}`,
  "/dashboard/bookings?tab=completed&page=2",
  "/dashboard/bookings/laundry",
  "/dashboard/bookings/messages",
  `${booking}/quote`,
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

it.each([
  [`/dashboard/rent/building-notices/${lease}`, "", ""],
  [`/dashboard/rent/building-notices/${lease}`, `?before=${noticeCursor}&unrelated=drop`, `?before=${noticeCursor}`],
  [`/dashboard/landlord/buildings/${lease}/notices`, `?before=${noticeCursor}`, `?before=${noticeCursor}`],
  [`/dashboard/rent/building-notices/${lease}`, `?before=invalid&before=${noticeCursor}`, ""],
  [`/dashboard/rent/messages/${lease}`, `?before=${noticeCursor}`, `?before=${noticeCursor}`],
  [`/dashboard/landlord/leases/${lease}/messages`, `?before=${noticeCursor}`, `?before=${noticeCursor}`],
  [`/dashboard/rent/messages/${lease}`, `?before=${noticeCursor}&before=${noticeCursor}`, ""],
])("keeps the exact account route and its safe cursor for %s%s", async (pathname, query, expected) => {
  const response = await proxy(new NextRequest(origin + pathname + query));

  expect(response.status).toBe(307);
  const login = new URL(response.headers.get("location")!);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("redirectTo")).toBe(pathname + expected);
});

it.each([
  "/dashboard/bookings?tab=completed&page=2",
  "/dashboard/bookings/laundry",
  "/dashboard/bookings/messages",
  booking,
  `${booking}/quote`,
  `${booking}/payment`,
  `${booking}/dispute`,
  `${booking}/review`,
])("allows the owned booking path %s after session verification", async (destination) => {
  const url = new URL(destination, origin);
  const signedOut = await proxy(new NextRequest(url));
  expect(signedOut.status).toBe(307);
  const login = new URL(signedOut.headers.get("location")!);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("redirectTo")).toBe(destination);

  jest.mocked(updateSession).mockResolvedValueOnce({
    supabaseResponse: NextResponse.next(),
    user: { id: "customer-without-role" },
    supabase: null,
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
  const signedIn = await proxy(new NextRequest(url));
  expect(signedIn.headers.get("x-middleware-next")).toBe("1");
});

it.each([
  "/dashboard/bookings/unknown",
  "/dashboard/bookings/laundry/team",
  "/dashboard/bookings/messages/staff",
  `${booking}/messages`,
  `${booking}/quote/history`,
])("keeps the role check for other booking paths such as %s", (pathname) => {
  expect(isRoleIndependentAccountRoute(pathname)).toBe(false);
});

it.each([
  [`/dashboard/inquiries?highlight=${noticeCursor.toUpperCase()}&unrelated=drop`, `/dashboard/inquiries?highlight=${noticeCursor}`],
  [`/dashboard/inquiries?highlight=${noticeCursor}&highlight=${noticeCursor}`, "/dashboard/inquiries?highlight="],
  ["/dashboard/bookings/messages?thread=ignored", "/dashboard/bookings/messages"],
])("keeps only the supported continuation from %s", async (input, expected) => {
  const response = await proxy(new NextRequest(origin + input));
  const login = new URL(response.headers.get("location")!);
  expect(response.status).toBe(307);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("redirectTo")).toBe(expected);
  expect(sanitizeRedirectUrl(expected)).toBe(expected);
});

it.each([
  ["landlord", `/dashboard/inquiries?highlight=${noticeCursor}`],
  ["tenant", "/dashboard"],
])("preserves the exact inbox link for the signed-in %s only", async (role, destination) => {
  const sessionResponse = NextResponse.next();
  sessionResponse.cookies.set("session-test", "refreshed");
  jest.mocked(updateSession).mockResolvedValueOnce({
    supabaseResponse: sessionResponse,
    user: { id: "account-fixture" },
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: async () => ({
              data: [{ role, is_verified: true }],
              error: null,
            }),
          }),
        }),
      }),
    },
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
  const login = new URL("/login", origin);
  login.searchParams.set("redirectTo", `/dashboard/inquiries?highlight=${noticeCursor}`);
  const response = await proxy(new NextRequest(login));
  expect(response.headers.get("location")).toBe(origin + destination);
  expect(response.cookies.get("session-test")?.value).toBe("refreshed");
});
