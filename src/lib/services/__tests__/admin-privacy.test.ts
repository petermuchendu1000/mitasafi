/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  completeAdminPrivacyRequest,
  getAdminPrivacyCase,
  listAdminPrivacyRequests,
} from "../admin-privacy";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "ecfc4c6d-aa64-432b-aa61-a3a676c92cf9";
const id = "2808ab3c-ec48-45d0-a9a6-519c310dba69";
const requestedAt = "2026-12-07T05:00:01.245671+00:00";
const completion = {
  id,
  expectedRequest: requestedAt,
  confirmation: "ERASE",
  reference: `PR-${id}`,
};
const pendingRow = { id, requested_at: null, erased_at: null };
const rpc = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("checks permissions before creating a service client for any operation", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });

  await expect(listAdminPrivacyRequests("pending")).resolves.toEqual({
    kind: "error",
  });
  await expect(getAdminPrivacyCase(id)).resolves.toEqual({ kind: "error" });
  await expect(completeAdminPrivacyRequest(completion)).resolves.toBe("denied");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("continues a page of unreadable dates using a stable sort date and strips personal fields", async () => {
  const pending = Array.from({ length: 26 }, (_, index) => ({
    ...pendingRow,
    id: `2808ab3c-ec48-45d0-a9a6-${String(index).padStart(12, "0")}`,
    metadata: { email: "test@example.invalid" },
  }));
  rpc.mockResolvedValueOnce({ data: pending, error: null });
  const page = await listAdminPrivacyRequests("pending");
  expect(page).toMatchObject({ kind: "found" });
  if (page.kind !== "found") throw new Error("Queue was unavailable");

  expect(page.requests).toHaveLength(25);
  expect(page.requests[0]).toEqual({ ...pendingRow, id: pending[0].id });
  expect(page.next).toBe(`0001-01-01T00:00:00+00:00~${pending[24].id}`);
  rpc.mockResolvedValueOnce({ data: [pending[25]], error: null });
  await expect(
    listAdminPrivacyRequests("pending", page.next),
  ).resolves.toMatchObject({ kind: "found", next: null });
  expect(rpc).toHaveBeenLastCalledWith("list_admin_privacy_requests", {
    p_admin_id: actor,
    p_status: "pending",
    p_before_requested_at: "0001-01-01T00:00:00+00:00",
    p_before_id: pending[24].id,
    p_limit: 26,
  });
});

test("refuses malformed cursors and rejects rows outside the requested queue", async () => {
  await expect(
    listAdminPrivacyRequests("completed", `invalid~${id}`),
  ).resolves.toEqual({ kind: "invalid" });
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockResolvedValueOnce({ data: [pendingRow], error: null });
  await expect(listAdminPrivacyRequests("completed")).resolves.toEqual({
    kind: "error",
  });
});

test("only returns documented case fields, even if the service adds new fields", async () => {
  const request = {
    ...pendingRow,
    protected_admin: false,
    preview: null,
    report: null,
    reference: null,
  };
  rpc.mockResolvedValueOnce({
    data: { ...request, email: "test@example.invalid" },
    error: null,
  });
  rpc.mockResolvedValueOnce({ data: null, error: null });

  await expect(getAdminPrivacyCase(id)).resolves.toEqual({
    kind: "found",
    observedAt: expect.any(Number),
    request,
  });
  await expect(getAdminPrivacyCase(id)).resolves.toEqual({ kind: "not_found" });
});

test("passes the exact request timestamp and requires a typed confirmation and safe case reference", async () => {
  await expect(
    completeAdminPrivacyRequest({ ...completion, confirmation: "erase" }),
  ).resolves.toBe("invalid");
  await expect(
    completeAdminPrivacyRequest({
      ...completion,
      reference: "subject@example.invalid",
    }),
  ).resolves.toBe("invalid");
  await expect(
    completeAdminPrivacyRequest({ ...completion, reference: `PR-${actor}` }),
  ).resolves.toBe("invalid");
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockResolvedValueOnce({ data: "stale", error: null });
  await expect(completeAdminPrivacyRequest(completion)).resolves.toBe("stale");
  expect(rpc).toHaveBeenCalledWith("complete_admin_privacy_request", {
    p_admin_id: actor,
    p_subject_id: id,
    p_expected_request: requestedAt,
    p_confirmation: "ERASE",
    p_reference: `PR-${id}`,
  });
});
