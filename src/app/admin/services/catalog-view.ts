import {
  catalogKinds,
  type CatalogKind,
  type CatalogStatus,
} from "@/types/admin-catalog";

export const catalogPath = "/admin/services";
export const catalogKindsLabels: Record<
  CatalogKind,
  { label: string; plural: string }
> = {
  service: { label: "service", plural: "Services" },
  category: { label: "category", plural: "Categories" },
  subcategory: { label: "subcategory", plural: "Subcategories" },
};

export type CatalogParams = Record<string, string | string[] | undefined>;
type Editor = { edit: string } | { new: true };

export function readCatalogView(params: CatalogParams) {
  const kind = catalogKinds.find((value) => value === params.kind) ?? "service";
  const status =
    params.status === "published" || params.status === "unpublished"
      ? params.status
      : "all";
  const query =
    typeof params.q === "string" ? params.q.trim().slice(0, 100).trimEnd() : "";
  const page =
    typeof params.page === "string" && /^\d+$/.test(params.page)
      ? Number(params.page)
      : 1;

  return {
    kind,
    status,
    query,
    page:
      Number.isSafeInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1,
  } satisfies {
    kind: CatalogKind;
    status: CatalogStatus;
    query: string;
    page: number;
  };
}

export function catalogHref(
  { kind, status, query, page }: ReturnType<typeof readCatalogView>,
  editor?: Editor,
) {
  const params = new URLSearchParams();
  if (kind !== "service" || editor) params.set("kind", kind);
  if (query) params.set("q", query);
  if (status !== "all") params.set("status", status);
  if (page > 1) params.set("page", String(page));
  if (editor) {
    if ("edit" in editor) params.set("edit", editor.edit);
    else params.set("new", "1");
  }
  const search = params.toString();
  return search ? `${catalogPath}?${search}` : catalogPath;
}
