import type { Metadata } from "next";
import Link from "next/link";
import {
  HelpPage,
  HelpSection,
  helpLinkClass,
} from "@/components/help/HelpPage";

export const metadata: Metadata = {
  title: "Rental and service safety | MitaSafi",
  description:
    "Check a rental before you pay, protect your MitaSafi sign-in, and report a suspicious listing or payment request.",
  alternates: { canonical: "/safety" },
};

export default function SafetyPage() {
  return (
    <HelpPage
      title="Stay safe when renting or hiring"
      intro="Take time to check who you’re dealing with, what you’ll pay and where to get help."
      back={{ href: "/help", label: "Help Center" }}
    >
      <HelpSection title="Before you pay">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Arrange to see the actual rental before paying a deposit. Choose a
            time you feel comfortable with and tell someone where you’re going.
          </li>
          <li>
            Ask who has authority to rent out the property. Check that the payee
            matches the person or business named in your agreement.
          </li>
          <li>
            Get the full costs in writing. For a service, agree the work and
            price before anyone starts. Keep a receipt for every payment.
          </li>
        </ul>
        <p>
          You can report a viewing fee on a MitaSafi listing or a request to pay
          a rental deposit before seeing the home.
        </p>
        <Link href="/terms" className={helpLinkClass}>
          MitaSafi terms
        </Link>
      </HelpSection>
      <HelpSection title="Protect your account">
        <p>
          Keep your SMS sign-in codes, passwords and M-Pesa PIN to yourself.
          Open MitaSafi directly if a message or link asks you to sign in or
          approve a payment you weren’t expecting.
        </p>
        <Link href="/help/sign-in" className={helpLinkClass}>
          Get sign-in help
        </Link>
      </HelpSection>
      <HelpSection title="Report a concern">
        <p>
          For a concern on MitaSafi, send us the listing link or booking
          reference and describe what happened. Keep the relevant messages and
          payment records.
        </p>
        <Link href="/contact?type=support" className={helpLinkClass}>
          Report a listing or payment request
        </Link>
        <p>
          If you sent money to someone suspicious, contact your mobile money
          provider or bank promptly through its official channels. For online
          fraud or account compromise in Kenya, you can also use the official
          cyber incident reporting service.
        </p>
        <a href="https://nc4.go.ke/report" className={helpLinkClass}>
          Report a cyber incident to Kenya’s NC4
        </a>
      </HelpSection>
    </HelpPage>
  );
}
