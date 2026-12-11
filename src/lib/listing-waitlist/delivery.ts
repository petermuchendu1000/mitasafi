import "server-only";

import { z } from "zod";
import { MAIL_FROM, siteUrl, SUPPORT_EMAIL } from "@/lib/site/urls";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  listingWaitlistActionUrl,
  listingWaitlistLinksConfigured,
} from "./action-links";

const batchSize = 6;
const concurrency = 3;
const uuid = z.string().uuid();
const claim = z.object({
  jobs: z.array(z.object({ id: uuid, lease_token: uuid })).max(batchSize),
  review: z.number().int().nonnegative(),
});
const readyEmail = z.object({
  status: z.literal("ready"),
  kind: z.enum(["confirmation", "available_email"]),
  entry_id: uuid,
  cycle_id: uuid,
  listing_id: uuid,
  listing_title: z.string(),
  email: z.string().email().max(254),
  created_at: z.string().datetime({ offset: true }),
});
const begin = z.union([
  readyEmail,
  z.object({ status: z.enum(["stale", "cancelled", "sent", "review"]) }),
]);
const finish = z.object({
  status: z.enum(["sent", "queued", "review", "failed", "stale", "cancelled"]),
});
const receipt = z.object({ id: uuid });
const conflict = z.object({ name: z.string() });

type EmailJob = z.infer<typeof readyEmail>;
type EmailResult =
  | { outcome: "accepted"; providerId: string }
  | { outcome: "retry" | "failed" | "uncertain" };

function apiKey() {
  const value = process.env.RESEND_API_KEY?.trim();
  return value && /^re_[A-Za-z0-9_-]{8,}$/.test(value) ? value : null;
}

export function listingWaitlistEmailConfigured() {
  return Boolean(apiKey());
}

async function sendEmail(
  id: string,
  key: string,
  job: EmailJob,
): Promise<EmailResult> {
  const confirmation = job.kind === "confirmation";
  const stopUrl = listingWaitlistActionUrl(job.entry_id, job.cycle_id, "stop");
  const actionUrl = confirmation
    ? listingWaitlistActionUrl(
        job.entry_id,
        job.cycle_id,
        "confirm",
        job.created_at,
      )
    : stopUrl;
  if (!actionUrl || !stopUrl) return { outcome: "retry" };
  const title =
    job.listing_title.replace(/\s+/g, " ").trim().slice(0, 150) ||
    "Rental listing";
  const listingUrl = siteUrl(`/listings/${job.listing_id}`);
  const subject = confirmation
    ? "Confirm your MitaSafi rental alert"
    : "A MitaSafi rental you’re watching is available again";
  const text = confirmation
    ? `Confirm your email to get one alert if the rental you selected becomes available again.\n\n${actionUrl}\n\nYou can ignore this message if you didn’t request an alert.\n\nStop this alert: ${stopUrl}`
    : `${title} is listed as available again.\n\nView the rental: ${listingUrl}\n\nThis is the one-time alert you requested.\nManage your alert: ${actionUrl}`;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        // An attempt might have timed out after acceptance. Retries use the
        // same key and the same immutable snapshot until the queue expires.
        "Idempotency-Key": `listing-waitlist/${job.kind}/${id}`,
      },
      body: JSON.stringify({
        from: MAIL_FROM.alerts,
        to: [job.email],
        reply_to: SUPPORT_EMAIL,
        subject,
        text,
        ...(!confirmation && {
          headers: { "List-Unsubscribe": `<${actionUrl}>` },
        }),
        tags: [{ name: "waitlist_job", value: id }],
      }),
    });
    if (response.ok || response.status === 409) {
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const accepted = receipt.safeParse(body);
        return accepted.success
          ? { outcome: "accepted", providerId: accepted.data.id }
          : { outcome: "retry" };
      }
      return conflict.safeParse(body).data?.name ===
        "concurrent_idempotent_requests"
        ? { outcome: "retry" }
        : { outcome: "uncertain" };
    }
    if (
      [401, 403, 408, 425, 429].includes(response.status) ||
      response.status >= 500
    )
      return { outcome: "retry" };
    return { outcome: "failed" };
  } catch {
    return { outcome: "retry" };
  }
}

export async function dispatchListingWaitlist() {
  const key = apiKey();
  const emailAvailable = Boolean(key) && listingWaitlistLinksConfigured();
  const db = createAdminClient();
  const picked = await db
    .rpc("claim_listing_waitlist_delivery", {
      p_limit: batchSize,
      p_email_enabled: emailAvailable,
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const batch = claim.safeParse(picked.data);
  if (picked.error || !batch.success)
    throw new Error("Waitlist queue unavailable");

  const totals = {
    emailAvailable,
    emailAccepted: 0,
    inApp: 0,
    queued: 0,
    cancelled: 0,
    stale: 0,
    failed: 0,
    review: batch.data.review,
    errors: 0,
    hasMoreJobs: batch.data.jobs.length === batchSize,
  };

  for (let start = 0; start < batch.data.jobs.length; start += concurrency) {
    await Promise.all(
      batch.data.jobs.slice(start, start + concurrency).map(async (job) => {
        try {
          const ownership = { p_id: job.id, p_lease_token: job.lease_token };
          const started = await db
            .rpc("begin_listing_waitlist_delivery", ownership)
            .abortSignal(AbortSignal.timeout(4_000));
          const checked = begin.safeParse(started.data);
          if (started.error || !checked.success)
            throw new Error("Waitlist send authorization unavailable");
          if (checked.data.status !== "ready") {
            if (checked.data.status === "sent") totals.inApp++;
            else totals[checked.data.status]++;
            return;
          }
          if (!key || !emailAvailable)
            throw new Error("Waitlist email unavailable");

          const result = await sendEmail(job.id, key, checked.data);
          const saved = await db
            .rpc("finish_listing_waitlist_delivery", {
              ...ownership,
              p_outcome: result.outcome,
              ...(result.outcome === "accepted" && {
                p_provider_id: result.providerId,
              }),
            })
            .abortSignal(AbortSignal.timeout(4_000));
          const stored = finish.safeParse(saved.data);
          if (saved.error || !stored.success)
            throw new Error("Waitlist result unavailable");
          if (stored.data.status === "sent") totals.emailAccepted++;
          else totals[stored.data.status]++;
        } catch {
          totals.errors++;
        }
      }),
    );
  }
  return totals;
}
