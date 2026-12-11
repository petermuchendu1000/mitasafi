import { after } from "next/server";
import { z } from "zod";
import { dispatchPublicContact } from "@/lib/contact/delivery";
import {
  contactEmailLimit,
  contactMessageLimit,
  contactMessageMin,
  contactNameLimit,
  contactSupportIssues,
  contactSupportPrefix,
  contactTopics,
} from "@/lib/contact/message";
import { createRateLimiter, getClientIp } from "@/lib/security/rate-limit";
import { trustedBrowserRequest } from "@/lib/security/browser-json";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 24;

const maxBytes = 32 * 1024;
const clientLimit = createRateLimiter({
  windowMs: 600_000,
  max: 20,
  name: "contact-client",
});
const machineLimit = createRateLimiter({
  windowMs: 60_000,
  max: 180,
  name: "contact-machine",
});
const payload = z
  .object({
    requestId: z
      .string()
      .uuid()
      .transform((id) => id.toLowerCase()),
    name: z
      .string()
      .trim()
      .min(1)
      .max(contactNameLimit)
      .refine((name) => !/[\u0000-\u001f\u007f]/.test(name)),
    email: z
      .string()
      .trim()
      .max(contactEmailLimit)
      .email()
      .transform((email) => email.toLowerCase()),
    topic: z.enum(contactTopics),
    issue: z.enum(contactSupportIssues).optional(),
    message: z
      .string()
      .trim()
      .min(contactMessageMin)
      .max(contactMessageLimit)
      .refine((message) => !message.includes("\0")),
    website: z.string().trim().max(0).optional(),
  })
  .strict()
  .refine(
    ({ issue, topic, message }) =>
      !issue ||
      (topic === "support" &&
        contactSupportPrefix(issue).length + message.length <=
          contactMessageLimit),
  );
const submission = z.object({
  status: z.enum(["received", "conflict", "rate_limited", "invalid"]),
});

function reply(
  data: object,
  status: number,
  extraHeaders?: Record<string, string>,
) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
}

async function readBody(
  request: Request,
): Promise<{ data: unknown; tooLarge?: false } | { tooLarge: true }> {
  if (Number(request.headers.get("content-length")) > maxBytes)
    return { tooLarge: true };
  const reader = request.body?.getReader();
  if (!reader) return { data: null };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done)
        return { data: JSON.parse(text + decoder.decode()) as unknown };
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true };
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return { data: null };
  } finally {
    reader.releaseLock();
  }
}

const invalid = {
  error: "Check your name, email, topic and message, then try again.",
};
const unavailable = {
  error: "We couldn’t confirm your message. Try again or email us directly.",
};
const limited = {
  error: "Too many messages. Try again later or email us directly.",
};

export async function POST(request: Request) {
  if (!trustedBrowserRequest(request)) {
    return reply({ error: "Open the contact page and try again." }, 403);
  }
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return reply(invalid, 400);
  }
  const ipLimit = clientLimit.check(getClientIp(request.headers));
  if (!ipLimit.allowed)
    return reply(limited, 429, {
      "Retry-After": String(Math.ceil(ipLimit.resetMs / 1000)),
    });
  const totalLimit = machineLimit.check("all");
  if (!totalLimit.allowed)
    return reply(limited, 429, {
      "Retry-After": String(Math.ceil(totalLimit.resetMs / 1000)),
    });

  const body = await readBody(request);
  if (body.tooLarge) return reply({ error: "Your message is too long." }, 413);
  const parsed = payload.safeParse(body.data);
  if (!parsed.success) return reply(invalid, 422);
  if (!process.env.RESEND_API_KEY?.trim()) return reply(unavailable, 503);

  const { requestId, name, email, topic, issue, message } = parsed.data;
  try {
    const stored = await createAdminClient()
      .rpc("submit_public_contact", {
        p_submission_id: requestId,
        p_topic: topic,
        p_name: name,
        p_email: email,
        p_message: issue ? contactSupportPrefix(issue) + message : message,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const result = submission.safeParse(stored.data);
    if (stored.error || !result.success) return reply(unavailable, 503);
    switch (result.data.status) {
      case "conflict":
        return reply(
          {
            error:
              "This reference already belongs to another message. Try sending again.",
          },
          409,
        );
      case "rate_limited":
        return reply(limited, 429, { "Retry-After": "3600" });
      case "invalid":
        return reply(invalid, 422);
      case "received":
        after(async () => {
          try {
            const delivery = await dispatchPublicContact(requestId);
            if (delivery.errors > 0)
              console.warn("[Contact] Delivery remains queued");
          } catch {
            // Scheduled delivery also picks up submissions after a process failure.
            console.warn("[Contact] Immediate dispatch unavailable");
          }
        });
        return reply({ reference: requestId }, 202);
    }
  } catch {
    return reply(unavailable, 503);
  }
}
