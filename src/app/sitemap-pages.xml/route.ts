import { getPageSitemapPaths } from "@/lib/site/sitemap-documents";
import { sitemapResponse, sitemapUnavailable } from "@/lib/site/sitemap-xml";

export async function GET() {
  try {
    return sitemapResponse(await getPageSitemapPaths(), "urls");
  } catch (error) {
    return sitemapUnavailable("pages", error);
  }
}
