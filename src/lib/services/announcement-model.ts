import { z } from "zod";

export const announcementTitleLimit = 100;
export const announcementMessageLimit = 1200;
export const announcementPageSize = 20;

const audienceValues = [
  "all",
  "customer",
  "provider",
  "landlord",
  "tenant",
] as const;
const statusValues = ["draft", "published", "archived"] as const;

export const announcementAudienceSchema = z.enum(audienceValues, {
  errorMap: () => ({ message: "Choose an audience." }),
});
export const announcementStatusSchema = z.enum(statusValues);
export const announcementFilterStatusSchema = announcementStatusSchema.or(
  z.literal("all"),
);

export type AnnouncementAudience = z.infer<typeof announcementAudienceSchema>;
export type AnnouncementStatus = z.infer<typeof announcementStatusSchema>;
export type AnnouncementFilters = {
  status: z.infer<typeof announcementFilterStatusSchema>;
  page: number;
};

export const announcementAudiences = [
  { value: "all", label: "All marketplace accounts" },
  { value: "customer", label: "Customer accounts" },
  { value: "provider", label: "Service providers" },
  { value: "landlord", label: "Landlords" },
  { value: "tenant", label: "Tenants" },
] as const satisfies readonly { value: AnnouncementAudience; label: string }[];

export const announcementStatuses = [
  { value: "draft", label: "Drafts" },
  { value: "published", label: "Published" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
] as const satisfies readonly {
  value: AnnouncementFilters["status"];
  label: string;
}[];

const maximumPage = 50_000;

export const announcementFilterSchema = z.object({
  status: announcementFilterStatusSchema,
  page: z.number().int().min(1).max(maximumPage),
});

export function readAnnouncementFilters(query: {
  status?: unknown;
  page?: unknown;
}): AnnouncementFilters {
  const status = announcementFilterStatusSchema.safeParse(query.status);
  const page =
    typeof query.page === "string" && /^\d{1,6}$/.test(query.page)
      ? Number(query.page)
      : 1;
  return {
    status: status.success ? status.data : "draft",
    page: page > 0 && page <= maximumPage ? page : 1,
  };
}

function isPlainText(value: string, multiline: boolean) {
  return Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    if (point === 0x2028 || point === 0x2029) return multiline;
    return (
      (point >= 32 &&
        !(point >= 127 && point <= 159) &&
        !(point >= 0xd800 && point <= 0xdfff)) ||
      (multiline && (point === 10 || point === 9))
    );
  });
}

function draftText(label: string, limit: number, multiline = false) {
  return z
    .string({ message: `Enter the ${label}.` })
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .refine((value) => value.length > 0, `Enter the ${label}.`)
    .refine(
      (value) => Array.from(value).length <= limit,
      `Use ${limit.toLocaleString("en-KE")} characters or fewer.`,
    )
    .refine(
      (value) => isPlainText(value, multiline),
      multiline
        ? "Use plain text for the message."
        : "Use a title on one line.",
    );
}

export const announcementDraftSchema = z.object({
  title: draftText("title", announcementTitleLimit),
  message: draftText("message", announcementMessageLimit, true),
  audience: announcementAudienceSchema,
});

export type AnnouncementDraftInput = z.infer<typeof announcementDraftSchema>;
