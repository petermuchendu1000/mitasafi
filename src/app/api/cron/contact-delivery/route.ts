import { dispatchPublicContact } from "@/lib/contact/delivery";
import { authorizeCronRequest } from "@/lib/security/cron-auth";

export const runtime = "nodejs";
export const maxDuration = 45;

function reply(data: object, status: number) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return reply({ success: false }, 401);
  try {
    const { mailAvailable, ...delivery } = await dispatchPublicContact();
    const success =
      mailAvailable &&
      delivery.errors + delivery.failed + delivery.expired === 0;
    return reply(
      {
        success,
        ...delivery,
        ...(!mailAvailable && { code: "mail_unavailable" }),
      },
      success ? 200 : 503,
    );
  } catch {
    return reply({ success: false, code: "queue_unavailable" }, 503);
  }
}
