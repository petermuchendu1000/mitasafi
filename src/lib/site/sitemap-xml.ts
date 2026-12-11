import { SITEMAP_MAX_URLS } from "./inventory-sitemap";
import { siteUrl } from "./urls";

const MAX_XML_BYTES = 50_000_000;
const XML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
} as const;

function escapeXml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) => XML_ESCAPES[char as keyof typeof XML_ESCAPES],
  );
}

export function sitemapXml(paths: string[], kind: "index" | "urls") {
  const unique = [...new Set(paths)];
  if (unique.length > SITEMAP_MAX_URLS)
    throw new Error("Sitemap exceeds the entry limit");
  const root = kind === "index" ? "sitemapindex" : "urlset";
  const entry = kind === "index" ? "sitemap" : "url";
  const rows = unique.map(
    (path) => `  <${entry}><loc>${escapeXml(siteUrl(path))}</loc></${entry}>`,
  );
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...rows,
    `</${root}>`,
    "",
  ].join("\n");
  if (Buffer.byteLength(xml) > MAX_XML_BYTES)
    throw new Error("Sitemap exceeds the XML size limit");
  return xml;
}

export function sitemapResponse(paths: string[], kind: "index" | "urls") {
  return new Response(sitemapXml(paths, kind), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=600",
    },
  });
}

export function sitemapUnavailable(document: string, error: unknown) {
  console.error("[Sitemap] Could not generate", document, error);
  return new Response("Sitemap temporarily unavailable", {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "60" },
  });
}
