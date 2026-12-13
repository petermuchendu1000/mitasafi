import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { sanitizeUUID } from "@/lib/security/sanitize";
import {
  adminUserHref,
  adminUsersHref,
  categoryLabels,
  normalizeAdminUserSearch,
  statusLabels,
} from "@/lib/services/admin-user-directory-model";
import { getAdminUser } from "@/lib/services/admin-users";
import { AdminUserNote } from "./AdminUserNote";
import { AdminUserSignIn } from "./AdminUserSignIn";
import styles from "./user-detail.module.css";

export const metadata: Metadata = { title: "User account | MitaSafi Admin" };

type User = Extract<Awaited<ReturnType<typeof getAdminUser>>, { ok: true }>["user"];

const accountDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});
const accountNumber = new Intl.NumberFormat("en-KE");

const roleNames = new Map([
  ["tenant", "Tenant (legacy role)"],
  ["landlord", "Landlord"],
  ["service_provider", "Service provider"],
  ["admin", "Administrator"],
]);

const providerStatuses = new Map([
  ["active", "Active"],
  ["suspended", "Suspended"],
  ["deactivated", "Deactivated"],
  ["inactive", "Inactive"],
  ["pending", "Pending"],
  ["pending_verification", "Verification under review"],
  ["rejected", "Verification needs attention"],
]);

const activityNames = new Map([
  ["sign_in_blocked", "Sign-in blocked"],
  ["sign_in_restored", "Sign-in restored"],
  ["note", "Internal note added"],
]);

function AccountDate({ value }: { value: string | null }) {
  if (!value) return "Unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return <time dateTime={value}>{accountDate.format(date)}</time>;
}

function UserIdentity({ user }: { user: User }) {
  return (
    <section className={styles.panel} aria-labelledby="user-identity">
      <h2 id="user-identity">Account details</h2>
      <dl className={styles.facts}>
        <div>
          <dt>Account ID</dt>
          <dd className={styles.reference}>{user.id}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd><AccountDate value={user.createdAt} /></dd>
        </div>
        {user.status !== "erased" && (
          <>
            <div>
              <dt>Email</dt>
              <dd>{user.email ?? "Unavailable"}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{user.phone ?? "Unavailable"}</dd>
            </div>
          </>
        )}
      </dl>
      {user.isAnonymous && <p>Uses anonymous sign-in.</p>}
    </section>
  );
}

function UserMemberships({ user }: { user: User }) {
  return (
    <section className={styles.panel} aria-labelledby="user-memberships">
      <h2 id="user-memberships">Roles and relationships</h2>
      <div className={styles.group}>
        <h3>Assigned roles</h3>
        {user.roles.length > 0 ? (
          <ul className={styles.roles} role="list">
            {user.roles.map(({ name, active }) => (
              <li key={name}>
                <span>{roleNames.get(name) ?? "Unknown role"}</span>
                <span>{active ? "Active" : "Inactive"}</span>
              </li>
            ))}
          </ul>
        ) : <p>No assigned roles</p>}
      </div>
      <dl className={styles.facts}>
        <div>
          <dt>Active leases</dt>
          <dd>{accountNumber.format(user.activeLeaseCount)}</dd>
        </div>
        <div>
          <dt>Property staff assignments</dt>
          <dd>{accountNumber.format(user.staffAssignmentCount)}</dd>
        </div>
        <div>
          <dt>Buildings owned</dt>
          <dd>{accountNumber.format(user.ownedBuildingCount)}</dd>
        </div>
      </dl>
    </section>
  );
}

function UserProvider({ provider }: { provider: NonNullable<User["provider"]> }) {
  return (
    <section className={styles.panel} aria-labelledby="user-provider">
      <h2 id="user-provider">Provider profile</h2>
      <dl className={styles.facts}>
        <div>
          <dt>Business name</dt>
          <dd>{provider.name ?? "Unavailable"}</dd>
        </div>
        <div>
          <dt>Marketplace status</dt>
          <dd>{providerStatuses.get(provider.status ?? "") ?? "Unavailable"}</dd>
        </div>
      </dl>
      <Link
        className={styles.link}
        href={`/admin/providers?${new URLSearchParams({ provider: provider.id })}`}
        prefetch={false}
      >
        Manage provider profile
      </Link>
    </section>
  );
}

