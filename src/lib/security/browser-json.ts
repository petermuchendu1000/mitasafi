import { SITE_URL } from "@/lib/site/urls";

function normalizedSiteHost(url: URL) {
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  return `${hostname}${url.port ? `:${url.port}` : ""}`;
}

/** Allow only the apex/www pair on the same scheme and port, never a lookalike domain. */
function sameSiteOrigin(origin: string, otherOrigin: string) {
  try {
    const candidate = new URL(origin);
    const other = new URL(otherOrigin);
    if (
      candidate.pathname !== "/" ||
      candidate.search ||
      candidate.hash ||
      candidate.username ||
      candidate.password
    ) {
      return false;
    }
    return (
      candidate.protocol === other.protocol &&
      normalizedSiteHost(candidate) === normalizedSiteHost(other)
    );
  } catch {
    return false;
  }
}

interface TrustedBrowserRequestOptions {
  /** Opt in only for endpoints that support a www/apex canonical redirect. */
  allowSameSiteCanonicalHost?: boolean;
}

export function trustedBrowserRequest(
  request: Request,
  options: TrustedBrowserRequestOptions = {},
) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();

  if (fetchSite === "same-site") {
    if (!options.allowSameSiteCanonicalHost || !origin) return false;
    return (
      sameSiteOrigin(origin, new URL(request.url).origin) ||
      sameSiteOrigin(origin, new URL(SITE_URL).origin)
    );
  }

  if (fetchSite && fetchSite !== "same-origin") return false;
  return (
    !origin ||
    origin === SITE_URL ||
    origin === new URL(request.url).origin
  );
}

export async function boundedJson(
  request: Request,
  maxBody: number,
): Promise<unknown> {
  if (
    Number(request.headers.get("content-length")) > maxBody ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += value.byteLength;
      if (bytes > maxBody) {
        await reader.cancel().catch(() => undefined);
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
