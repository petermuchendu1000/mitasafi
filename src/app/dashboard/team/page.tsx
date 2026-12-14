import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getCachedRoles } from "@/lib/cache/queries";
import { productRoleNames } from "@/lib/identity/roles";
import {
  buildingTypeLabels,
  labelFor,
  maintenanceCategoryLabels,
} from "@/lib/landlord/labels";
import { ROLE_PRESETS } from "@/lib/landlord/settings-schema";
import {
  listTeamAssignments,
  readTeamWorkspace,
  type TeamAssignment,
} from "@/lib/landlord/team-workspace";
import {
  normalizeTeamWorkspaceQuery,
  teamWorkspaceHref,
  type TeamWorkspaceLocation,
  type TeamWorkspaceQuery,
} from "@/lib/landlord/team-workspace-url";
import {
  propertyTeamClaimPath,
  propertyTeamPath,
} from "@/lib/security/route-access";
import { createClient } from "@/lib/supabase/server";
import { homeFont } from "@/components/landing/home-font";
import { Logo } from "@/components/ui/Logo";
import frame from "../workspace.module.css";
import { RefreshTeamWorkspace, TeamRepairCard } from "./team-repair-card";

export const metadata: Metadata = {
  title: "Property team | MitaSafi",
  robots: { index: false, follow: false },
};

const navigationLink =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function scopeLabel(assignment: TeamAssignment) {
  return assignment.allProperties ? "All properties" : "Selected properties";
}

function roleLabel(assignment: TeamAssignment) {
  return (
    ROLE_PRESETS.find(({ value }) => value === assignment.role)?.label ??
    "Team member"
  );
}

function TeamFrame({
  dashboardLink,
  children,
}: {
  dashboardLink: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`${homeFont.variable} ${frame.shell}`}>
      <a href="#team-content" className={frame.skip}>Skip to content</a>
      <header className={`${frame.topBar} border-b`}>
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 py-2 sm:px-6">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center"
            aria-label="MitaSafi"
          >
            <Logo variant="full" color="teal" size="sm" />
          </Link>
          {dashboardLink && (
            <Link href="/dashboard" className={navigationLink}>
              Account dashboard
            </Link>
          )}
        </div>
      </header>
      <main id="team-content" tabIndex={-1} className={frame.main}>
        <div className={frame.home}>
          <header className={frame.headline}>
            <h1 className={frame.heading}>Property team</h1>
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}

function WorkspaceMessage({ children }: { children: ReactNode }) {
  return (
    <div className={`${frame.rows} space-y-3 p-4 text-sm leading-relaxed text-gray-700 sm:p-5`}>
      {children}
    </div>
  );
}

function Pagination({
  section,
  location,
  hasMore,
  empty,
}: {
  section: "properties" | "repairs";
  location: TeamWorkspaceLocation;
  hasMore: boolean;
  empty: boolean;
}) {
  const page = location[section];
  if (page === 1 && !hasMore) return null;

  return (
    <nav
      className="flex flex-wrap items-center gap-2"
      aria-label={
        section === "properties" ? "Property pages" : "Maintenance pages"
      }
    >
      {page > 1 && (
        <Link
          className={navigationLink}
          href={teamWorkspaceHref({
            ...location,
            [section]: empty ? 1 : page - 1,
          })}
          prefetch={false}
        >
          {empty ? "Back to first page" : "Previous page"}
        </Link>
      )}
      {hasMore && (
        <Link
          className={navigationLink}
          href={teamWorkspaceHref({ ...location, [section]: page + 1 })}
          prefetch={false}
        >
          Next page
        </Link>
      )}
    </nav>
  );
}

