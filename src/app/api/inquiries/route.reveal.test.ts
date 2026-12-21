/** @jest-environment node */

/**
 * The server half of the contact gate.
 *
 * The listing page holds only a mask, so this route is the single place the
 * landlord's number can come from. These tests pin the two halves of that
 * bargain: the number is returned when, and only when, reveal_contact is set
 * AND a lead row for the caller exists.
 */

import { NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendInquiryNotification } from "@/lib/email";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/email", () => ({ sendInquiryNotification: jest.fn() }));

const SUPABASE_URL = "https://example.supabase.co";
const AUTH_COOKIE = "sb-example-auth-token";

function authError(name: string, status?: number) {
  // Match the runtime brand checked by auth-js, not just a lookalike name.
  return { __isAuthError: true, name, status };
}

function mockGetUser(getUser: jest.Mock) {
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return getUser;
}

/** A null id is the established no-cookie guest case, not a generic error. */
function signedInAs(id: string | null) {
  return mockGetUser(
    jest.fn().mockResolvedValue(
      id
        ? { data: { user: { id } }, error: null }
        : {
            data: { user: null },
            error: authError("AuthSessionMissingError", 400),
          },
    ),
  );
}

function sessionError(name: string, status?: number) {
  return mockGetUser(
    jest.fn().mockResolvedValue({
      data: { user: null },
      error: authError(name, status),
    }),
  );
}

function sessionThrows(error: unknown) {
  return mockGetUser(jest.fn().mockRejectedValue(error));
}

function malformedSession() {
  return mockGetUser(
    jest.fn().mockResolvedValue({ data: { user: null }, error: null }),
  );
}

const LISTING = "82714eb1-2371-4a8b-92a9-51b4828fa5b9";
const LANDLORD = "11111111-1111-1111-1111-111111111111";
const LANDLORD_PHONE = "+254742421234";

const LISTING_ROW = {
  id: LISTING,
  landlord_id: LANDLORD,
  title: "Bedsitter in Kasarani",
  area: "Kasarani",
  status: "active",
  inquiries_count: 3,
};

/**
 * One fake for every table the route touches. `priorInquiries` is what the
 * rate-limit and already-asked lookups find; `landlordPhone` is what the
 * profiles read returns.
 */
interface AdminStubOptions {
  listingRow?: Record<string, unknown> | null;
  priorInquiries?: { id: string }[] | null;
  landlordPhone?: string | null;
  inquirySelectError?: { message: string; code: string } | null;
  landlordProfileError?: { message: string; code: string } | null;
  landlordProfileThrow?: Error | null;
}

function adminStub({
  listingRow = LISTING_ROW,
  priorInquiries = [],
  landlordPhone = LANDLORD_PHONE,
  inquirySelectError = null,
  landlordProfileError = null,
  landlordProfileThrow = null,
}: AdminStubOptions = {}) {
  const inserted: Record<string, unknown>[] = [];

  const from = jest.fn((table: string) => {
    if (table === "listings") {
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: listingRow,
              error: listingRow
                ? null
                : { message: "no rows", code: "PGRST116" },
            }),
          }),
        }),
        update: () => ({ eq: () => ({ then: (fn: () => void) => fn() }) }),
      };
    }
    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { phone: landlordPhone, email: null, full_name: "Grace K" },
              error: null,
            }),
            single: async () => {
              if (landlordProfileThrow) throw landlordProfileThrow;
              return {
                data: landlordProfileError
                  ? null
                  : {
                      phone: landlordPhone,
                      email: null,
                      full_name: "Grace K",
                    },
                error: landlordProfileError,
              };
            },
          }),
        }),
      };
    }
    if (table === "inquiries") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              gte: () => ({
                limit: async () => ({
                  data: priorInquiries,
                  error: inquirySelectError,
                }),
              }),
            }),
          }),
        }),
        insert: (row: Record<string, unknown>) => {
          inserted.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: { id: "new-inquiry" },
                error: null,
              }),
            }),
          };
        },
      };
    }
    throw new Error(`unexpected table ${table}`);
  });

  return { client: { from }, inserted };
}

