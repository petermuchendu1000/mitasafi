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

export const contactNameLimit = 120;
export const contactEmailLimit = 254;
export const contactMessageMin = 20;
export const contactMessageLimit = 4000;
