import type { Metadata } from "next";
import { MarketplacePartnerPage } from "@/components/shared/MarketplacePartnerPage";
import { siteUrl } from "@/lib/site/urls";

const title = "Offer home services in Kenya";
const description =
  "Set up a provider profile, choose where you work and manage quotes and bookings for the services you offer.";

export const metadata: Metadata = {
  title: "Offer home services in Kenya | MitaSafi",
  description,
  alternates: { canonical: "/service-providers" },
  openGraph: {
    title,
    description,
    type: "website",
    url: siteUrl("/service-providers"),
    images: [
      {
        url: "/images/features/maintenance-tools.jpg",
        alt: "Tools and plans at a workbench",
      },
    ],
  },
};

export default function ServiceProvidersPage() {
  return (
    <MarketplacePartnerPage
      path={siteUrl("/service-providers")}
      audience="For service providers"
      title={title}
      description={description}
      image={{
        src: "/images/features/maintenance-tools.jpg",
        alt: "A workbench with tools and plans",
      }}
      primary={{ label: "Join as a provider", href: "/signup?role=provider" }}
      secondary={{ label: "See how it works", href: "#how-it-works" }}
      workflow={[
        {
          title: "Create a provider profile",
          description:
            "Add your trade, business details and the places you can serve. Follow the verification prompts in your dashboard.",
        },
        {
          title: "Set up the services you offer",
          description:
            "Describe what each service includes and manage when you are available for work.",
        },
        {
          title: "Work through quotes and bookings",
          description:
            "Review incoming requests, send a quote where available and keep track of jobs and payout status from your dashboard.",
        },
      ]}
      questions={[
        {
          title: "Which trades can use MitaSafi?",
          answer:
            "Browse the marketplace to see categories such as cleaning, moving, plumbing, electrical work and laundry.",
        },
        {
          title: "Where do I check a payout?",
          answer:
            "Open Earnings in your provider dashboard to review your balance and payout history.",
        },
        {
          title: "Can a business register?",
          answer:
            "Yes. Choose the business option during provider setup and follow the instructions for your profile.",
        },
      ]}
      support={{
        label: "Ask about joining or partnering",
        href: "/contact?type=partnership",
      }}
    />
  );
}
