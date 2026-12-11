/** @jest-environment node */

import {
  getRentEtimsConnector,
  processRentEtimsInvoice,
} from "@/lib/tax/rent-etims-provider";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));
jest.mock("@/lib/tax/rent-etims-provider", () => ({
  ...jest.requireActual("@/lib/tax/rent-etims-provider"),
  getRentEtimsConnector: jest.fn(),
  processRentEtimsInvoice: jest.fn(),
}));

const mockRpc = jest.fn();
const sourceEnv = process.env;
const secret = "rent-cron-placeholder-for-tests";
const connector = {
  baseUrl: "https://test.example.invalid",
  token: "test-key",
};
const invoice = {
  id: "38211eb2-e46f-4c50-86ca-c0d9dfb2025a",
  token: "36767c22-b018-49b1-82ec-c4d6cc98d79f",
  operation: "issue" as const,
  account_key: "supplier-fixture",
  item_key: "lease-fixture",
  bill_id: "d29223e6-d824-47eb-861b-b73dd6ca3ec2",
  period: "2026-11",
  amount: 17500.25,
  currency: "KES" as const,
  issued_on: "2026-11-02",
};
const check = {
  ...invoice,
  id: "c063bf1a-1780-45bc-813f-c1b69cb76691",
  token: "cad8ff3e-5062-469a-bcc0-63642eac27fc",
  operation: "check" as const,
};

function request(authorized = true) {
  return new Request("https://app.invalid/api/cron/rent-etims", {
    method: "POST",
    headers: authorized ? { authorization: `Bearer ${secret}` } : {},
  });
}

function fromDb(data: unknown, error?: unknown) {
  return { abortSignal: jest.fn().mockResolvedValue({ data, error }) };
}

beforeEach(() => {
  process.env = { ...sourceEnv, CRON_SECRET: secret, RENT_ETIMS_ENABLED: "true" };
  mockRpc.mockReset();
  jest.mocked(getRentEtimsConnector).mockReset().mockReturnValue(connector);
  jest.mocked(processRentEtimsInvoice).mockReset();
});

afterEach(() => {
  process.env = sourceEnv;
});

test.each([undefined, "false", "TRUE"])(
  "keeps a direct worker request paused unless invoice processing is enabled (%s)",
  async (flag) => {
    if (flag === undefined) delete process.env.RENT_ETIMS_ENABLED;
    else process.env.RENT_ETIMS_ENABLED = flag;
    process.env.RENT_ETIMS_CREDIT_NOTES_ENABLED = "true";
    mockRpc
      .mockReturnValueOnce(fromDb({ queued: 1, remaining: false }))
      .mockReturnValueOnce(fromDb([invoice]))
      .mockReturnValueOnce(fromDb({ state: "processing" }));
    jest.mocked(processRentEtimsInvoice).mockResolvedValue({ outcome: "pending" });

    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success: false,
      code: "worker_disabled",
    });
    expect(getRentEtimsConnector).not.toHaveBeenCalled();
    expect(processRentEtimsInvoice).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  },
);

test("unauthorized or unconfigured runs leave invoice intents untouched", async () => {
  expect((await POST(request(false))).status).toBe(401);
  expect(getRentEtimsConnector).not.toHaveBeenCalled();
  jest.mocked(getRentEtimsConnector).mockReturnValue(null);
  expect((await POST(request())).status).toBe(503);
  expect(mockRpc).not.toHaveBeenCalled();
});

test("passes the operation saved by the database and persists only matching evidence", async () => {
  mockRpc
    .mockReturnValueOnce(fromDb({ queued: 1, remaining: false }))
    .mockReturnValueOnce(fromDb([invoice, check]))
    .mockReturnValueOnce(fromDb({ state: "issued" }))
    .mockReturnValueOnce(fromDb({ state: "processing" }));
  jest
    .mocked(processRentEtimsInvoice)
    .mockResolvedValueOnce({
      outcome: "issued",
      invoice_number: "FIXTURE/2",
      issued_on: "2026-11-03",
      verification_code: null,
    })
    .mockResolvedValueOnce({ outcome: "pending" });

  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(processRentEtimsInvoice).toHaveBeenNthCalledWith(
    1,
    connector,
    invoice,
  );
  expect(processRentEtimsInvoice).toHaveBeenNthCalledWith(2, connector, check);
  expect(mockRpc).toHaveBeenNthCalledWith(3, "finish_rent_etims_invoice", {
    p_id: invoice.id,
    p_token: invoice.token,
    p_status: "issued",
    p_invoice_number: "FIXTURE/2",
    p_issued_on: "2026-11-03",
  });
  expect(mockRpc).toHaveBeenNthCalledWith(4, "finish_rent_etims_invoice", {
    p_id: check.id,
    p_token: check.token,
    p_status: "pending",
  });
  expect(await response.json()).toEqual({
    success: true,
    queued: 1,
    checked: 2,
    issued: 1,
    processing: 1,
    review: 0,
    unrecorded: 0,
    anotherBatchMayBeAvailable: false,
  });
});

test("a lost database write returns a safe failure without another issue request", async () => {
  mockRpc
    .mockReturnValueOnce(fromDb({ queued: 1, remaining: false }))
    .mockReturnValueOnce(fromDb([invoice]))
    .mockReturnValueOnce(fromDb(null, new Error("private DB diagnostic")));
  jest
    .mocked(processRentEtimsInvoice)
    .mockResolvedValue({ outcome: "pending" });
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    success: false,
    unrecorded: 1,
  });
  expect(processRentEtimsInvoice).toHaveBeenCalledTimes(1);
});

test("malformed claims cannot call the integration", async () => {
  mockRpc
    .mockReturnValueOnce(fromDb({ queued: 0, remaining: false }))
    .mockReturnValueOnce(fromDb([{ ...invoice, token: "wrong" }]));
  expect((await POST(request())).status).toBe(503);
  expect(processRentEtimsInvoice).not.toHaveBeenCalled();
});

test("keeps processing a valid claim beside malformed and duplicate records", async () => {
  mockRpc
    .mockReturnValueOnce(fromDb({ queued: 0, remaining: false }))
    .mockReturnValueOnce(
      fromDb([{ ...check, token: "wrong" }, invoice, invoice]),
    )
    .mockReturnValueOnce(fromDb({ state: "processing" }));
  jest
    .mocked(processRentEtimsInvoice)
    .mockResolvedValue({ outcome: "pending" });

  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ processing: 1, unrecorded: 2 });
  expect(processRentEtimsInvoice).toHaveBeenCalledTimes(1);
  expect(processRentEtimsInvoice).toHaveBeenCalledWith(connector, invoice);
});