/**
 * Each request carries its own client IP, so one test's quota cannot spill
 * into the next. getClientIp trusts a single-value platform header only when
 * TRUSTED_CLIENT_IP_HEADER names it, which beforeEach sets to match fly.toml.
 */
let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return `203.0.113.${ipCounter % 250}`;
}

function post(
  body: Record<string, unknown>,
  ip: string = nextIp(),
  cookie?: string,
) {
  return POST(
    new NextRequest("https://example.invalid/api/inquiries", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "fly-client-ip": ip,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({
        listing_id: LISTING,
        landlord_id: LANDLORD,
        name: "Wanjiku",
        phone: "+254712345678",
        ...body,
      }),
    }),
  );
}

function postRaw(body: string, ip: string = nextIp()) {
  return POST(
    new NextRequest("https://example.invalid/api/inquiries", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "fly-client-ip": ip,
      },
      body,
    }),
  );
}

const originalIpHeader = process.env.TRUSTED_CLIENT_IP_HEADER;
const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

beforeEach(() => {
  jest.resetAllMocks();
  // fly.toml declares this in [env]; without it getClientIp falls through to
  // x-forwarded-for and buckets every test together as "unknown".
  process.env.TRUSTED_CLIENT_IP_HEADER = "fly-client-ip";
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  jest.mocked(sendInquiryNotification).mockResolvedValue(undefined as never);
  signedInAs(null);
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  if (originalIpHeader === undefined) {
    delete process.env.TRUSTED_CLIENT_IP_HEADER;
  } else {
    process.env.TRUSTED_CLIENT_IP_HEADER = originalIpHeader;
  }
  if (originalSupabaseUrl === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
  }
});

describe("without reveal_contact", () => {
  it("records the enquiry and returns no number at all", async () => {
    const { client } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const body = await (await post({})).json();

    expect(body.success).toBe(true);
    expect(body).not.toHaveProperty("landlord_phone");
    expect(body).not.toHaveProperty("landlord_whatsapp");
    expect(JSON.stringify(body)).not.toContain("742421234");
  });
});

describe("with reveal_contact", () => {
  it("returns the number and the WhatsApp link once the lead is written", async () => {
    const { client, inserted } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const body = await (await post({ reveal_contact: true })).json();

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      listing_id: LISTING,
      landlord_id: LANDLORD,
      name: "Wanjiku",
      phone: "+254712345678",
    });
    expect(body.landlord_phone).toBe(LANDLORD_PHONE);
    expect(body.landlord_whatsapp).toBe("https://wa.me/254742421234");
  });

  it("uses a source the table's CHECK constraint allows", async () => {
    const { client, inserted } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    await post({ reveal_contact: true, source: "listing_page" });

    // Regression expectation inherited from the reference test; live
    // CHECK-constraint re-verification remains pending in this draft.
    expect([
      "listing_page",
      "search_results",
      "email_share",
      "whatsapp_share",
      "direct_link",
    ]).toContain(inserted[0].source);
  });

  it("gives the number back to someone who already asked within the hour", async () => {
    const { client, inserted } = adminStub({
      priorInquiries: [{ id: "earlier-inquiry" }],
    });
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const response = await post({ reveal_contact: true });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.landlord_phone).toBe(LANDLORD_PHONE);
    // No second lead row: the rate limit still holds for writes.
    expect(inserted).toHaveLength(0);
  });

  it("says nothing rather than a half number when the landlord has none", async () => {
    const { client } = adminStub({ landlordPhone: null });
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const body = await (await post({ reveal_contact: true })).json();

    expect(body.landlord_phone).toBeNull();
    expect(body.landlord_whatsapp).toBeNull();
  });

  it("normalises a stored number before returning it", async () => {
    const { client } = adminStub({ landlordPhone: "0742 421 234" });
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const body = await (await post({ reveal_contact: true })).json();

    expect(body.landlord_phone).toBe("+254742421234");
  });

  it("refuses without the enquirer's own phone, and reveals nothing", async () => {
    const { client, inserted } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const response = await post({ reveal_contact: true, phone: "" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).not.toHaveProperty("landlord_phone");
    expect(inserted).toHaveLength(0);
  });

  it("reveals nothing for a listing that is not active", async () => {
    const { client } = adminStub({
      listingRow: { ...LISTING_ROW, status: "rented" },
    });
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const response = await post({ reveal_contact: true });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).not.toHaveProperty("landlord_phone");
  });

  it("reveals nothing when the verified landlord asks about their own listing", async () => {
    const { client, inserted } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );
    // The landlord is known by their verified session, not by the body.
    signedInAs(LANDLORD);

    const response = await post(
      { reveal_contact: true, user_id: "body-user-is-ignored" },
      undefined,
      `${AUTH_COOKIE}=base64-valid`,
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(inserted).toHaveLength(0);
    expect(body).not.toHaveProperty("landlord_phone");
    expect(body).not.toHaveProperty("landlord_whatsapp");
  });
});

