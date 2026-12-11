import type { Metadata } from "next";
import Link from "next/link";
import {
  HelpPage,
  HelpSection,
  helpLinkClass,
} from "@/components/help/HelpPage";
import { buttonVariants } from "@/components/ui/Button";

export const metadata: Metadata = {
  title: "Rental listing tips | MitaSafi",
  description:
    "Get your rental listing ready with accurate prices, photos, viewing details and current availability.",
  alternates: { canonical: "/help/listing-tips" },
};

export default function ListingTipsPage() {
  return (
    <HelpPage
      title="Create a helpful rental listing"
      intro="Give renters enough information to decide whether to arrange a viewing."
      back={{ href: "/help", label: "Help Center" }}
    >
      <HelpSection title="Show the actual property">
        <p>
          Start with the area, property type, size and amenities. Use clear,
          recent photos of the unit and shared spaces renters can use. Check
          that photos and videos keep other people’s personal information out of
          view.
        </p>
      </HelpSection>
      <HelpSection title="Make the costs and viewing process clear">
        <p>
          Enter the actual monthly rent and deposit. Explain recurring charges,
          what the rent includes and how renters can arrange a viewing. MitaSafi
          listings must offer free viewings.
        </p>
        <Link href="/terms" className={helpLinkClass}>
          Read the listing rules
        </Link>
      </HelpSection>
      <HelpSection title="Keep the listing current">
        <p>
          Update the availability and date when plans change. Use your listings
          dashboard to mark a unit rented or pause it while it’s unavailable.
        </p>
        <Link href="/dashboard/landlord/listings" className={helpLinkClass}>
          Manage your listings
        </Link>
      </HelpSection>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-gray-200 pt-6">
        <Link
          href="/dashboard/landlord/listings/new"
          className={buttonVariants({ size: "lg" })}
        >
          Create a listing
        </Link>
        <Link href="/landlords" className={helpLinkClass}>
          MitaSafi for landlords
        </Link>
      </div>
    </HelpPage>
  );
}
