/** @jest-environment node */
import { DELETE, GET, PATCH, POST } from "./route";
import { savedSearchColumns } from "@/lib/search-alerts/view";

const alertId = "a0000000-0000-4000-a000-000000000001";
const userId = "a0000000-0000-4000-a000-000000000002";
const site = "https://rentals.example.invalid";
const fixedTime = "2026-06-01T00:00:00.000Z";
const getUser = jest.fn();
const rpc = jest.fn();
const from = jest.fn();
const actorFrom = jest.fn();
const send = jest.fn();
const afterResponse = jest.fn<void, [() => Promise<void>]>();
const smsReady = jest.fn();
const emailReady = jest.fn();
const previousSecret = process.env.SEARCH_ALERT_LINK_SECRET;
let counter = 10;

jest.mock("next/server", () => ({
  after: (fn: () => Promise<void>) => afterResponse(fn),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser }, from: actorFrom }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc, from }),
}));
jest.mock("@/lib/search-alerts/confirmation", () => ({
  sendSearchAlertConfirmation: (id: string, email: string) => send(id, email),
}));
jest.mock("@/lib/search-alerts/delivery-provider", () => ({
  searchAlertSmsConfigured: () => smsReady(),
  searchAlertEmailConfigured: () => emailReady(),
}));

const actor = {
  id: userId,
  email: "renter@example.invalid",
  email_confirmed_at: fixedTime,
  phone: "+254712345678",
  phone_confirmed_at: fixedTime,
};
const guestReceipt = {
  success: true,
  verified: false,
  confirmationRequired: true,
  confirmationSent: false,
};
const stored = {
  status: "created",
  id: alertId,
  confirmation_requested: true,
  email_confirmed: false,
};
const base = {
  email: " RENTer@example.invalid ",
  price_min: 0,
  bedrooms_min: 0,
  areas: ["Juja", "Ruiru", "Juja"],
  frequency: "weekly",
  search_query: "  water included  ",
  has_tour: true,
  browse_filters: { location: "juja", currency: "KES", residential: true },
};

function post(value: object, origin = site, fetchSite?: string) {
  return POST(
    new Request(`${site}/api/search-alerts`, {
      method: "POST",
      body: JSON.stringify(value),
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(fetchSite ? { "Sec-Fetch-Site": fetchSite } : {}),
        "X-Forwarded-For": `203.0.113.${counter++}`,
      },
    }),
  );
}

function patch(value: object) {
  return PATCH(
    new Request(`${site}/api/search-alerts?id=${alertId}`, {
      method: "PATCH",
      headers: { Origin: site, "Content-Type": "application/json" },
      body: JSON.stringify(value),
    }),
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.SEARCH_ALERT_LINK_SECRET = "isolated-test-signing-key-do-not-use";
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  smsReady.mockReturnValue(true);
  emailReady.mockReturnValue(true);
  send.mockResolvedValue(true);
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: stored, error: null }),
  });
});
afterAll(() => {
  if (previousSecret === undefined) delete process.env.SEARCH_ALERT_LINK_SECRET;
  else process.env.SEARCH_ALERT_LINK_SECRET = previousSecret;
});

test("guest saves a pending search without accepting the client-supplied account or verification fields", async () => {
  const result = await post({
    ...base,
    user_id: userId,
    verified_at: fixedTime,
  });
  expect(result.status).toBe(202);
  expect(await result.json()).toEqual(guestReceipt);
  const [name, args] = rpc.mock.calls[0];
  expect(name).toBe("create_search_alert");
  expect(args).not.toHaveProperty("p_actor_id");
  expect(args.p_alert).toMatchObject({
    email: actor.email,
    phone: null,
    email_confirmed_at: null,
    price_min: 0,
    bedrooms_min: 0,
    areas: ["Juja", "Ruiru"],
    frequency: "weekly",
    search_query: "water included",
    has_tour: true,
    browse_filters: { location: "juja", currency: "KES", residential: true },
  });
  expect(send).not.toHaveBeenCalled();
  await afterResponse.mock.calls[0][0]();
  expect(send).toHaveBeenCalledWith(alertId, actor.email);
  expect(args.p_alert.intent).toBe("rent");
});

test("a Find My Home sale alert keeps its intent and a budget above the legacy integer range", async () => {
  const result = await post({
    ...base,
    intent: "sale",
    source: "find_my_home",
    price_min: 8_000_000_000,
    price_max: 12_000_000_000,
  });
  expect(result.status).toBe(202);
  expect(rpc).toHaveBeenCalledWith(
    "create_search_alert",
    expect.objectContaining({
      p_alert: expect.objectContaining({
        intent: "sale",
        source: "find_my_home",
        price_min: 8_000_000_000,
        price_max: 12_000_000_000,
      }),
    }),
  );
});

test.each([
  { ...stored, status: "duplicate", confirmation_requested: false },
  {
    ...stored,
    status: "duplicate",
    confirmation_requested: false,
    email_confirmed: true,
  },
  { status: "rate_limited" },
])(
  "guest receipt does not disclose a prior alert or address quota",
  async (data) => {
    rpc.mockReturnValue({
      abortSignal: async () => ({ data, error: null }),
    });
    const result = await post(base);
    expect(result.status).toBe(202);
    expect(await result.json()).toEqual(guestReceipt);
    expect(afterResponse).not.toHaveBeenCalled();
  },
);

test("an unavailable mail sender never returns a signed-in confirmation receipt", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  send.mockResolvedValue(false);
  const result = await post({ ...base, email: "other@example.invalid" });
  expect(result.status).toBe(503);
  expect(await result.json()).not.toHaveProperty("success");
});

