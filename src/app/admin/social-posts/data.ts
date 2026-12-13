import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { socialPostsPageSize } from "./social-post-view";

type SocialPublicationPost =
  Database["public"]["Tables"]["social_publication_posts"]["Row"];

const queueColumns =
  "id,channel_id,text,scheduled_at,status,created_at,updated_at";
const detailColumns =
  `${queueColumns},media_url,remote_post_id,error_code` as const;

export async function listSocialPublicationPosts(
  statuses: readonly SocialPublicationPost["status"][],
  page: number,
) {
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "unavailable" } as const;

  const start = (page - 1) * socialPostsPageSize;
  try {
    let query = createAdminClient()
      .from("social_publication_posts")
      .select(queueColumns, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + socialPostsPageSize - 1)
      .abortSignal(AbortSignal.timeout(8_000));
    if (statuses.length) query = query.in("status", statuses);
    const { data, count, error } = await query;
    if (error || !data || count === null)
      return { kind: "unavailable" } as const;
    return { kind: "found", data, count } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function readSocialPublicationPost(id: string) {
  if (!z.string().uuid().safeParse(id).success)
    return { kind: "missing" } as const;
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "unavailable" } as const;

  try {
    const { data, error } = await createAdminClient()
      .from("social_publication_posts")
      .select(detailColumns)
      .eq("id", id)
      .abortSignal(AbortSignal.timeout(8_000))
      .maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    if (!data) return { kind: "missing" } as const;
    return { kind: "found", post: data } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}
