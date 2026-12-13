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
 *   Describe what the product does today and give the next action. Where a
 *   workflow depends on setup or covers only part of a task, explain the
 *   condition next to the instruction.
 */

import { propertyTeamClaimPath, propertyTeamPath } from "@/lib/security/route-access";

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
    blurb: "Set up a property, link tenants and get ready to collect rent.",
    topics: [
      {
        id: "setup-order",
        question: "How do I get a tenant ready to pay rent?",
        answer: [
          "A lease connects the tenant to their unit and sets their rent, due day and grace period. Tenants can pay an eligible KES rent bill from My home once their account is linked and online collection is active.",
        ],
        steps: [
          "Add a property and its units. Open the unit and choose Add tenant to save the tenant details and lease terms together.",
          "Open the tenant’s record, create an invite under Account access and share it with the tenant.",
          "Check online collection in Rent payments. Contact support if you need to set up your Palpluss destination.",
        ],
        links: [
          {
            label: "Add a property",
            href: "/dashboard/landlord/buildings/new",
          },
          { label: "Open Properties", href: "/dashboard/landlord/buildings" },
          { label: "Open Tenants", href: "/dashboard/landlord/tenants" },
          {
            label: "Check collection status",
            href: "/dashboard/landlord/reconcile#collection-status",
          },
        ],
        keywords: ["start", "first", "new", "onboarding", "begin"],
      },
      {
        id: "listing-vs-property",
        question: "What is the difference between a listing and a property?",
        answer: [
          "A published listing advertises a vacancy to people looking for somewhere to rent. Draft listings stay in your dashboard until you publish them.",
          "A property is where you manage a building’s units, tenants, leases and rent. You can manage a unit in Properties and advertise it in Listings when it becomes available.",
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
          "Rent overview shows what tenants have paid and what is still to pay. Use it to find overdue rent or open a tenant’s statement for a specific lease. If you use automatic bills, open the month you want to review.",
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
          "Contact support to set up or change the destination that receives rent. MitaSafi links a verified Palpluss destination to your account. In Rent payments, look for “Automatic collection is active” to check whether tenants can pay online.",
          "Payment details saved in Settings are for your records. The verified Palpluss destination is used for online payments.",
        ],
        links: [
          {
            label: "Check collection status",
            href: "/dashboard/landlord/reconcile#collection-status",
          },
          { label: "Contact support", href: "/contact" },
        ],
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
        id: "automatic-bills",
        question: "Where do I turn on automatic rent bills?",
        answer: [
          "In Rent overview, open Automatic rent bills, choose the first billing month and turn on billing. MitaSafi will create monthly bills for active leases from that month. Tenants can see their bills in My home under their linked account.",
          "Automatic bills set out the amount due. The collection status in Rent payments tells you whether online M-Pesa payments are available.",
        ],
        links: [
          { label: "Open Rent overview", href: "/dashboard/landlord/rent" },
          {
            label: "Check collection status",
            href: "/dashboard/landlord/reconcile#collection-status",
          },
        ],
        keywords: ["bill", "invoice", "activate", "automatic", "start month"],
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
          "Palpluss sends the tenant an M-Pesa prompt using the verified destination linked to your account. Check the collection status in Rent payments before directing a tenant to My home to pay online.",
        ],
        links: [
          {
            label: "Check collection status",
            href: "/dashboard/landlord/reconcile#collection-status",
          },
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
          "Turn on Caretakers and staff in Settings under General. In Users, choose New user, enter the person’s sign-in phone number and choose their permissions.",
          "If the record is awaiting an account link, choose Create invite. Share the code and the invite link with the team member. They use the phone number you entered and can set up a MitaSafi account as part of accepting.",
          "The code expires after 48 hours. You can replace or cancel it in Users. Changing the team member’s details or permissions clears their pending code.",
          "Once the record is linked, use Share workspace link in Users so the team member can return to their properties and repairs.",
        ],
        links: [
          { label: "Open Settings", href: "/dashboard/landlord/settings" },
          { label: "Open Users", href: "/dashboard/landlord/users" },
          { label: "Accept a team invitation", href: propertyTeamClaimPath },
          { label: "Team workspace", href: propertyTeamPath },
        ],
        keywords: ["staff", "caretaker", "manager", "agent", "invite", "team"],
      },
      {
        id: "access-levels",
        question: "Where do I review a caretaker’s access?",
        answer: [
          "Open Users to review each team member’s assignment. Existing records stay visible when team setup is off. You can still pause or remove a team member there.",
          "The team workspace shows property and repair information allowed by their assignment. Team members with permission to edit repairs can update progress.",
          "When staff start or complete a repair, MitaSafi adds an in-app notification for the renter on the linked active lease. Staff can see whether the update was added to the renter’s notifications.",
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
        id: "link-tenant",
        question: "How do I give a tenant access to My home?",
        answer: [
          "Open the tenant’s record in Tenants. Under Account access, choose Create invite and confirm the tenant’s email address. Share the invite message or code with them.",
          "The tenant signs in with the same email and enters the code in My home. You can return to the tenant’s record to check for “Account linked” or replace an unused code.",
        ],
        links: [
          { label: "Open Tenants", href: "/dashboard/landlord/tenants" },
          { label: "Open the invite code page", href: "/dashboard/rent/claim" },
        ],
        keywords: ["invite", "claim", "code", "link", "tenant account"],
      },
      {
        id: "tenant-view",
        question: "What can my tenant see?",
        answer: [
          "Their own unit and building, their rent and due date, and the payments on their lease.",
          "They can pay their rent from My home and get a receipt when Palpluss confirms the payment.",
          "A tenant with an active, linked lease can also report a repair and see the request’s status in My home under Repairs.",
        ],
        keywords: ["tenant", "portal", "see", "privacy", "statement"],
      },
      {
        id: "applications",
        question: "How do people apply for a vacancy?",
        answer: [
          "People can apply from an available listing. Open Applications to review what they sent and record your decision.",
          "When you are ready to move forward with an applicant, open the unit in Properties and choose Add tenant to set up their lease.",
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
          "The grace period on each lease decides when its rent shows as late. Settings lets you save late fee rules for all your properties or for selected properties.",
          "Saved rules are for reference. MitaSafi currently shows when rent is late without adding an automatic late fee to the amount due.",
        ],
        links: [{ label: "Settings", href: "/dashboard/landlord/settings" }],
        keywords: ["late", "penalty", "fee", "grace", "overdue"],
      },
    ],
  },

  {
    id: "repairs-and-notifications",
    title: "Repairs and notifications",
    blurb: "Find repair requests, share building notices and manage notifications.",
    topics: [
      {
        id: "tenant-repair-request",
        question: "How does a tenant report a repair?",
        answer: [
          "A tenant selects their current home in My Home and sends the request from Repairs. The report stays with that lease and appears under the right unit in your Maintenance list.",
          "After sending the request, the renter can add photos. Open Photos on the repair to see them. Team members can see photos for repairs they have permission to view.",
          "The tenant can return to the Repairs tab for that home to see the status of the request they submitted.",
        ],
        steps: [
          "In My home, open Repairs and choose Report a repair.",
          "Choose a category and urgency, then enter a short title and a description.",
          "Add a preferred time or access instructions if helpful, then send the request.",
        ],
        links: [
          { label: "Open My home", href: "/dashboard/rent" },
          {
            label: "Open Maintenance",
            href: "/dashboard/landlord/maintenance",
          },
        ],
        keywords: ["tenant repair", "maintenance", "leak", "broken", "track"],
      },
      {
        id: "review-repair-request",
        question: "Where do I find repair requests from my tenants?",
        answer: [
          "Open Maintenance to review the reported issue, urgency and status. Use search or the Open, Urgent and Closed filters to narrow the list. If you manage several properties, you can also filter by property.",
          "Choose Manage request to acknowledge the repair, schedule or clear a visit, and update the work as it progresses. A linked renter on the active lease sees your updates in My Home and receives an in-app notification.",
          "From My Home, the renter can confirm the scheduled visit or ask for another time. Open the repair to see their response. If they need another time, save the new visit date or window to ask them to respond again.",
          "After you or your team mark a repair complete, the renter on the linked active lease can confirm it is fixed or report that it still needs attention. That response closes or reopens the same request, and a notification takes you to their response.",
        ],
        links: [
          {
            label: "Open Maintenance",
            href: "/dashboard/landlord/maintenance",
          },
        ],
        keywords: ["maintenance", "repair status", "request", "work order"],
      },
      {
        id: "building-notices",
        question: "How do I share a notice with my building?",
        answer: [
          "Open a building and choose Building notices. Write a title and message, then publish it to My Home for linked residents with a current lease in that building.",
          "Use Withdraw to take a notice off the board. Current notices also expire after 30 days.",
        ],
        links: [{ label: "Open Buildings", href: "/dashboard/landlord/buildings" }],
        keywords: ["announcement", "notice", "building", "resident", "withdraw"],
      },
      {
        id: "resident-messages",
        question: "How do I message a resident about their lease?",
        answer: [
          "Turn on Resident messages under Property preferences in Settings. Open the resident from Tenants and select Lease messages for their current linked home. The resident can also start the conversation from My Home.",
          "Each message appears on the lease and sends an in-app notification. Use Maintenance to manage an existing repair request.",
        ],
        links: [
          { label: "Open Tenants", href: "/dashboard/landlord/tenants" },
          { label: "Open Settings", href: "/dashboard/landlord/settings" },
        ],
        keywords: ["message", "chat", "resident", "lease"],
      },
      {
        id: "notification-delivery",
        question: "Will I get an email when a tenant sends a request?",
        answer: [
          "MitaSafi can email you about new rental applications and tenant repair requests when the matching notification is enabled and your account has an email address. The saved application or repair request is available from your dashboard if the email is delayed or cannot be delivered.",
          "Use Notifications in Settings to review your choices. Scheduled emails, such as a lease expiry notice, also depend on scheduled delivery being available.",
        ],
        links: [
          { label: "Open Settings", href: "/dashboard/landlord/settings" },
          {
            label: "Open Applications",
            href: "/dashboard/landlord/applications",
          },
          {
            label: "Open Maintenance",
            href: "/dashboard/landlord/maintenance",
          },
        ],
        keywords: ["notifications", "email", "alert", "reminder", "sms"],
      },
    ],
  },

  {
    id: "reports",
    title: "Reports",
    blurb: "Find rental reports, confirmed income and maintenance costs.",
    topics: [
      {
        id: "report-list",
        question: "What reports are there?",
        answer: [
          "Open Reports for deposits held, lease expiries and occupancy by property. Choose CSV on a report with results to download it for Excel or Sheets.",
          "If you use automatic rent billing, use Rent overview for issued rent bills and overdue balances. Before billing starts, Reports also includes the rent roll, arrears and collections reports.",
        ],
        links: [
          { label: "Open Reports", href: "/dashboard/landlord/reports" },
          { label: "Open Rent overview", href: "/dashboard/landlord/rent" },
        ],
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
        question: "Where do I see income and expenses?",
        answer: [
          "Income shows confirmed payments by month and type. Deposits held and refunds are listed separately from income.",
          "Expenses shows recorded maintenance costs, including spent and committed amounts and costs borne by others. The page is a summary of repair records. Property rates, insurance and management fees are outside that summary, so it cannot give you a complete profit and loss statement.",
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
          "The Arrears report is based on recorded payments. It excludes leases without payment history and months before each lease’s first recorded rent payment. The report shows how many leases were excluded so you can check the underlying records.",
          "For portfolios using automatic billing, open Rent overview for overdue balances based on issued bills.",
        ],
        links: [
          { label: "Open Reports", href: "/dashboard/landlord/reports" },
          { label: "Open Rent overview", href: "/dashboard/landlord/rent" },
        ],
        keywords: ["arrears", "missing", "excluded", "zero", "gap"],
      },
    ],
  },
];

