import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runPilotPreflight } from "./landlord-pilot-preflight.mjs";

const secret = "only-a-preflight-fixture";
const subject = "244bb153-4c18-45de-8dac-9f582f17d2e8";
const args = [
  "--site",
  "https://staging.example.invalid",
  "--workflow",
  "deposit_refund",
  "--subject",
  subject,
];
const report = {
  workflow: "deposit_refund",
  status: "configuration_ready",
  checks: {
    application_opt_in: "pass",
    dispatch_account: "pass",
    monitoring_account: "pass",
    approved_funding_source: "pass",
  },
  not_checked: [
    "github_scheduler",
    "provider_credentials",
    "provider_execution",
  ],
};

async function run({
  argv = args,
  env = { CRON_SECRET: secret },
  fetcher,
} = {}) {
  let stdout = "";
  let stderr = "";
  const calls = [];
  const code = await runPilotPreflight({
    argv,
    env,
    fetcher: async (...request) => {
      calls.push(request);
      return fetcher ? fetcher(...request) : Response.json(report);
    },
    stdout: {
      write: (text) => {
        stdout += text;
      },
    },
    stderr: {
      write: (text) => {
        stderr += text;
      },
    },
  });
  return { code, calls, stdout, stderr };
}

test("posts to the preflight endpoint only and rejects redirects", async () => {
  const result = await run();
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 1);
  const [[url, options]] = result.calls;
  assert.equal(
    url.href,
    "https://staging.example.invalid/api/cron/landlord-pilot-preflight",
  );
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, `Bearer ${secret}`);
  assert.deepEqual(JSON.parse(options.body), {
    workflow: "deposit_refund",
    merchantId: subject,
  });
  assert.deepEqual(JSON.parse(result.stdout), report);
  assert.doesNotMatch(result.stdout, new RegExp(secret));
});

test("exit 1 preserves a blocked configuration without declaring a live result", async () => {
  const blocked = {
    ...report,
    status: "configuration_blocked",
    checks: {
      ...report.checks,
      monitoring_account: "fail",
      approved_funding_source: "unknown",
    },
  };
  const result = await run({ fetcher: async () => Response.json(blocked) });
  assert.equal(result.code, 1);
  assert.deepEqual(JSON.parse(result.stdout), blocked);
});

test("refuses unsafe origins, missing credentials or invalid scope before fetch", async () => {
  for (const origin of [
    "http://staging.example.invalid",
    "https://user@staging.example.invalid",
    "https://staging.example.invalid/billing",
  ]) {
    const result = await run({
      argv: [...args.slice(0, 1), origin, ...args.slice(2)],
    });
    assert.equal(result.code, 2);
    assert.equal(result.calls.length, 0);
  }
  const missingSecret = await run({ env: {} });
  assert.equal(missingSecret.code, 2);
  assert.equal(missingSecret.calls.length, 0);
  const wrongScope = await run({ argv: [...args.slice(0, -1), "not-a-uuid"] });
  assert.equal(wrongScope.code, 2);
  assert.equal(wrongScope.calls.length, 0);
});

test("allows a local loopback preflight and uses the lease scope for credit notes", async () => {
  const result = await run({
    argv: [
      "--site",
      "http://127.0.0.1:19399",
      "--workflow",
      "rent_etims_credit_note",
      "--subject",
      subject,
    ],
    fetcher: async () =>
      Response.json({
        ...report,
        workflow: "rent_etims_credit_note",
        checks: {
          application_opt_in: "pass",
          connector_configuration: "pass",
          lease_enrollment: "pass",
          credit_note_scope: "pass",
        },
      }),
  });
  assert.equal(result.code, 0);
  const [[url, options]] = result.calls;
  assert.equal(url.hostname, "127.0.0.1");
  assert.deepEqual(JSON.parse(options.body), {
    workflow: "rent_etims_credit_note",
    leaseId: subject,
  });
});

test("rejects misleading or unrecognized reports without printing raw response data", async () => {
  for (const data of [
    {
      ...report,
      checks: { ...report.checks, approved_funding_source: "unknown" },
    },
    { ...report, not_checked: [] },
    { ...report, checks: { ...report.checks, token: secret } },
    { ...report, workflow: "rent_etims_invoice" },
  ]) {
    const result = await run({ fetcher: async () => Response.json(data) });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, new RegExp(secret));
  }
});

test("suppresses provider exceptions and untrusted HTTP error bodies", async () => {
  const denied = await run({
    fetcher: async () => new Response(secret, { status: 401 }),
  });
  const unavailable = await run({
    fetcher: async () => {
      throw new Error(secret);
    },
  });
  for (const result of [denied, unavailable]) {
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, new RegExp(secret));
  }
});

test("the standalone command exchanges the selected scope with a loopback endpoint", async (context) => {
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({
      method: request.method,
      path: request.url,
      authorization: request.headers.authorization,
      body: JSON.parse(body),
    });
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(report));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((done) => server.close(done)));
  const script = fileURLToPath(
    new URL("./landlord-pilot-preflight.mjs", import.meta.url),
  );
  const result = await promisify(execFile)(
    process.execPath,
    [
      script,
      "--site",
      `http://127.0.0.1:${server.address().port}`,
      ...args.slice(2),
    ],
    { env: { ...process.env, CRON_SECRET: secret } },
  );
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), report);
  assert.deepEqual(requests, [
    {
      method: "POST",
      path: "/api/cron/landlord-pilot-preflight",
      authorization: `Bearer ${secret}`,
      body: { workflow: "deposit_refund", merchantId: subject },
    },
  ]);
});
