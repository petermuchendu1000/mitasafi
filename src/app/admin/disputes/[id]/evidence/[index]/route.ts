import { getAdminDisputeEvidence } from "@/lib/services/admin-dispute-detail";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; index: string }> },
) {
  const { id, index } = await params;
  try {
    const url = /^\d{1,6}$/.test(index)
      ? await getAdminDisputeEvidence(id, Number(index))
      : null;
    if (url)
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: url },
      });
  } catch (error) {
    console.error(
      "[Admin disputes] Evidence unavailable",
      error instanceof Error ? error.name : "unknown",
    );
  }
  return new Response(
    "This attachment is unavailable. Return to the dispute to continue.",
    {
      status: 404,
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
    },
  );
}
