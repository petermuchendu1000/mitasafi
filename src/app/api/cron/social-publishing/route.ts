import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { getSocialPublicationConfig } from "@/lib/social-publishing/channels";
import {
  countDueSocialPublications,
  dispatchSocialPublications,
} from "@/lib/social-publishing/dispatch";

export const runtime = "nodejs";
export const maxDuration = 60;

function reply(data: object, status: number) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return reply({ success: false, code: "unauthorized" }, 401);
  }

  const mode = new URL(request.url).searchParams.get("mode") ?? "preview";
  if (mode !== "preview" && mode !== "dispatch") {
    return reply({ success: false, code: "invalid_mode" }, 400);
  }

  try {
    const config = getSocialPublicationConfig();
    if (mode === "preview") {
      return reply(
        {
          success: true,
          mode,
          enabled: config !== null,
          due: await countDueSocialPublications(),
        },
        200,
      );
    }
    if (!config)
      return reply(
        { success: false, code: "social_publishing_unavailable" },
        503,
      );

    const report = await dispatchSocialPublications(config);
    const success = report.failed + report.needsReview + report.errors === 0;
    return reply({ success, mode, ...report }, success ? 200 : 503);
  } catch {
    return reply({ success: false, code: "social_queue_unavailable" }, 503);
  }
}
