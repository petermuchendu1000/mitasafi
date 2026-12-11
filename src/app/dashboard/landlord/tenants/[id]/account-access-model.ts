import { z } from "zod";

const expiry = z.string().datetime({ offset: true });

export const inviteRecipientEmail = z
  .string()
  .trim()
  .email()
  .max(254)
  .toLowerCase();

export const tenantAccountAccess = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unlinked") }),
  z.object({ status: z.literal("linked") }),
  z.object({
    status: z.literal("invited"),
    invite_email: z.string().min(3).max(254),
    expires_at: expiry,
  }),
]);

export const issuedTenantInvite = z.object({
  status: z.literal("issued"),
  code: z.string().regex(/^[A-Z2-9]{4}(?:-[A-Z2-9]{4}){3}$/),
  expires_at: expiry,
});

export type TenantAccountAccess = z.infer<typeof tenantAccountAccess>;

export type TenantAccountActionState = {
  access?: TenantAccountAccess;
  code?: string;
  notice?: string;
  error?: string;
  emailError?: boolean;
};
