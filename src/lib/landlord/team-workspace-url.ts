import { propertyTeamPath } from "@/lib/security/route-access";

export const teamWorkspacePageSize = 20;

export type TeamWorkspaceQuery = Partial<
  Record<"assignment" | "properties" | "repairs", string | string[]>
>;

export type TeamWorkspaceLocation = {
  assignment: string | null;
  properties: number;
  repairs: number;
};

function pageNumber(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return page > 0 && Number.isSafeInteger(page * teamWorkspacePageSize)
    ? page
    : 1;
}

export function normalizeTeamWorkspaceQuery(
  query?: TeamWorkspaceQuery,
): TeamWorkspaceLocation {
  const value = query?.assignment;
  return {
    assignment:
      typeof value === "string" &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
        ? value.toLowerCase()
        : null,
    properties: pageNumber(query?.properties),
    repairs: pageNumber(query?.repairs),
  };
}

export function teamWorkspaceHref(location: TeamWorkspaceLocation) {
  const query = new URLSearchParams();
  if (location.assignment) query.set("assignment", location.assignment);
  if (location.properties > 1)
    query.set("properties", String(location.properties));
  if (location.repairs > 1) query.set("repairs", String(location.repairs));
  const search = query.toString();
  return search ? `${propertyTeamPath}?${search}` : propertyTeamPath;
}
