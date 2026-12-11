/** @jest-environment node */
import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { POST } from "./route";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

test("retires email sharing without reading or logging the request", async () => {
  const request = new NextRequest(
    "https://rentals.example.invalid/api/listings/email-to-self",
    { method: "POST" },
  );
  const readBody = jest
    .spyOn(request, "json")
    .mockRejectedValue(new Error("The request body must remain unread"));
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});

  try {
    const response = await POST(request);

    expect(readBody).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(response.status).toBe(410);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error:
        "Email sharing is no longer available. Copy the listing link to share it.",
    });
  } finally {
    jest.restoreAllMocks();
  }
});
