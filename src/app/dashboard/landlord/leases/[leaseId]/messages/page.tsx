import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { LeaseConversation } from "@/components/tenant/LeaseConversation";
import {
  leaseConversationHref,
  ownerLeaseConversationPath,
  parseLeaseConversationCursor,
} from "@/components/tenant/lease-conversation-view";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { readLeaseConversation } from "@/lib/tenant/lease-messages";

export const metadata: Metadata = {
  title: "Lease messages | MitaSafi",
  robots: { index: false, follow: false },
};

const linkClass =
  "inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export default async function OwnerLeaseMessagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ leaseId: string }>;
  searchParams?: Promise<{ before?: string | string[] }>;
}) {
  const [route, query] = await Promise.all([params, searchParams]);
  const leaseId = sanitizeUUID(route.leaseId);
  if (!leaseId) notFound();

  const before = parseLeaseConversationCursor(query?.before);
  const conversationPath = ownerLeaseConversationPath(leaseId);
  const pagePath = leaseConversationHref(conversationPath, before);
  const { user, error: authError } = await getCachedUser();
  if (authError || !user || user.is_anonymous)
    redirect(`/login?redirectTo=${encodeURIComponent(pagePath)}`);

  const { roles, error: rolesError } = await getCachedRoles();
  if (rolesError || !hasRole(roles, "landlord")) redirect("/dashboard");

  const result = await readLeaseConversation(user.id, leaseId, { before });
  if (
    result.outcome === "not_available" ||
    (result.outcome === "ok" && result.participant !== "owner")
  )
    notFound();

  const leaseLabel =
    result.outcome === "ok"
      ? [result.buildingName, result.unitLabel && `Unit ${result.unitLabel}`]
          .filter(Boolean)
          .join(" · ")
      : "";

  return (
    <section
      aria-labelledby="owner-lease-messages-heading"
      className="mx-auto min-w-0 max-w-4xl space-y-5"
    >
      <header>
        <Link href="/dashboard/landlord/leases" className={linkClass}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to leases
        </Link>
        <h1
          id="owner-lease-messages-heading"
          className="mt-2 text-2xl font-bold text-gray-950"
        >
          Lease messages
        </h1>
        {leaseLabel && (
          <p className="mt-1 font-medium text-gray-800 [overflow-wrap:anywhere]">
            {leaseLabel}
          </p>
        )}
      </header>
      {result.outcome === "ok" ? (
        <LeaseConversation
          leaseId={leaseId}
          participant="owner"
          canSend={result.canSend}
          hasMessages={result.hasMessages}
          messages={result.messages}
          nextMessageId={result.nextMessageId}
          conversationPath={conversationPath}
          showBackToLatest={before !== null}
          readOnlyNote={
            <>
              <p>
                Turn on Resident messages under Property preferences to send
                messages.
              </p>
              <Link href="/dashboard/landlord/settings" className={linkClass}>
                Open Settings
              </Link>
            </>
          }
        />
      ) : (
        <div
          role="alert"
          className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800"
        >
          <p>We couldn’t load this conversation.</p>
          <a href={pagePath} className={linkClass}>
            Try again
          </a>
        </div>
      )}
    </section>
  );
}
