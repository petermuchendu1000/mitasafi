import type { VerificationQueueFilter } from "@/lib/services/admin-verification";

export const verificationQueuePath = "/admin/verifications";
export const verificationQueuePageSize = 20;

export type QueueParams = {
  filter?: string | string[];
  page?: string | string[];
};

export function readQueueView({ filter, page }: QueueParams) {
  const pageNumber =
    typeof page === "string" && /^\d+$/.test(page) ? Number(page) : 1;

  return {
    filter: filter === "rejected" || filter === "all" ? filter : "pending",
    page:
      Number.isSafeInteger(pageNumber) &&
      pageNumber >= 1 &&
      pageNumber <=
        Math.floor(Number.MAX_SAFE_INTEGER / verificationQueuePageSize)
        ? pageNumber
        : 1,
  } satisfies { filter: VerificationQueueFilter; page: number };
}

export function queueHref(
  filter: VerificationQueueFilter,
  page = 1,
  providerId?: string,
) {
  const params = new URLSearchParams();
  if (filter !== "pending") params.set("filter", filter);
  if (page > 1) params.set("page", String(page));
  const base = providerId
    ? `${verificationQueuePath}/${encodeURIComponent(providerId)}`
    : verificationQueuePath;
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
