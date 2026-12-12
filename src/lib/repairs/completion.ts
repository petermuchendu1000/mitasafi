import { repairToday } from "@/lib/landlord/repair-workflow";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";

export const repairCompletionResponses = ["fixed", "needs_attention"] as const;
export type RepairCompletionResponse =
  (typeof repairCompletionResponses)[number];

export function canRespondToRepairCompletionDate(
  status: string | null,
  completedAt: string | null,
  leaseStart: string,
  leaseEnd: string | null = null,
  today = repairToday(),
) {
  if ((status !== "completed" && status !== "closed") || !completedAt)
    return false;
  const completion = new Date(completedAt);
  if (!Number.isFinite(completion.getTime())) return false;
  const day = formatCivil(nairobiToday(completion));
  return day >= leaseStart && day <= today && (!leaseEnd || day <= leaseEnd);
}
