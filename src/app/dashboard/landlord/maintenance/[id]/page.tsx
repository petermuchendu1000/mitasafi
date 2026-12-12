import type { Metadata } from "next";
import { ArrowLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { formatShortDate } from "@/components/dashboard/landlord/MaintenanceRequestCard";
import { RepairPhotos } from "@/components/dashboard/repair-photos";
import { getCachedRoles } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  labelFor,
  maintenanceCategoryLabels,
  maintenanceStatusLabels,
  maintenanceUrgencyLabels,
} from "@/lib/landlord/labels";
import {
  landlordRepairHref,
  landlordRepairPath,
  repairToday,
} from "@/lib/landlord/repair-workflow";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import { canRespondToRepairCompletionDate } from "@/lib/repairs/completion";
import { canRespondOnRepairVisitDate } from "@/lib/repairs/visit";
import { createClient } from "@/lib/supabase/server";
import { RepairWorkflow } from "./repair-workflow";

export const metadata: Metadata = {
  title: "Manage repair request | MitaSafi",
  robots: { index: false, follow: false },
};

const navigationLink =
  "inline-flex min-h-11 min-w-0 items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const panel =
  "min-w-0 space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-6";

function requestDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? formatShortDate(value)
    : formatShortDate(formatCivil(nairobiToday(date)));
}

type Client = Awaited<ReturnType<typeof createClient>>;

async function readRequest(
  supabase: Client,
  landlordId: string,
  requestId: string,
) {
  try {
    const { data, error } = await supabase
      .from("maintenance_requests")
      .select(
        "id,unit_id,tenant_id,lease_id,title,description,category,urgency,status,reported_at,acknowledged_at,scheduled_date,scheduled_time_slot,visit_response,completed_at,completion_response,completion_responded_at,updated_at,preferred_time,access_instructions,assigned_to,due_date",
      )
      .eq("id", requestId)
      .eq("landlord_id", landlordId)
      .maybeSingle();
    if (error) return { state: "unavailable" } as const;
    return data
      ? ({ state: "ready", request: data } as const)
      : ({ state: "missing" } as const);
  } catch {
    return { state: "unavailable" } as const;
  }
}

async function readLocation(
  supabase: Client,
  landlordId: string,
  unitId: string,
) {
  try {
    const { data: unit, error: unitError } = await supabase
      .from("units")
      .select("id,unit_number,building_id")
      .eq("id", unitId)
      .eq("landlord_id", landlordId)
      .maybeSingle();
    if (unitError || !unit) return null;

    const { data: building } = unit.building_id
      ? await supabase
          .from("buildings")
          .select("id,name")
          .eq("id", unit.building_id)
          .eq("landlord_id", landlordId)
          .maybeSingle()
      : { data: null };

    return {
      unitNumber: unit.unit_number,
      building,
      canManage: !unit.building_id || Boolean(building),
    };
  } catch {
    return null;
  }
}

type RepairRequest = Extract<
  Awaited<ReturnType<typeof readRequest>>,
  { state: "ready" }
>["request"];

async function readRenterReplyLease(
  supabase: Client,
  landlordId: string,
  buildingId: string | null,
  request: RepairRequest,
  today: string,
) {
  if (!request.lease_id || !request.tenant_id) return null;

  try {
    // Check the reporting lease and its current account under the landlord's
    // existing read permissions without returning that account's identity.
    const lease = supabase
      .from("leases")
      .select(
        "start_date,end_date,tenant:tenants!leases_tenant_id_fkey!inner(id)",
      )
      .eq("id", request.lease_id)
      .eq("tenant_id", request.tenant_id)
      .eq("landlord_id", landlordId)
      .eq("unit_id", request.unit_id)
      .eq("status", "active")
      .lte("start_date", today)
      .eq("tenant.created_by", landlordId)
      .neq("tenant.user_id", landlordId)
      .or("status.is.null,status.neq.blacklisted", {
        referencedTable: "tenant",
      });
    const { data, error } = await (
      buildingId
        ? lease.eq("building_id", buildingId)
        : lease.is("building_id", null)
    ).maybeSingle();
    if (error || !data || (data.end_date && data.end_date < today)) return null;
    return data;
  } catch {
    return null;
  }
}

