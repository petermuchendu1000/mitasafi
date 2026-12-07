/** @jest-environment node */

import { NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { proxy } from "@/proxy";

jest.mock("@/lib/supabase/middleware", () => ({ updateSession: jest.fn() }));

const path = "/dashboard/account-data";
const origin = "https://mitasafi.example.test";

function session(user: { id: string } | null) {
  jest.mocked(updateSession).mockResolvedValue({
    supabaseResponse: NextResponse.next(),
    user,
    supabase: null,
  } as unknown as Awaited<ReturnType<typeof updateSession>>);
}

test.each(["provider", "landlord"])(
  "preserves the %s settings link through sign-in",
  async (from) => {
    session(null);
    const response = await proxy(
      new NextRequest(`${origin}${path}?from=${from}&other=ignored`),
    );
    const login = new URL(response.headers.get("location")!);
    expect(response.status).toBe(307);
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("redirectTo")).toBe(`${path}?from=${from}`);
  },
);

test("only allows known settings contexts", async () => {
  session(null);
  const response = await proxy(
    new NextRequest(`${origin}${path}?from=https://example.invalid`),
  );
  expect(
    new URL(response.headers.get("location")!).searchParams.get("redirectTo"),
  ).toBe(path);
});

test("lets the page check an authenticated account even when product roles are unavailable", async () => {
  session({ id: "c634a016-cd7a-460e-b4b4-64578444a5b0" });
  const response = await proxy(new NextRequest(origin + path));
  expect(response.status).toBe(200);
  expect(response.headers.has("location")).toBe(false);
});
