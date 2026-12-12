import "server-only";

import type { RepairVisitResponse } from "@/lib/repairs/visit";
import type { createClient } from "@/lib/supabase/server";
import type { RepairScheduleSlot } from "./repair-workflow";

type SessionClient = Awaited<ReturnType<typeof createClient>>;
type TeamAccess = "none" | "view" | "all";

export type TeamAssignment = {
  id: string;
  landlordId: string;
  role: string;
  allProperties: boolean;
  buildingIds: string[];
  propertyAccess: TeamAccess;
  maintenanceAccess: TeamAccess;
  maintenanceCategoryMode: "all" | "specific";
  maintenanceCategories: string[];
};

export type TeamProperty = {
  id: string;
  name: string;
  area: string;
  buildingType: string;
};

export type TeamRepair = {
  id: string;
  unitId: string;
  unitNumber: string;
  buildingId: string | null;
  buildingName: string | null;
  title: string;
  description: string;
  category: string;
  urgency: string | null;
  status: string | null;
  reportedAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  completedAt: string | null;
  visit: {
    date: string;
    timeSlot: RepairScheduleSlot | null;
    response: RepairVisitResponse | null;
  } | null;
};

type TeamWorkspace = {
  properties: TeamProperty[];
  repairs: TeamRepair[];
  propertyError: boolean;
  repairError: boolean;
  hasMoreProperties: boolean;
  hasMoreRepairs: boolean;
};

const assignmentPageSize = 100;
const pageSize = 20;
const assignmentColumns =
  "id,landlord_id,staff_role,all_properties,building_ids,access_property,access_maintenance,maintenance_category_mode,maintenance_categories";
const repairColumns =
  "id,unit_id,title,description,category,urgency,status,reported_at,updated_at,due_date,completed_at,scheduled_date,scheduled_time_slot,visit_response,unit:units!maintenance_requests_unit_id_fkey!inner(unit_number,building_id,building:buildings!units_building_id_fkey(name))";

function accessLevel(value: string): TeamAccess {
  return value === "view" || value === "all" ? value : "none";
}

export async function listTeamAssignments(
  supabase: SessionClient,
  userId: string,
): Promise<{ assignments: TeamAssignment[]; error: boolean }> {
  const assignments: TeamAssignment[] = [];
  let after: string | null = null;

  for (;;) {
    // Staff RLS checks the current verified phone for linked accounts. The
    // explicit actor filter excludes records the same account owns as landlord.
    const query = supabase
      .from("property_staff")
      .select(assignmentColumns)
      .eq("user_id", userId)
      .eq("status", "active")
      .neq("landlord_id", userId)
      .order("id", { ascending: true })
      .limit(assignmentPageSize);
    if (after) query.gt("id", after);
    const { data, error } = await query;
    if (error || !data) return { assignments: [], error: true };

    for (const row of data) {
      assignments.push({
        id: row.id,
        landlordId: row.landlord_id,
        role: row.staff_role,
        allProperties: row.all_properties,
        buildingIds: row.building_ids,
        propertyAccess: accessLevel(row.access_property),
        maintenanceAccess: accessLevel(row.access_maintenance),
        maintenanceCategoryMode:
          row.maintenance_category_mode === "all" ? "all" : "specific",
        maintenanceCategories: row.maintenance_categories,
      });
    }

    if (data.length < assignmentPageSize) return { assignments, error: false };
    const last = data[data.length - 1].id;
    if (after !== null && last <= after)
      return { assignments: [], error: true };
    after = last;
  }
}

function pageRange(page: number): [number, number] {
  const start =
    page >= 1 &&
    Number.isSafeInteger(page) &&
    Number.isSafeInteger(page * pageSize)
      ? (page - 1) * pageSize
      : 0;
  return [start, start + pageSize];
}

