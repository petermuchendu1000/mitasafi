/** @jest-environment node */

import {
  getRentEtimsConnector,
  readRentEtimsDocument,
} from "@/lib/tax/rent-etims-provider";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: mockGetUser } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));
jest.mock("@/lib/tax/rent-etims-provider", () => ({
  getRentEtimsConnector: jest.fn(),
  readRentEtimsDocument: jest.fn(),
}));

const mockGetUser = jest.fn();
const mockRpc = jest.fn();
const actor = "23dc4b22-7400-4776-920b-64c0f4c1869a";
const bill = "a4e3c01f-c51b-44c6-8f95-07e3c7f64c18";
const invoice = {
  id: "c4693892-c3d3-49cf-b561-5b53eb544640",
  invoice_number: "FIXTURE/2026-1",
};
const connector = { baseUrl: "https://test.example.invalid", token: "fixture" };

const download = (billId = bill) =>
  GET(
    new Request(`https://app.invalid/api/payments/rent/tax-invoices/${billId}`),
    {
      params: Promise.resolve({ billId }),
    },
  );

function setInvoice(data: unknown) {
  mockRpc.mockReturnValue({
    abortSignal: jest.fn().mockResolvedValue({ data, error: null }),
  });
}

beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: actor } } });
  mockRpc.mockReset();
  jest.mocked(getRentEtimsConnector).mockReset().mockReturnValue(connector);
  jest.mocked(readRentEtimsDocument).mockReset();
});

test("rejects invalid IDs, signed-out access and foreign bills before fetching", async () => {
  expect((await download("invalid")).status).toBe(404);
  mockGetUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await download()).status).toBe(401);
  setInvoice(null);
  expect((await download()).status).toBe(404);
  expect(readRentEtimsDocument).not.toHaveBeenCalled();
});

test("returns the certified connector bytes as a private attachment", async () => {
  setInvoice(invoice);
  const bytes = new TextEncoder().encode("%PDF-1.7\nSynthetic test bytes");
  jest.mocked(readRentEtimsDocument).mockResolvedValue(bytes);
  const response = await download();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="rent-tax-invoice.pdf"',
  );
  expect(response.headers.get("content-type")).toBe("application/pdf");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(mockRpc).toHaveBeenCalledWith("get_rent_etims_document", {
    p_actor_id: actor,
    p_bill_id: bill,
  });
  expect(readRentEtimsDocument).toHaveBeenCalledWith(connector, invoice);
});

test("keeps the file unavailable while the connector document is missing", async () => {
  setInvoice(invoice);
  jest.mocked(readRentEtimsDocument).mockResolvedValue(null);
  expect((await download()).status).toBe(503);
});
