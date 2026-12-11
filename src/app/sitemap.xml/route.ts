import { getSitemapIndexPaths } from "@/lib/site/sitemap-documents";
import { sitemapResponse, sitemapUnavailable } from "@/lib/site/sitemap-xml";

export async function GET() {
  try {
    return sitemapResponse(await getSitemapIndexPaths(), "index");
  } catch (error) {
    return sitemapUnavailable("index", error);
  }
}
