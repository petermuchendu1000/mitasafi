import { z } from "zod";

export const rentUpdatesPath = "/dashboard/rent/updates";

export const rentNoticeChannel = z.enum(["in_app", "email", "sms", "whatsapp"]);
export type RentNoticeChannel = z.infer<typeof rentNoticeChannel>;

export const rentNoticeChannelLabels: Record<RentNoticeChannel, string> = {
  in_app: "In MitaSafi only",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

export const rentNotices = z.object({
  channel: rentNoticeChannel,
  available_channels: z.array(rentNoticeChannel).max(4),
  notices: z
    .array(
      z.object({
        id: z.string().uuid(),
        kind: z.enum(["due_soon", "due_today", "overdue", "receipt"]),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        amount: z.number().finite().positive(),
        currency: z.string().regex(/^[A-Z]{3}$/),
        due_on: z.string().date().nullish(),
        attempt_id: z.string().uuid().nullish(),
        payment_plan: z.boolean().optional(),
        unit_label: z.string().max(200).nullish(),
        created_at: z.string().datetime({ offset: true }),
      }),
    )
    .max(50),
});

export type RentNotice = z.infer<typeof rentNotices>["notices"][number];
