export const buildingNoticeTitleLimit = 80;
export const buildingNoticeBodyLimit = 1_000;

export function ownerBuildingPath(buildingId: string) {
  return `/dashboard/landlord/buildings/${buildingId}`;
}

export function ownerBuildingNoticesPath(
  buildingId: string,
  before?: string | null,
) {
  const path = `${ownerBuildingPath(buildingId)}/notices`;
  return before ? `${path}?${new URLSearchParams({ before })}` : path;
}

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function formatBuildingNoticeTime(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime())
    ? `${dateTime.format(time)} EAT`
    : "Date unavailable";
}
