/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { saveRentalReview } from "./review-action";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: () => currentUser(),
  getCachedRoles: () => currentRoles(),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));

const currentUser = jest.fn();
const currentRoles = jest.fn();
const rpc = jest.fn();
const actor = "5663b6c5-2699-4a8a-ad3f-dc2e07fa18eb";
const property = "unit:86cf778f-4044-40f0-8229-89f752d6a934";
const id = "0fd40bb7-40c2-4047-bd5d-9daaf8d0b080";
const refresh = jest.mocked(revalidatePath);
const call = (revision = "a".repeat(64)) =>
  saveRentalReview("2025-10", property, revision, {}, new FormData());

beforeEach(() => {
  currentUser
    .mockReset()
    .mockResolvedValue({ user: { id: actor }, error: null });
  currentRoles
    .mockReset()
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  rpc.mockReset();
  refresh.mockReset();
});

test("saves the exact property, month and rendered revision for the current landlord", async () => {
  rpc.mockReturnValue({
    abortSignal: jest
      .fn()
      .mockResolvedValue({ data: { outcome: "saved", id }, error: null }),
  });
  expect(await call()).toEqual({ outcome: "saved" });
  expect(rpc).toHaveBeenCalledWith("save_landlord_erits_review", {
    p_actor_id: actor,
    p_month: "2025-10-01",
    p_scope: property,
    p_revision: "a".repeat(64),
  });
  expect(refresh).toHaveBeenCalledWith(
    "/dashboard/landlord/reports/rental-income",
  );
});

test("propagates a changed snapshot to the review screen instead of saving new evidence", async () => {
  rpc.mockReturnValue({
    abortSignal: jest
      .fn()
      .mockResolvedValue({ data: { outcome: "changed" }, error: null }),
  });
  expect(await call()).toEqual({ outcome: "changed" });
});

test("rejects malformed revisions and users outside the landlord role before calling the database", async () => {
  expect(await call("broken")).toEqual({ outcome: "error" });
  currentRoles.mockResolvedValue({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  expect(await call()).toEqual({ outcome: "error" });
  expect(rpc).not.toHaveBeenCalled();
});
