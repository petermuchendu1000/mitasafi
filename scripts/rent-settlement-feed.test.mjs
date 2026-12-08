import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sendSettlementFeed } from "./rent-settlement-feed.mjs";

const sourceId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const key = Buffer.alloc(32, 13);
const url = "https://example.invalid/api/payments/rent/settlement-feed";
const env = {
  RENT_SETTLEMENT_SOURCE_ID: sourceId,
  RENT_SETTLEMENT_SOURCE_KEY: key.toString("base64").replace(/=+$/, ""),
  RENT_SETTLEMENT_FEED_URL: url,
};
const payment = {
  externalId: "statement-202612:credit/1",
  postedOn: "2026-12-08",
  amount: 4800.25,
  currency: "KES",
  receipt: "xq96dh4f11",
};

function input(...rows) {
  return Readable.from(rows.map((row) => `${JSON.stringify(row)}\n`));
}

test("signs normalized JSONL credit events with a scope, exact body and current timestamp", async () => {
  const now = Date.parse("2026-12-08T12:00:00.000Z");
  const sent = [];
  const summary = await sendSettlementFeed(
    input(payment, { ...payment, externalId: "credit/2", receipt: undefined }),
    {
      env,
      now: () => now,
      send: async (endpoint, options) => {
        assert.equal(endpoint, url);
        assert.equal(options.redirect, "manual");
        assert.equal(
          options.headers["X-Rent-Settlement-Timestamp"],
          String(now / 1000),
        );
        const expected = createHmac("sha256", key)
          .update(`v1.${now / 1000}.`)
          .update(options.body)
          .digest("hex");
        assert.equal(
          options.headers["X-Rent-Settlement-Signature"],
          `v1=${expected}`,
        );
        sent.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      },
    },
  );
  assert.deepEqual(summary, { accepted: 2, total: 2 });
  assert.deepEqual(
    sent,
    [
      { ...payment, sourceId, receipt: "XQ96DH4F11" },
      { ...payment, sourceId, externalId: "credit/2", receipt: undefined },
    ].map((row) => JSON.parse(JSON.stringify(row))),
  );
});

test("re-signs identical evidence on network errors, HTTP 503 and HTTP 429 only", async () => {
  let clock = Date.parse("2026-12-08T12:00:00.000Z");
  const requests = [];
  const waits = [];
  const summary = await sendSettlementFeed(input(payment), {
    env,
    now: () => clock,
    wait: async (milliseconds) => {
      waits.push(milliseconds);
      clock += 1000;
    },
    send: async (_, request) => {
      requests.push(request);
      if (requests.length === 1) throw new Error("hidden transport details");
      if (requests.length === 2) return new Response(null, { status: 503 });
      if (requests.length === 3)
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": "3" },
        });
      return new Response(null, { status: 204 });
    },
  });
  assert.deepEqual(summary, { accepted: 1, total: 1 });
  assert.equal(new Set(requests.map((item) => item.body)).size, 1);
  assert.equal(
    new Set(requests.map((item) => item.headers["X-Rent-Settlement-Signature"]))
      .size,
    4,
  );
  assert.deepEqual(waits, [500, 1000, 3000]);
});

test("stops immediately at a conflicting row and reports only aggregate output", async () => {
  let calls = 0;
  const summary = await sendSettlementFeed(input(payment, payment, payment), {
    env,
    wait: async () => assert.fail("must not wait"),
    send: async () => {
      calls++;
      return calls === 1
        ? new Response(null, { status: 204 })
        : new Response("private PII", { status: 409 });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(summary, {
    accepted: 1,
    total: 3,
    error: { code: "entry_refused", status: 409 },
  });
});

test("uses bounded retries and yields when a server asks for a longer backoff", async () => {
  let calls = 0;
  const unavailable = await sendSettlementFeed(input(payment), {
    env,
    send: async () => {
      calls++;
      return new Response(null, { status: 503 });
    },
    wait: async () => {},
  });
  assert.equal(calls, 4);
  assert.deepEqual(unavailable, {
    accepted: 0,
    total: 1,
    error: { code: "temporarily_unavailable" },
  });

  const deferred = await sendSettlementFeed(input(payment), {
    env,
    send: async () =>
      new Response(null, { status: 429, headers: { "Retry-After": "91" } }),
    wait: async () => assert.fail("must yield to next schedule"),
  });
  assert.deepEqual(deferred, unavailable);
});

test("rejects invalid configuration and all malformed/oversized batches before dispatch", async () => {
  const send = async () => assert.fail("must not send");
  for (const alternateUrl of [
    url.replace("https:", "http:"),
    `${url}?key=private`,
    `${url}#fragment`,
    "https://example.invalid/wrong",
  ]) {
    assert.deepEqual(
      await sendSettlementFeed(input(payment), {
        env: { ...env, RENT_SETTLEMENT_FEED_URL: alternateUrl },
        send,
      }),
      {
        accepted: 0,
        total: 0,
        error: { code: "invalid_configuration" },
      },
    );
  }
  for (const rows of [
    input(payment, { ...payment, amount: 700.985 }),
    input({ ...payment, postedOn: "2026-02-29" }),
    input({ ...payment, receipt: "xq96dh4ß1" }),
    input({ ...payment, landlordId: "protected" }),
    input(...Array(1001).fill(payment)),
    Readable.from([`${JSON.stringify(payment)}${" ".repeat(2048)}\n`]),
  ]) {
    assert.deepEqual(await sendSettlementFeed(rows, { env, send }), {
      accepted: 0,
      total: 0,
      error: { code: "invalid_input" },
    });
  }
});

test("the executable returns aggregate JSON with the correct exit status", () => {
  const script = fileURLToPath(
    new URL("./rent-settlement-feed.mjs", import.meta.url),
  );
  const empty = spawnSync(process.execPath, [script], {
    env: { ...process.env, ...env },
    input: "",
    encoding: "utf8",
  });
  assert.equal(empty.status, 0);
  assert.deepEqual(JSON.parse(empty.stdout), { accepted: 0, total: 0 });
  assert.equal(empty.stderr, "");

  const malformed = spawnSync(process.execPath, [script], {
    env: { ...process.env, ...env },
    input: "{bad input",
    encoding: "utf8",
  });
  assert.equal(malformed.status, 1);
  assert.deepEqual(JSON.parse(malformed.stdout), {
    accepted: 0,
    total: 0,
    error: { code: "invalid_input" },
  });
  assert.equal(malformed.stderr, "");
});
