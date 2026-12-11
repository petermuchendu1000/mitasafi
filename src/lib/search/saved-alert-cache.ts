import { createArrayStore } from "@/lib/browser-storage/local-store";

interface SavedAlertHint {
  userId: string;
  alertId: string;
  criteria: string;
}

export const savedAlertCache = createArrayStore<SavedAlertHint>(
  "mitasafi_saved_searches",
  (value): value is SavedAlertHint => {
    if (!value || typeof value !== "object") return false;
    const entry = value as Record<string, unknown>;
    return (
      typeof entry.userId === "string" &&
      typeof entry.alertId === "string" &&
      typeof entry.criteria === "string"
    );
  },
);

export function forgetSavedSearch(alertId: string) {
  const entries = savedAlertCache.read();
  const remaining = entries.filter((entry) => entry.alertId !== alertId);
  if (entries.length !== remaining.length) savedAlertCache.write(remaining);
}
