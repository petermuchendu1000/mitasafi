import { contactTopics, type ContactTopic } from "@/lib/contact/message";

export function parseContactTopic(value: unknown): ContactTopic {
  return contactTopics.find((topic) => topic === value) ?? "general";
}
