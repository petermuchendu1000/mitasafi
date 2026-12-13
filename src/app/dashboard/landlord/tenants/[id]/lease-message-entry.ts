import {
  civilFromISO,
  compareCivil,
  type CivilDate,
} from "@/lib/landlord/rent-status";
import { ownerLeaseConversationPath } from "@/components/tenant/lease-conversation-view";

export function tenantLeaseMessageHref(
  lease: {
    id: string;
    status: string | null;
    start_date: string;
    end_date: string | null;
    terminated_at: string | null;
  },
  accountLinked: boolean,
  tenantStatus: string | null,
  today: CivilDate,
): string | null {
  if (
    !accountLinked ||
    tenantStatus === "blacklisted" ||
    lease.status !== "active" ||
    lease.terminated_at
  ) {
    return null;
  }

  const start = civilFromISO(lease.start_date);
  const end = lease.end_date ? civilFromISO(lease.end_date) : null;
  if (!start || compareCivil(start, today) > 0) return null;
  if (lease.end_date && (!end || compareCivil(end, today) < 0)) return null;

  return ownerLeaseConversationPath(lease.id);
}
