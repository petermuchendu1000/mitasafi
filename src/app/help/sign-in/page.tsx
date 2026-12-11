import type { Metadata } from "next";
import Link from "next/link";
import {
  HelpPage,
  HelpSection,
  helpLinkClass,
} from "@/components/help/HelpPage";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";

export const metadata: Metadata = {
  title: "Sign-in help | MitaSafi",
  description:
    "Get help signing in with Google or a text code sent to your phone.",
  alternates: { canonical: "/help/sign-in" },
};

const helpTopics = [
  {
    issue: "phone",
    title: "My text code hasn’t arrived",
    description:
      "Check the number you entered and make sure your phone can receive texts. The sign-in form adds +254 for Kenyan numbers. Give the text a moment to arrive. Use Resend code while the code screen is open. If you’ve left it, return to the sign-in page and request a new code.",
  },
  {
    issue: "code",
    title: "My code is incorrect or expired",
    description:
      "Enter all six digits from your latest MitaSafi text. If the code has expired, ask for a new one and enter the new code when it arrives.",
  },
  {
    issue: "lost-phone",
    title: "I can’t use my phone number",
    description:
      "If your mobile provider can restore your number, use it to request a sign-in code. If you’ve previously used Google for this same MitaSafi account, you can sign in with that Google account. If you’re still locked out, contact support.",
  },
  {
    issue: "google",
    title: "I can’t sign in with Google",
    description:
      "Choose the Google account you used to sign in to MitaSafi. If you can’t access that Google account, follow Google’s recovery steps.",
  },
  {
    issue: "callback",
    title: "My sign-in didn’t finish",
    description:
      "Go back to MitaSafi and start sign-in again in the same browser. If Google opens inside another app and the page gets stuck, open MitaSafi in your regular browser and start there. Contact support if this keeps happening.",
  },
];

const linkStyle = helpLinkClass + " text-sm";

export default async function SignInHelpPage({
  searchParams,
}: {
  searchParams: Promise<{
    issue?: string | string[];
    redirectTo?: string | string[];
  }>;
}) {
  const { issue, redirectTo } = await searchParams;
  const destination = sanitizeRedirectUrl(
    typeof redirectTo === "string" ? redirectTo : undefined,
  );
  const loginHref =
    destination === "/dashboard"
      ? "/login"
      : "/login?" + new URLSearchParams({ redirectTo: destination });
  const primaryTopic = helpTopics.find((topic) => topic.issue === issue);
  const topics = primaryTopic
    ? [primaryTopic, ...helpTopics.filter((topic) => topic !== primaryTopic)]
    : helpTopics;

  return (
    <HelpPage
      title="Sign-in help"
      intro="Use the Google account or phone number you originally used to sign in to MitaSafi."
      back={{ href: "/help", label: "Help Center" }}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <Link className={linkStyle} href={loginHref}>
          Back to sign in
        </Link>
        <Link className={linkStyle} href="/contact?topic=support&issue=sign-in">
          Contact support
        </Link>
      </div>

      {topics.map((topic) => (
        <HelpSection key={topic.issue} title={topic.title} id={topic.issue}>
          <p>{topic.description}</p>
          {topic.issue === "google" && (
            <a
              className={linkStyle}
              href="https://support.google.com/accounts/answer/7682439"
            >
              Recover your Google account
            </a>
          )}
        </HelpSection>
      ))}

      <HelpSection title="What to tell support" id="contact-support">
        <p>
          Tell us how you usually sign in and where you got stuck. Use an email
          address you can access so we can reply. Keep codes, passwords, PINs
          and identity documents out of your message.
        </p>
      </HelpSection>
    </HelpPage>
  );
}
