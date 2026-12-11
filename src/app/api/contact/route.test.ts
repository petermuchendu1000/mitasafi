/** @jest-environment node */
import { POST } from "./route";
import { POST as runDelivery } from "../cron/contact-delivery/route";
import { CONTACT_EMAIL, MAIL_FROM, SUPPORT_EMAIL } from "@/lib/site/urls";

const rpc = jest.fn();
const afterResponse = jest.fn<void, [() => Promise<void>]>();
const transport = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
jest.mock("next/server", () => ({
  after: (fn: () => Promise<void>) => afterResponse(fn),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));

const requestId = "4da10000-9246-428c-9367-10d6bdeb5a76";
const leaseToken = "3613a864-7b01-4db5-80a2-490625187770";
const emailId = "6cf2c762-1fd1-45c1-8ae4-bcd6a798c4f6";
const site = "https://contact.example.invalid";
const originalEnv = { ...process.env };
const originalFetch = global.fetch;
let requestIp = 1;
const valid = {
  requestId,
  name: "  Sample Contact  ",
  email: "  PERSON@example.invalid  ",
  topic: "enterprise",
  message: "  I need help setting up several rental buildings.  ",
  website: "",
};
const job = {
  submission_id: requestId,
  lease_token: leaseToken,
  topic: valid.topic,
  name: valid.name.trim(),
  email: valid.email.trim().toLowerCase(),
  message: valid.message.trim(),
};

function send(
  body: string | ReadableStream<Uint8Array>,
  headers: Record<string, string> = {},
) {
  return POST(
    new Request(`${site}/api/contact`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: site,
        "Sec-Fetch-Site": "same-origin",
        "X-Forwarded-For": `203.0.113.${requestIp++}`,
        ...headers,
      },
      body,
      ...(typeof body === "string" ? {} : { duplex: "half" }),
    } as RequestInit),
  );
}

function cron(bearer?: string) {
  return runDelivery(
    new Request(`${site}/api/cron/contact-delivery`, {
      method: "POST",
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    }),
  );
}

function database(data: unknown, error: unknown = null) {
  return { abortSignal: async () => ({ data, error }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.RESEND_API_KEY = "test-key-no-provider-traffic";
  process.env.CRON_SECRET = "test-scheduler";
  rpc.mockReturnValue(database({ status: "received" }));
  global.fetch = transport;
});
afterAll(() => {
  global.fetch = originalFetch;
  process.env = originalEnv;
});

test("acknowledges only a durable record, then offers fast dispatch without blocking the receipt", async () => {
  const reply = await send(JSON.stringify(valid));
  expect(reply.status).toBe(202);
  expect(reply.headers.get("cache-control")).toBe("no-store");
  expect(await reply.json()).toEqual({ reference: requestId });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("submit_public_contact", {
    p_submission_id: requestId,
    p_topic: job.topic,
    p_name: job.name,
    p_email: job.email,
    p_message: job.message,
  });
  expect(afterResponse).toHaveBeenCalledTimes(1);
  expect(transport).not.toHaveBeenCalled();
});

test.each(["conflict", "rate_limited", "invalid", "unknown"])(
  "does not issue a receipt for database outcome %s",
  async (status) => {
    rpc.mockReturnValue(database({ status }));
    const reply = await send(JSON.stringify(valid));
    const expected: Record<string, number> = {
      conflict: 409,
      rate_limited: 429,
      invalid: 422,
    };
    expect(reply.status).toBe(expected[status] ?? 503);
    expect(await reply.json()).toEqual({ error: expect.any(String) });
    expect(afterResponse).not.toHaveBeenCalled();
  },
);

test("keeps missing database acknowledgements and mail configuration from looking like success", async () => {
  rpc.mockReturnValue(database(null, { details: "database-only details" }));
  const databaseFailure = await send(JSON.stringify(valid));
  expect(databaseFailure.status).toBe(503);
  expect(await databaseFailure.text()).not.toContain("database-only details");
  delete process.env.RESEND_API_KEY;
  rpc.mockClear();
  expect((await send(JSON.stringify(valid))).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  expect(afterResponse).not.toHaveBeenCalled();
});

test.each([
  [JSON.stringify({ ...valid, topic: "unknown" }), {}, 422],
  [JSON.stringify({ ...valid, message: " \n short " }), {}, 422],
  [
    JSON.stringify({
      ...valid,
      email: "hello@example.invalid,other@example.invalid",
    }),
    {},
    422,
  ],
  [JSON.stringify({ ...valid, website: "bot filled hidden field" }), {}, 422],
  [JSON.stringify({ ...valid, recipient: "another@example.invalid" }), {}, 422],
  [
    JSON.stringify(valid),
    {
      Origin: "https://foreign.example.invalid",
      "Sec-Fetch-Site": "cross-site",
    },
    403,
  ],
  [JSON.stringify(valid), { "Content-Type": "text/plain" }, 400],
  [JSON.stringify(valid), { "Content-Length": "32769" }, 413],
] as const)(
  "rejects unsafe submissions before any queue write",
  async (body, headers, status) => {
    expect((await send(body, headers)).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
    expect(afterResponse).not.toHaveBeenCalled();
  },
);

test("rejects an oversized streamed body without relying on Content-Length", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(32_769));
      controller.close();
    },
  });
  expect((await send(body)).status).toBe(413);
  expect(rpc).not.toHaveBeenCalled();
});

