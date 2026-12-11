import type { Metadata } from "next";
import Link from "next/link";
import { parseSearchAlertAction } from "@/lib/search-alerts/action-links";
import { AlertLinkForm, InvalidAlertLink } from "./AlertLinkForm";

export const metadata: Metadata = {
  title: "Manage rental alert | MitaSafi",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ManageAlertPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string | string[] }>;
}) {
  const token = (await searchParams).key;
  const parsed = parseSearchAlertAction(token);
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8 sm:px-6 sm:py-14">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center font-semibold text-brand-700 hover:underline"
      >
        MitaSafi
      </Link>
      <div className="rounded-xl border border-gray-200 bg-white p-5 sm:p-7">
        {parsed && typeof token === "string" ? (
          <AlertLinkForm token={token} action={parsed.action} />
        ) : (
          <InvalidAlertLink />
        )}
      </div>
    </main>
  );
}
