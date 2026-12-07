import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  announcementAudienceSchema,
  announcementDraftSchema,
  announcementFilterSchema,
  announcementPageSize,
  announcementStatusSchema,
  type AnnouncementAudience,
  type AnnouncementDraftInput,
  type AnnouncementFilters,
  type AnnouncementStatus,
} from "./announcement-model";

const idSchema = z.string().refine((value) => sanitizeUUID(value) === value);
const timestamp = z.string().datetime({ offset: true });
const count = z.number().int().nonnegative().max(2_147_483_647);
const summaryColumns =
  "id,title,audience,status,created_at,updated_at,published_at,archived_at,recipient_count";
const summarySchema = z.object({
  id: idSchema,
  title: z.string(),
  audience: announcementAudienceSchema,
  status: announcementStatusSchema,
  recipient_count: count.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
  published_at: timestamp.nullable(),
  archived_at: timestamp.nullable(),
});
const detailSchema = summarySchema.extend({ message: z.string() });

export type AnnouncementSummary = {
  id: string;
  title: string;
  audience: AnnouncementAudience;
  status: AnnouncementStatus;
  recipientCount: number | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  archivedAt: string | null;
};

type AnnouncementRecord = AnnouncementSummary & { message: string };
type AnnouncementQueueResult = {
  data: AnnouncementSummary[];
  total: number;
  error: string | null;
};

const historyActions = {
  system_announcement_created: "created",
  system_announcement_updated: "updated",
  system_announcement_published: "published",
  system_announcement_archived: "archived",
} as const;
const historyActionKeys = Object.keys(historyActions) as Array<
  keyof typeof historyActions
>;
const historyLimit = 30;
const historySchema = z.object({
  id: idSchema,
  action: z.custom<keyof typeof historyActions>(
    (value) =>
      typeof value === "string" && Object.hasOwn(historyActions, value),
  ),
  created_at: timestamp.nullable(),
  audience: announcementAudienceSchema.nullable(),
  recipient_count: z
    .union([
      count,
      z
        .string()
        .regex(/^\d{1,10}$/)
        .transform(Number)
        .pipe(count),
    ])
    .nullable(),
});

export type AnnouncementHistoryEntry = {
  id: string;
  action: (typeof historyActions)[keyof typeof historyActions];
  createdAt: string | null;
  audience: AnnouncementAudience | null;
  recipientCount: number | null;
};

export type AdminAnnouncementResult =
  | { kind: "missing" }
  | { kind: "error" }
  | {
      kind: "found";
      announcement: AnnouncementRecord;
      history: AnnouncementHistoryEntry[] | null;
      historyHasMore: boolean;
    };

type AnnouncementPreviewResult =
  | { recipientCount: number; error: null }
  | { recipientCount: null; error: string };

const outcome = z.enum([
  "created",
  "updated",
  "published",
  "archived",
  "unchanged",
  "stale",
  "not_found",
  "audience_changed",
  "no_recipients",
  "invalid_state",
]);
const mutationSchema = z.object({
  outcome,
  id: idSchema,
  recipient_count: count.nullish(),
});
export type AnnouncementMutationResult = {
  outcome: z.infer<typeof outcome> | "error";
  id: string | null;
  recipientCount: number | null;
};

type Change = {
  id: string;
} & (
  | { action: "create"; draft: AnnouncementDraftInput }
  | { action: "edit"; version: string; draft: AnnouncementDraftInput }
  | { action: "publish"; version: string; recipientCount: number }
  | { action: "archive"; version: string }
);

const unavailableQueue: AnnouncementQueueResult = {
  data: [],
  total: 0,
  error: "Couldn’t load announcements.",
};
const unavailablePreview: AnnouncementPreviewResult = {
  recipientCount: null,
  error: "Couldn’t count recipients.",
};
const unavailableMutation: AnnouncementMutationResult = {
  outcome: "error",
  id: null,
  recipientCount: null,
};

async function adminClient() {
  const { userId, error } = await requireAdmin();
  return error || !userId ? null : { userId, client: createAdminClient() };
}

function logFailure(context: string, code: string | undefined) {
  console.error(
    `[Admin announcements] ${context}`,
    code && /^[A-Z0-9]{5,12}$/.test(code) ? code : "unavailable",
  );
}

function summary(row: z.infer<typeof summarySchema>): AnnouncementSummary {
  return {
    id: row.id,
    title: row.title,
    audience: row.audience,
    status: row.status,
    recipientCount: row.recipient_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    archivedAt: row.archived_at,
  };
}

export async function listAdminAnnouncements(
  input: AnnouncementFilters,
): Promise<AnnouncementQueueResult> {
  const filters = announcementFilterSchema.safeParse(input);
  if (!filters.success) return unavailableQueue;
  try {
    const admin = await adminClient();
    if (!admin) return unavailableQueue;
    const { status, page } = filters.data;
    const start = (page - 1) * announcementPageSize;
    const query = admin.client
      .from("admin_system_announcements")
      .select(summaryColumns, { count: "exact" });
    if (status !== "all") query.eq("status", status);

    const {
      data,
      count: total,
      error,
    } = await query
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + announcementPageSize - 1);

    if (error?.code === "PGRST103" && page > 1) {
      const recount = admin.client
        .from("admin_system_announcements")
        .select("id", { count: "exact", head: true });
      if (status !== "all") recount.eq("status", status);
      const response = await recount;
      if (!response.error && response.count !== null)
        return { data: [], total: response.count, error: null };
    }

    if (error) {
      logFailure("Queue unavailable", error.code);
      return unavailableQueue;
    }
    const parsed = z
      .array(summarySchema)
      .max(announcementPageSize)
      .safeParse(data);
    if (!parsed.success || total === null) return unavailableQueue;
    return { data: parsed.data.map(summary), total, error: null };
  } catch {
    return unavailableQueue;
  }
}

