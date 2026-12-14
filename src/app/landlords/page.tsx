import type { Metadata } from "next";
import { MarketplacePartnerPage } from "@/components/shared/MarketplacePartnerPage";
import { siteUrl } from "@/lib/site/urls";

const title = "List and manage rentals in Kenya";
const description =
  "Publish a vacancy, review applications and manage leases, rent and repairs from your MitaSafi landlord workspace.";

export const metadata: Metadata = {
  title: "List and manage rentals in Kenya | MitaSafi",
  description,
  alternates: { canonical: "/landlords" },
  openGraph: {
    title,
    description,
    type: "website",
    url: siteUrl("/landlords"),
    images: [
      {
        url: "/images/hero/modern-apartment-building.jpg",
        alt: "Apartment building",
      },
    ],
  },
};

export default function LandlordsPage() {
  return (
    <MarketplacePartnerPage
      path={siteUrl("/landlords")}
      audience="For landlords"
      title={title}
      description={description}
      image={{
        src: "/images/hero/modern-apartment-building.jpg",
        alt: "Apartment building with balconies",
      }}
      primary={{
        label: "List a vacancy",
        href: "/signup?role=landlord&intent=list",
      }}
      secondary={{
        label: "Set up property management",
        href: "/signup?role=landlord&intent=manage",
      }}
      workflow={[
        {
          title: "Publish a vacancy",
          description:
            "Add the location, photos, rent, deposit and availability so renters can compare the home before contacting you.",
        },
        {
          title: "Review enquiries and applications",
          description:
            "Follow up on viewing enquiries, read submitted applications and record decisions from your workspace.",
        },
        {
          title: "Manage the lease after move-in",
          description:
            "Link residents to their units, issue rent bills and track receipts, repairs and building notices.",
        },
      ]}
      questions={[
        {
          title: "Can I manage occupied units?",
          answer:
            "Yes. Add buildings and units in the landlord workspace. A vacancy listing is a separate step for homes you want to advertise.",
        },
        {
          title: "Can my property team help?",
          answer:
            "Invite staff from your team workspace and assign access to the properties they manage.",
        },
        {
          title: "What should I prepare to list a home?",
          answer:
            "Have recent photos, the approximate location, the monthly rent, the deposit and a current availability date ready.",
        },
      ]}
      support={{
        label: "Talk to us about your portfolio",
        href: "/contact?type=enterprise",
      }}
    />
  );
}
