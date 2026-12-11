import "server-only";

import { z } from "zod";
import { MAIL_FROM, SUPPORT_EMAIL } from "@/lib/site/urls";
import { parseSearchAlertAction, searchAlertActionUrl } from "./action-links";

const accepted = z.object({ id: z.string().uuid() });
const resendWindow = 15 * 60_000;

export async function sendSearchAlertConfirmation(id: string, email: string) {
  const key = process.env.RESEND_API_KEY?.trim();
  const now = Date.now();
  const link = searchAlertActionUrl(id, "confirm-email", email, now);
  if (!key || !link) return false;
  const token = parseSearchAlertAction(new URL(link).searchParams.get("key"));
  if (!token) return false;
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `search-alert-confirm/${id}/${Math.floor(now / resendWindow)}`,
      },
      body: JSON.stringify({
        from: MAIL_FROM.alerts,
        to: [email],
        reply_to: SUPPORT_EMAIL,
        subject: "Confirm your MitaSafi rental alert",
        text: `Confirm your email to get new rental matches from MitaSafi.\n\n${link}\n\nYou can ignore this message if you didn’t request an alert.`,
      }),
    });
    return result.ok && accepted.safeParse(await result.json()).success;
  } catch {
    return false;
  }
}
