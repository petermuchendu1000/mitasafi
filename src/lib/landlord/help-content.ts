/**
 * What the help page says.
 *
 * WHY THIS IS DATA AND NOT JSX
 *   A help page is a set of factual claims about the software, and the way it
 *   fails is by drifting: a page describing a feature that was changed, or
 *   linking to one that was never built. As data it can be checked. Every
 *   `href` below is written as an object property, which is the form
 *   src/__tests__/internal-links-resolve.test.ts already scans — so a link
 *   here to a route that does not exist fails the build, and the help page
 *   cannot quietly start lying about where things are.
 *
 * THE RULE FOR WRITING IN HERE
 *   Describe only what the product does today. Anything planned, partial or
 *   absent belongs in NOT_BUILT, where it is shown to the landlord as not
 *   built. A landlord who follows an instruction that does not work loses
 *   more than one who is told plainly that something is missing.
 */

export interface HelpLink {
  label: string;
  href: string;
}

export interface HelpTopic {
  id: string;
  question: string;
  /** Paragraphs, in order. */
  answer: string[];
  /** An ordered procedure, where the answer is a set of steps. */
  steps?: string[];
  links?: HelpLink[];
  /** Extra words this topic should be findable by. */
  keywords?: string[];
}

export interface HelpSection {
  id: string;
  title: string;
  blurb: string;
  topics: HelpTopic[];
}

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: "getting-started",
    title: "Getting started",
    blurb: "The order things need to happen in, once.",
    topics: [
      {
        id: "setup-order",
        question: "What order do I set everything up in?",
        answer: [
          "Start with a unit and tenant. Their lease tells MitaSafi how much rent to expect and when.",
        ],
        steps: [
          "Add a property, and the units inside it.",
          "Add a tenant.",
          "Create a lease: the rent, the day it is due, and how many days' grace you allow.",
          "Save your rent destination under Settings so it can be set up for Palpluss collection.",
          "Once setup is complete, tenants pay from My home. Confirmed payments appear automatically on the lease.",
        ],
        links: [
          {
            label: "Add a property",
            href: "/dashboard/landlord/buildings/new",
          },
          { label: "Tenants", href: "/dashboard/landlord/tenants" },
          { label: "Leases", href: "/dashboard/landlord/leases" },
          { label: "Settings", href: "/dashboard/landlord/settings" },
        ],
        keywords: ["start", "first", "new", "onboarding", "begin"],
      },
      {
        id: "listing-vs-property",
        question: "What is the difference between a listing and a property?",
        answer: [
          "A listing is public. It advertises a vacancy to people looking for somewhere to rent, and anyone can see it.",
          "A property is private. It is how you manage a building you already own: its units, its tenants, their leases and their rent. Nobody but you and the staff you give access to can see it.",
          "The same unit can be both: advertised while it is empty, managed once somebody moves in.",
        ],
        links: [
          { label: "My listings", href: "/dashboard/landlord/listings" },
          { label: "My properties", href: "/dashboard/landlord/buildings" },
        ],
        keywords: ["vacancy", "advertise", "public", "private"],
      },
    ],
  },

  {
    id: "rent",
    title: "Collecting rent",
    blurb: "How tenants pay and where to see their payments.",
    topics: [
      {
        id: "rent-overview-and-payments",
        question: "Where do I see rent balances and payments?",
        answer: [
          "Rent overview shows what tenants have paid and what is still to pay this month. Use it to find overdue rent or open a tenant’s statement for a specific lease.",
          "Rent payments shows M-Pesa activity, including prompts that are still waiting for approval and receipts from payments Palpluss has confirmed.",
        ],
        links: [
          { label: "Rent overview", href: "/dashboard/landlord/rent" },
          { label: "Rent payments", href: "/dashboard/landlord/reconcile" },
        ],
        keywords: ["overview", "overdue", "statement", "receipt"],
      },
      {
        id: "who-holds-the-money",
        question: "Does MitaSafi hold my rent?",
        answer: [
          "Rent goes straight from the tenant’s M-Pesa to your verified destination. MitaSafi records the confirmation on their lease.",
        ],
        keywords: ["escrow", "float", "balance", "hold", "wallet", "payout"],
      },
      {
        id: "where-rent-goes",
        question: "How is my rent destination set up?",
        answer: [
          "Your Paybill or Till is verified once when Palpluss collection is set up. The Rent payments page shows whether tenants can pay online.",
          "You can save destination details under Settings. Updating those details does not change the verified destination.",
        ],
        links: [{ label: "Settings", href: "/dashboard/landlord/settings" }],
        keywords: [
          "paybill",
          "till",
          "buy goods",
          "send money",
          "bank",
          "account number",
          "mpesa",
          "m-pesa",
        ],
      },
      {
        id: "account-reference",
        question: "Does my tenant need a Paybill account reference?",
        answer: [
          "The tenant opens My home, confirms the rent amount and phone number, and approves the M-Pesa prompt. The payment is already linked to their lease and rent month.",
        ],
        keywords: ["reference", "unit number", "account", "what to type"],
      },
      {
        id: "reconcile",
        question: "When does a payment appear in my rent ledger?",
        answer: [
          "Once Palpluss confirms the M-Pesa payment, MitaSafi records the receipt against the lease and rent month automatically. A pending phone prompt does not change the rent balance.",
        ],
        links: [
          { label: "Rent payments", href: "/dashboard/landlord/reconcile" },
        ],
        keywords: [
          "match",
          "automatic",
          "paste",
          "sms",
          "confirmation",
          "unmatched",
        ],
      },
      {
        id: "duplicate-paste",
        question: "What if a payment confirmation is delivered twice?",
        answer: [
          "MitaSafi records each verified payment once. A repeat confirmation keeps the same ledger entry and receipt.",
        ],
        keywords: ["duplicate", "twice", "double", "again"],
      },
      {
        id: "which-month",
        question: "Which month does a matched payment settle?",
        answer: [
          "The rent month shown before the tenant approves the M-Pesa prompt is the month credited. The payment date is when M-Pesa confirmed the transfer.",
        ],
        keywords: ["period", "allocate", "arrears", "which month", "oldest"],
      },
      {
        id: "callback",
        question: "Where does the rent go?",
        answer: [
          "Palpluss sends the M-Pesa prompt to pay your verified destination. Your Rent payments page shows whether automatic collection is active.",
        ],
        keywords: [
          "c2b",
          "callback",
          "daraja",
          "api",
          "automatic",
          "safaricom",
        ],
      },
    ],
  },

  {
    id: "team",
    title: "Caretakers and staff",
    blurb: "Giving somebody else access, and limiting what they can see.",
    topics: [
      {
        id: "add-caretaker",
        question: "How do I add a caretaker?",
        answer: [
          "Add them under Users with their name, email and phone number, then choose what they may see.",
          "They are linked to their MitaSafi account by phone number, so the number you enter has to be the one they signed up with. If they do not have an account yet, create one on that number first. There is no invitation email yet.",
        ],
        links: [{ label: "Users", href: "/dashboard/landlord/users" }],
        keywords: ["staff", "caretaker", "manager", "agent", "invite", "team"],
      },
      {
        id: "access-levels",
        question: "What can a caretaker see?",
        answer: [
          "Exactly what you grant, module by module. You can start from a role and then change any of it.",
          "Two things are worth knowing. Your collection details, meaning the paybill, till or bank account, are hidden unless you grant bank access specifically. It is the most sensitive thing stored here. And suspending somebody removes their access immediately, including to anything they could see a moment earlier.",
          "A caretaker can never see money that belongs to another landlord, and can never change where your rent is sent.",
        ],
        links: [{ label: "Users", href: "/dashboard/landlord/users" }],
        keywords: [
          "permissions",
          "access",
          "role",
          "suspend",
          "restrict",
          "bank",
        ],
      },
    ],
  },

  {
    id: "tenants",
    title: "Tenants and leases",
    blurb: "Applications, leases, and what a tenant can see of their own.",
    topics: [
      {
        id: "tenant-view",
        question: "What can my tenant see?",
        answer: [
          "Their own unit and building, their rent and due date, and the payments on their lease.",
          "They can pay their rent from My home and get a receipt when Palpluss confirms the payment.",
          "They can see nothing about any other tenant, unit or lease.",
        ],
        keywords: ["tenant", "portal", "see", "privacy", "statement"],
      },
      {
        id: "applications",
        question: "How do people apply for a vacancy?",
        answer: [
          "A listing carries an Apply button. What they send arrives under Applications, where you can read it and decide.",
          "Nothing in an application creates a tenant or a lease on its own. You still add them deliberately once you have decided.",
        ],
        links: [
          { label: "Applications", href: "/dashboard/landlord/applications" },
        ],
        keywords: ["apply", "application", "screening", "prospect"],
      },
      {
        id: "late-fees",
        question: "How do late fees work?",
        answer: [
          "You can write late fee rules under Settings and assign them to leases, and the grace period on each lease decides when rent counts as late.",
          "MitaSafi does not yet calculate a fee and add it to anything. The rules are stored and the lateness is shown; charging is still something you do yourself.",
        ],
        links: [{ label: "Settings", href: "/dashboard/landlord/settings" }],
        keywords: ["late", "penalty", "fee", "grace", "overdue"],
      },
    ],
  },

  {
    id: "reports",
    title: "Reports",
    blurb: "What each report counts, and what it leaves out.",
    topics: [
      {
        id: "report-list",
        question: "What reports are there?",
        answer: [
          "Rent roll: every live lease, with this month's position. Arrears: rent still owed, oldest first. Collections: what was due against what came in, month by month. Deposits held: what you owe back, and to whom. Lease expiries: what ends in the next 90 days, including anything already past its end date. Occupancy: units by status, per building.",
          "Each one downloads as a CSV you can open in Excel or Sheets.",
        ],
        links: [{ label: "Reports", href: "/dashboard/landlord/reports" }],
        keywords: [
          "report",
          "export",
          "csv",
          "rent roll",
          "occupancy",
          "excel",
        ],
      },
      {
        id: "no-pnl",
        question: "Why is there no profit and loss statement?",
        answer: [
          "Because MitaSafi does not record your expenses. The only outgoing it holds anywhere is maintenance cost.",
          "A statement built from rent minus maintenance would show a bottom line that looks like profit and is not one. Unlike every other figure in MitaSafi, that is the number you would take to a bank. Income and maintenance spend each have their own page, and each says exactly what it covers.",
        ],
        links: [
          { label: "Income", href: "/dashboard/landlord/income" },
          { label: "Expenses", href: "/dashboard/landlord/expenses" },
        ],
        keywords: ["p&l", "profit", "loss", "statement", "accounting", "tax"],
      },
      {
        id: "arrears-gaps",
        question: "Why does Arrears leave some leases out?",
        answer: [
          "A lease with no rent recorded against it at all is left out, and the report says how many. That is a gap in the records, not a tenant who owes nothing, and showing it as twelve months of debt would put a figure in front of you that you might act on.",
          "For the same reason, months before the first rent you recorded on a lease are not counted as arrears anywhere, and the Collections report shows a dash for them rather than 0%.",
        ],
        links: [{ label: "Reports", href: "/dashboard/landlord/reports" }],
        keywords: ["arrears", "missing", "excluded", "zero", "gap"],
      },
    ],
  },
];