describe("the harvesting throttle", () => {
  /**
   * The defect these pin: the route's own hourly check counts rows matching
   * the enquirer's SUBMITTED phone. A caller who varies that string gets a
   * fresh quota every time, so before the IP limit the endpoint could be
   * walked across every public listing to collect every landlord's number.
   */
  function stub() {
    const made = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        made.client as unknown as ReturnType<typeof createAdminClient>,
      );
    return made;
  }

  it("stops a caller who varies the submitted phone to dodge the hourly check", async () => {
    const { inserted } = stub();
    const attacker = "198.51.100.7";

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await post(
        { reveal_contact: true, phone: `+25471234${String(5000 + attempt)}` },
        attacker,
      );
      statuses.push(response.status);
    }

    // Five get through, the rest are refused outright.
    expect(statuses.filter((s) => s === 200)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
    // And a refused reveal writes no lead row, so the table cannot be filled
    // by the same loop.
    expect(inserted).toHaveLength(5);
  });

  it("returns no number at all once the limit is hit", async () => {
    stub();
    const attacker = "198.51.100.8";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await post(
        { reveal_contact: true, phone: `+2547000000${attempt}` },
        attacker,
      );
    }

    const response = await post({ reveal_contact: true }, attacker);
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body).not.toHaveProperty("landlord_phone");
    expect(JSON.stringify(body)).not.toContain("742421234");
    expect(response.headers.get("Retry-After")).not.toBeNull();
  });

  it("does not punish a different visitor for the attacker's traffic", async () => {
    stub();
    const attacker = "198.51.100.9";
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await post(
        { reveal_contact: true, phone: `+2547111111${attempt}` },
        attacker,
      );
    }

    const response = await post({ reveal_contact: true }, "198.51.100.10");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.landlord_phone).toBe(LANDLORD_PHONE);
  });

  it("charges quota even for a listing id that does not exist, so probing is not free", async () => {
    stub();
    const prober = "198.51.100.11";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const r = await post(
        {
          reveal_contact: true,
          listing_id: "11111111-2222-3333-4444-555555555555",
        },
        prober,
      );
      // adminStub still resolves the listing, but the point is the quota call
      // happens before the lookup either way.
      expect([200, 404]).toContain(r.status);
    }

    const response = await post({ reveal_contact: true }, prober);
    expect(response.status).toBe(429);
  });

  it("leaves ordinary enquiries on a looser limit than reveals", async () => {
    stub();
    const visitor = "198.51.100.12";

    // Six plain enquiries are fine; a sixth REVEAL would not be.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await post({ phone: `+2547222222${attempt}` }, visitor);
      expect(response.status).toBe(200);
    }
  });
});

