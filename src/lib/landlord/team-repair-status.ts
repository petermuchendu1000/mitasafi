export type TeamRepairTarget = "in_progress" | "completed";

export function teamRepairTargets(status: string | null): readonly TeamRepairTarget[] {
  switch (status ?? "open") {
    case "open":
    case "acknowledged":
    case "assigned":
      return ["in_progress", "completed"];
    case "in_progress":
      return ["completed"];
    default:
      return [];
  }
}
