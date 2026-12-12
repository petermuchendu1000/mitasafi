import {
  repairToday,
  repairWorkflowActions,
} from "@/lib/landlord/repair-workflow";
import { civilFromISO } from "@/lib/landlord/rent-status";

export const repairVisitResponses = ["confirmed", "change_requested"] as const;
export type RepairVisitResponse = (typeof repairVisitResponses)[number];

export function canRespondOnRepairVisitDate(
  scheduledDate: string | null,
  status: string | null,
  leaseEndDate: string | null = null,
  today = repairToday(),
) {
  return Boolean(
    scheduledDate &&
    civilFromISO(scheduledDate) &&
    scheduledDate >= today &&
    (!leaseEndDate || scheduledDate <= leaseEndDate) &&
    repairWorkflowActions(status).includes("schedule"),
  );
}