export default async function PropertyTeamPage({
  searchParams,
}: {
  searchParams?: Promise<TeamWorkspaceQuery>;
}) {
  const location = normalizeTeamWorkspaceQuery(await searchParams);

  const supabase = await createClient();
  const { data, error: authError } = await supabase.auth.getUser();
  if (authError || !data.user) {
    redirect(
      `/login?redirectTo=${encodeURIComponent(teamWorkspaceHref(location))}`,
    );
  }

  const { assignments, error } = await listTeamAssignments(
    supabase,
    data.user.id,
  );
  if (error) {
    return (
      <TeamFrame dashboardLink={false}>
        <WorkspaceMessage>
          <p role="alert">We couldn’t load your team assignments.</p>
          <RefreshTeamWorkspace />
        </WorkspaceMessage>
      </TeamFrame>
    );
  }
  if (assignments.length === 0) {
    return (
      <TeamFrame dashboardLink={false}>
        <WorkspaceMessage>
          <h2 className="font-semibold text-gray-950">
            No active team assignment
          </h2>
          <p>
            Ask your landlord for an invite code or have them check the phone
            number on your team record.
          </p>
          <Link
            href={propertyTeamClaimPath}
            prefetch={false}
            className={navigationLink}
          >
            Use an invite code
          </Link>
        </WorkspaceMessage>
      </TeamFrame>
    );
  }

  const assignment = location.assignment
    ? assignments.find(({ id }) => id === location.assignment)
    : assignments[0];
  const propertyAccess = !!assignment && assignment.propertyAccess !== "none";
  const repairAccess = !!assignment && assignment.maintenanceAccess !== "none";
  const [workspace, accountRoles] = await Promise.all([
    assignment && (propertyAccess || repairAccess)
      ? readTeamWorkspace(
          supabase,
          assignment,
          location.properties,
          location.repairs,
        )
      : null,
    getCachedRoles(),
  ]);
  // A team-only account's dashboard redirects here. The home link remains
  // available for those accounts while product-role users can switch back.
  const hasAccountDashboard =
    !accountRoles.error && productRoleNames(accountRoles.roles).length > 0;
  if (!assignment) {
    return (
      <TeamFrame dashboardLink={hasAccountDashboard}>
        <WorkspaceMessage>
          <p role="alert">This team assignment is unavailable.</p>
          <Link
            href={propertyTeamPath}
            prefetch={false}
            className={navigationLink}
          >
            View available assignments
          </Link>
        </WorkspaceMessage>
      </TeamFrame>
    );
  }

  const selectedLocation = { ...location, assignment: assignment.id };
  const assignmentLabels = assignments.map(
    (entry) => `${roleLabel(entry)} · ${scopeLabel(entry)}`,
  );
  const labelCounts = new Map<string, number>();
  for (const label of assignmentLabels)
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const specificCategories = assignment.maintenanceCategoryMode === "specific";

  return (
    <TeamFrame dashboardLink={hasAccountDashboard}>
      {assignments.length > 1 ? (
        <nav aria-label="Team assignments" className="flex flex-wrap gap-2">
          {assignments.map((entry, index) => {
            const label = assignmentLabels[index];
            const current = entry.id === assignment.id;
            return (
              <Link
                key={entry.id}
                href={teamWorkspaceHref({
                  assignment: entry.id,
                  properties: 1,
                  repairs: 1,
                })}
                prefetch={false}
                aria-current={current ? "page" : undefined}
                className={`${navigationLink} min-w-0 border px-3 py-2 [overflow-wrap:anywhere] ${current ? "border-brand-600 bg-white" : "border-gray-200 bg-white"}`}
              >
                {(labelCounts.get(label) ?? 0) > 1
                  ? `${label} · Assignment ${index + 1}`
                  : label}
              </Link>
            );
          })}
        </nav>
      ) : (
        <p className="text-sm text-gray-700">{assignmentLabels[0]}</p>
      )}

      {!workspace ? (
        <WorkspaceMessage>
          <p>
            This assignment does not include access to properties or
            maintenance.
          </p>
        </WorkspaceMessage>
      ) : (
        <div
          className={`grid min-w-0 gap-6 ${repairAccess && propertyAccess ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""}`}
        >
          {repairAccess && (
            <section
              aria-labelledby="team-maintenance"
              className="min-w-0 space-y-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2
                  id="team-maintenance"
                  className="text-lg font-semibold text-gray-950"
                >
                  Maintenance
                </h2>
                {assignment.maintenanceAccess === "view" && (
                  <p className="text-sm text-gray-600">View only</p>
                )}
              </div>
              {specificCategories &&
                assignment.maintenanceCategories.length > 0 && (
                  <p className="text-sm text-gray-700 [overflow-wrap:anywhere]">
                    {assignment.maintenanceCategories
                      .map((category) =>
                        labelFor(maintenanceCategoryLabels, category),
                      )
                      .join(" · ")}
                  </p>
                )}
              {workspace.repairError ? (
                <WorkspaceMessage>
                  <p role="alert">We couldn’t load maintenance requests.</p>
                  <RefreshTeamWorkspace />
                </WorkspaceMessage>
              ) : (
                <>
                  {workspace.repairs.length === 0 ? (
                    <WorkspaceMessage>
                      <p>
                        {specificCategories &&
                        assignment.maintenanceCategories.length === 0
                          ? "No maintenance categories are assigned."
                          : location.repairs > 1
                            ? "No maintenance requests on this page."
                            : "No maintenance requests to show."}
                      </p>
                    </WorkspaceMessage>
                  ) : (
                    <ul
                      className="space-y-3"
                      aria-label="Assigned maintenance requests"
                    >
                      {workspace.repairs.map((repair) => (
                        <TeamRepairCard
                          key={`${assignment.id}:${repair.id}`}
                          assignmentId={assignment.id}
                          repair={repair}
                          canEdit={assignment.maintenanceAccess === "all"}
                        />
                      ))}
                    </ul>
                  )}
                  <Pagination
                    section="repairs"
                    location={selectedLocation}
                    hasMore={workspace.hasMoreRepairs}
                    empty={workspace.repairs.length === 0}
                  />
                </>
              )}
            </section>
          )}

          {propertyAccess && (
            <section
              aria-labelledby="team-properties"
              className="min-w-0 space-y-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2
                  id="team-properties"
                  className="text-lg font-semibold text-gray-950"
                >
                  Properties
                </h2>
                <p className="text-sm text-gray-600">View only</p>
              </div>
              {workspace.propertyError ? (
                <WorkspaceMessage>
                  <p role="alert">We couldn’t load properties.</p>
                  <RefreshTeamWorkspace />
                </WorkspaceMessage>
              ) : (
                <>
                  {workspace.properties.length === 0 ? (
                    <WorkspaceMessage>
                      <p>
                        {location.properties > 1
                          ? "No properties on this page."
                          : "No properties to show."}
                      </p>
                    </WorkspaceMessage>
                  ) : (
                    <ul
                      aria-label="Assigned properties"
                      className={`${frame.rows} px-4`}
                    >
                      {workspace.properties.map((property) => (
                        <li
                          key={property.id}
                          className="min-w-0 py-3 [overflow-wrap:anywhere]"
                        >
                          <h3 className="font-semibold text-gray-950">
                            {property.name}
                          </h3>
                          <p className="mt-1 text-sm text-gray-700">
                            {[
                              property.area,
                              property.buildingType
                                ? labelFor(
                                    buildingTypeLabels,
                                    property.buildingType,
                                  )
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Pagination
                    section="properties"
                    location={selectedLocation}
                    hasMore={workspace.hasMoreProperties}
                    empty={workspace.properties.length === 0}
                  />
                </>
              )}
            </section>
          )}
        </div>
      )}
    </TeamFrame>
  );
}
