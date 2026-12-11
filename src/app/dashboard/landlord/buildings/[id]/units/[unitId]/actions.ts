"use server";

/**
 * Starting a tenancy.
 *
 * WHAT THIS REPLACES
 *   add-tenant/page.tsx ended with a 1500ms setTimeout, a console.log and a
 *   redirect back to the unit — which still had no tenant.
 *
 * ONE WRITE, IN ONE TRANSACTION
 *   A tenancy is a tenants row, a leases row pointing at it and the unit, and
 *   units.status = 'occupied'. This used to run them as three PostgREST calls
 *   with hand-rolled compensating DELETEs, which is not atomicity. It could
 *   not survive the process dying between two of them, a compensating DELETE
 *   that itself failed, or two requests both passing the live-lease check and
 *   leaving one unit with two live leases.
 *
 *   20260354000000_tenancy_integrity.sql added create_tenancy(), which does
 *   all three inside one transaction and locks the unit row BEFORE checking
 *   for a live lease, so that last race cannot happen. This calls it.
 *
 *   The function is SECURITY INVOKER: it runs with exactly the permissions
 *   this session already had. It adds no privilege, it only makes the writes
 *   that were already happening into a single transaction.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import {
  buildTenancy,
  type TenancyFormValues,
  type TenancyErrors,
} from "@/lib/landlord/tenancy-form";
import { nairobiToday } from "@/lib/landlord/rent-status";
import { sanitizeUUID } from "@/lib/security/sanitize";

export interface TenancyActionResult {
  ok: boolean;
  tenantId?: string;
  errors?: TenancyErrors;
  message?: string;
}

export async function createTenancy(
  unitId: string,
  form: TenancyFormValues,
): Promise<TenancyActionResult> {
  const { errors, tenant, lease } = buildTenancy(form, nairobiToday());
  if (!tenant || !lease) return { ok: false, errors };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, message: "Your session has expired. Sign in again." };
  }

  const { data: unit } = await supabase
    .from("units")
    .select("id, building_id, unit_number")
    .eq("id", unitId)
    .eq("landlord_id", user.id)
    .maybeSingle();

  if (!unit) {
    return {
      ok: false,
      message: "That unit could not be found on your account.",
    };
  }

  // One call, one transaction. The live-lease check, both inserts and the unit
  // status all happen inside it, after the unit row is locked.
  //
  // The payloads go through untouched: buildTenancy() returns no ownership
  // columns at all, and the function sets created_by / landlord_id / unit_id /
  // tenant_id from the session rather than trusting anything sent to it.
  const { data, error } = await supabase.rpc("create_tenancy", {
    p_unit_id: unitId,
    p_tenant: tenant as unknown as Json,
    p_lease: lease as unknown as Json,
  });

  if (error) {
    console.error(
      "[createTenancy] create_tenancy failed:",
      error.code,
      error.message,
    );

    // The function raises a distinct SQLSTATE per refusal, so the landlord is
    // told which thing went wrong instead of "something went wrong".
    if (error.code === "28000") {
      return { ok: false, message: "Your session has expired. Sign in again." };
    }
    if (error.code === "P0002") {
      return {
        ok: false,
        message: "That unit could not be found on your account.",
      };
    }
    if (error.code === "23505" && /live lease/i.test(error.message)) {
      return {
        ok: false,
        message: `Unit ${unit.unit_number} already has a live lease. End it before starting a new one.`,
      };
    }
    // 23505 from the new unique index, or anything else: nothing was written,
    // because the whole function is one transaction.
    return {
      ok: false,
      message: "Could not start the tenancy. Nothing was created.",
    };
  }

  if (unit.building_id) {
    revalidatePath(`/dashboard/landlord/buildings/${unit.building_id}`);
    revalidatePath(
      `/dashboard/landlord/buildings/${unit.building_id}/units/${unitId}`,
    );
  }
  revalidatePath("/dashboard/landlord/buildings");
  revalidatePath("/dashboard/landlord/tenants");
  revalidatePath("/dashboard/landlord/rent");
  revalidatePath("/dashboard/landlord");
  const candidate =
    data && typeof data === "object" && !Array.isArray(data) ? data.tenant_id : null;
  const tenantId = typeof candidate === "string" ? sanitizeUUID(candidate) : null;
  return { ok: true, tenantId: tenantId ?? undefined };
}
