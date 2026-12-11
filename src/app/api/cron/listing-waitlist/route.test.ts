/** @jest-environment node */

import { POST } from "./route";
import { siteUrl } from "@/lib/site/urls";

const secret = "listing-waitlist-cron-test-secret";
const providerKey = "re_testqueueworker";
const id = "f1b00000-0000-4000-8000-000000000001";
const entryId = "f1b00000-0000-4000-8000-000000000002";
const cycleId = "f1b00000-0000-4000-8000-000000000003";
const listingId = "f1b00000-0000-4000-8000-000000000004";
const leaseToken = "f1b00000-0000-4000-8000-000000000005";
const providerId = "f1b00000-0000-4000-8000-000000000006";
const createdAt = "2026-12-11T14:00:00+00:00";
const address = "renter@example.invalid";
const actionUrl = siteUrl("/listing-waitlist/manage?key=stop-test");
const confirmationUrl = siteUrl("/listing-waitlist/manage?key=confirm-test");
const ownership = { p_id: id, p_lease_token: leaseToken };
const queue = { jobs: [{ id, lease_token: leaseToken }], review: 0 };
const ready = {
  status: "ready",
  kind: "available_email",
  entry_id: entryId,
  cycle_id: cycleId,
  listing_id: listingId,
  listing_title: "Two-bedroom in   Westlands\n",
  email: address,
  created_at: createdAt,
};
const rpc = jest.fn();
const fetchMock = jest.fn();
const makeActionLink = jest.fn();
const linksConfigured = jest.fn();
const originalFetch = global.fetch;
const previousCron = process.env.CRON_SECRET;
const previousKey = process.env.RESEND_API_KEY;

jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("@/lib/listing-waitlist/action-links", () => ({
  listingWaitlistActionUrl: (...args: unknown[]) => makeActionLink(...args),
  listingWaitlistLinksConfigured: () => linksConfigured(),
}));

function request(auth = `Bearer ${secret}`) {
  return new Request("https://site.example.invalid/api/cron/listing-waitlist", {
    method: "POST",
    headers: { Authorization: auth },
  });
}

function rpcResult(data: unknown, error: unknown = null) {
  return { abortSignal: async () => ({ data, error }) };
}

function queuedEmail(job = ready, status = "sent") {
  rpc
    .mockReturnValueOnce(rpcResult(queue))
    .mockReturnValueOnce(rpcResult(job))
    .mockReturnValueOnce(rpcResult({ status }));
}

function delivered() {
  return Response.json({ id: providerId }, { status: 200 });
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.CRON_SECRET = secret;
  process.env.RESEND_API_KEY = providerKey;
  makeActionLink.mockImplementation((_entry, _cycle, action) =>
    action === "confirm" ? confirmationUrl : actionUrl,
  );
  linksConfigured.mockReturnValue(true);
  global.fetch = fetchMock;
});

