/** @jest-environment node */

import {
  getRentEtimsConnector,
  processRentEtimsCreditNote,
} from "@/lib/tax/rent-etims-provider";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));
jest.mock("@/lib/tax/rent-etims-provider", () => ({
  ...jest.requireActual("@/lib/tax/rent-etims-provider"),
  getRentEtimsConnector: jest.fn(),
  processRentEtimsCreditNote: jest.fn(),
}));

const mockRpc = jest.fn();
const baseEnv = process.env;
const secret = "cron-placeholder-for-credit-note-tests";
const connector = {
  baseUrl: "https://bridge.example.invalid",
  token: "fixture",
};
const note = {
  id: "38211eb2-e46f-4c50-86ca-c0d9dfb2025a",
  token: "36767c22-b018-49b1-82ec-c4d6cc98d79f",
  operation: "check" as const,
  account_key: "supplier-fixture",
  item_key: "item-fixture",
  bill_id: "d29223e6-d824-47eb-861b-b73dd6ca3ec2",
  period: "2026-11",
  amount: 1250.25,
  currency: "KES" as const,
  original_invoice_number: "FIXTURE/INVOICE/5",
  original_issued_on: "2026-11-02",
  kind: "partial" as const,
  reason: "agreed_reduction" as const,
};

const rpcResult = (data: unknown, error?: unknown) => ({
  abortSignal: jest.fn().mockResolvedValue({ data, error }),
});
const run = (authorized = true) =>
  POST(
    new Request("https://app.invalid/api/cron/rent-etims-credit-notes", {
      method: "POST",
      headers: authorized ? { authorization: `Bearer ${secret}` } : {},
    }),
  );

beforeEach(() => {
  process.env = {
    ...baseEnv,
    CRON_SECRET: secret,
    RENT_ETIMS_CREDIT_NOTES_ENABLED: "true",
  };
  mockRpc.mockReset();
  jest.mocked(getRentEtimsConnector).mockReset().mockReturnValue(connector);
  jest.mocked(processRentEtimsCreditNote).mockReset();
});

afterEach(() => {
  process.env = baseEnv;
});

test.each([undefined, "false", "TRUE"])(
  "keeps a direct worker request paused unless credit note processing is enabled (%s)",
  async (flag) => {
    if (flag === undefined) delete process.env.RENT_ETIMS_CREDIT_NOTES_ENABLED;
    else process.env.RENT_ETIMS_CREDIT_NOTES_ENABLED = flag;
    process.env.RENT_ETIMS_ENABLED = "true";
    mockRpc
      .mockReturnValueOnce(rpcResult([{ ...note, operation: "issue" }]))
      .mockReturnValueOnce(rpcResult({ state: "processing" }));
    jest.mocked(processRentEtimsCreditNote).mockResolvedValue({ outcome: "pending" });

    const response = await run();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success: false,
      code: "worker_disabled",
    });
    expect(getRentEtimsConnector).not.toHaveBeenCalled();
    expect(processRentEtimsCreditNote).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  },
);

test("does not claim work without cron authorization and a configured connector", async () => {
  expect((await run(false)).status).toBe(401);
  expect(getRentEtimsConnector).not.toHaveBeenCalled();
  jest.mocked(getRentEtimsConnector).mockReturnValue(null);
  expect((await run()).status).toBe(503);
  expect(mockRpc).not.toHaveBeenCalled();
});

test("checks the database operation and records exact official note evidence", async () => {
  mockRpc
    .mockReturnValueOnce(rpcResult([note]))
    .mockReturnValueOnce(rpcResult({ state: "issued" }));
  jest.mocked(processRentEtimsCreditNote).mockResolvedValueOnce({
    outcome: "issued",
    note_number: "FIXTURE/CREDIT/1",
    issued_on: "2026-12-02",
    verification_code: null,
  });
  const response = await run();
  expect(response.status).toBe(200);
  expect(processRentEtimsCreditNote).toHaveBeenCalledWith(connector, note);
  expect(mockRpc).toHaveBeenNthCalledWith(2, "finish_rent_etims_credit_note", {
    p_id: note.id,
    p_token: note.token,
    p_status: "issued",
    p_note_number: "FIXTURE/CREDIT/1",
    p_issued_on: "2026-12-02",
  });
  expect(await response.json()).toMatchObject({
    success: true,
    checked: 1,
    issued: 1,
  });
});

test("invalid or duplicated claims cannot cause another connector request", async () => {
  mockRpc
    .mockReturnValueOnce(rpcResult([{ ...note, token: "invalid" }, note, note]))
    .mockReturnValueOnce(rpcResult({ state: "processing" }));
  jest
    .mocked(processRentEtimsCreditNote)
    .mockResolvedValueOnce({ outcome: "pending" });
  const response = await run();
  expect(response.status).toBe(503);
  expect(processRentEtimsCreditNote).toHaveBeenCalledTimes(1);
  expect(await response.json()).toMatchObject({ processing: 1, unrecorded: 2 });
});