function UserAccess({ user, reloadHref }: { user: User; reloadHref: string }) {
  const live = user.status === "active" || user.status === "sign_in_blocked";
  const blocked = user.status === "sign_in_blocked";
  const canChange = live && user.authPresent && user.canChangeSignIn;

  return (
    <section className={styles.panel} aria-labelledby="user-access">
      <h2 id="user-access">Sign-in access</h2>
      {blocked && user.banVersion && (
        <dl className={styles.facts}>
          <div>
            <dt>Blocked until</dt>
            <dd><AccountDate value={user.banVersion} /></dd>
          </div>
        </dl>
      )}
      {user.status === "deletion_requested" ? (
        <Link className={styles.link} href={`/admin/privacy/${user.id}`} prefetch={false}>
          Review account deletion request
        </Link>
      ) : user.status === "erased" ? (
        <p>Account erasure is complete.</p>
      ) : !user.authPresent || user.status === "auth_missing" ? (
        <p>There is no sign-in identity for this account.</p>
      ) : blocked && !user.banManaged ? (
        <p>This restriction was set outside the admin dashboard. Check with your operator to restore sign-in.</p>
      ) : !canChange ? (
        <p>Sign-in access for this account is protected.</p>
      ) : (
        <AdminUserSignIn
          userId={user.id}
          action={blocked ? "restore" : "block"}
          expectedVersion={user.banVersion}
          reloadHref={reloadHref}
        />
      )}
    </section>
  );
}

function UserHistory({ user }: { user: User }) {
  const canAddNote = user.authPresent &&
    (user.status === "active" || user.status === "sign_in_blocked");

  return (
    <section className={styles.panel} aria-labelledby="user-history">
      <h2 id="user-history">Account history</h2>
      {user.history.length ? (
        <ol className={styles.history} role="list">
          {user.history.map(({ kind, at, note }, index) => (
            <li key={`${kind}-${at}-${index}`}>
              <div>
                <h3>{activityNames.get(kind) ?? "Account activity"}</h3>
                <p><AccountDate value={at} /></p>
              </div>
              {note && user.status !== "erased" && <p className={styles.note}>{note}</p>}
            </li>
          ))}
        </ol>
      ) : <p>No account activity recorded.</p>}
      {canAddNote && <AdminUserNote userId={user.id} />}
    </section>
  );
}

export default async function AdminUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Parameters<typeof normalizeAdminUserSearch>[0]>;
}) {
  const id = sanitizeUUID((await params).id);
  if (!id) notFound();

  const search = normalizeAdminUserSearch(await searchParams);
  const result = await getAdminUser(id);
  if (!result.ok && result.kind === "not_found") notFound();

  const user = result.ok ? result.user : null;
  const reloadHref = adminUserHref(id, search);
  const title = user?.status === "erased"
    ? "Erased account"
    : (user?.name || user?.email || user?.phone || "User account");

  return (
    <section className={styles.workspace} aria-labelledby="user-title">
      <Link className={styles.link} href={adminUsersHref(search)} prefetch={false}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to users
      </Link>
      <header className={styles.heading}>
        <h1 id="user-title">{title}</h1>
        {user && (
          <div className={styles.badges}>
            <p className={styles.status} data-status={user.status}>
              <span className="sr-only">Account status </span>
              {statusLabels[user.status]}
            </p>
            {user.status !== "erased" && (
              <ul className={styles.categories} aria-label="User categories" role="list">
                {user.categories.map((category) => (
                  <li key={category}>{categoryLabels[category]}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </header>
      {user ? (
        <div className={styles.sections}>
          <div className={styles.column}>
            <UserIdentity user={user} />
            {user.status !== "erased" && <UserMemberships user={user} />}
            {user.status !== "erased" && user.provider && <UserProvider provider={user.provider} />}
          </div>
          <div className={styles.column}>
            <UserAccess key={`access-${user.id}`} user={user} reloadHref={reloadHref} />
            <UserHistory key={`history-${user.id}`} user={user} />
          </div>
        </div>
      ) : (
        <section className={styles.panel} aria-labelledby="user-error">
          <h2 id="user-error">Couldn’t load this account</h2>
          <a className={styles.link} href={reloadHref}>Try again</a>
        </section>
      )}
    </section>
  );
}
