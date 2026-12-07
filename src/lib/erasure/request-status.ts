export type AccountErasureRequest = {
  requested: boolean;
  requestedAt: string | null;
};

export function readAccountErasureRequest(
  value: unknown,
): AccountErasureRequest {
  const requestedAt =
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value))
      ? value
      : null;
  return { requested: value != null, requestedAt };
}
