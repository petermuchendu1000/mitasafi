import type { Metadata } from "next";
import Link from "next/link";
import {
  HelpPage,
  HelpSection,
  helpLinkClass,
} from "@/components/help/HelpPage";

export const metadata: Metadata = {
  title: "Tenant rights and rental disputes in Kenya | MitaSafi",
  description:
    "Find practical steps and official Kenyan resources for questions about rent, deposits and residential tenancy disputes.",
  alternates: { canonical: "/tenant-rights" },
};

export default function TenantRightsPage() {
  return (
    <HelpPage
      title="Tenant rights and rental disputes"
      intro="Find practical steps and official resources for renting a home in Kenya. The process for a dispute depends on your tenancy and the facts of your case."
      back={{ href: "/help", label: "Help Center" }}
    >
      <HelpSection title="Keep a written record">
        <p>
          Keep your tenancy agreement, receipts, notices, messages and dated
          photos of the property’s condition. Ask for a written breakdown of the
          rent, charges, deposit and any planned deductions.
        </p>
        <Link href="/guides/tenants" className={helpLinkClass}>
          Read the tenant guide
        </Link>
      </HelpSection>
      <HelpSection title="Find where to take a dispute">
        <p>
          The Rent Restriction Tribunal hears disputes involving residential
          tenancies covered by the Rent Restriction Act. Ask the Judiciary
          registry or a qualified legal adviser which process applies before
          filing.
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <a
            href="https://kenyalaw.org/akn/ke/act/1959/35/eng%402022-12-31"
            className={helpLinkClass}
          >
            Read the Rent Restriction Act
          </a>
          <a
            href="https://judiciary.go.ke/download/rent-restriction-tribunal-registry-operations-manual/"
            className={helpLinkClass}
          >
            Judiciary tribunal guidance
          </a>
        </div>
        <p>
          If you receive an eviction notice, are locked out or face another
          urgent housing issue, seek legal advice promptly. The National Legal
          Aid Service can explain how to apply and check eligibility.
        </p>
        <a href="https://nlas.go.ke/contact-us" className={helpLinkClass}>
          Contact the National Legal Aid Service
        </a>
      </HelpSection>
      <HelpSection title="Get help with a MitaSafi listing">
        <p>
          Send us the listing link and a short description if the listing,
          charges or payment request raised a concern.
        </p>
        <Link href="/contact?type=support" className={helpLinkClass}>
          Report a listing to MitaSafi
        </Link>
      </HelpSection>
    </HelpPage>
  );
}
