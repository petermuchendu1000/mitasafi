/**
 * Maintenance across the whole portfolio.
 *
 * WHY THIS EXISTS
 *   The sidebar and the overview both linked to /dashboard/landlord/maintenance
 *   — from six places between them, including the "urgent requests" alert — and
 *   the route did not exist. Every one of those was a 404.
 *
 * The building detail page already shows one building's requests; this is the
 * same records across all of them, which is what the alert on the overview is
 * actually pointing at. The card is shared, so the two cannot drift.
 */

import { redirect } from "next/navigation";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { createClient } from "@/lib/supabase/server";
import { readOwnedRows } from "@/lib/supabase/read-owned-rows";
import { landlordRepairPath } from "@/lib/landlord/repair-workflow";
import { MaintenanceList } from "./MaintenanceList";
import type { MaintenanceCardItem } from "@/components/dashboard/landlord/MaintenanceRequestCard";
import { OPEN_MAINTENANCE_STATUSES } from "@/lib/landlord/portfolio";

function num(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default async function LandlordMaintenancePage() {
  const [session, roles] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
  ]);
  if (session.error || !session.user) {
    redirect(`/login?redirectTo=${encodeURIComponent(landlordRepairPath)}`);
  }
  if (roles.error)
    return <MaintenanceList items={[]} buildings={[]} readFailed />;
  if (!hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const supabase = await createClient();
  const landlordId = session.user.id;
  const [requestRows, unitRows, buildingRows] = await Promise.all([
    readOwnedRows((after) => {
      const query = supabase
        .from("maintenance_requests")
        .select(
          "id, unit_id, category, title, description, urgency, status, assigned_to, assigned_phone, estimated_cost, actual_cost, cost_paid_by, reported_at, due_date, completed_at",
        )
        .eq("landlord_id", landlordId)
        .order("id")
        .limit(200);
      return after ? query.gt("id", after) : query;
    }),
    readOwnedRows((after) => {
      const query = supabase
        .from("units")
        .select("id, unit_number, building_id")
        .eq("landlord_id", landlordId)
        .order("id")
        .limit(200);
      return after ? query.gt("id", after) : query;
    }),
    readOwnedRows((after) => {
      const query = supabase
        .from("buildings")
        .select("id, name")
        .eq("landlord_id", landlordId)
        .order("id")
        .limit(200);
      return after ? query.gt("id", after) : query;
    }),
  ]);

  if (!requestRows || !unitRows || !buildingRows) {
    return <MaintenanceList items={[]} buildings={[]} readFailed />;
  }

  const unitById = new Map(unitRows.map((u) => [u.id, u]));
  const buildingName = new Map(buildingRows.map((b) => [b.id, b.name]));

  requestRows.sort(
    (a, b) =>
      (b.reported_at ?? "").localeCompare(a.reported_at ?? "") ||
      b.id.localeCompare(a.id),
  );
  const items: MaintenanceCardItem[] = requestRows.map((m) => {
    const unit = unitById.get(m.unit_id);
    const buildingId = unit?.building_id ?? null;
    return {
      id: m.id,
      unitId: m.unit_id,
      unitNumber: unit?.unit_number ?? "—",
      buildingId,
      buildingName: buildingId ? (buildingName.get(buildingId) ?? null) : null,
      category: m.category,
      title: m.title,
      description: m.description,
      urgency: m.urgency ?? "normal",
      status: m.status ?? "open",
      assignedTo: m.assigned_to,
      assignedPhone: m.assigned_phone,
      estimatedCost: m.estimated_cost === null ? null : num(m.estimated_cost),
      actualCost: m.actual_cost === null ? null : num(m.actual_cost),
      costPaidBy: m.cost_paid_by,
      reportedAt: m.reported_at ?? "",
      dueDate: m.due_date,
      completedAt: m.completed_at,
      isOpen: OPEN_MAINTENANCE_STATUSES.includes(m.status ?? "open"),
    };
  });

  const buildings = buildingRows
    .map((b) => ({
      id: b.id,
      name: b.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return <MaintenanceList items={items} buildings={buildings} />;
}
