"use server";

import { revalidatePath } from "next/cache";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  rentNoticeChannel,
  rentNotices,
  rentUpdatesPath,
  type RentNoticeChannel,
} from "./model";

export type DeliveryState = {
  savedChannel?: RentNoticeChannel;
  error?: string;
};

export async function saveRentDelivery(
  _previous: DeliveryState,
  fields: FormData,
): Promise<DeliveryState> {
  const values = fields.getAll("channel");
  const selection = rentNoticeChannel.safeParse(
    values.length === 1 ? values[0] : null,
  );
  if (!selection.success) return { error: "Choose one delivery option." };

  try {
    const { data, error: authError } = await (
      await createClient()
    ).auth.getUser();
    if (authError || !data.user)
      return { error: "Sign in to change your delivery settings." };

    const channel = selection.data;
    if (
      channel !== "in_app" &&
      !enabledRentNoticeChannels().includes(channel)
    ) {
      return {
        error: "That option is unavailable right now. Choose another option.",
      };
    }

    const { data: result, error } = await createAdminClient().rpc(
      "set_my_rent_notice_channel",
      {
        p_actor_id: data.user.id,
        p_channel: channel,
      },
    );
    if (error) return { error: "Couldn’t save your choice. Try again." };
    if (!result)
      return {
        error:
          "That option is unavailable for this account. Reload to see your choices.",
      };
    const saved = rentNotices.safeParse(result);
    if (!saved.success || saved.data.channel !== channel) {
      return {
        error: "Couldn’t confirm your choice. Reload to check your settings.",
      };
    }

    revalidatePath(rentUpdatesPath);
    return { savedChannel: channel };
  } catch {
    return { error: "Couldn’t save your choice. Try again." };
  }
}
