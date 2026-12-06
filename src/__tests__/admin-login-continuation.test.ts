/** @jest-environment node */
import { NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { proxy } from "@/proxy";

jest.mock("@/lib/supabase/middleware", () => ({ updateSession: jest.fn() }));

const casePath = "/admin/verifications/00000000-0000-4000-8000-000000000001";
const origin = "https://mitasafi.example.test";

beforeEach(() => {
  jest.mocked(updateSession).mockResolvedValue({
    supabaseResponse: NextResponse.next(),
    user: null,
    supabase: null,
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
});

it("preserves the requested admin case, queue filter and page through login", async () => {
  const destination = `${casePath}?filter=all&page=2`;
  const response = await proxy(new NextRequest(origin + destination));
  const login = new URL(response.headers.get("location")!);

  expect(response.status).toBe(307);
  expect(login.origin).toBe(origin);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("redirectTo")).toBe(destination);
});

it("keeps the case path when its query cannot be carried through login", async () => {
  const response = await proxy(
    new NextRequest(`${origin}${casePath}?filter=%25invalid`),
  );
  const login = new URL(response.headers.get("location")!);

  expect(login.searchParams.get("redirectTo")).toBe(casePath);
});
