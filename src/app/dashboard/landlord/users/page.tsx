import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  effectiveStaffLevel,
  STAFF_ACCESS_MODULES,
} from "@/lib/landlord/settings-schema";
import { ReloadUsersButton, UsersClient } from "./UsersClient";

export const metadata: Metadata = { title: "Users | MitaSafi" };

const inviteListSchema = z.array(z.object({
  staff_id: z.string().uuid(),
  expires_at: z.string().datetime({ offset: true }),
}));

async function readInviteExpiries(landlordId: string) {
  try {
    const { data, error } = await createAdminClient().rpc(
      "list_property_staff_invites",
      { p_actor_id: landlordId },
    );
    if (error) return null;
    const parsed = inviteListSchema.safeParse(data);
    return parsed.success
      ? new Map(parsed.data.map((invite) => [invite.staff_id, invite.expires_at]))
      : null;
  } catch {
    return null;
  }
}

function UsersUnavailable() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-gray-900">Users</h1>
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <p role="alert" className="text-sm text-gray-700">
          Couldn’t load your team details.
        </p>
        <ReloadUsersButton />
      </div>
    </section>
  );
}

export default async function UsersPage() {
  const [session, roles] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
  ]);
  if (session.error || !session.user)
    redirect("/login?redirectTo=/dashboard/landlord/users");
  if (roles.error) return <UsersUnavailable />;
  if (!hasRole(roles.roles, "landlord")) redirect("/dashboard");
  const userId = session.user.id;
  const supabase = await createClient();

  const [staff, buildings, settings] = await Promise.all([
    supabase
      .from("property_staff")
      .select(
        "id, first_name, last_name, full_name, phone, email, staff_role, status, building_ids, all_properties, maintenance_category_mode, maintenance_categories, user_id, access_property, access_maintenance, access_lease, access_tenant, access_invoice, access_listing, access_application, access_bank",
      )
      .eq("landlord_id", userId)
      .order("created_at", { ascending: true }),
    supabase
      .from("buildings")
      .select("id, name")
      .eq("landlord_id", userId)
      .order("name"),
    supabase
      .from("landlord_settings")
      .select("enable_staff_access")
      .eq("landlord_id", userId)
      .maybeSingle(),
  ]);

  if (staff.error || buildings.error || settings.error)
    return <UsersUnavailable />;

  const staffEnabled = settings.data?.enable_staff_access ?? false;
  const roster = staff.data ?? [];
  const inviteExpiries = staffEnabled && roster.some(
    (member) => member.status === "invited" && member.user_id === null,
  )
    ? await readInviteExpiries(userId)
    : new Map<string, string>();

  return (
    <UsersClient
      staffEnabled={staffEnabled}
      inviteLookupFailed={inviteExpiries === null}
      buildings={buildings.data ?? []}
      staff={roster.map((s) => ({
        id: s.id,
        firstName: s.first_name ?? "",
        lastName: s.last_name ?? "",
        fullName: s.full_name,
        phone: s.phone,
        email: s.email,
        staffRole: s.staff_role,
        status: s.status,
        buildingIds: s.building_ids ?? [],
        allProperties: s.all_properties,
        categoryMode:
          s.maintenance_category_mode === "specific" ? "specific" : "all",
        maintenanceCategories: s.maintenance_categories ?? [],
        levels: Object.fromEntries(
          STAFF_ACCESS_MODULES.map((module) => {
            const value = s[module.key as keyof typeof s];
            return [
              module.key,
              effectiveStaffLevel(
                module,
                typeof value === "string" ? value : undefined,
              ),
            ];
          }),
        ),
        linked: s.user_id !== null,
        inviteExpiresAt: inviteExpiries?.get(s.id) ?? null,
      }))}
    />
  );
}