afterAll(() => {
  global.fetch = originalFetch;
  if (previousCron === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousCron;
  if (previousKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = previousKey;
});

it("rejects an unauthorized request without claiming or sending jobs", async () => {
  const response = await POST(request("Bearer incorrect"));
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(rpc).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("returns a valid empty-queue receipt and uses a bounded claim", async () => {
  rpc.mockReturnValueOnce(rpcResult({ jobs: [], review: 0 }));
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    success: true,
    emailAccepted: 0,
    inApp: 0,
    hasMoreJobs: false,
  });
  expect(rpc).toHaveBeenCalledWith("claim_listing_waitlist_delivery", {
    p_limit: 6,
    p_email_enabled: true,
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("sends both cycle-bound links with a frozen confirmation time and records acceptance", async () => {
  queuedEmail({ ...ready, kind: "confirmation" });
  fetchMock.mockResolvedValueOnce(delivered());

  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    success: true,
    emailAccepted: 1,
  });
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "begin_listing_waitlist_delivery",
    ownership,
  );
  expect(makeActionLink).toHaveBeenCalledWith(
    entryId,
    cycleId,
    "confirm",
    createdAt,
  );
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails");
  expect(options.headers["Idempotency-Key"]).toBe(
    `listing-waitlist/confirmation/${id}`,
  );
  expect(makeActionLink).toHaveBeenCalledWith(entryId, cycleId, "stop");
  const body = JSON.parse(options.body);
  expect(body.to).toEqual([address]);
  expect(body.text).toContain(confirmationUrl);
  expect(body.text).toContain(`Stop this alert: ${actionUrl}`);
  expect(body.text).not.toContain("Westlands");
  expect(body.text).not.toContain(listingId);
  expect(body.text).not.toContain(address);
  expect(rpc).toHaveBeenLastCalledWith("finish_listing_waitlist_delivery", {
    ...ownership,
    p_outcome: "accepted",
    p_provider_id: providerId,
  });
});

it("gives the renter an exact listing link and a cycle-specific management link", async () => {
  queuedEmail();
  fetchMock.mockResolvedValueOnce(delivered());

  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(makeActionLink).toHaveBeenCalledWith(entryId, cycleId, "stop");
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.text).toContain(siteUrl(`/listings/${listingId}`));
  expect(body.text).toContain(actionUrl);
  expect(body.text).toContain("Two-bedroom in Westlands is listed");
  expect(body.headers).toEqual({ "List-Unsubscribe": `<${actionUrl}>` });
});

it.each([
  ["stale", 200],
  ["cancelled", 200],
  ["review", 503],
] as const)(
  "does not send when the last-mile check returns %s",
  async (status, expected) => {
    rpc
      .mockReturnValueOnce(rpcResult(queue))
      .mockReturnValueOnce(rpcResult({ status }));
    const response = await POST(request());
    expect(response.status).toBe(expected);
    expect(await response.json()).toMatchObject({ [status]: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(2);
  },
);

it.each(["provider key", "link signing"] as const)(
  "still processes in-app jobs without %s",
  async (missing) => {
    if (missing === "provider key") delete process.env.RESEND_API_KEY;
    else linksConfigured.mockReturnValue(false);
    rpc
      .mockReturnValueOnce(rpcResult(queue))
      .mockReturnValueOnce(rpcResult({ status: "sent" }));

    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success: false,
      code: "email_unavailable",
      inApp: 1,
      errors: 0,
    });
    expect(rpc).toHaveBeenNthCalledWith(1, "claim_listing_waitlist_delivery", {
      p_limit: 6,
      p_email_enabled: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it("retries a malformed acceptance without changing the email or idempotency key", async () => {
  queuedEmail({ ...ready, kind: "confirmation" }, "queued");
  queuedEmail({ ...ready, kind: "confirmation" });
  fetchMock
    .mockResolvedValueOnce(Response.json({ id: "not-a-provider-uuid" }))
    .mockResolvedValueOnce(delivered());

  const first = await POST(request());
  const second = await POST(request());
  expect(await first.json()).toMatchObject({ emailAccepted: 0, queued: 1 });
  expect(await second.json()).toMatchObject({ emailAccepted: 1, queued: 0 });
  const options = fetchMock.mock.calls.map((call) => call[1]);
  expect(options[0].headers["Idempotency-Key"]).toBe(
    options[1].headers["Idempotency-Key"],
  );
  expect(options[0].body).toBe(options[1].body);
  expect(rpc).toHaveBeenNthCalledWith(3, "finish_listing_waitlist_delivery", {
    ...ownership,
    p_outcome: "retry",
  });
});

it.each([
  [409, "concurrent_idempotent_requests", "retry", "queued", 200],
  [409, "invalid_idempotent_request", "uncertain", "review", 503],
  [429, "rate_limit_exceeded", "retry", "queued", 200],
  [422, "validation_error", "failed", "failed", 503],
] as const)(
  "records provider HTTP %i (%s) as %s",
  async (http, code, outcome, stored, expected) => {
    queuedEmail(ready, stored);
    fetchMock.mockResolvedValueOnce(
      Response.json({ name: code }, { status: http }),
    );

    const response = await POST(request());
    expect(response.status).toBe(expected);
    expect(rpc).toHaveBeenLastCalledWith("finish_listing_waitlist_delivery", {
      ...ownership,
      p_outcome: outcome,
    });
    const result = await response.json();
    expect(result[stored]).toBe(1);
  },
);

it("reports queue errors without exposing the database error or trying the provider", async () => {
  rpc.mockReturnValueOnce(
    rpcResult(null, { message: "private database details" }),
  );
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    success: false,
    code: "queue_unavailable",
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
