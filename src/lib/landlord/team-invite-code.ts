export function normalizePropertyTeamInviteCode(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const code = value.trim().replace(/[ -]/g, "");
  return /^[0-9A-Fa-f]{32}$/.test(code) ? code.toUpperCase() : null;
}
