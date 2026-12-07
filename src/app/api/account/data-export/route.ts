import { createRateLimiter } from "@/lib/security/rate-limit";
import { SITE_URL } from "@/lib/site/urls";
import { localExportDate } from "@/lib/account-data/options";
import { isAccountDataExportEnabled } from "@/lib/feature-flags/account-data-export";
import {
  buildAccountDataFile,
  exportSelection,
  getAccountDataOwner,
} from "@/lib/account-data/service";

const limiter = createRateLimiter({
  name: "account-data-export",
  max: 6,
  windowMs: 60_000,
});
const maxRequestBytes = 2048;
const privacyHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

function problem(code: string, status: number, extraHeaders?: HeadersInit) {
  const headers = new Headers(extraHeaders);
  for (const [key, value] of Object.entries(privacyHeaders))
    headers.set(key, value);
  return Response.json({ code }, { status, headers });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || (fetchSite && fetchSite !== "same-origin")) return false;

  try {
    const browser = new URL(origin);
    const server = new URL(request.url);
    if (
      browser.origin !== origin ||
      !["https:", "http:"].includes(browser.protocol)
    )
      return false;
    if (origin === server.origin || origin === SITE_URL) return true;

    // Next may use an internal hostname for Request.url. Browsers set Host and
    // Sec-Fetch-Site themselves. Require the matching host and either matching
    // protocols or the browser's same-origin signal behind TLS termination.
    return (
      browser.host === request.headers.get("host")?.toLowerCase() &&
      (browser.protocol === server.protocol || fetchSite === "same-origin")
    );
  } catch {
    return false;
  }
}

async function readSelection(body: ReadableStream<Uint8Array> | null) {
  if (!body) return null;
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > maxRequestBytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return problem("forbidden", 403);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return problem("invalid", 415);
  }
  if (!(await isAccountDataExportEnabled())) return problem("not_found", 404);

  const userId = await getAccountDataOwner();
  if (!userId) return problem("signed_out", 401);

  const selection = exportSelection.safeParse(
    await readSelection(request.body),
  );
  if (!selection.success) return problem("invalid", 400);
  const today = localExportDate(new Date());
  if (
    (selection.data.from && selection.data.from > today) ||
    (selection.data.to && selection.data.to > today)
  ) {
    return problem("invalid", 400);
  }

  const limit = limiter.check(userId);
  if (!limit.allowed)
    return problem("busy", 429, {
      "Retry-After": String(Math.ceil(limit.resetMs / 1000)),
    });

  const result = await buildAccountDataFile(userId, selection.data);
  if (result.kind === "too_large") return problem("too_large", 413);
  if (result.kind === "invalid") return problem("invalid", 400);
  if (result.kind === "unavailable") return problem("unavailable", 403);
  if (result.kind !== "ready") return problem("error", 503);

  return Response.json(result.archive, {
    headers: {
      ...privacyHeaders,
      "Content-Disposition": `attachment; filename="mitasafi-account-data-${today}.json"`,
    },
  });
}