/**
 * Shown on the page, deliberately.
 *
 * A landlord planning around MitaSafi needs to know what it does not do.
 * Finding out by discovering that no email was ever sent is worse than
 * reading it here.
 */
export const NOT_BUILT: { what: string; why: string }[] = [
  {
    what: "SMS notifications",
    why: "No SMS gateway is connected, so nothing under Settings can reach a phone. Email works; the SMS switches do not.",
  },
  {
    what: "Most of the event notifications",
    why: "A new rental application does email you. The rest cannot fire, because nothing in MitaSafi creates the event they describe: no maintenance request is ever raised here, a payment can only be recorded by you, and there is no lease signing. The switches are real; the events behind them are not, yet.",
  },
  {
    what: "Scheduled reminders, until they are switched on",
    why: "Rent reminders, late notices, lease expiry warnings and your arrears summary are built and tested, but the daily schedule has to be enabled before anything is sent on its own.",
  },
  {
    what: "Staff invitations",
    why: "A caretaker is linked by phone number to an account that already exists. There is no invitation email and no way for somebody to accept one and sign up from it.",
  },
  {
    what: "Late fees added to what a tenant owes",
    why: "Rules can be written and assigned, and lateness is shown. The fee itself is not calculated or charged.",
  },
  {
    what: "Splitting one payment across two months",
    why: "A payment settles one month. If it covers more, the rest stays showing as owed until you record it.",
  },
  {
    what: "A general expenses ledger",
    why: "Only maintenance cost is recorded, which is why there is no profit and loss statement.",
  },
];

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * Filter the sections by a query, keeping a section only if a topic matched.
 *
 * Matching is over the question, the answer, the steps and the keywords. The
 * keywords matter more than they look: a landlord searches for "paybill",
 * not for "how do I tell MitaSafi where rent should be paid".
 */
export function searchHelp(
  sections: HelpSection[],
  query: string,
): HelpSection[] {
  const q = query.trim().toLowerCase();
  if (q === "") return sections;
  const terms = q.split(/\s+/).filter(Boolean);

  const hit = (t: HelpTopic) => {
    const hay = [
      t.question,
      ...t.answer,
      ...(t.steps ?? []),
      ...(t.keywords ?? []),
      ...(t.links ?? []).map((l) => l.label),
    ]
      .join(" ")
      .toLowerCase();
    // Every term must appear, so a longer query narrows rather than widens.
    return terms.every((term) => hay.includes(term));
  };

  return sections
    .map((s) => ({ ...s, topics: s.topics.filter(hit) }))
    .filter((s) => s.topics.length > 0);
}

/** Every topic, flattened — used for counts and for the empty state. */
export function countTopics(sections: HelpSection[]): number {
  return sections.reduce((n, s) => n + s.topics.length, 0);
}
