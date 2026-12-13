export const LEASE_AGREEMENT_MAX_BYTES = 8 * 1024 * 1024;
export const LEASE_AGREEMENT_MIME = "application/pdf";
export const LEASE_AGREEMENT_BUCKET = "lease-agreements";

export function leaseAgreementPath(leaseId: string) {
  return `/api/leases/${encodeURIComponent(leaseId)}/agreement`;
}
