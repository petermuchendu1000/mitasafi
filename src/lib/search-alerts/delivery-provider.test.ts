/** @jest-environment node */
import { MAIL_FROM, siteUrl, SUPPORT_EMAIL } from "@/lib/site/urls";
import {
  searchAlertEmailConfigured,
  searchAlertSmsConfigured,
  sendSearchAlertDigest,
} from "./delivery-provider";

const env = process.env;
const oldFetch = global.fetch;
const transport = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const alert = "50000000-0000-4000-8000-000000000001";
const listing = "60000000-0000-4000-8000-000000000001";
const provider = "70000000-0000-4000-8000-000000000001";
const payload = {
  listings: [listing],
  text: "One matching rental",
  unsubscribe_url: siteUrl("/search-alerts/manage?key=sample"),
};
const phone = "+254700000001";
const email = "subscriber@example.invalid";

beforeEach(() => {
  jest.resetAllMocks();
  process.env = {
    ...env,
    RESEND_API_KEY: "re_test_reserved_key",
    SEARCH_ALERTS_SMS_ENABLED: "true",
    SMS_ENABLED: "true",
    HASHBACK_API_KEY: "test_hashback_key_reserved",
    SMS_SENDER_ID: "MitaSafi",
  };
  global.fetch = transport;
});
afterEach(() => {
  global.fetch = oldFetch;
  process.env = env;
});

test("Resend retries a frozen payload with the same provider idempotency key", async () => {
  transport.mockResolvedValueOnce(
    Response.json({ name: "concurrent_idempotent_requests" }, { status: 409 }),
  );
  transport.mockResolvedValueOnce(Response.json({ id: provider }));
  expect(await sendSearchAlertDigest(alert, "email", email, payload)).toBe(
    "retry",
  );
  expect(await sendSearchAlertDigest(alert, "email", email, payload)).toBe(
    "accepted",
  );
  const [first, retry] = transport.mock.calls;
  expect(first[0]).toBe("https://api.resend.com/emails");
  expect(first[1]?.headers).toMatchObject({
    "Idempotency-Key": `search-alert/${alert}`,
  });
  expect(first[1]?.body).toEqual(retry[1]?.body);
  expect(JSON.parse(first[1]?.body as string)).toEqual({
    from: MAIL_FROM.alerts,
    to: [email],
    reply_to: SUPPORT_EMAIL,
    subject: "New rentals match your MitaSafi search",
    text: payload.text,
    headers: { "List-Unsubscribe": `<${payload.unsubscribe_url}>` },
  });
});

test("a provider conflict over a different email payload does not get a new key or retry", async () => {
  transport.mockResolvedValueOnce(
    Response.json({ name: "invalid_idempotent_request" }, { status: 409 }),
  );
  expect(await sendSearchAlertDigest(alert, "email", email, payload)).toBe(
    "uncertain",
  );
  expect(transport).toHaveBeenCalledTimes(1);
});

test("SMS counts as sent only when the gateway returns a message id", async () => {
  transport.mockResolvedValueOnce(
    Response.json({ success: true, id: "hb_fixture", status: "queued" }),
  );
  expect(await sendSearchAlertDigest(alert, "sms", phone, payload)).toBe(
    "accepted",
  );
  const [url, request] = transport.mock.calls[0];
  expect(url).toBe("https://api.hashback.co.ke/sms/send");
  expect(JSON.parse(request?.body as string)).toEqual({
    to: "254700000001",
    message: payload.text,
    sender_id: "MitaSafi",
  });
  // The gateway answers 200 with success: true for a number it cannot use, so
  // the flag on its own never counts as a send.
  transport.mockResolvedValueOnce(
    Response.json({ success: true, recipients: 0, invalid: [phone] }),
  );
  expect(await sendSearchAlertDigest(alert, "sms", phone, payload)).toBe(
    "uncertain",
  );
});

test("an SMS timeout is held for review and a rejected message does not retry", async () => {
  transport.mockRejectedValueOnce(new Error("network timeout"));
  expect(await sendSearchAlertDigest(alert, "sms", phone, payload)).toBe(
    "uncertain",
  );
  transport.mockResolvedValueOnce(
    Response.json(
      { error: { code: "NO_RECIPIENTS", message: "No valid recipients" } },
      { status: 400 },
    ),
  );
  expect(await sendSearchAlertDigest(alert, "sms", phone, payload)).toBe(
    "failed",
  );
});

test("configuration and stop-link safety are checked before network access", async () => {
  expect(searchAlertEmailConfigured()).toBe(true);
  expect(searchAlertSmsConfigured()).toBe(true);
  // A stored contact outside the Kenyan mobile range is this alert's own
  // problem, so it is dropped rather than queued again every run.
  expect(
    await sendSearchAlertDigest(alert, "sms", "+447700900000", payload),
  ).toBe("failed");
  process.env.RESEND_API_KEY = "missing";
  process.env.HASHBACK_API_KEY = "short";
  expect(searchAlertEmailConfigured()).toBe(false);
  expect(searchAlertSmsConfigured()).toBe(false);
  expect(await sendSearchAlertDigest(alert, "sms", phone, payload)).toBe(
    "retry",
  );
  expect(
    await sendSearchAlertDigest(alert, "email", email, {
      ...payload,
      unsubscribe_url: "https://foreign.example.invalid/stop",
    }),
  ).toBe("failed");
  expect(transport).not.toHaveBeenCalled();
});