function repairQuery(supabase: SessionClient, assignment: TeamAssignment) {
  if (
    assignment.maintenanceAccess === "none" ||
    (!assignment.allProperties && assignment.buildingIds.length === 0) ||
    (assignment.maintenanceCategoryMode === "specific" &&
      assignment.maintenanceCategories.length === 0)
  ) {
    return null;
  }

  // A tenant or another assignment may also make a row visible under RLS.
  // Apply this assignment's scope to both the request and its unit.
  const query = supabase
    .from("maintenance_requests")
    .select(repairColumns)
    .eq("landlord_id", assignment.landlordId)
    .eq("unit.landlord_id", assignment.landlordId)
    .eq("unit.building.landlord_id", assignment.landlordId);

  if (!assignment.allProperties)
    query.in("unit.building_id", assignment.buildingIds);
  if (assignment.maintenanceCategoryMode === "specific") {
    query.in("category", assignment.maintenanceCategories);
  }
  return query;
}

type RepairRow = NonNullable<
  Awaited<NonNullable<ReturnType<typeof repairQuery>>>["data"]
>[number];

function toRepair(row: RepairRow): TeamRepair {
  const timeSlot = row.scheduled_time_slot;
  return {
    id: row.id,
    unitId: row.unit_id,
    unitNumber: row.unit.unit_number,
    buildingId: row.unit.building ? row.unit.building_id : null,
    buildingName: row.unit.building?.name ?? null,
    title: row.title,
    description: row.description,
    category: row.category,
    urgency: row.urgency,
    status: row.status,
    reportedAt: row.reported_at,
    updatedAt: row.updated_at,
    dueDate: row.due_date,
    completedAt: row.completed_at,
    visit: row.scheduled_date
      ? {
          date: row.scheduled_date,
          timeSlot:
            timeSlot === "morning" || timeSlot === "afternoon" ? timeSlot : null,
          response: row.visit_response,
        }
      : null,
  };
}

async function readProperties(
  supabase: SessionClient,
  assignment: TeamAssignment,
  page: number,
) {
  if (
    assignment.propertyAccess === "none" ||
    (!assignment.allProperties && assignment.buildingIds.length === 0)
  ) {
    return { properties: [], propertyError: false, hasMoreProperties: false };
  }

  const query = supabase
    .from("buildings")
    .select("id,name,area,building_type")
    .eq("landlord_id", assignment.landlordId);
  if (!assignment.allProperties) query.in("id", assignment.buildingIds);

  const { data, error } = await query
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(...pageRange(page));
  if (error || !data)
    return { properties: [], propertyError: true, hasMoreProperties: false };

  return {
    properties: data
      .slice(0, pageSize)
      .map(({ id, name, area, building_type }) => ({
        id,
        name,
        area,
        buildingType: building_type,
      })),
    propertyError: false,
    hasMoreProperties: data.length > pageSize,
  };
}

async function readRepairs(
  supabase: SessionClient,
  assignment: TeamAssignment,
  page: number,
) {
  const query = repairQuery(supabase, assignment);
  if (!query) return { repairs: [], repairError: false, hasMoreRepairs: false };

  const { data, error } = await query
    .order("reported_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(...pageRange(page));
  if (error || !data)
    return { repairs: [], repairError: true, hasMoreRepairs: false };

  return {
    repairs: data.slice(0, pageSize).map(toRepair),
    repairError: false,
    hasMoreRepairs: data.length > pageSize,
  };
}

export async function readTeamWorkspace(
  supabase: SessionClient,
  assignment: TeamAssignment,
  propertyPage: number,
  repairPage: number,
): Promise<TeamWorkspace> {
  const [properties, repairs] = await Promise.all([
    readProperties(supabase, assignment, propertyPage),
    readRepairs(supabase, assignment, repairPage),
  ]);
  return { ...properties, ...repairs };
}

export async function findTeamRepair(
  supabase: SessionClient,
  assignment: TeamAssignment,
  repairId: string,
): Promise<{ repair: TeamRepair | null; error: boolean }> {
  const query = repairQuery(supabase, assignment);
  if (!query) return { repair: null, error: false };
  const { data, error } = await query.eq("id", repairId).maybeSingle();
  return {
    repair: error || !data ? null : toRepair(data),
    error: Boolean(error),
  };
}