/**
 * Limits that affect what the landlord can do from the dashboard today.
 */
export const FEATURE_LIMITS: { what: string; why: string }[] = [
  {
    what: "Landlord notification preferences",
    why: "Some preferences can be saved before their alerts are available. Tenant rent updates are managed separately under My home.",
  },
  {
    what: "Repair photo limits",
    why: "Renters can add up to three still JPG, PNG or WebP photos of up to 5 MB each after saving a repair from the linked lease.",
  },
  {
    what: "Team account linking",
    why: "Team records use a matching verified sign-in phone on an existing MitaSafi account. Share the signup link if someone needs an account, then save their team record to check the link.",
  },
  {
    what: "Late fees added to what a tenant owes",
    why: "You can save rules and see when rent is late. The amount due excludes automatic late fees.",
  },
  {
    what: "Splitting one payment across two months",
    why: "A payment made from My home is credited to the rent month shown at checkout. Use that month’s receipt or statement to confirm where it was applied.",
  },
  {
    what: "Other property expenses",
    why: "Expenses summarises recorded maintenance costs. Property rates, insurance and management fees are outside that summary.",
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
  const terms = q
    .split(/\s+/)
    .map((term) =>
      term.length > 4 && term.endsWith("s") && !term.endsWith("ss")
        ? term.slice(0, -1)
        : term,
    );
  const matches = (text: string) => {
    const haystack = text.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  };

  function rank(topic: HelpTopic): number {
    if (matches(topic.question)) return 2;
    return matches((topic.keywords ?? []).join(" ")) ? 1 : 0;
  }

  const hit = (t: HelpTopic) =>
    matches(
      [
        t.question,
        ...t.answer,
        ...(t.steps ?? []),
        ...(t.keywords ?? []),
        ...(t.links ?? []).map((l) => l.label),
      ].join(" "),
    );

  return sections
    .map((s) => ({
      ...s,
      topics: s.topics.filter(hit).sort((a, b) => rank(b) - rank(a)),
    }))
    .filter((s) => s.topics.length > 0)
    .sort((a, b) => rank(b.topics[0]) - rank(a.topics[0]));
}

/** Every topic, flattened — used for counts and for the empty state. */
export function countTopics(sections: HelpSection[]): number {
  return sections.reduce((n, s) => n + s.topics.length, 0);
}
