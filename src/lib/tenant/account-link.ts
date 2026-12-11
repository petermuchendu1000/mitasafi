export const tenantHomePath = "/dashboard/rent";
export const tenantClaimPath = `${tenantHomePath}/claim`;
export const tenantClaimLoginPath = `/login?redirectTo=${encodeURIComponent(tenantClaimPath)}`;

export function normalizeTenantInviteCode(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || value.length > 64) return null;
  const code = value.replace(/[ \t\r\n-]/g, "");
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/i.test(code)
    ? code.toUpperCase()
    : null;
}