export async function getAdminAnnouncement(
  id: string,
): Promise<AdminAnnouncementResult> {
  const safeId = typeof id === "string" ? sanitizeUUID(id) : null;
  if (!safeId) return { kind: "missing" };
  try {
    const admin = await adminClient();
    if (!admin) return { kind: "error" };
    const { data, error } = await admin.client
      .from("admin_system_announcements")
      .select(`${summaryColumns},message`)
      .eq("id", safeId)
      .maybeSingle();
    if (error) {
      logFailure("Record unavailable", error.code);
      return { kind: "error" };
    }
    if (!data) return { kind: "missing" };
    const record = detailSchema.safeParse(data);
    if (!record.success || record.data.id !== safeId) return { kind: "error" };

    const historyResult = await admin.client
      .from("audit_log")
      .select(
        "id,action,created_at,audience:details->>audience,recipient_count:details->>recipient_count",
      )
      .eq("entity_type", "system_announcement")
      .eq("entity_id", safeId)
      .in("action", historyActionKeys)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(historyLimit + 1);
    if (historyResult.error)
      logFailure("History unavailable", historyResult.error.code);
    const history = z
      .array(historySchema)
      .max(historyLimit + 1)
      .safeParse(historyResult.data);

    return {
      kind: "found",
      announcement: { ...summary(record.data), message: record.data.message },
      history: history.success
        ? history.data.slice(0, historyLimit).map((entry) => ({
            id: entry.id,
            action: historyActions[entry.action],
            createdAt: entry.created_at,
            audience: entry.audience,
            recipientCount: entry.recipient_count,
          }))
        : null,
      historyHasMore: history.success && history.data.length > historyLimit,
    };
  } catch {
    return { kind: "error" };
  }
}

export async function previewAdminAnnouncement(
  audience: AnnouncementAudience,
): Promise<AnnouncementPreviewResult> {
  if (!announcementAudienceSchema.safeParse(audience).success)
    return unavailablePreview;
  try {
    const admin = await adminClient();
    if (!admin) return unavailablePreview;
    const { data, error } = await admin.client.rpc(
      "preview_admin_announcement",
      {
        p_admin_id: admin.userId,
        p_audience: audience,
      },
    );
    if (error) {
      logFailure("Recipient preview unavailable", error.code);
      return unavailablePreview;
    }
    const result = count.safeParse(data);
    return result.success
      ? { recipientCount: result.data, error: null }
      : unavailablePreview;
  } catch {
    return unavailablePreview;
  }
}

async function mutateAnnouncement(
  change: Change,
): Promise<AnnouncementMutationResult> {
  const id = typeof change.id === "string" ? sanitizeUUID(change.id) : null;
  if (
    !id ||
    ("version" in change && !timestamp.safeParse(change.version).success)
  ) {
    return unavailableMutation;
  }
  if (
    "recipientCount" in change &&
    !count.safeParse(change.recipientCount).success
  ) {
    return unavailableMutation;
  }
  const draft =
    "draft" in change ? announcementDraftSchema.safeParse(change.draft) : null;
  if (draft && !draft.success) return unavailableMutation;

  try {
    const admin = await adminClient();
    if (!admin) return unavailableMutation;
    const { data, error } = await admin.client.rpc(
      "mutate_admin_announcement",
      {
        p_admin_id: admin.userId,
        p_action: change.action,
        p_announcement_id: id,
        p_title: draft?.data.title,
        p_message: draft?.data.message,
        p_audience: draft?.data.audience,
        p_expected_updated_at: "version" in change ? change.version : undefined,
        p_expected_recipient_count:
          "recipientCount" in change ? change.recipientCount : undefined,
      },
    );
    if (error) {
      logFailure("Change unavailable", error.code);
      return unavailableMutation;
    }
    const result = mutationSchema.safeParse(data);
    if (!result.success || result.data.id !== id) return unavailableMutation;
    return {
      outcome: result.data.outcome,
      id: result.data.id,
      recipientCount: result.data.recipient_count ?? null,
    };
  } catch {
    return unavailableMutation;
  }
}

export function saveAdminAnnouncement(
  id: string,
  input: AnnouncementDraftInput,
  expectedUpdatedAt?: string | null,
) {
  return expectedUpdatedAt == null
    ? mutateAnnouncement({ action: "create", id, draft: input })
    : mutateAnnouncement({
        action: "edit",
        id,
        draft: input,
        version: expectedUpdatedAt,
      });
}

export function publishAdminAnnouncement(
  id: string,
  expectedUpdatedAt: string,
  expectedRecipientCount: number,
) {
  return mutateAnnouncement({
    action: "publish",
    id,
    version: expectedUpdatedAt,
    recipientCount: expectedRecipientCount,
  });
}

export function archiveAdminAnnouncement(
  id: string,
  expectedUpdatedAt: string,
) {
  return mutateAnnouncement({
    action: "archive",
    id,
    version: expectedUpdatedAt,
  });
}
