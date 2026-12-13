import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { sanitizeUUID } from "@/lib/security/sanitize";
import {
  getAdminProviders,
  type AdminProvider,
} from "@/lib/services/admin-providers";
import { ProviderAccountHistory } from "./ProviderAccountHistory";
import {
  ProviderStatusAction,
  ProviderStatusFeedback,
} from "./ProviderStatusAction";
import styles from "./providers.module.css";

export const metadata: Metadata = { title: "Providers | MitaSafi Admin" };

const path = "/admin/providers";
const maxQueryLength = 100;
const views = [
  { status: "all", label: "All", empty: "No providers yet" },
  { status: "active", label: "Active", empty: "No active providers" },
  { status: "suspended", label: "Suspended", empty: "No suspended providers" },
  { status: "other", label: "Other", empty: "No providers in other statuses" },
] as const;
type FilterStatus = (typeof views)[number]["status"];

const accountLabels = new Map([
  ["active", "Active"],
  ["suspended", "Suspended"],
  ["deactivated", "Deactivated"],
  ["inactive", "Inactive"],
  ["pending", "Pending"],
  ["pending_verification", "Verification under review"],
  ["rejected", "Verification needs attention"],
]);

const number = new Intl.NumberFormat("en-KE");
const ratingNumber = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function providersHref(status: FilterStatus, query = "", page = 1) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (status !== "all") params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

function pageNumber(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

function ProviderRow({ provider }: { provider: AdminProvider }) {
  const headingId = `provider-${provider.id}`;
  const version = `${provider.status ?? ""}-${provider.statusVersion ?? ""}`;
  const status =
    accountLabels.get(provider.status ?? "") ?? "Status unavailable";

  return (
    <article className={styles.provider} aria-labelledby={headingId}>
      <header className={styles.identity}>
        <div className={styles.name}>
          <h2 id={headingId}>{provider.name}</h2>
          <p>{provider.location?.trim() || "Location unavailable"}</p>
        </div>
        <p className={styles.status} data-status={provider.status ?? undefined}>
          <span className="sr-only">Account status: </span>
          {status}
        </p>
      </header>

      <dl className={styles.facts}>
        <div className={styles.availability}>
          <dt>Booking availability</dt>
          <dd>
            {provider.status !== "active"
              ? "New requests paused"
              : provider.available
                ? "Available"
                : "Unavailable"}
          </dd>
        </div>
        <div>
          <dt>Jobs completed</dt>
          <dd>{number.format(provider.completedJobs)}</dd>
        </div>
        <div>
          <dt>Reviews</dt>
          <dd>{number.format(provider.reviewCount)}</dd>
        </div>
        <div>
          <dt>Rating</dt>
          <dd>
            {provider.rating === null
              ? "Unrated"
              : `${ratingNumber.format(provider.rating)} / 5`}
          </dd>
        </div>
        <div className={styles.verification}>
          <dt className="sr-only">Verification</dt>
          <dd>{provider.verified ? "Verified" : "Unverified"}</dd>
        </div>
      </dl>

      {(provider.status === "active" || provider.status === "suspended") && (
        <ProviderStatusAction
          key={`action-${version}`}
          providerId={provider.id}
          providerHeadingId={headingId}
          accountStatus={provider.status}
          statusVersion={provider.statusVersion}
        />
      )}
      <ProviderAccountHistory
        key={`history-${version}`}
        providerId={provider.id}
        providerHeadingId={headingId}
      />
    </article>
  );
}

export default async function AdminProvidersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    page?: string | string[];
    status?: string | string[];
    provider?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const providerId =
    typeof params.provider === "string" ? sanitizeUUID(params.provider) : null;
  const providerHref = providerId
    ? path + "?" + new URLSearchParams({ provider: providerId })
    : null;
  const query =
    !providerId && typeof params.q === "string"
      ? params.q.trim().slice(0, maxQueryLength).trimEnd()
      : "";
  const view =
    (!providerId && views.find(({ status }) => status === params.status)) ||
    views[0];
  const page = providerId ? 1 : pageNumber(params.page);
  const result = await getAdminProviders({
    query,
    page,
    status: view.status,
    ...(providerId ? { providerId } : {}),
  });
  const lastPage = Math.max(result.totalPages, 1);

  if (!result.error && page > lastPage)
    redirect(providersHref(view.status, query, lastPage));

  return (
    <section className={styles.page} aria-labelledby="admin-providers-title">
      <h1 id="admin-providers-title">Providers</h1>
      <ProviderStatusFeedback>
        {providerId ? (
          <Link className={styles.clear} href={path}>
            All providers
          </Link>
        ) : (
          <>
            <form className={styles.search} action={path} method="get">
              <label htmlFor="admin-provider-query">Search providers</label>
              <div className={styles.searchControls}>
                <input
                  type="search"
                  id="admin-provider-query"
                  name="q"
                  key={query}
                  defaultValue={query}
                  maxLength={maxQueryLength}
                  placeholder="Name or location"
                />
                {view.status !== "all" && (
                  <input type="hidden" name="status" value={view.status} />
                )}
                <button className={styles.control} type="submit">
                  Search
                </button>
              </div>
              {query && (
                <Link
                  className={styles.clear}
                  href={providersHref(view.status)}
                >
                  Clear search
                </Link>
              )}
            </form>

            <nav
              className={styles.filters}
              aria-label="Provider account status"
            >
              {views.map(({ status, label }) => (
                <Link
                  key={status}
                  href={providersHref(status, query)}
                  aria-current={status === view.status ? "page" : undefined}
                >
                  {label}
                </Link>
              ))}
            </nav>
          </>
        )}

        {result.error ? (
          <div className={styles.empty}>
            <h2>Couldn’t load providers</h2>
            <a
              className={styles.control}
              href={providerHref ?? providersHref(view.status, query, page)}
            >
              Try again
            </a>
          </div>
        ) : result.items.length === 0 ? (
          <div className={styles.empty}>
            <h2>
              {providerId
                ? "Provider account unavailable"
                : query
                  ? "No matching providers"
                  : view.empty}
            </h2>
          </div>
        ) : (
          <>
            <p className={styles.count}>
              {number.format(result.total)}{" "}
              {result.total === 1 ? "provider" : "providers"}
            </p>
            <ul className={styles.list} aria-label="Providers" role="list">
              {result.items.map((provider) => (
                <li key={provider.id}>
                  <ProviderRow provider={provider} />
                </li>
              ))}
            </ul>
            {result.totalPages > 1 && (
              <nav className={styles.pagination} aria-label="Provider pages">
                {result.page > 1 && (
                  <Link
                    className={styles.control}
                    href={providersHref(view.status, query, result.page - 1)}
                  >
                    Previous
                  </Link>
                )}
                <p>
                  Page {number.format(result.page)} of{" "}
                  {number.format(result.totalPages)}
                </p>
                {result.page < result.totalPages && (
                  <Link
                    className={styles.control}
                    href={providersHref(view.status, query, result.page + 1)}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </ProviderStatusFeedback>
    </section>
  );
}
