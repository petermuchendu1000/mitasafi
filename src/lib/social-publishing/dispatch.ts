import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getBufferPostStatus,
  submitBufferPost,
  type BufferSubmission,
} from "./buffer";
import {
  getSocialPublicationConfig,
  socialMediaUrlSchema,
  socialPostTextMaxLength,
} from "./channels";

const sendBatchSize = 3;
const syncBatchSize = 6;
const databaseTimeoutMs = 4000;
const postText = z
  .string()
  .trim()
  .refine((text) => {
    const length = Array.from(text).length;
    return length > 0 && length <= socialPostTextMaxLength;
  });

const claimed = z
  .array(
    z.object({
      id: z.string().uuid(),
      claim_token: z.string().uuid(),
      channel_id: z.string().min(1).max(200),
      text: z.string(),
      media_url: z.string().nullable(),
    }),
  )
  .max(sendBatchSize);

const submitted = z
  .array(
    z.object({
      id: z.string().uuid(),
      remote_post_id: z.string().min(1).max(200),
    }),
  )
  .max(syncBatchSize);

type Admin = ReturnType<typeof createAdminClient>;
type Claimed = z.infer<typeof claimed>[number];
type Submitted = z.infer<typeof submitted>[number];

type Config = NonNullable<ReturnType<typeof getSocialPublicationConfig>>;

export async function countDueSocialPublications(): Promise<number> {
  const result = await createAdminClient()
    .rpc("count_due_social_publications")
    .abortSignal(AbortSignal.timeout(databaseTimeoutMs));
  const count = z.number().int().nonnegative().safeParse(result.data);
  if (result.error || !count.success)
    throw new Error("Social queue unavailable");
  return count.data;
}

async function submitClaimed(admin: Admin, config: Config, job: Claimed) {
  let submission: BufferSubmission;
  const channel = config.channels.find(({ id }) => id === job.channel_id);
  const text = postText.safeParse(job.text);
  const media = socialMediaUrlSchema.nullable().safeParse(job.media_url);

  if (!channel) {
    submission = { outcome: "failed", errorCode: "channel_not_allowed" };
  } else if (!text.success || !media.success) {
    submission = { outcome: "failed", errorCode: "invalid_post_content" };
  } else if (channel.requiresImage && !job.media_url) {
    submission = { outcome: "failed", errorCode: "image_required" };
  } else {
    submission = await submitBufferPost(config.token, {
      channelId: job.channel_id,
      text: text.data,
      mediaUrl: media.data,
    });
  }

  const result = await admin
    .rpc("finish_social_publication", {
      p_id: job.id,
      p_claim_token: job.claim_token,
      p_outcome: submission.outcome,
      p_remote_post_id:
        submission.outcome === "submitted" ? submission.remotePostId : null,
      p_error_code:
        submission.outcome === "submitted" ? null : submission.errorCode,
    })
    .abortSignal(AbortSignal.timeout(databaseTimeoutMs));
  // On a write failure the lease expires into review. Its post must never be sent again automatically.
  return !result.error && result.data === true ? submission.outcome : "error";
}

async function syncSubmitted(admin: Admin, token: string, job: Submitted) {
  const status = await getBufferPostStatus(token, job.remote_post_id);
  if (status === "pending") return status;
  if (status === "unavailable") return "error";

  const result = await admin
    .rpc("sync_social_publication", {
      p_id: job.id,
      p_remote_post_id: job.remote_post_id,
      p_outcome: status,
      p_error_code: status === "failed" ? "buffer_publication_failed" : null,
    })
    .abortSignal(AbortSignal.timeout(databaseTimeoutMs));
  return !result.error && result.data === true ? status : "error";
}

async function dispatchDue(admin: Admin, config: Config) {
  const result = await admin
    .rpc("claim_social_publications", { p_limit: sendBatchSize })
    .abortSignal(AbortSignal.timeout(databaseTimeoutMs));
  const rows = claimed.safeParse(result.data);
  if (result.error || !rows.success) return ["error" as const];
  return Promise.all(
    rows.data.map((job) =>
      submitClaimed(admin, config, job).catch(() => "error" as const),
    ),
  );
}

async function syncPending(admin: Admin, token: string) {
  const result = await admin
    .rpc("get_social_publications_to_sync", { p_limit: syncBatchSize })
    .abortSignal(AbortSignal.timeout(databaseTimeoutMs));
  const rows = submitted.safeParse(result.data);
  if (result.error || !rows.success) return ["error" as const];
  return Promise.all(
    rows.data.map((job) =>
      syncSubmitted(admin, token, job).catch(() => "error" as const),
    ),
  );
}

export async function dispatchSocialPublications(config: Config) {
  const admin = createAdminClient();
  const results = await Promise.all([
    dispatchDue(admin, config).catch(() => ["error" as const]),
    syncPending(admin, config.token).catch(() => ["error" as const]),
  ]);

  const totals = {
    submitted: 0,
    published: 0,
    failed: 0,
    needs_review: 0,
    pending: 0,
    error: 0,
  };
  for (const outcome of results.flat()) totals[outcome]++;
  return {
    submitted: totals.submitted,
    published: totals.published,
    failed: totals.failed,
    needsReview: totals.needs_review,
    pending: totals.pending,
    errors: totals.error,
  };
}