describe("the enquirer's own details", () => {
  it("keeps their phone number out of the logs", async () => {
    const { client } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    await post({ reveal_contact: true });

    const logged = jest
      .mocked(console.log)
      .mock.calls.flat()
      .map((arg) => JSON.stringify(arg))
      .join(" ");
    expect(logged).not.toContain("712345678");
    expect(logged).not.toContain("Wanjiku");
  });
});

/**
 * Who a lead is from, and who it is for.
 *
 * This route writes with the service-role client, which is outside row-level
 * security, so nothing the database does can stop it recording whatever it is
 * told. Before this was pinned, user_id came straight off the request body:
 * any caller could post a lead signed with somebody else's account, and that
 * account would then see it among the inquiries it had supposedly sent.
 */
describe("the name on a lead", () => {
  const VICTIM = "99999999-9999-4999-8999-999999999999";
  const GUEST = "88888888-8888-4888-8888-888888888888";

  function stubbed() {
    const stub = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        stub.client as unknown as ReturnType<typeof createAdminClient>,
      );
    return stub;
  }

  it("records nobody when the sender is not signed in, whatever the body claims", async () => {
    const { inserted } = stubbed();

    await post({ user_id: VICTIM });

    expect(inserted).toHaveLength(1);
    expect(inserted[0].user_id).toBeNull();
  });

  it("records the signed-in account, not the one the body names", async () => {
    const { inserted } = stubbed();
    signedInAs(GUEST);

    await post(
      { user_id: VICTIM },
      undefined,
      `${AUTH_COOKIE}=base64-valid`,
    );

    expect(inserted).toHaveLength(1);
    expect(inserted[0].user_id).toBe(GUEST);
  });

  it("addresses the lead to the advertiser, not to the landlord the body names", async () => {
    const { inserted } = stubbed();

    await post({ landlord_id: VICTIM });

    expect(inserted).toHaveLength(1);
    expect(inserted[0].landlord_id).toBe(LANDLORD);
  });
});


describe("session validation failures", () => {
  const VICTIM = "99999999-9999-4999-8999-999999999999";
  const GUEST = "88888888-8888-4888-8888-888888888888";

  function stubAdmin() {
    const stub = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        stub.client as unknown as ReturnType<typeof createAdminClient>,
      );
    return stub;
  }

  async function expectBlocked(
    response: Response,
    inserted: Record<string, unknown>[],
    expectedStatus: number,
  ) {
    const body = await response.json();
    expect(response.status).toBe(expectedStatus);
    expect(inserted).toHaveLength(0);
    expect(body).not.toHaveProperty("landlord_phone");
    expect(body).not.toHaveProperty("landlord_whatsapp");
    expect(JSON.stringify(body)).not.toContain("742421234");
    // Session failure happens before any service-role listing/profile read.
    expect(createAdminClient).not.toHaveBeenCalled();
  }

  it("rejects a terminated session that also raises AuthSessionMissingError", async () => {
    const { inserted } = stubAdmin();
    sessionError("AuthSessionMissingError", 400);

    const response = await post(
      { reveal_contact: true, user_id: VICTIM },
      undefined,
      `${AUTH_COOKIE}=base64-terminated`,
    );

    await expectBlocked(response, inserted, 401);
  });

  it("rejects an invalid session without inserting or revealing", async () => {
    const { inserted } = stubAdmin();
    sessionError("AuthApiError", 401);

    const response = await post(
      { reveal_contact: true },
      undefined,
      `${AUTH_COOKIE}=base64-invalid`,
    );

    await expectBlocked(response, inserted, 401);
  });

  it("fails closed on a returned transient error with a cookie", async () => {
    const { inserted } = stubAdmin();
    sessionError("AuthRetryableFetchError", 503);

    const response = await post(
      { reveal_contact: true },
      undefined,
      `${AUTH_COOKIE}=base64-retryable`,
    );

    await expectBlocked(response, inserted, 503);
  });

  it("does not turn a transient error into a guest without a cookie", async () => {
    const { inserted } = stubAdmin();
    sessionError("AuthRetryableFetchError", 0);

    const response = await post({ reveal_contact: true });

    await expectBlocked(response, inserted, 503);
  });

  it("fails closed when getUser throws", async () => {
    const { inserted } = stubAdmin();
    sessionThrows(new Error("auth network failed"));

    const response = await post(
      { reveal_contact: true },
      undefined,
      `${AUTH_COOKIE}=base64-thrown`,
    );

    await expectBlocked(response, inserted, 503);
  });

  it("fails closed when the session client cannot be created", async () => {
    const { inserted } = stubAdmin();
    jest.mocked(createClient).mockRejectedValue(new Error("init failed"));

    const response = await post(
      { reveal_contact: true },
      undefined,
      `${AUTH_COOKIE}=base64-init-failure`,
    );

    await expectBlocked(response, inserted, 503);
  });

  it("rejects a malformed no-user success instead of treating it as guest", async () => {
    const { inserted } = stubAdmin();
    malformedSession();

    const response = await post({ reveal_contact: true });

    await expectBlocked(response, inserted, 401);
  });

  it("attributes a valid session presented in a numeric cookie chunk", async () => {
    const { inserted } = stubAdmin();
    signedInAs(GUEST);

    const response = await post(
      { user_id: VICTIM },
      undefined,
      `${AUTH_COOKIE}.0=base64-chunk`,
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].user_id).toBe(GUEST);
  });
});

