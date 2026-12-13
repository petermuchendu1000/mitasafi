import { tenantHomePath } from "./account-link";
import { tenantRepairHref, tenantRepairNavigation } from "./repairs";

type HomeSearchParams = {
  lease?: unknown;
  period?: unknown;
  tab?: unknown;
  repair?: unknown;
  repairPage?: unknown;
};

export function tenantHomeSelection(input?: HomeSearchParams | URLSearchParams) {
  const value = (name: keyof HomeSearchParams) => {
    if (!(input instanceof URLSearchParams)) return input?.[name];
    const entries = input.getAll(name);
    if (entries.length === 1) return entries[0];
    return entries.length > 1 ? entries : undefined;
  };

  const leaseInput = value("lease");
  const leaseId = typeof leaseInput === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(leaseInput)
    ? leaseInput.toLowerCase()
    : undefined;
  const repairs = tenantRepairNavigation({
    tab: value("tab"),
    lease: leaseId,
    repair: value("repair"),
    repairPage: value("repairPage"),
  });
  const periodInput = value("period");
  const period = leaseId && !repairs && typeof periodInput === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(periodInput)
    ? periodInput
    : undefined;

  return {
    leaseId,
    hasExplicitLease: leaseInput !== undefined,
    repairsTab: repairs !== null,
    repairId: repairs?.repair,
    repairPage: repairs?.repairPage,
    period,
  };
}

export function tenantHomeReturnPath(
  selection: ReturnType<typeof tenantHomeSelection>,
) {
  // An explicitly unusable lease must still reach the unavailable state after login.
  const lease = selection.hasExplicitLease ? selection.leaseId ?? "" : undefined;
  if (selection.repairsTab) {
    return tenantRepairHref({
      lease,
      repair: selection.repairId,
      repairPage: selection.repairPage,
    });
  }
  if (lease === undefined) return tenantHomePath;

  const params = new URLSearchParams({ lease });
  if (selection.period) params.set("period", selection.period);
  const fragment = selection.period ? "#rent-payment-heading" : "";
  return tenantHomePath + "?" + params.toString() + fragment;
}
