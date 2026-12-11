import "server-only";

import { z } from "zod";
import { contactTopicLabels, type ContactTopic } from "@/lib/contact/message";
import { CONTACT_EMAIL, MAIL_FROM, SUPPORT_EMAIL } from "@/lib/site/urls";

const acceptedEmail = z.object({ id: z.string().uuid() });

export async function sendPublicContactEmail(message: {
  submissionId: string;
  topic: ContactTopic;
  name: string;
  email: string;
  message: string;
}) {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return false;

  const topic = contactTopicLabels[message.topic];
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `public-contact/${message.submissionId}`,
      },
      body: JSON.stringify({
        from: MAIL_FROM.notifications,
        to: [message.topic === "support" ? SUPPORT_EMAIL : CONTACT_EMAIL],
        reply_to: message.email,
        subject: `MitaSafi contact · ${topic}`,
        tags: [{ name: "contact_reference", value: message.submissionId }],
        text: `Reference ${message.submissionId}\nFrom ${message.name} <${message.email}>\n\n${message.message}`,
      }),
    });
    return result.ok && acceptedEmail.safeParse(await result.json()).success;
  } catch {
    // The same idempotency key and payload are used when the queue retries.
    return false;
  }
}