test("a phone alone does not enroll a user for SMS without explicit consent", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  rpc.mockReturnValue({
    abortSignal: async () => ({
      data: { ...stored, email_confirmed: true, confirmation_requested: false },
      error: null,
    }),
  });
  const result = await post({ ...base, phone: actor.phone });
  expect(result.status).toBe(201);
  expect(rpc).toHaveBeenCalledWith(
    "create_search_alert",
    expect.objectContaining({
      p_alert: expect.objectContaining({ phone: null, notify_sms: false }),
    }),
  );
});

test("the existing verified sign-in email skips a separate confirmation", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  rpc.mockReturnValue({
    abortSignal: async () => ({
      data: { ...stored, email_confirmed: true, confirmation_requested: false },
      error: null,
    }),
  });
  const result = await post({ ...base, user_id: alertId });
  expect(await result.json()).toMatchObject({
    alert_id: alertId,
    verified: true,
    confirmationRequired: false,
  });
  expect(rpc).toHaveBeenCalledWith(
    "create_search_alert",
    expect.objectContaining({
      p_actor_id: userId,
      p_alert: expect.objectContaining({ email_confirmed_at: fixedTime }),
    }),
  );
  expect(send).not.toHaveBeenCalled();
});

test("SMS-only alerts bind to the verified account number rather than the address from a form", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  const wrong = await post({
    notify_sms: true,
    notify_email: false,
    phone: "0712345670",
  });
  expect(wrong.status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
  const result = await post({
    notify_sms: true,
    notify_email: false,
    phone: "0712345678",
  });
  expect(await result.json()).toMatchObject({
    verified: true,
    confirmationRequired: false,
  });
  expect(rpc).toHaveBeenCalledWith(
    "create_search_alert",
    expect.objectContaining({
      p_actor_id: userId,
      p_alert: expect.objectContaining({
        email: null,
        phone: actor.phone,
        sms_confirmed_at: fixedTime,
      }),
    }),
  );
});

test("guests and unconfirmed account phones cannot enroll for SMS", async () => {
  expect((await post({ notify_sms: true, phone: actor.phone })).status).toBe(
    422,
  );
  getUser.mockResolvedValue({
    data: { user: { ...actor, phone_confirmed_at: undefined } },
    error: null,
  });
  expect((await post({ notify_sms: true, phone: actor.phone })).status).toBe(
    422,
  );
  expect(rpc).not.toHaveBeenCalled();
});

test("invalid ranges and foreign origin stop before any write", async () => {
  expect(
    (await post({ ...base, price_min: 30000, price_max: 10000 })).status,
  ).toBe(422);
  expect(
    (await post({ ...base, browse_filters: { location: "unknown-town" } }))
      .status,
  ).toBe(422);
  expect((await post({ ...base, search_query: "x".repeat(161) })).status).toBe(
    422,
  );
  expect((await post({ ...base, bedrooms_max: 7 })).status).toBe(422);
  const foreign = await post(base, "https://foreign.example.invalid");
  expect(foreign.status).toBe(403);
  expect(await foreign.json()).toEqual({
    error: "We couldn’t verify this browser session. Refresh the page and try again.",
  });
  expect(rpc).not.toHaveBeenCalled();
});

test("a www same-site origin survives a canonical-host redirect", async () => {
  const result = await post(
    base,
    "https://www.rentals.example.invalid",
    "same-site",
  );
  expect(result.status).toBe(202);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("same-site headers do not make a foreign origin trustworthy", async () => {
  const result = await post(
    base,
    "https://foreign.example.invalid",
    "same-site",
  );
  expect(result.status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test("lists only the signed-in owner’s allowed columns including paused searches", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockResolvedValue({
      data: [{ id: alertId, is_active: false }],
      error: null,
    }),
  };
  actorFrom.mockReturnValue(query);
  const result = await GET();
  expect(query.select).toHaveBeenCalledWith(savedSearchColumns);
  expect(query.eq).toHaveBeenCalledTimes(1);
  expect(query.eq).toHaveBeenCalledWith("user_id", userId);
  expect(await result.json()).toEqual({
    alerts: [{ id: alertId, is_active: false }],
    smsAvailable: true,
    verifiedPhone: actor.phone,
  });
});

test("owner management scopes all writes to the current account and deletion is repeatable", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  const filters = jest.fn().mockReturnThis();
  const query = {
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq: filters,
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { id: alertId, is_active: false },
      error: null,
    }),
  };
  from.mockReturnValue(query);
  expect((await patch({ is_active: false })).status).toBe(200);
  expect(query.update).toHaveBeenCalledWith({ is_active: false });
  expect(
    (
      await DELETE(
        new Request(`${site}/api/search-alerts?id=${alertId}`, {
          method: "DELETE",
        }),
      )
    ).status,
  ).toBe(204);
  expect(filters.mock.calls).toEqual([
    ["id", alertId],
    ["user_id", userId],
    ["id", alertId],
    ["user_id", userId],
  ]);
});

test("resetting the email confirmation is owner-scoped and rate limited", async () => {
  getUser.mockResolvedValue({ data: { user: actor }, error: null });
  rpc.mockReturnValue({
    abortSignal: async () => ({
      data: { status: "rate_limited" },
      error: null,
    }),
  });
  expect((await patch({ resend_confirmation: true })).status).toBe(429);
  expect(rpc).toHaveBeenCalledWith("request_search_alert_confirmation", {
    p_alert_id: alertId,
    p_actor_id: userId,
  });
  expect(send).not.toHaveBeenCalled();
});
