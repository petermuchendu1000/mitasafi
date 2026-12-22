import type { ListingIntent } from "@/lib/listings/intent";

export interface SearchLeadInput {
  intent: ListingIntent;
  criteria: Record<string, unknown>;
  name: string;
  email: string;
  phone: string;
  message: string;
}

export type SearchLeadResult =
  | { ok: true; reference: string }
  | { ok: false; error: string };

export async function submitSearchLead(
  input: SearchLeadInput,
): Promise<SearchLeadResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch("/api/home-journey/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        lead_type: "search",
        intent: input.intent,
        listing_id: null,
        name: input.name.trim(),
        email: input.email.trim() || null,
        phone: input.phone.trim() || null,
        message: input.message.trim() || null,
        criteria: { ...input.criteria, intent: input.intent },
      }),
    });
    const data = (await response.json().catch(() => null)) as {
      error?: unknown;
      reference?: unknown;
    } | null;
    if (!response.ok) {
      return {
        ok: false,
        error:
          typeof data?.error === "string"
            ? data.error
            : "We couldn’t send your request. Try again.",
      };
    }
    return {
      ok: true,
      reference:
        typeof data?.reference === "string" ? data.reference : "sent",
    };
  } catch {
    return {
      ok: false,
      error: "We couldn’t send your request. Check your connection and try again.",
    };
  } finally {
    clearTimeout(timeout);
  }
}
