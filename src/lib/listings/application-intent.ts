import { resolveListingRef } from "./id-prefix";

export const rentalApplicationIntentParam = "openApply";
const listingPath = "/listings/";

export function rentalApplicationEntryHref(listingId: string) {
  return `${listingPath}${encodeURIComponent(listingId)}?${rentalApplicationIntentParam}=true`;
}

export function wantsRentalApplication(
  params: Pick<URLSearchParams, "getAll">,
) {
  const intent = params.getAll(rentalApplicationIntentParam);
  return (
    intent.length === 1 &&
    intent[0] === "true" &&
    !params.getAll("openInquiry").includes("true")
  );
}

export function isRentalApplicationContinuation(path: string) {
  const queryStart = path.indexOf("?");
  if (queryStart < 0 || !path.startsWith(listingPath)) return false;
  const listingId = path.slice(listingPath.length, queryStart);
  const listingRef = resolveListingRef(listingId);
  return (
    listingRef?.kind === "id" &&
    listingRef.id === listingId.toLowerCase() &&
    wantsRentalApplication(new URLSearchParams(path.slice(queryStart)))
  );
}
