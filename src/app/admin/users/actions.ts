"use server";

import { revalidatePath } from "next/cache";
import {
  adminUserHref,
  adminUsersPath,
} from "@/lib/services/admin-user-directory-model";
import {
  manageAdminUserSignIn,
  saveAdminUserNote,
} from "@/lib/services/admin-users";

type ActionResult =
  | { ok: true }
  | { ok: false; error: string; stale?: boolean };

export async function changeAdminUserSignIn(
  userId: string,
  input: {
    action: "block" | "restore";
    days?: 1 | 7 | 30;
    expectedVersion: string | null;
    reason: string;
  },
): Promise<ActionResult> {
  const outcome = await manageAdminUserSignIn(userId, input);
  switch (outcome) {
    case "ok":
      revalidatePath(adminUsersPath);
      revalidatePath(adminUserHref(userId));
      return { ok: true };
    case "stale":
      return {
        ok: false,
        stale: true,
        error: "This account changed. Reload the account before trying again.",
      };
    case "protected":
      return {
        ok: false,
        error: "Sign-in controls are unavailable for this account.",
      };
    case "unmanaged":
      return {
        ok: false,
        error: "This account has a sign-in restriction managed elsewhere.",
      };
    case "invalid":
      return {
        ok: false,
        error:
          "Choose a valid sign-in action and enter a reason of up to 500 characters.",
      };
    default:
      return { ok: false, error: "Couldn’t change sign-in access. Try again." };
  }
}

export async function addAdminUserNote(
  userId: string,
  note: string,
): Promise<ActionResult> {
  const outcome = await saveAdminUserNote(userId, note);
  switch (outcome) {
    case "ok":
      revalidatePath(adminUserHref(userId));
      return { ok: true };
    case "invalid":
      return { ok: false, error: "Enter a note of up to 500 characters." };
    default:
      return { ok: false, error: "Couldn’t save the support note. Try again." };
  }
}
