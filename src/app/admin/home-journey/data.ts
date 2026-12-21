import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  homeJourneyAdminNotes,
  homeJourneyLeadReference,
  homeJourneyLeadStatus,
  homeJourneyPageSize,
  homeJourneyTime,
  parseHomeJourneyCursor,
  type HomeJourneyQueueStatus,
} from "./home-journey-view";

const leadFields = z.object({
  id: homeJourneyLeadReference,
  lead_type: z.enum(["search", "property"]),
  intent: z.enum(["rent", "sale"]),
  listing_id: homeJourneyLeadReference.nullable(),
  name: z.string().min(2).max(120),
  status: homeJourneyLeadStatus,
  created_at: homeJourneyTime,
  updated_at: homeJourneyTime,
});

function consistentLead(value: {
  lead_type: "search" | "property";
  intent: "rent" | "sale";
  listing_id: string | null;
}) {
  return value.lead_type === "property"
    ? value.intent === "sale" && value.listing_id !== null
    : value.listing_id === null;
}

const queueRecord = leadFields.refine(consistentLead);
const leadRecord = leadFields
  .extend({
    email: z.string().max(254).nullable(),
    phone: z.string().max(32).nullable(),
    criteria: z.record(z.unknown()),
    message: z.string().max(2000).nullable(),
    admin_notes: homeJourneyAdminNotes.nullable(),
  })
  .refine(consistentLead)
  .refine(({ email, phone }) => email !== null || phone !== null);
const updateResult = z.object({
  status: z.enum(["saved", "unchanged", "changed", "unavailable", "invalid"]),
});
const updateInput = z.object({
  id: homeJourneyLeadReference,
  expected: homeJourneyLeadStatus,
  status: homeJourneyLeadStatus,
  notes: homeJourneyAdminNotes,
});

export async function listHomeJourneyLeads(
  status: HomeJourneyQueueStatus,
  after: unknown,
) {
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "denied" } as const;

  const cursor = parseHomeJourneyCursor(after);
  try {
    const result = await createAdminClient()
      .rpc("list_home_journey_leads", {
        p_admin_id: userId,
        p_status: status,
        p_limit: homeJourneyPageSize + 1,
        ...(cursor && { p_after_at: cursor.at, p_after_id: cursor.id }),
      })
      .abortSignal(AbortSignal.timeout(6_000));
    const parsed = z
      .array(queueRecord)
      .max(homeJourneyPageSize + 1)
      .safeParse(result.data);
    if (result.error || !parsed.success)
      return { kind: "unavailable" } as const;

    const rows = parsed.data.slice(0, homeJourneyPageSize);
    const last = rows.at(-1);
    const next =
      last && parsed.data.length > homeJourneyPageSize
        ? `${last.created_at}|${last.id}`
        : null;
    return { kind: "found", rows, next, paged: cursor !== null } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function getHomeJourneyLead(id: string) {
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "denied" } as const;
  if (!homeJourneyLeadReference.safeParse(id).success)
    return { kind: "missing" } as const;

  try {
    const { data, error } = await createAdminClient()
      .rpc("get_home_journey_lead", {
        p_admin_id: userId,
        p_lead_id: id,
      })
      .abortSignal(AbortSignal.timeout(6_000))
      .maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    if (data === null) return { kind: "missing" } as const;
    const parsed = leadRecord.safeParse(data);
    if (!parsed.success || parsed.data.id !== id)
      return { kind: "unavailable" } as const;
    return { kind: "found", lead: parsed.data } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function updateHomeJourneyLead(input: {
  id: string;
  expected: z.infer<typeof homeJourneyLeadStatus>;
  status: z.infer<typeof homeJourneyLeadStatus>;
  notes: string;
}) {
  const { userId } = await requireAdmin();
  if (!userId) return "denied";
  const valid = updateInput.safeParse(input);
  if (!valid.success) return "invalid";

  try {
    const { data, error } = await createAdminClient()
      .rpc("update_home_journey_lead", {
        p_admin_id: userId,
        p_lead_id: valid.data.id,
        p_expected_status: valid.data.expected,
        p_status: valid.data.status,
        p_admin_notes: valid.data.notes || null,
      })
      .abortSignal(AbortSignal.timeout(6_000));
    const parsed = updateResult.safeParse(data);
    return error || !parsed.success ? "error" : parsed.data.status;
  } catch {
    return "error";
  }
}