test("cron authorization is enforced before queue or mail access", async () => {
  expect((await cron()).status).toBe(401);
  expect((await cron("wrong-secret")).status).toBe(401);
  delete process.env.CRON_SECRET;
  expect((await cron("test-scheduler")).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
});

test("a failed immediate send leaves the durable message for the scheduler, with a stable provider key and body", async () => {
  rpc.mockImplementation((name: string, args: { p_outcome?: string }) => {
    if (name === "submit_public_contact")
      return database({ status: "received" });
    if (name === "claim_due_public_contact")
      return database({ expired: 0, rows: [job] });
    return database({ status: args.p_outcome === "sent" ? "sent" : "queued" });
  });
  transport.mockRejectedValueOnce(new Error("timeout"));
  transport.mockResolvedValueOnce(Response.json({ id: emailId }));
  const reply = await send(JSON.stringify(valid));
  expect(reply.status).toBe(202);
  await afterResponse.mock.calls[0][0]();
  expect(rpc).toHaveBeenCalledWith("claim_due_public_contact", {
    p_limit: 1,
    p_submission_id: requestId,
  });
  expect(rpc).toHaveBeenCalledWith("finish_public_contact_delivery", {
    p_submission_id: requestId,
    p_lease_token: leaseToken,
    p_outcome: "retry",
  });

  const result = await cron("test-scheduler");
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    success: true,
    sent: 1,
    queued: 0,
    stale: 0,
    failed: 0,
    errors: 0,
    expired: 0,
  });
  expect(rpc).toHaveBeenCalledWith("claim_due_public_contact", { p_limit: 3 });
  expect(rpc).toHaveBeenLastCalledWith("finish_public_contact_delivery", {
    p_submission_id: requestId,
    p_lease_token: leaseToken,
    p_outcome: "sent",
  });
  const [first, second] = transport.mock.calls.map(([, request]) => request);
  expect(first?.headers).toEqual(second?.headers);
  expect(first?.body).toEqual(second?.body);
  expect(second?.headers).toMatchObject({
    "Idempotency-Key": `public-contact/${requestId}`,
  });
  expect(JSON.parse(second?.body as string)).toEqual({
    from: MAIL_FROM.notifications,
    to: [CONTACT_EMAIL],
    reply_to: job.email,
    subject: "MitaSafi contact · Property management",
    tags: [{ name: "contact_reference", value: requestId }],
    text: `Reference ${requestId}\nFrom ${job.name} <${job.email}>\n\n${job.message}`,
  });
});

test("technical support uses the fixed support inbox and a malformed provider reply stays queued", async () => {
  rpc.mockReturnValueOnce(
    database({ expired: 0, rows: [{ ...job, topic: "support" }] }),
  );
  rpc.mockReturnValueOnce(database({ status: "queued" }));
  transport.mockResolvedValueOnce(Response.json({}));
  const response = await cron("test-scheduler");
  expect(await response.json()).toMatchObject({ queued: 1, sent: 0 });
  expect(JSON.parse(transport.mock.calls[0][1]?.body as string).to).toEqual([
    SUPPORT_EMAIL,
  ]);
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_public_contact_delivery",
    expect.objectContaining({ p_outcome: "retry" }),
  );
});

test("expired submissions surface in the scheduled workflow without exposing the payload", async () => {
  rpc.mockReturnValueOnce(database({ expired: 2, rows: [] }));
  const response = await cron("test-scheduler");
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ success: false, expired: 2 });
  expect(transport).not.toHaveBeenCalled();
});

test("the scheduler still runs the retention sweep when mail is unconfigured", async () => {
  delete process.env.RESEND_API_KEY;
  rpc.mockReturnValueOnce(database({ expired: 2, rows: [] }));
  const response = await cron("test-scheduler");
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    success: false,
    code: "mail_unavailable",
    expired: 2,
  });
  expect(rpc).toHaveBeenCalledWith("claim_due_public_contact", { p_limit: 0 });
  expect(transport).not.toHaveBeenCalled();
});

test.each([
  ["sign-in", "Account access request"],
  ["sign-in-methods", "Sign-in method change request"],
])(
  "stores %s cases in the existing private support queue",
  async (issue, heading) => {
    const response = await send(
      JSON.stringify({
        ...valid,
        topic: "support",
        issue,
        message: "My previous phone number no longer receives text messages.",
      }),
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ reference: requestId });
    expect(rpc).toHaveBeenCalledWith(
      "submit_public_contact",
      expect.objectContaining({
        p_submission_id: requestId,
        p_topic: "support",
        p_message:
          heading +
          "\n\nMy previous phone number no longer receives text messages.",
      }),
    );
  },
);

test("rejects unsupported issue labels, incorrect routing and overlong queue messages", async () => {
  for (const fields of [
    { topic: "support", issue: "lost-password" },
    { topic: "enterprise", issue: "sign-in" },
    { topic: "enterprise", issue: "small-deposit-refund" },
    { topic: "support", issue: "sign-in", message: "x".repeat(4000) },
  ]) {
    const response = await send(JSON.stringify({ ...valid, ...fields }));
    expect(response.status).toBe(422);
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(afterResponse).not.toHaveBeenCalled();
});

test("queues a small deposit refund request with its support context", async () => {
  const message = "Please review the KES 9.99 refund on my move-out statement.";
  const response = await send(
    JSON.stringify({
      ...valid,
      topic: "support",
      issue: "small-deposit-refund",
      message,
    }),
  );
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ reference: requestId });
  expect(rpc).toHaveBeenCalledWith(
    "submit_public_contact",
    expect.objectContaining({
      p_topic: "support",
      p_message: "Small deposit refund request\n\n" + message,
      p_submission_id: requestId,
    }),
  );
});
