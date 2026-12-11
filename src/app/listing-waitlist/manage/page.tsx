import type { Metadata } from "next";
import Link from "next/link";
import { verifyListingWaitlistAction } from "@/lib/listing-waitlist/action-links";
import { WaitlistLinkForm, UnavailableWaitlistLink } from "./WaitlistLinkForm";

export const metadata: Metadata = {
  title: "Manage availability alert | MitaSafi",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ManageListingWaitlistPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string | string[] }>;
}) {
  const token = (await searchParams).key;
  const link = verifyListingWaitlistAction(token);
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8 sm:px-6 sm:py-14">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center font-semibold text-brand-700 hover:underline"
      >
        MitaSafi
      </Link>
      <div className="rounded-xl border border-gray-200 bg-white p-5 sm:p-7">
        {link && typeof token === "string" ? (
          <WaitlistLinkForm token={token} action={link.action} />
        ) : (
          <UnavailableWaitlistLink />
        )}
      </div>
    </main>
  );
}
