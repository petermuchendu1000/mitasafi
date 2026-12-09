/** @jest-environment node */

/**
 * The server half of the contact gate.
 *
 * The listing page holds only a mask, so this route is the single place the
 * landlord's number can come from. These tests pin the two halves of that
 * bargain: the number is returned when, and only when, reveal_contact is set
 * AND a lead row for the caller exists.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { sendInquiryNotification } from "@/lib/email";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/email", () => ({ sendInquiryNotification: jest.fn() }));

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
function adminStub({
  listingRow = LISTING_ROW as Record<string, unknown> | null,
  priorInquiries = [] as { id: string }[],
  landlordPhone = LANDLORD_PHONE as string | null,
} = {}) {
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
            single: async () => ({
              data: { phone: landlordPhone, email: null, full_name: "Grace K" },
              error: null,
            }),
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
                limit: async () => ({ data: priorInquiries, error: null }),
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

function post(body: Record<string, unknown>) {
  return POST(
    new Request("https://example.invalid/api/inquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        listing_id: LISTING,
        landlord_id: LANDLORD,
        name: "Wanjiku",
        phone: "+254712345678",
        ...body,
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(sendInquiryNotification).mockResolvedValue(undefined as never);
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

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

    // Read live 2026-12-09: inquiries_source_check allows exactly
    // listing_page, search_results, email_share, whatsapp_share, direct_link.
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

  it("reveals nothing when the landlord asks about their own listing", async () => {
    const { client } = adminStub();
    jest
      .mocked(createAdminClient)
      .mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>,
      );

    const response = await post({ reveal_contact: true, user_id: LANDLORD });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).not.toHaveProperty("landlord_phone");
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
