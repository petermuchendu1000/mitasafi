import "server-only";

import { z } from "zod";
import { sendPublicContactEmail } from "@/lib/email/contact";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  contactEmailLimit,
  contactMessageLimit,
  contactNameLimit,
  contactTopics,
} from "./message";

const batchSize = 3;
const claimed = z.object({
  expired: z.number().int().nonnegative(),
  rows: z
    .array(
      z.object({
        submission_id: z.string().uuid(),
        lease_token: z.string().uuid(),
        topic: z.enum(contactTopics),
        name: z.string().min(1).max(contactNameLimit),
        email: z.string().email().max(contactEmailLimit),
        message: z.string().min(1).max(contactMessageLimit),
      }),
    )
    .max(batchSize),
});
const finished = z.object({
  status: z.enum(["sent", "queued", "failed", "stale"]),
});

export async function dispatchPublicContact(submissionId?: string) {
  const mailAvailable = Boolean(process.env.RESEND_API_KEY?.trim());
  const limit = mailAvailable ? (submissionId ? 1 : batchSize) : 0;
  const admin = createAdminClient();
  const response = await admin
    .rpc("claim_due_public_contact", {
      p_limit: limit,
      ...(submissionId && { p_submission_id: submissionId }),
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const batch = claimed.safeParse(response.data);
  if (
    response.error ||
    !batch.success ||
    batch.data.rows.length > limit ||
    (submissionId &&
      batch.data.rows.some((row) => row.submission_id !== submissionId))
  ) {
    throw new Error("Contact queue unavailable");
  }

  const totals = {
    sent: 0,
    queued: 0,
    failed: 0,
    stale: 0,
    errors: 0,
    expired: batch.data.expired,
  };
  for (const job of batch.data.rows) {
    try {
      const accepted = await sendPublicContactEmail({
        submissionId: job.submission_id,
        topic: job.topic,
        name: job.name,
        email: job.email,
        message: job.message,
      });
      const saved = await admin
        .rpc("finish_public_contact_delivery", {
          p_submission_id: job.submission_id,
          p_lease_token: job.lease_token,
          p_outcome: accepted ? "sent" : "retry",
        })
        .abortSignal(AbortSignal.timeout(4_000));
      const result = finished.safeParse(saved.data);
      if (saved.error || !result.success) totals.errors++;
      else totals[result.data.status]++;
    } catch {
      // A job left leased can be picked up again when its lease expires.
      totals.errors++;
    }
  }
  return { mailAvailable, ...totals };
}