export default async function LandlordRepairPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = z
    .string()
    .uuid()
    .safeParse((await params).id);
  if (!id.success) notFound();
  const requestId = id.data.toLowerCase();
  const href = landlordRepairHref(requestId);

  const supabase = await createClient();
  const [
    {
      data: { user },
      error: authError,
    },
    roles,
  ] = await Promise.all([supabase.auth.getUser(), getCachedRoles()]);
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(href)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const result = await readRequest(supabase, user.id, requestId);
  if (result.state === "missing") notFound();
  if (result.state === "unavailable") {
    return (
      <article className="mx-auto max-w-3xl space-y-5">
        <Link href={landlordRepairPath} className={navigationLink}>
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          Maintenance
        </Link>
        <section className={panel} aria-labelledby="repair-unavailable">
          <h1
            id="repair-unavailable"
            className="text-xl font-bold text-gray-950"
          >
            Couldn’t load this request
          </h1>
          <a className={navigationLink} href={href}>
            Try again
          </a>
        </section>
      </article>
    );
  }
  const { request } = result;
  const location = await readLocation(supabase, user.id, request.unit_id);
  const today = repairToday();
  const possibleVisitReply =
    !request.visit_response &&
    canRespondOnRepairVisitDate(
      request.scheduled_date,
      request.status,
      null,
      today,
    );
  const possibleCompletionReply =
    !request.completion_response &&
    Boolean(request.completed_at) &&
    (request.status === "completed" || request.status === "closed");
  const replyLease =
    location?.canManage && (possibleVisitReply || possibleCompletionReply)
      ? await readRenterReplyLease(
          supabase,
          user.id,
          location.building?.id ?? null,
          request,
          today,
        )
      : null;
  const awaitingRenterReply =
    possibleVisitReply &&
    replyLease !== null &&
    canRespondOnRepairVisitDate(
      request.scheduled_date,
      request.status,
      replyLease.end_date,
      today,
    );
  const awaitingCompletionReply =
    possibleCompletionReply &&
    replyLease !== null &&
    canRespondToRepairCompletionDate(
      request.status,
      request.completed_at,
      replyLease.start_date,
      replyLease.end_date,
      today,
    );
  const completionReplyDate = request.completion_responded_at
    ? {
        value: request.completion_responded_at,
        label: requestDate(request.completion_responded_at),
      }
    : null;
  const unitLabel = location?.unitNumber ? `Unit ${location.unitNumber}` : null;
  const buildingName = location?.building?.name;
  const unitHref =
    location?.building && unitLabel
      ? `/dashboard/landlord/buildings/${location.building.id}/units/${request.unit_id}`
      : null;
  const urgency = request.urgency ?? "normal";
  const urgent = urgency === "high" || urgency === "emergency";
  const facts = [
    {
      label: "Category",
      value: labelFor(maintenanceCategoryLabels, request.category),
    },
    {
      label: "Reported",
      value: request.reported_at && requestDate(request.reported_at),
      date: request.reported_at,
    },
    {
      label: "Acknowledged",
      value: request.acknowledged_at && requestDate(request.acknowledged_at),
      date: request.acknowledged_at,
    },
    { label: "Assigned to", value: request.assigned_to },
    {
      label: "Target date",
      value: request.due_date && formatShortDate(request.due_date),
      date: request.due_date,
    },
    {
      label: "Completed",
      value: request.completed_at && requestDate(request.completed_at),
      date: request.completed_at,
    },
  ].filter(({ value }) => value);

  return (
    <article className="mx-auto max-w-3xl space-y-5 sm:space-y-6">
      <header className="space-y-3">
        <Link href={landlordRepairPath} className={navigationLink}>
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          Maintenance
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-gray-950 [overflow-wrap:anywhere] sm:text-3xl">
          {request.title}
        </h1>
        {(buildingName || unitLabel) &&
          (unitHref ? (
            <Link className={navigationLink} href={unitHref}>
              <span className="[overflow-wrap:anywhere]">
                {[buildingName, unitLabel].filter(Boolean).join(" · ")}
              </span>
              <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
            </Link>
          ) : (
            <p className="text-sm text-gray-700 [overflow-wrap:anywhere]">
              {[buildingName, unitLabel].filter(Boolean).join(" · ")}
            </p>
          ))}
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-gray-600">Status</dt>
            <dd className="font-semibold text-gray-950">
              {labelFor(maintenanceStatusLabels, request.status ?? "open")}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-gray-600">Priority</dt>
            <dd
              className={
                urgent
                  ? "font-semibold text-red-700"
                  : "font-semibold text-gray-950"
              }
            >
              {labelFor(maintenanceUrgencyLabels, urgency)}
            </dd>
          </div>
        </dl>
      </header>
      <section className={panel} aria-labelledby="repair-details">
        <h2
          id="repair-details"
          className="text-base font-semibold text-gray-950"
        >
          Request details
        </h2>
        <p className="whitespace-pre-wrap text-sm leading-6 text-gray-700 [overflow-wrap:anywhere]">
          {request.description}
        </p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-gray-200 pt-4 text-sm sm:grid-cols-3">
          {facts.map(({ label, value, date }) => (
            <div key={label} className="min-w-0 [overflow-wrap:anywhere]">
              <dt className="text-gray-600">{label}</dt>
              <dd className="mt-1 font-medium text-gray-950">
                {date ? <time dateTime={date}>{value}</time> : value}
              </dd>
            </div>
          ))}
        </dl>
        {(request.preferred_time || request.access_instructions) && (
          <dl className="space-y-3 border-t border-gray-200 pt-4 text-sm">
            {request.preferred_time && (
              <div>
                <dt className="font-semibold text-gray-950">Preferred time</dt>
                <dd className="mt-1 whitespace-pre-wrap text-gray-700 [overflow-wrap:anywhere]">
                  {request.preferred_time}
                </dd>
              </div>
            )}
            {request.access_instructions && (
              <div>
                <dt className="font-semibold text-gray-950">
                  Access instructions
                </dt>
                <dd className="mt-1 whitespace-pre-wrap text-gray-700 [overflow-wrap:anywhere]">
                  {request.access_instructions}
                </dd>
              </div>
            )}
          </dl>
        )}
        {location?.canManage && (
          <RepairPhotos
            requestId={request.id}
            initiallyOpen
            allowChanges={false}
          />
        )}
      </section>
      {location?.canManage ? (
        <RepairWorkflow
          key={request.id}
          requestId={request.id}
          status={request.status}
          updatedAt={request.updated_at}
          scheduledDate={request.scheduled_date}
          scheduledTimeSlot={request.scheduled_time_slot}
          visitResponse={request.visit_response}
          awaitingRenterReply={awaitingRenterReply}
          completionResponse={request.completion_response}
          completionReplyDate={completionReplyDate}
          awaitingCompletionReply={awaitingCompletionReply}
          earliestVisit={today}
          hasTenant={request.tenant_id != null}
        />
      ) : (
        <section className={panel} aria-labelledby="repair-updates-unavailable">
          <h2
            id="repair-updates-unavailable"
            className="text-base font-semibold text-gray-950"
          >
            Updates are unavailable
          </h2>
          <p className="text-sm leading-6 text-gray-700">
            Refresh to check the property linked to this request.
          </p>
          <a className={navigationLink} href={href}>
            Refresh request
          </a>
        </section>
      )}
    </article>
  );
}
