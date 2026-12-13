"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseVisitTime } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getSocialBufferChannels,
  socialMediaUrlSchema,
  socialPostTextMaxLength,
} from "@/lib/social-publishing/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import { socialPostHref, socialPostsPath } from "./social-post-view";

const postId = z.string().uuid();
const rowVersion = z.string().datetime({ offset: true });
const denied = {
  error: "Your admin session couldn’t be verified. Sign in again.",
};
const stale = {
  error: "This post changed. Open the saved post before trying again.",
  reload: true,
};
const uncertain = {
  error:
    "Couldn’t confirm the change. Open the saved post to check its status.",
  reload: true,
};

export type SocialPostFormState = { error?: string; reload?: boolean };

function field(form: FormData, name: string) {
  const values = form.getAll(name);
  return values.length === 1 && typeof values[0] === "string"
    ? values[0]
    : null;
}

function openUpdatedPost(id: string): never {
  revalidatePath(socialPostsPath);
  revalidatePath(socialPostHref(id));
  redirect(socialPostHref(id));
}

export async function saveSocialPostDraft(
  id: string,
  version: string | null,
  _previous: SocialPostFormState,
  form: FormData,
): Promise<SocialPostFormState> {
  if (
    !postId.safeParse(id).success ||
    (version !== null && !rowVersion.safeParse(version).success)
  )
    return stale;
  const { userId } = await requireAdmin();
  if (!userId) return denied;

  const channelId = field(form, "channel");
  const text = field(form, "text")?.replace(/\r\n?/g, "\n").trim();
  const media = field(form, "media")?.trim();
  if (
    !channelId ||
    !getSocialBufferChannels().some((channel) => channel.id === channelId)
  ) {
    return { error: "Choose a configured publishing channel." };
  }
  if (!text || Array.from(text).length > socialPostTextMaxLength) {
    return {
      error: `Enter a post of up to ${socialPostTextMaxLength.toLocaleString("en-KE")} characters.`,
    };
  }
  if (media === undefined)
    return { error: "Review the public image URL field." };
  const parsedMedia = media ? socialMediaUrlSchema.safeParse(media) : null;
  if (parsedMedia && !parsedMedia.success)
    return { error: "Enter a public HTTPS image URL or leave it blank." };

  const details = {
    channel_id: channelId,
    text,
    media_url: parsedMedia ? new URL(parsedMedia.data).href : null,
  };
  try {
    const posts = createAdminClient().from("social_publication_posts");
    if (version === null) {
      const { error } = await posts
        .insert({ id, ...details, status: "draft", created_by: userId })
        .abortSignal(AbortSignal.timeout(8_000));
      if (error) return error.code === "23505" ? stale : uncertain;
    } else {
      const { data, error } = await posts
        .update(details)
        .eq("id", id)
        .eq("status", "draft")
        .eq("updated_at", version)
        .select("id")
        .abortSignal(AbortSignal.timeout(8_000))
        .maybeSingle();
      if (error) return uncertain;
      if (!data) return stale;
    }
  } catch {
    return uncertain;
  }
  openUpdatedPost(id);
}

export async function scheduleSocialPost(
  id: string,
  version: string,
  _previous: SocialPostFormState,
  form: FormData,
): Promise<SocialPostFormState> {
  if (!postId.safeParse(id).success || !rowVersion.safeParse(version).success)
    return stale;
  const { userId } = await requireAdmin();
  if (!userId) return denied;
  if (field(form, "confirm") !== "yes")
    return {
      error: "Confirm that you’ve reviewed this post and its destination.",
    };

  const scheduledAt = parseVisitTime(
    field(form, "date") ?? "",
    field(form, "time") ?? "",
  );
  if (!scheduledAt || scheduledAt.getTime() <= Date.now())
    return { error: "Choose a future date and time in Nairobi time (EAT)." };

  try {
    const admin = createAdminClient();
    const { data: post, error: readError } = await admin
      .from("social_publication_posts")
      .select("channel_id,media_url")
      .eq("id", id)
      .eq("status", "draft")
      .eq("updated_at", version)
      .abortSignal(AbortSignal.timeout(8_000))
      .maybeSingle();
    if (readError) return uncertain;
    if (!post) return stale;
    const channel = getSocialBufferChannels().find(
      (item) => item.id === post.channel_id,
    );
    if (!channel)
      return {
        error:
          "This destination is unavailable. Edit the draft and choose a configured channel.",
        reload: true,
      };
    if (channel.requiresImage && !post.media_url)
      return {
        error:
          "This channel requires an image. Add one to the draft before scheduling.",
        reload: true,
      };

    const { data, error } = await admin
      .from("social_publication_posts")
      .update({
        status: "scheduled",
        scheduled_at: scheduledAt.toISOString(),
        approved_by: userId,
      })
      .eq("id", id)
      .eq("status", "draft")
      .eq("updated_at", version)
      .select("id")
      .abortSignal(AbortSignal.timeout(8_000))
      .maybeSingle();
    if (error) return uncertain;
    if (!data) return stale;
  } catch {
    return uncertain;
  }
  openUpdatedPost(id);
}

export async function cancelSocialPost(
  id: string,
  version: string,
  status: "draft" | "scheduled",
  _previous: SocialPostFormState,
  form: FormData,
): Promise<SocialPostFormState> {
  if (
    !postId.safeParse(id).success ||
    !rowVersion.safeParse(version).success ||
    (status !== "draft" && status !== "scheduled")
  )
    return stale;
  const { userId } = await requireAdmin();
  if (!userId) return denied;
  if (field(form, "confirm") !== "yes")
    return { error: "Confirm that you want to cancel this post." };

  try {
    const { data, error } = await createAdminClient()
      .from("social_publication_posts")
      .update({ status: "cancelled" })
      .eq("id", id)
      .eq("status", status)
      .eq("updated_at", version)
      .select("id")
      .abortSignal(AbortSignal.timeout(8_000))
      .maybeSingle();
    if (error) return uncertain;
    if (!data) return stale;
  } catch {
    return uncertain;
  }
  openUpdatedPost(id);
}
