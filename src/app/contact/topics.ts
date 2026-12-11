import {
  contactAccessIssues,
  contactTopics,
  type ContactTopic,
} from "@/lib/contact/message";

export function parseContactTopic(value: unknown): ContactTopic {
  return contactTopics.find((topic) => topic === value) ?? "general";
}

export function parseContactContext(params: {
  type?: string | string[];
  topic?: string | string[];
  issue?: string | string[];
}) {
  const topic = parseContactTopic(params.topic ?? params.type);
  const accessIssue =
    topic === "support"
      ? contactAccessIssues.find((candidate) => candidate === params.issue)
      : undefined;
  return { topic, accessIssue };
}