describe("focused error-path regressions", () => {
  function stubAdmin(options: AdminStubOptions = {}) {
    const stub = adminStub(options);
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        stub.client as unknown as ReturnType<typeof createAdminClient>,
      );
    return stub;
  }

  it("returns 400 for malformed JSON and invalid runtime types", async () => {
    const rawCases = [
      ["{", "Invalid JSON body"],
      ["null", "Invalid request body"],
    ] as const;
    for (const [raw, message] of rawCases) {
      const response = await postRaw(raw);
      const body = await response.json();
      expect(response.status).toBe(400);
      expect(body.error).toBe(message);
      expect(body).not.toHaveProperty("landlord_phone");
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
    }

    const invalidBodies: Record<string, unknown>[] = [
      { phone: 123456789 },
      { reveal_contact: "false" },
    ];
    for (const invalidBody of invalidBodies) {
      const response = await post(invalidBody);
      const body = await response.json();
      expect(response.status).toBe(400);
      expect(body.error).toBe("Invalid request body");
      expect(body).not.toHaveProperty("landlord_phone");
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(createClient).not.toHaveBeenCalled();
    }
  });

  it("fails closed on repeat-reveal, email, and phone lookup errors", async () => {
    const requestBodies: Record<string, unknown>[] = [
      { reveal_contact: true },
      { email: "taken@example.com", reveal_contact: false },
      { email: null, reveal_contact: false },
    ];
    for (const requestBody of requestBodies) {
      const { inserted } = stubAdmin({
        inquirySelectError: {
          message: "duplicate lookup unavailable",
          code: "PGRST500",
        },
      });
      const response = await post(requestBody);
      const body = await response.json();
      expect(response.status).toBe(503);
      expect(body.error).toBe(
        "We could not verify recent inquiries. Please try again.",
      );
      expect(inserted).toHaveLength(0);
      expect(body).not.toHaveProperty("landlord_phone");
      expect(body).not.toHaveProperty("landlord_whatsapp");
    }
  });

  it("keeps a recorded inquiry successful when the notification profile read fails", async () => {
    const failures: AdminStubOptions[] = [
      { landlordProfileThrow: new Error("profile connection failed") },
      {
        landlordProfileError: {
          message: "profile unavailable",
          code: "PGRST500",
        },
      },
    ];
    for (const options of failures) {
      const { inserted } = stubAdmin(options);
      const response = await post({ reveal_contact: true });
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(inserted).toHaveLength(1);
      expect(body.landlord_phone).toBe(LANDLORD_PHONE);
    }
  });
});
