"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Json } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rentPlanId } from "@/lib/landlord/rent-payment-plans";
import {
  normalizeTenantInviteCode,
  tenantClaimLoginPath,
  tenantHomePath,
} from "@/lib/tenant/account-link";

export type TenantClaimResult =
  | {
      status:
        | "idle"
        | "format"
        | "invalid"
        | "rate_limited"
        | "email_required"
        | "unavailable";
    }
  | { status: "linked"; href: string };

export async function claimTenantHome(
  _previous: TenantClaimResult,
  form: FormData,
): Promise<TenantClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(tenantClaimLoginPath);

  const code = normalizeTenantInviteCode(form.get("code"));
  if (!code) return { status: "format" };

  let result: Json;
  try {
    const { data, error } = await createAdminClient().rpc(
      "claim_tenant_account",
      {
        p_actor_id: user.id,
        p_code: code,
      },
    );
    if (error) return { status: "unavailable" };
    result = data;
  } catch {
    return { status: "unavailable" };
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { status: "unavailable" };
  }

  switch (result.status) {
    case "linked": {
      const lease = rentPlanId.safeParse(result.lease_id);
      const href = lease.success
        ? `${tenantHomePath}?${new URLSearchParams({ lease: lease.data })}`
        : tenantHomePath;
      revalidatePath(tenantHomePath);
      return { status: "linked", href };
    }
    case "invalid":
    case "rate_limited":
    case "email_required":
      return { status: result.status };
    default:
      return { status: "unavailable" };
  }
}

export async function switchTenantClaimAccount(): Promise<string> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) return "We couldn’t sign you out. Try again in a moment.";
  redirect(tenantClaimLoginPath);
}
