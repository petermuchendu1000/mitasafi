import { formatCivil, nairobiToday } from "./rent-status";

export const landlordRepairPath = "/dashboard/landlord/maintenance";

export function landlordRepairHref(requestId: string) {
  return `${landlordRepairPath}/${encodeURIComponent(requestId)}`;
}

export const repairWorkflowOperations = [
  "acknowledge",
  "start",
  "complete",
  "close",
  "cancel",
  "reopen",
  "schedule",
  "clear_schedule",
] as const;

export type RepairWorkflowOperation = (typeof repairWorkflowOperations)[number];

const activeRepairActions = [
  "complete",
  "cancel",
  "schedule",
  "clear_schedule",
] as const;

export function repairWorkflowActions(
  status: string | null,
): readonly RepairWorkflowOperation[] {
  switch (status ?? "open") {
    case "open":
      return ["acknowledge", "start", ...activeRepairActions];
    case "acknowledged":
    case "assigned":
      return ["start", ...activeRepairActions];
    case "in_progress":
      return activeRepairActions;
    case "completed":
      return ["close", "reopen"];
    case "closed":
    case "cancelled":
      return ["reopen"];
    default:
      return [];
  }
}

export const repairScheduleSlots = {
  morning: "Morning",
  afternoon: "Afternoon",
} as const;

export type RepairScheduleSlot = keyof typeof repairScheduleSlots;

export function repairToday() {
  return formatCivil(nairobiToday());
}

export function repairSlotLabel(slot: string | null | undefined) {
  if (slot === "morning" || slot === "afternoon")
    return repairScheduleSlots[slot];
  return slot ?? "";
}
