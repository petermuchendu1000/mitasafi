import { z } from "zod";

export const refundSourcesPath = "/admin/deposit-refund-sources";
export const refundSourcesPageSize = 25;
export const refundSourceId = z
  .string()
  .trim()
  .uuid()
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000")
  .transform((value) => value.toLowerCase());
export const refundSourceReference = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
  .refine((value) => !/^(pp_(test|live)_|whsec_)/i.test(value));

const date = z.string().datetime({ offset: true });
const landlordLabel = z.string().max(200);
export const refundSourceReport = z.object({
  count: z.number().int().nonnegative(),
  landlord: z
    .object({ id: refundSourceId, label: landlordLabel, eligible: z.boolean() })
    .nullish(),
  rows: z
    .array(
      z.object({
        id: refundSourceId,
        landlord_id: refundSourceId,
        landlord_label: landlordLabel,
        merchant_id: refundSourceId,
        status: z.enum(["active", "suspended"]),
        verification_reference: refundSourceReference,
        verified_at: date,
        suspended_at: date.nullable(),
      }),
    )
    .max(refundSourcesPageSize),
});

export type RefundSource = z.infer<typeof refundSourceReport>["rows"][number];

export function refundSourcesHref(landlord?: string | null, page = 1) {
  const query = new URLSearchParams();
  if (landlord) query.set("landlord", landlord);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `${refundSourcesPath}?${search}` : refundSourcesPath;
}

export function refundSourcesPage(raw: unknown) {
  return typeof raw === "string" && /^[1-9]\d{0,3}$/.test(raw)
    ? Number(raw)
    : 1;
}
