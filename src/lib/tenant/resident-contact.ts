import { createAdminClient } from "@/lib/supabase/admin";

export interface ResidentContact {
  name: string;
  phone: string;
}

export async function getMyHomeContact(
  actorId: string,
  leaseId: string,
): Promise<ResidentContact | null> {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_my_home_contact", { p_actor_id: actorId, p_lease_id: leaseId })
      .maybeSingle();
    return error ? null : data;
  } catch {
    return null;
  }
}
