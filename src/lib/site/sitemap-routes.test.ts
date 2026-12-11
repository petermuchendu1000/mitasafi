/** @jest-environment node */

import { GET as getIndex } from "@/app/sitemap.xml/route";
import { GET as getPages } from "@/app/sitemap-pages.xml/route";
import { GET as getInventory } from "@/app/sitemaps/[part]/route";
import robots from "@/app/robots";
import { siteUrl } from "./urls";
import { sitemapXml } from "./sitemap-xml";
import {
  getInventorySitemapPaths,
  getInventorySitemapPrefixes,
  getPageSitemapPaths,
  getSitemapIndexPaths,
} from "./sitemap-documents";

jest.mock("./sitemap-documents", () => ({
  getInventorySitemapPaths: jest.fn(),
  getInventorySitemapPrefixes: jest.fn(),
  getPageSitemapPaths: jest.fn(),
  getSitemapIndexPaths: jest.fn(),
}));

function inventory(part: string) {
  return getInventory(new Request(siteUrl(`/sitemap-${part}.xml`)), {
    params: Promise.resolve({ part }),
  });
}

beforeEach(() => jest.resetAllMocks());

it("keeps the existing robots entry stable and returns a root-level XML index", async () => {
  jest
    .mocked(getSitemapIndexPaths)
    .mockResolvedValue([
      "/sitemap-pages.xml",
      "/sitemap-rentals-a.xml",
      "/sitemap-providers.xml",
      "/sitemap-services.xml",
    ]);
  const response = await getIndex();
  const xml = await response.text();
  expect(robots().sitemap).toBe(siteUrl("/sitemap.xml"));
  expect(robots().rules).toMatchObject({
    disallow: ["/api/", "/auth/", "/dashboard/"],
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe(
    "application/xml; charset=utf-8",
  );
  expect(response.headers.get("Cache-Control")).toContain("s-maxage=600");
  expect(xml).toContain("<sitemapindex");
  expect(xml).toContain(`<loc>${siteUrl("/sitemap-rentals-a.xml")}</loc>`);
  expect(xml).not.toContain("<urlset");
});

it("continues serving static and inventory-backed local landing pages as a URL set", async () => {
  jest
    .mocked(getPageSitemapPaths)
    .mockResolvedValue(["/", "/find/juja/bedsitters"]);
  const response = await getPages();
  expect(response.status).toBe(200);
  const xml = await response.text();
  expect(xml).toContain("<urlset");
  expect(xml).toContain(`<loc>${siteUrl("/")}</loc>`);
  expect(xml).toContain(`<loc>${siteUrl("/find/juja/bedsitters")}</loc>`);
});

it("loads only advertised partitions and renders their detail URLs", async () => {
  jest.mocked(getInventorySitemapPrefixes).mockResolvedValue(["a"]);
  jest
    .mocked(getInventorySitemapPaths)
    .mockResolvedValue(["/listings/2br-apartment-juja-a"]);
  expect((await inventory("raw")).status).toBe(404);
  expect(getInventorySitemapPrefixes).not.toHaveBeenCalled();
  expect((await inventory("rentals-b")).status).toBe(404);
  expect(getInventorySitemapPaths).not.toHaveBeenCalled();

  const response = await inventory("rentals-a");
  expect(response.status).toBe(200);
  expect(getInventorySitemapPaths).toHaveBeenCalledWith("rentals", "a");
  expect(await response.text()).toContain(
    `<loc>${siteUrl("/listings/2br-apartment-juja-a")}</loc>`,
  );
});

it("returns a retriable failure instead of a successful empty sitemap when upstream reads fail", async () => {
  const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    jest.mocked(getSitemapIndexPaths).mockRejectedValue(new Error("offline"));
    jest.mocked(getInventorySitemapPrefixes).mockResolvedValue([""]);
    jest
      .mocked(getInventorySitemapPaths)
      .mockRejectedValue(new Error("offline"));
    for (const result of await Promise.all([
      getIndex(),
      inventory("providers"),
    ])) {
      expect(result.status).toBe(503);
      expect(result.headers.get("Cache-Control")).toBe("no-store");
      expect(result.headers.get("Retry-After")).toBe("60");
      expect(await result.text()).not.toContain("<urlset");
    }
  } finally {
    errorLog.mockRestore();
  }
});

it("escapes XML, deduplicates URLs and omits unverified dates", () => {
  const xml = sitemapXml(["/x?a=1&b=<name>", "/x?a=1&b=<name>"], "urls");
  expect(xml).toContain(`<loc>${siteUrl("/x?a=1&amp;b=&lt;name&gt;")}</loc>`);
  expect(xml.match(/<url>/g)).toHaveLength(1);
  expect(xml).not.toContain("lastmod");
});
