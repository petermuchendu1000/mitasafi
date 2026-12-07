export const featuresPath = "/admin/features";

export function featureHref(key: string) {
  return `${featuresPath}/${encodeURIComponent(key)}`;
}

export function rolloutState(enabled: boolean, percentage: number) {
  if (!enabled) return "Off";
  if (percentage === 0) return "No accounts";
  if (percentage < 100) return "Partial rollout";
  return "On";
}

export function rolloutHistoryLabel(enabled: boolean, percentage: number) {
  return enabled
    ? `${rolloutState(enabled, percentage)} · ${percentage}%`
    : `Off · ${percentage}% saved`;
}

export function rolloutAudience(enabled: boolean, percentage: number) {
  if (!enabled)
    return "Comparison is hidden. The saved percentage is kept for later.";
  if (percentage === 0) return "Comparison is hidden while the rollout is 0%.";
  if (percentage === 100) return "Available to signed-in visitors and guests.";
  return "Available to a consistent group of signed-in accounts. Guests are excluded during partial rollout.";
}

export function accountDataAvailability(enabled: boolean) {
  return enabled
    ? "Signed-in users can open Account data and download their own records."
    : "Users can’t see Account data or download their records from Settings.";
}

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function rolloutDate(value: string) {
  return `${dateFormat.format(new Date(value))} EAT`;
}
