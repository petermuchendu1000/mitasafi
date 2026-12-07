import "server-only";

import { z } from "zod";
import { getCachedUser } from "@/lib/cache/queries";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountDataSections, type AccountDataSection } from "./options";

const section = z.enum(accountDataSections);
const calendarDate = z
  .string()
  .date()
  .refine((date) => date >= "0001-01-01");

export const exportSelection = z
  .object({
    sections: z
      .array(section)
      .min(1)
      .max(accountDataSections.length)
      .refine((values) => new Set(values).size === values.length),
    from: calendarDate.optional(),
    to: calendarDate.optional(),
  })
  .strict()
  .refine(({ from, to }) => !from || !to || from <= to);

export async function getAccountDataOwner() {
  const { user, error } = await getCachedUser();
  return error || user?.is_anonymous ? null : sanitizeUUID(user?.id);
}

export async function getAvailableAccountDataSections(
  userId: string,
): Promise<AccountDataSection[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .rpc("account_data_export_sections", { p_user_id: userId })
      .abortSignal(AbortSignal.timeout(5_000));
    const result = z
      .array(section)
      .min(1)
      .max(accountDataSections.length)
      .safeParse(data);
    return error || !result.success ? null : result.data;
  } catch {
    return null;
  }
}

const exportArchive = z.object({
  format_version: z.literal(1),
  generated_at: z.string().datetime({ offset: true }),
  activity_dates: z.object({
    from: calendarDate.nullable(),
    to: calendarDate.nullable(),
    time_zone: z.literal("Africa/Nairobi"),
  }),
  sections: z.record(section, z.record(z.string(), z.unknown())),
});

export async function buildAccountDataFile(
  userId: string,
  input: z.infer<typeof exportSelection>,
) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("build_account_data_export", {
        p_user_id: userId,
        p_sections: input.sections,
        p_from: input.from,
        p_to: input.to,
      })
      .abortSignal(AbortSignal.timeout(15_000));
    if (error) {
      if (error.code === "54000") return { kind: "too_large" } as const;
      if (error.code === "22023") return { kind: "invalid" } as const;
      return { kind: "error" } as const;
    }
    if (data === null) return { kind: "unavailable" } as const;

    const archive = exportArchive.safeParse(data);
    if (
      !archive.success ||
      Object.keys(archive.data.sections).length !== input.sections.length ||
      input.sections.some(
        (key) => !Object.hasOwn(archive.data.sections, key),
      ) ||
      archive.data.activity_dates.from !== (input.from ?? null) ||
      archive.data.activity_dates.to !== (input.to ?? null)
    )
      return { kind: "error" } as const;
    return { kind: "ready", archive: archive.data } as const;
  } catch {
    return { kind: "error" } as const;
  }
}
