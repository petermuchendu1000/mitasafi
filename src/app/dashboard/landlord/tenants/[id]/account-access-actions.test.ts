/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { manageTenantAccountAccess } from "./account-access-actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const landlordId = "a6933043-5fcb-41a3-a36c-3b78d23c30ee";
const tenantId = "3aa856af-594b-4905-8880-8d389edad562";
const expiresAt = "2026-12-13T10:00:00+00:00";
const invitation = "ABCD-EFGH-JKLM-NPQR";
const getUser = jest.fn();
const rpc = jest.fn();

function submission(operation: string, email?: string) {
  const form = new FormData();
  form.set("operation", operation);
  if (email !== undefined) form.set("recipient", email);
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({
    data: { user: { id: landlordId } },
    error: null,
  });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("issues an invite for the signed-in actor and the chosen sign-in email", async () => {
  const form = submission("issue", "  RENTer@example.test  ");
  form.set("p_actor_id", "another account");
  form.set("p_tenant_id", "another tenant");
  rpc.mockResolvedValue({
    data: { status: "issued", code: invitation, expires_at: expiresAt },
    error: null,
  });

  expect(await manageTenantAccountAccess(tenantId, {}, form)).toEqual({
    access: {
      status: "invited",
      invite_email: "renter@example.test",
      expires_at: expiresAt,
    },
    code: invitation,
  });
  expect(rpc).toHaveBeenCalledWith("issue_tenant_account_invite", {
    p_actor_id: landlordId,
    p_tenant_id: tenantId,
    p_email: "renter@example.test",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    `/dashboard/landlord/tenants/${tenantId}`,
  );
});

test("does not acquire a privileged client when the session expired", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect(
    await manageTenantAccountAccess(tenantId, {}, submission("revoke")),
  ).toHaveProperty("error");
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects duplicate or missing email values without changing an invite", async () => {
  const duplicate = submission("issue", "first@example.test");
  duplicate.append("recipient", "second@example.test");
  for (const form of [
    duplicate,
    submission("issue"),
    submission("issue", "invalid-email"),
  ]) {
    expect(await manageTenantAccountAccess(tenantId, {}, form)).toMatchObject({
      emailError: true,
    });
  }
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("requires an explicit confirmation before unlinking an account", async () => {
  const form = submission("unlink");
  expect(await manageTenantAccountAccess(tenantId, {}, form)).toHaveProperty(
    "error",
  );
  expect(rpc).not.toHaveBeenCalled();

  form.set("confirmation", "unlink");
  rpc.mockResolvedValue({ data: { status: "unlinked" }, error: null });
  expect(await manageTenantAccountAccess(tenantId, {}, form)).toEqual({
    access: { status: "unlinked" },
    notice: "Access removed.",
  });
  expect(rpc).toHaveBeenCalledWith("unlink_tenant_account", {
    p_actor_id: landlordId,
    p_tenant_id: tenantId,
  });
});

test("shows the linked state if the tenant accepted the invite before cancellation", async () => {
  rpc.mockResolvedValue({ data: { status: "linked" }, error: null });
  expect(
    await manageTenantAccountAccess(tenantId, {}, submission("revoke")),
  ).toEqual({
    access: { status: "linked" },
    notice: "The tenant already used this invite.",
  });
});

test("keeps access linked when a payment is still in progress", async () => {
  const form = submission("unlink");
  form.set("confirmation", "unlink");
  rpc.mockResolvedValue({ data: { status: "payment_pending" }, error: null });

  expect(await manageTenantAccountAccess(tenantId, {}, form)).toEqual({
    error:
      "A payment or refund is in progress. Check its status before removing access.",
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("does not surface private database details or stale code after a refusal", async () => {
  rpc.mockResolvedValue({
    data: null,
    error: { message: "private database details" },
  });
  const state = await manageTenantAccountAccess(
    tenantId,
    { code: invitation },
    submission("revoke"),
  );
  expect(state).toEqual({
    error:
      "Couldn’t confirm the change. Refresh this page and check the account status.",
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});
