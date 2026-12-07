"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  archiveAdminAnnouncement,
  publishAdminAnnouncement,
  saveAdminAnnouncement,
} from "@/lib/services/admin-announcements";
import { announcementDraftSchema } from "@/lib/services/announcement-model";
import { announcementCaseHref, announcementsPath } from "./announcement-view";

export type AnnouncementActionState = {
  error?: string;
  fields?: Partial<Record<"title" | "message" | "audience", string>>;
  reload?: boolean;
};

function refresh(id: string) {
  revalidatePath(announcementsPath);
  revalidatePath(announcementCaseHref(id));
}

export async function saveAnnouncement(
  id: string,
  version: string | null,
  _previous: AnnouncementActionState,
  form: FormData,
): Promise<AnnouncementActionState> {
  const draft = announcementDraftSchema.safeParse({
    title: form.get("title"),
    message: form.get("message"),
    audience: form.get("audience"),
  });
  if (!draft.success) {
    const errors = draft.error.flatten().fieldErrors;
    return {
      fields: {
        title: errors.title?.[0],
        message: errors.message?.[0],
        audience: errors.audience?.[0],
      },
    };
  }

  const result = await saveAdminAnnouncement(id, draft.data, version);
  if (
    (result.outcome === "created" ||
      result.outcome === "updated" ||
      result.outcome === "unchanged") &&
    result.id
  ) {
    refresh(result.id);
    redirect(announcementCaseHref(result.id));
  }
  if (["stale", "invalid_state", "not_found"].includes(result.outcome)) {
    return {
      error: "This draft changed. Reload it before saving again.",
      reload: true,
    };
  }
  return { error: "Couldn’t confirm the save. Try again with the same draft." };
}

export async function publishAnnouncement(
  id: string,
  version: string,
  expectedRecipients: number,
  _previous: AnnouncementActionState,
  form: FormData,
): Promise<AnnouncementActionState> {
  if (form.get("confirm") !== "yes")
    return {
      error: "Confirm that you reviewed the saved message and audience.",
    };
  const result = await publishAdminAnnouncement(
    id,
    version,
    expectedRecipients,
  );
  switch (result.outcome) {
    case "published":
    case "unchanged":
      refresh(id);
      revalidatePath("/dashboard/notifications");
      redirect(announcementCaseHref(id));
    case "audience_changed":
    case "no_recipients":
      return {
        error: "The audience changed. Refresh the count before publishing.",
        reload: true,
      };
    case "stale":
    case "invalid_state":
    case "not_found":
      return {
        error: "This announcement changed. Reload it before publishing.",
        reload: true,
      };
    default:
      return {
        error:
          "Couldn’t confirm publication. Reload and check the status before trying again.",
        reload: true,
      };
  }
}

export async function archiveAnnouncement(
  id: string,
  version: string,
  _previous: AnnouncementActionState,
  form: FormData,
): Promise<AnnouncementActionState> {
  if (form.get("archive") !== "yes")
    return { error: "Confirm the archive action." };
  const result = await archiveAdminAnnouncement(id, version);
  if (result.outcome === "archived" || result.outcome === "unchanged") {
    refresh(id);
    redirect(announcementCaseHref(id));
  }
  return {
    error: "Couldn’t confirm the archive. Reload and check the current status.",
    reload: true,
  };
}
