import { createAdminClient } from "@/lib/supabase/admin";
import { leaseAgreementPath } from "./lease-agreement-path";

function safeLegacyLeaseAgreement(value: string | null) {
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !hostname.includes(".") ||
      hostname.endsWith(".localhost") ||
      /^\d+(?:\.\d+){3}$/.test(hostname)
    ) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function readOwnedLeaseAgreementRevisions(
  actorId: string,
  leaseIds: string[],
) {
  const revisions = new Map<string, string>();
  if (leaseIds.length === 0) return revisions;
  const admin = createAdminClient();
  const reads = [];
  for (let start = 0; start < leaseIds.length; start += 250) {
    reads.push(admin.rpc("list_owned_lease_agreement_revisions", {
      p_actor_id: actorId,
      p_lease_ids: leaseIds.slice(start, start + 250),
    }));
  }
  const responses = await Promise.all(reads);
  for (const { data, error } of responses) {
    if (error || !data || typeof data !== "object" || Array.isArray(data)) continue;
    for (const [leaseId, revision] of Object.entries(data)) {
      if (typeof revision === "string") revisions.set(leaseId, revision);
    }
  }
  return revisions;
}

export async function getLeaseAgreementHref(
  actorId: string,
  leaseId: string,
  legacyUrl: string | null,
) {
  try {
    const { data, error } = await createAdminClient().rpc("list_shared_lease_agreements", {
      p_actor_id: actorId,
      p_lease_ids: [leaseId],
    });
    if (!error && data?.includes(leaseId)) return leaseAgreementPath(leaseId);
  } catch {
    // An available legacy agreement can still be shown during a private-storage outage.
  }
  return safeLegacyLeaseAgreement(legacyUrl);
}
