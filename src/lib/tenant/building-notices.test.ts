/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { readOwnerBuildingNotices, readResidentBuildingNotices } from "./building-notices";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const rpc = jest.fn();
const actor = "d527a09f-50b8-4481-886f-396b202de2b6";
const scope = "143cebb0-7abe-4ba7-8bc1-188453e6a4ca";
const id = "e22b329f-c6e3-4dcc-96de-f114ad30ec01";
const row = {
  id,
  title: "Water maintenance",
  body: "Water service returns at noon.",
  published_at: "2026-12-13T13:00:00+00:00",
  expires_at: "2027-01-12T13:00:00+00:00",
  withdrawn_at: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

test("maps the authorized resident scope and continuation without copying raw response fields", async () => {
  rpc.mockResolvedValueOnce({ data: {
    outcome: "ok",
    building_name: "Kilimani Heights",
    unit_label: "A1",
    notices: [{ ...row, request_digest: "private-fingerprint" }],
    next_notice_id: id,
  } });

  await expect(readResidentBuildingNotices(actor, scope, id.toUpperCase())).resolves.toEqual({
    outcome: "ok",
    buildingName: "Kilimani Heights",
    unitLabel: "A1",
    notices: [{ id, title: row.title, body: row.body, publishedAt: row.published_at, expiresAt: row.expires_at, withdrawnAt: null }],
    nextNoticeId: id,
  });
  expect(rpc).toHaveBeenCalledWith("list_building_notices_for_resident", { p_actor: actor, p_lease_id: scope, p_before_id: id });
});

test("returns owner receipt metadata when the text has been cleared", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "ok", notices: [{ ...row, title: null, body: null }], next_notice_id: null } });

  const result = await readOwnerBuildingNotices(actor, scope);

  expect(result).toMatchObject({ outcome: "ok", notices: [{ id, title: null, body: null }], nextNoticeId: null });
  expect(rpc).toHaveBeenCalledWith("list_building_notices_for_owner", { p_actor: actor, p_property_id: scope });
});

test("denies unavailable scope and fails closed on malformed pagination", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "not_available", notices: [row] } });
  rpc.mockResolvedValueOnce({ data: { outcome: "ok", notices: [row], next_notice_id: "invalid" } });

  await expect(readResidentBuildingNotices(actor, scope)).resolves.toEqual({ outcome: "not_available" });
  await expect(readOwnerBuildingNotices(actor, scope)).resolves.toEqual({ outcome: "error" });
});
