import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { BuildingNotice } from "@/lib/tenant/building-notices";

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});
const linkClass =
  "inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function NoticeTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

export function ResidentNoticeBoard({
  buildingName,
  unitLabel,
  notices,
  homeHref,
  noticeHref,
  beforeId,
  nextNoticeId,
}: {
  buildingName: string | null;
  unitLabel: string | null;
  notices: BuildingNotice[] | null;
  homeHref: string;
  noticeHref: string;
  beforeId?: string;
  nextNoticeId: string | null;
}) {
  const homeLabel = [buildingName, unitLabel && `Unit ${unitLabel}`]
    .filter(Boolean)
    .join(" · ");
  const visibleNotices =
    notices?.filter(
      (notice) =>
        notice.withdrawnAt === null &&
        notice.title?.trim() &&
        notice.body?.trim(),
    ) ?? null;

  return (
    <div className="max-w-3xl space-y-5">
      <Link href={homeHref} className={`${linkClass} gap-2`}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to my home
      </Link>
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-gray-900">Building notices</h1>
        {homeLabel && (
          <p className="text-sm text-gray-600 [overflow-wrap:anywhere]">
            {homeLabel}
          </p>
        )}
      </header>

      {visibleNotices === null ? (
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
          <p role="alert" className="text-sm font-medium text-gray-900">
            We couldn’t load building notices.
          </p>
          <form method="get" action={noticeHref} className="mt-2">
            {beforeId && <input type="hidden" name="before" value={beforeId} />}
            <button
              type="submit"
              className="inline-flex min-h-11 items-center rounded-lg border border-brand-700 px-4 text-sm font-semibold text-brand-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              Try again
            </button>
          </form>
        </div>
      ) : visibleNotices.length ? (
        <ul className="grid gap-3">
          {visibleNotices.map((notice) => (
            <li key={notice.id} className="min-w-0">
              <article className="space-y-2 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
                <h2 className="text-lg font-semibold text-gray-900 [overflow-wrap:anywhere]">
                  {notice.title}
                </h2>
                <p className="text-sm text-gray-600">
                  Building management ·{" "}
                  <NoticeTime value={notice.publishedAt} />
                </p>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]">
                  {notice.body}
                </p>
                {notice.expiresAt && (
                  <p className="text-sm text-gray-600">
                    Visible until <NoticeTime value={notice.expiresAt} />
                  </p>
                )}
              </article>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700 sm:p-5">
          {beforeId ? "No older notices to show." : "No building notices yet."}
        </p>
      )}
      {(beforeId || nextNoticeId) && (
        <nav
          aria-label="Building notice pages"
          className="flex flex-wrap gap-x-6"
        >
          {beforeId && (
            <Link href={noticeHref} className={linkClass}>
              Back to latest
            </Link>
          )}
          {nextNoticeId && (
            <Link
              href={`${noticeHref}?${new URLSearchParams({ before: nextNoticeId })}`}
              className={linkClass}
            >
              Older notices
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
