/** @jest-environment node */

import { inspectDepositRefundPilot } from "@/lib/payments/deposit-refund-pilot";
import { inspectRentEtimsPilot } from "@/lib/tax/rent-etims-pilot";
import { POST } from "./route";

jest.mock("@/lib/payments/deposit-refund-pilot", () => ({
  inspectDepositRefundPilot: jest.fn(),
}));
jest.mock("@/lib/tax/rent-etims-pilot", () => ({
  inspectRentEtimsPilot: jest.fn(),
}));

const originalEnv = process.env;
const secret = "fixture-only-preflight-bearer";
const merchantId = "244bb153-4c18-45de-8dac-9f582f17d2e8";
const leaseId = "12b1e3c4-c8a1-49ea-80d3-d1a7b086cd6d";
const refundInput = { workflow: "deposit_refund", merchantId };

function request(
  body: unknown,
  credential: string | null = secret,
  contentType = "application/json",
) {
  return new Request(
    "https://staging.example.invalid/api/cron/landlord-pilot-preflight",
    {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        ...(credential && { Authorization: `Bearer ${credential}` }),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  process.env = { ...originalEnv, CRON_SECRET: secret };
  jest.resetAllMocks();
});

afterEach(() => {
  process.env = originalEnv;
});

it.each([null, "wrong-bearer"])(
  "rejects missing or incorrect cron authorization",
  async (credential) => {
    const response = await POST(request(refundInput, credential));
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(inspectDepositRefundPilot).not.toHaveBeenCalled();
    expect(inspectRentEtimsPilot).not.toHaveBeenCalled();
  },
);

it("denies access when the app has no configured cron secret", async () => {
  delete process.env.CRON_SECRET;
  expect((await POST(request(refundInput))).status).toBe(401);
  expect(inspectDepositRefundPilot).not.toHaveBeenCalled();
});

it.each([
  "{broken",
  "x".repeat(1_025),
  { workflow: "unknown", merchantId },
  { workflow: "deposit_refund", merchantId: "merchant" },
  {
    workflow: "deposit_refund",
    merchantId: "00000000-0000-0000-0000-000000000000",
  },
  { ...refundInput, leaseId },
  { workflow: "rent_etims_credit_note", merchantId },
])(
  "rejects malformed or mixed scope before reading configuration",
  async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(inspectDepositRefundPilot).not.toHaveBeenCalled();
    expect(inspectRentEtimsPilot).not.toHaveBeenCalled();
  },
);

it("only accepts JSON requests", async () => {
  expect((await POST(request(refundInput, secret, "text/plain"))).status).toBe(
    400,
  );
  expect(inspectDepositRefundPilot).not.toHaveBeenCalled();
});

it("projects only the configuration checks for the requested refund merchant", async () => {
  jest.mocked(inspectDepositRefundPilot).mockResolvedValue({
    dispatch_enabled: true,
    dispatch_account_configured: true,
    monitor_account_configured: true,
    source: { outcome: "eligible" },
    external_verification: "not_checked",
  });
  const response = await POST(
    request({ ...refundInput, merchantId: merchantId.toUpperCase() }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({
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
  });
  expect(inspectDepositRefundPilot).toHaveBeenCalledWith(merchantId);
  expect(inspectRentEtimsPilot).not.toHaveBeenCalled();
});

it("reports a failed opt-in and an unknown database read as blocked", async () => {
  jest.mocked(inspectDepositRefundPilot).mockResolvedValue({
    dispatch_enabled: false,
    dispatch_account_configured: true,
    monitor_account_configured: false,
    source: { outcome: "unavailable" },
    external_verification: "not_checked",
  });
  const response = await POST(request(refundInput));
  expect(await response.json()).toMatchObject({
    status: "configuration_blocked",
    checks: {
      application_opt_in: "fail",
      monitoring_account: "fail",
      approved_funding_source: "unknown",
    },
  });
});

it("does not report an unverified database read as ready", async () => {
  jest.mocked(inspectDepositRefundPilot).mockResolvedValue({
    dispatch_enabled: true,
    dispatch_account_configured: true,
    monitor_account_configured: true,
    source: { outcome: "unavailable" },
    external_verification: "not_checked",
  });
  const response = await POST(request(refundInput));
  expect(await response.json()).toMatchObject({
    status: "configuration_blocked",
    checks: {
      application_opt_in: "pass",
      dispatch_account: "pass",
      monitoring_account: "pass",
      approved_funding_source: "unknown",
    },
  });
});

it("keeps invoice readiness separate from the credit-note flag and correction scope", async () => {
  jest.mocked(inspectRentEtimsPilot).mockResolvedValue({
    invoices_enabled: true,
    credit_notes_enabled: false,
    connector_configured: true,
    lease: { outcome: "eligible", credit_notes_eligible: false },
    external_verification: "not_checked",
  });
  const invoice = await POST(
    request({ workflow: "rent_etims_invoice", leaseId }),
  );
  const creditNote = await POST(
    request({ workflow: "rent_etims_credit_note", leaseId }),
  );
  expect(await invoice.json()).toMatchObject({
    status: "configuration_ready",
    checks: { application_opt_in: "pass", lease_enrollment: "pass" },
  });
  expect(await creditNote.json()).toMatchObject({
    status: "configuration_blocked",
    checks: {
      application_opt_in: "fail",
      lease_enrollment: "pass",
      credit_note_scope: "fail",
    },
  });
  expect(inspectRentEtimsPilot).toHaveBeenNthCalledWith(1, leaseId);
  expect(inspectRentEtimsPilot).toHaveBeenNthCalledWith(2, leaseId);
  expect(inspectDepositRefundPilot).not.toHaveBeenCalled();
});

it("reports inspection errors without disclosing upstream identifiers or error bodies", async () => {
  jest.mocked(inspectDepositRefundPilot).mockRejectedValue(new Error(secret));
  const response = await POST(request(refundInput));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "preflight_unavailable" });
});
