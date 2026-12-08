/** @jest-environment node */

import {
  getRentEtimsConnector,
  readRentEtimsCreditNoteDocument,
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
  readRentEtimsCreditNoteDocument: jest.fn(),
}));

const mockGetUser = jest.fn();
const mockRpc = jest.fn();
const actor = "23dc4b22-7400-4776-920b-64c0f4c1869a";
const note = {
  id: "a4e3c01f-c51b-44c6-8f95-07e3c7f64c18",
  note_number: "TEST/CREDIT/1",
};
const connector = {
  baseUrl: "https://bridge.example.invalid",
  token: "fixture",
};

const run = (noteId = note.id) =>
  GET(
    new Request(
      `https://app.invalid/api/payments/rent/tax-credit-notes/${noteId}`,
    ),
    {
      params: Promise.resolve({ noteId }),
    },
  );
const select = (data: unknown) =>
  mockRpc.mockReturnValue({
    abortSignal: jest.fn().mockResolvedValue({ data, error: null }),
  });

beforeEach(() => {
  mockRpc.mockReset();
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: actor } } });
  jest.mocked(getRentEtimsConnector).mockReset().mockReturnValue(connector);
  jest.mocked(readRentEtimsCreditNoteDocument).mockReset();
});

test("denies signed-out, invalid and unentitled requests before calling the bridge", async () => {
  expect((await run("bad-id")).status).toBe(404);
  mockGetUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await run()).status).toBe(401);
  select(null);
  expect((await run()).status).toBe(404);
  select({ ...note, id: actor });
  expect((await run()).status).toBe(503);
  expect(readRentEtimsCreditNoteDocument).not.toHaveBeenCalled();
});

test("downloads only the exact authorized credit note as a private attachment", async () => {
  select(note);
  const bytes = new TextEncoder().encode("%PDF-1.7\nCredit note fixture only");
  jest.mocked(readRentEtimsCreditNoteDocument).mockResolvedValueOnce(bytes);
  const response = await run();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="rent-tax-credit-note.pdf"',
  );
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(mockRpc).toHaveBeenCalledWith("get_rent_etims_credit_note_document", {
    p_actor_id: actor,
    p_note_id: note.id,
  });
  expect(readRentEtimsCreditNoteDocument).toHaveBeenCalledWith(connector, note);
});
