export const contactTopics = [
  "general",
  "support",
  "enterprise",
  "partnership",
  "press",
] as const;
export type ContactTopic = (typeof contactTopics)[number];

export const contactTopicLabels: Record<ContactTopic, string> = {
  general: "General question",
  support: "Support",
  enterprise: "Property management",
  partnership: "Partnership",
  press: "Press and media",
};

export const smallDepositRefundIssue = "small-deposit-refund";
export const smallDepositRefundSupportPath =
  `/contact?topic=support&issue=${smallDepositRefundIssue}`;
export const contactSupportIssues = [
  "sign-in",
  "sign-in-methods",
  smallDepositRefundIssue,
] as const;
export type ContactSupportIssue = (typeof contactSupportIssues)[number];

const contactSupportHeadings: Record<ContactSupportIssue, string> = {
  "sign-in": "Account access request",
  "sign-in-methods": "Sign-in method change request",
  [smallDepositRefundIssue]: "Small deposit refund request",
};

export function contactSupportPrefix(issue: ContactSupportIssue): string {
  return contactSupportHeadings[issue] + "\n\n";
}

export const contactNameLimit = 120;
export const contactEmailLimit = 254;
export const contactMessageMin = 20;
export const contactMessageLimit = 4000;
