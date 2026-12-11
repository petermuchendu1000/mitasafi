import { dispatchListingWaitlist } from "@/lib/listing-waitlist/delivery";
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
    const { emailAvailable, ...delivery } = await dispatchListingWaitlist();
    const success =
      emailAvailable &&
      delivery.review + delivery.failed + delivery.errors === 0;
    return reply(
      {
        success,
        ...delivery,
        ...(!emailAvailable && { code: "email_unavailable" }),
      },
      success ? 200 : 503,
    );
  } catch {
    return reply({ success: false, code: "queue_unavailable" }, 503);
  }
}
