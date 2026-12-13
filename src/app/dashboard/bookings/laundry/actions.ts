"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { weeklyLaundryPath } from "@/lib/booking/weekly-laundry";
import { setWeeklyLaundryPauseForCustomer } from "@/lib/services/weekly-laundry";
import { createClient } from "@/lib/supabase/server";

export async function changeWeeklyLaundryPause(seriesId: string, paused: boolean) {
  if (!z.string().uuid().safeParse(seriesId).success || typeof paused !== "boolean") {
    return "not_found" as const;
  }
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return "signed_out" as const;

  const outcome = await setWeeklyLaundryPauseForCustomer(user.id, seriesId, paused);
  if (outcome === "paused" || outcome === "resumed" || outcome === "finished") {
    revalidatePath(weeklyLaundryPath);
  }
  return outcome;
}
