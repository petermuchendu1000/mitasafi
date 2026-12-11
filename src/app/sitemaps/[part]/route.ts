import { parseInventorySitemapPart } from "@/lib/site/inventory-sitemap";
import {
  getInventorySitemapPaths,
  getInventorySitemapPrefixes,
} from "@/lib/site/sitemap-documents";
import { sitemapResponse, sitemapUnavailable } from "@/lib/site/sitemap-xml";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ part: string }> },
) {
  const parsed = parseInventorySitemapPart((await params).part);
  if (!parsed) return new Response(null, { status: 404 });

  const { kind, prefix } = parsed;
  try {
    const prefixes = await getInventorySitemapPrefixes(kind);
    if (!prefixes.includes(prefix)) return new Response(null, { status: 404 });
    const paths = await getInventorySitemapPaths(kind, prefix);
    return paths.length
      ? sitemapResponse(paths, "urls")
      : new Response(null, { status: 404 });
  } catch (error) {
    return sitemapUnavailable(kind, error);
  }
}
