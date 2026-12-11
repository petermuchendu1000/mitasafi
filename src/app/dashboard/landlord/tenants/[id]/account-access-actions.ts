"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  inviteRecipientEmail,
  issuedTenantInvite,
  type TenantAccountActionState,
} from "./account-access-model";

const tenantIdSchema = z.string().uuid();
const operationSchema = z.enum(["issue", "revoke", "unlink"]);
const resultStatus = z.object({ status: z.string() });
const retry = {
  error:
    "Couldn’t confirm the change. Refresh this page and check the account status.",
};

export async function manageTenantAccountAccess(
  tenantId: string,
  _state: TenantAccountActionState,
  form: FormData,
): Promise<TenantAccountActionState> {
  const id = tenantIdSchema.safeParse(tenantId);
  const operations = form.getAll("operation");
  const operation = operationSchema.safeParse(operations[0]);
  if (!id.success || operations.length !== 1 || !operation.success)
    return retry;
  if (operation.data === "unlink" && form.get("confirmation") !== "unlink") {
    return { error: "Confirm that you want to remove access." };
  }

  const emails = form.getAll("recipient");
  const email = inviteRecipientEmail.safeParse(emails[0]);
  if (operation.data === "issue" && (emails.length !== 1 || !email.success)) {
    return {
      error: "Enter the email the tenant signs in with.",
      emailError: true,
    };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user)
      return { error: "Sign in again to manage tenant access." };

    const admin = createAdminClient();
    const args = { p_actor_id: user.id, p_tenant_id: id.data };
    const path = `/dashboard/landlord/tenants/${id.data}`;
    if (operation.data === "issue" && email.success) {
      const result = await admin.rpc("issue_tenant_account_invite", {
        ...args,
        p_email: email.data,
      });
      const issued = issuedTenantInvite.safeParse(result.data);
      if (result.error) return retry;
      if (!issued.success) {
        const outcome = resultStatus.safeParse(result.data);
        if (outcome.data?.status === "invalid_email") {
          return {
            error: "Enter the email the tenant signs in with.",
            emailError: true,
          };
        }
        if (outcome.data?.status === "rate_limited") {
          return {
            error: "Wait a few seconds before requesting another code.",
          };
        }
        if (outcome.data?.status === "linked") {
          revalidatePath(path);
          return {
            access: { status: "linked" },
            notice: "This tenant has already linked their account.",
          };
        }
        return retry;
      }
      revalidatePath(path);
      return {
        access: {
          status: "invited",
          expires_at: issued.data.expires_at,
          invite_email: email.data,
        },
        code: issued.data.code,
      };
    }

    const unlinking = operation.data === "unlink";
    const result = unlinking
      ? await admin.rpc("unlink_tenant_account", args)
      : await admin.rpc("revoke_tenant_account_invite", args);
    const outcome = resultStatus.safeParse(result.data);
    if (result.error) return retry;
    if (!unlinking && outcome.data?.status === "linked") {
      revalidatePath(path);
      return {
        access: { status: "linked" },
        notice: "The tenant already used this invite.",
      };
    }
    if (unlinking && outcome.data?.status === "payment_pending") {
      return {
        error:
          "A payment or refund is in progress. Check its status before removing access.",
      };
    }
    if (outcome.data?.status !== (unlinking ? "unlinked" : "revoked"))
      return retry;
    revalidatePath(path);
    return {
      access: { status: "unlinked" },
      notice: unlinking ? "Access removed." : "Invite cancelled.",
    };
  } catch {
    return retry;
  }
}
