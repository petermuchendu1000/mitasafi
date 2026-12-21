import { z } from "zod";
import { canonicalizeHomeJourneyPhone } from "./phone";

const uuid = z.string().uuid();
const emailAddress = z
  .string()
  .trim()
  .max(254)
  .email()
  .transform((value) => value.toLowerCase());
const optionalEmail = z.union([emailAddress, z.literal(""), z.null()]).optional();
const phone = z.string().transform((value, context) => {
  const canonical = canonicalizeHomeJourneyPhone(value);
  if (canonical === null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide a valid phone number, including its country code.",
    });
    return z.NEVER;
  }
  return canonical;
});
const optionalPhone = z
  .union([phone, z.literal(""), z.null()])
  .optional();

export const homeJourneyLeadSchema = z
  .object({
    lead_type: z.enum(["search", "property"]),
    intent: z.enum(["rent", "sale"]).default("rent"),
    listing_id: uuid.nullish(),
    name: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
    email: optionalEmail,
    phone: optionalPhone,
    message: z.string().trim().max(2000).nullish(),
    criteria: z.record(z.unknown()).default({}),
  })
  .superRefine((value, context) => {
    if (!value.email && !value.phone) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Provide an email address or phone number.",
      });
    }
    if (value.lead_type === "property") {
      if (value.intent !== "sale" || !value.listing_id) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["listing_id"],
          message: "A property lead needs an active sale listing.",
        });
      }
    } else if (value.listing_id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["listing_id"],
        message: "A search lead cannot be attached to a listing.",
      });
    }
    const criteriaIntent = value.criteria.intent;
    if (criteriaIntent !== undefined && criteriaIntent !== value.intent) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["criteria"],
        message: "The criteria intent must match the lead intent.",
      });
    }
    if (JSON.stringify(value.criteria).length > 12_000) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["criteria"],
        message: "The search criteria are too large.",
      });
    }
  });

export type HomeJourneyLeadInput = z.infer<typeof homeJourneyLeadSchema>;

export const homeJourneyLeadResultSchema = z.object({
  status: z.enum(["created", "invalid", "unavailable", "rate_limited"]),
  id: uuid.optional(),
});
