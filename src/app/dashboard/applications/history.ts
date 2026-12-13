import { z } from "zod";
import { rentalApplicationsPath } from "@/lib/security/route-access";

export { rentalApplicationsPath as applicationsPath };
export const landlordApplicationsPath = "/dashboard/landlord/applications";
export const applicationPageSize = 20;

export const applicationId = z.string().uuid();
export const withdrawableApplicationStatus = z.enum([
  "new",
  "reviewing",
  "shortlisted",
  "approved",
]);

export function applicationHistoryPage(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return page >= 1 && Number.isSafeInteger(page * applicationPageSize)
    ? page
    : 1;
}

export function applicationHistoryHref(page: number) {
  return page > 1 ? `${rentalApplicationsPath}?page=${page}` : rentalApplicationsPath;
}

export function applicationDecisionHref(id: string) {
  return `${rentalApplicationsPath}?application=${encodeURIComponent(id)}`;
}
