import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import {
  getAdminCatalog,
  getAdminCatalogEntry,
  getAdminCatalogOptions,
} from "@/lib/services/admin-catalog";
import { catalogKinds } from "@/types/admin-catalog";
import { CatalogEditor, CatalogSaveFeedback } from "./CatalogEditor";
import {
  catalogHref,
  catalogKindsLabels,
  catalogPath,
  readCatalogView,
  type CatalogParams,
} from "./catalog-view";
import styles from "./catalog.module.css";

export const metadata: Metadata = { title: "Service catalog | MitaSafi Admin" };
const count = new Intl.NumberFormat("en-KE");

export default async function AdminCatalogPage({
  searchParams,
}: {
  searchParams: Promise<CatalogParams>;
}) {
  const params = await searchParams;
  const view = readCatalogView(params);
  const { kind, status, query, page } = view;
  const { label, plural } = catalogKindsLabels[kind];
  const listHref = catalogHref(view);
  const editing = params.edit !== undefined;
  const newEntry = !editing && params.new === "1";
  let content;

  if (editing || newEntry) {
    const entryId = z.string().uuid().safeParse(params.edit);
    const [entryResult, choices] = await Promise.all([
      entryId.success
        ? getAdminCatalogEntry(kind, entryId.data)
        : Promise.resolve({ entry: null, error: undefined }),
      kind === "category" || (editing && !entryId.success)
        ? Promise.resolve({ options: null, error: undefined })
        : getAdminCatalogOptions(),
    ]);
    const title = `${editing ? "Edit" : "Add"} ${label}`;
    const missing =
      editing &&
      !entryResult.error &&
      (!entryResult.entry || entryResult.entry.kind !== kind);
    const loadFailed =
      !missing &&
      (entryResult.error ||
        choices.error ||
        (kind !== "category" && !choices.options));
    const editHref = catalogHref(
      view,
      entryId.success ? { edit: entryId.data } : { new: true },
    );

    content = (
      <>
        <Link className={styles.back} href={listHref}>
          <ArrowLeft size={17} aria-hidden="true" /> Back to catalog
        </Link>
        <h1 id="catalog-title">{title}</h1>
        {loadFailed ? (
          <div className={styles.empty}>
            <h2>Couldn’t load the {label} editor</h2>
            <a className={styles.control} href={editHref}>
              Try again
            </a>
          </div>
        ) : missing ? (
          <div className={styles.empty}>
            <h2>Couldn’t find this {label}</h2>
          </div>
        ) : (
          <CatalogEditor
            key={`${entryResult.entry?.id ?? kind}-${entryResult.entry?.updatedAt ?? ""}`}
            kind={kind}
            entry={entryResult.entry}
            options={choices.options}
            listHref={listHref}
            editHref={editHref}
          />
        )}
      </>
    );
  } else {
    const result = await getAdminCatalog({ kind, status, query, page });
    const lastPage = Math.max(result.totalPages, 1);
    if (!result.error && page > lastPage)
      redirect(catalogHref({ ...view, page: lastPage }));

    content = (
      <>
        <div className={styles.heading}>
          <h1 id="catalog-title">Service catalog</h1>
          <Link
            className={`${styles.control} ${styles.primary}`}
            href={catalogHref(view, { new: true })}
          >
            Add {label}
          </Link>
        </div>

        <nav className={styles.tabs} aria-label="Catalog type">
          {catalogKinds.map((item) => (
            <Link
              key={item}
              href={catalogHref({ ...view, kind: item, page: 1 })}
              aria-current={item === kind ? "page" : undefined}
            >
              {catalogKindsLabels[item].plural}
            </Link>
          ))}
        </nav>

        <form className={styles.search} action={catalogPath} method="get">
          {kind !== "service" && (
            <input type="hidden" name="kind" value={kind} />
          )}
          <label className={styles.field}>
            Search catalog
            <input
              type="search"
              name="q"
              key={query}
              defaultValue={query}
              maxLength={100}
              placeholder="Name or slug"
            />
          </label>
          <label className={styles.field}>
            Publication status
            <select name="status" key={status} defaultValue={status}>
              <option value="all">All statuses</option>
              <option value="published">Published</option>
              <option value="unpublished">Unpublished</option>
            </select>
          </label>
          <button className={styles.control} type="submit">
            Search
          </button>
          {(query || status !== "all") && (
            <Link
              className={styles.textLink}
              href={catalogHref({ ...view, query: "", status: "all", page: 1 })}
            >
              Clear filters
            </Link>
          )}
        </form>

        {result.error ? (
          <div className={styles.empty}>
            <h2>Couldn’t load the catalog</h2>
            <a className={styles.control} href={listHref}>
              Try again
            </a>
          </div>
        ) : result.items.length === 0 ? (
          <div className={styles.empty}>
            <h2>
              {query || status !== "all"
                ? `No matching ${plural.toLowerCase()}`
                : `No ${plural.toLowerCase()} yet`}
            </h2>
          </div>
        ) : (
          <>
            <p className={styles.muted}>
              {count.format(result.total)}{" "}
              {result.total === 1 ? label : plural.toLowerCase()}
            </p>
            <ul className={styles.list} aria-label={plural} role="list">
              {result.items.map((item) => {
                const headingId = `catalog-entry-${item.id}`;
                return (
                  <li key={item.id}>
                    <article className={styles.row} aria-labelledby={headingId}>
                      <div className={styles.entryHeading}>
                        <div>
                          <h2 id={headingId}>{item.name}</h2>
                          <p className={styles.muted}>
                            {item.parentName ? `${item.parentName} · ` : ""}
                            {item.slug}
                          </p>
                        </div>
                        <p
                          className={styles.status}
                          data-published={item.is_active}
                        >
                          {item.is_active ? "Published" : "Unpublished"}
                        </p>
                      </div>
                      <Link
                        className={styles.control}
                        href={catalogHref(view, { edit: item.id })}
                        aria-describedby={headingId}
                        prefetch={false}
                      >
                        Edit {label}
                      </Link>
                    </article>
                  </li>
                );
              })}
            </ul>
            {result.totalPages > 1 && (
              <nav className={styles.pagination} aria-label="Catalog pages">
                {result.page > 1 && (
                  <Link
                    className={styles.control}
                    href={catalogHref({ ...view, page: result.page - 1 })}
                  >
                    Previous
                  </Link>
                )}
                <p>
                  Page {count.format(result.page)} of{" "}
                  {count.format(result.totalPages)}
                </p>
                {result.page < result.totalPages && (
                  <Link
                    className={styles.control}
                    href={catalogHref({ ...view, page: result.page + 1 })}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </>
    );
  }

  return (
    <section className={styles.page} aria-labelledby="catalog-title">
      <CatalogSaveFeedback>{content}</CatalogSaveFeedback>
    </section>
  );
}
