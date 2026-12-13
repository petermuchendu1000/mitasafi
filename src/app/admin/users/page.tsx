import type { Metadata } from "next";
import Link from "next/link";
import { getAdminUsers } from "@/lib/services/admin-users";
import {
  adminUserCategoryFilters,
  adminUserHref,
  adminUsersHref,
  adminUsersPath,
  adminUserStatusFilters,
  categoryLabels,
  maxAdminUserPage,
  maxAdminUserQueryLength,
  normalizeAdminUserSearch,
  statusLabels,
  type AdminUserSearch,
  type AdminUserSummary,
} from "@/lib/services/admin-user-directory-model";
import styles from "./user-directory.module.css";

export const metadata: Metadata = { title: "Users | MitaSafi Admin" };

function UserRow({
  user,
  search,
}: {
  user: AdminUserSummary;
  search: AdminUserSearch;
}) {
  const name =
    user.name ||
    user.email ||
    user.phone ||
    (user.status === "erased" ? "Erased account" : "Unnamed account");
  const contact = [...new Set([user.email, user.phone])].filter(
    (value): value is string => Boolean(value) && value !== name,
  );
  const identifier = !user.email && !user.phone ? user.id : undefined;
  const contactId =
    contact.length || identifier ? `admin-user-contact-${user.id}` : undefined;

  return (
    <li className={styles.user}>
      <div className={styles.identity}>
        <Link
          href={adminUserHref(user.id, search)}
          prefetch={false}
          aria-describedby={contactId}
        >
          {name}
        </Link>
        {contactId && (
          <div id={contactId}>
            {contact.map((value) => (
              <p key={value}>{value}</p>
            ))}
            {identifier && <p>{identifier}</p>}
          </div>
        )}
      </div>
      <dl className={styles.facts}>
        <div>
          <dt>Categories</dt>
          <dd>
            <ul className={styles.categories} role="list">
              {user.categories.map((category) => (
                <li key={category}>{categoryLabels[category]}</li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Account status</dt>
          <dd>
            <span className={styles.status} data-status={user.status}>
              {statusLabels[user.status]}
            </span>
          </dd>
        </div>
      </dl>
    </li>
  );
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Parameters<typeof normalizeAdminUserSearch>[0]>;
}) {
  const search = normalizeAdminUserSearch(await searchParams);
  const { query, category, status, page } = search;
  const filtered = Boolean(query || category !== "all" || status !== "all");
  const firstPage = adminUsersHref({ ...search, page: 1 });
  const result = await getAdminUsers(search);
  const hasNext = result.ok && result.hasMore && page < maxAdminUserPage;

  return (
    <div className={styles.page}>
      <h1>Users</h1>
      <form
        action={adminUsersPath}
        aria-label="Find users"
        className={styles.filters}
        method="get"
        role="search"
        key={firstPage}
      >
        <div className={styles.field}>
          <label htmlFor="admin-user-query">Search users</label>
          <input
            id="admin-user-query"
            name="q"
            type="search"
            maxLength={maxAdminUserQueryLength}
            defaultValue={query}
            placeholder="Name, email, phone, or ID"
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="admin-user-category">Category</label>
          <select
            id="admin-user-category"
            name="category"
            defaultValue={category}
          >
            {adminUserCategoryFilters.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All categories" : categoryLabels[option]}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="admin-user-status">Account status</label>
          <select id="admin-user-status" name="status" defaultValue={status}>
            {adminUserStatusFilters.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All statuses" : statusLabels[option]}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.filterActions}>
          <button type="submit" className={styles.submit}>
            Search
          </button>
          {filtered && (
            <Link
              href={adminUsersPath}
              prefetch={false}
              className={styles.textLink}
            >
              Clear filters
            </Link>
          )}
        </div>
      </form>

      {!result.ok ? (
        <section
          className={styles.message}
          aria-labelledby="admin-users-message"
        >
          <h2 id="admin-users-message">Couldn’t load users</h2>
          <p>Try loading this directory again.</p>
          <a className={styles.textLink} href={adminUsersHref(search)}>
            Retry
          </a>
        </section>
      ) : result.users.length === 0 ? (
        <section
          className={styles.message}
          aria-labelledby="admin-users-message"
        >
          <h2 id="admin-users-message">
            {page > 1
              ? "No users on this page"
              : filtered
                ? "No users match your search"
                : "No users yet"}
          </h2>
          {page > 1 ? (
            <Link href={firstPage} prefetch={false} className={styles.textLink}>
              Return to first page
            </Link>
          ) : filtered ? (
            <p>Try a different search or change the filters.</p>
          ) : null}
        </section>
      ) : (
        <section
          className={styles.results}
          aria-labelledby="admin-user-results"
        >
          <h2 id="admin-user-results" className="sr-only">
            User accounts
          </h2>
          <p className={styles.description}>
            {result.users.length}{" "}
            {result.users.length === 1 ? "account" : "accounts"} on this page
          </p>
          <ul className={styles.list} role="list">
            {result.users.map((user) => (
              <UserRow key={user.id} user={user} search={search} />
            ))}
          </ul>
          {(page > 1 || hasNext) && (
            <nav
              className={styles.pagination}
              aria-label="User directory pages"
            >
              {page > 1 && (
                <Link
                  href={adminUsersHref({ ...search, page: page - 1 })}
                  prefetch={false}
                  className={styles.textLink}
                  rel="prev"
                >
                  Previous
                </Link>
              )}
              <span>Page {page}</span>
              {hasNext && (
                <Link
                  href={adminUsersHref({ ...search, page: page + 1 })}
                  prefetch={false}
                  className={styles.textLink}
                  rel="next"
                >
                  Next
                </Link>
              )}
            </nav>
          )}
        </section>
      )}
    </div>
  );
}
