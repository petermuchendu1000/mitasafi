import "server-only";

import { isIP } from "node:net";
import { z } from "zod";

export const socialPostTextMaxLength = 3000;

const imageExtension = /\.(?:avif|gif|heic|heif|hif|jfif|jpe?g|png|webp)$/i;

export const socialMediaUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((input) => {
    try {
      const url = new URL(input);
      const host = url.hostname.replace(/\.$/, "");
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        host.includes(".") &&
        isIP(host.replace(/^\[|\]$/g, "")) === 0 &&
        !/\.(?:localhost|local|internal|lan)$/i.test(host) &&
        imageExtension.test(url.pathname)
      );
    } catch {
      return false;
    }
  }, "Enter a public HTTPS URL that links directly to an image file.");

export const socialBufferChannelSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_:-]{1,128}$/),
  label: z.string().trim().min(1).max(100),
  requiresImage: z.boolean().default(false),
});

export type SocialBufferChannel = z.infer<typeof socialBufferChannelSchema>;

const channelList = z.array(socialBufferChannelSchema).refine((channels) => {
  return new Set(channels.map(({ id }) => id)).size === channels.length;
});

export function getSocialBufferChannels(): SocialBufferChannel[] {
  const configured = process.env.SOCIAL_BUFFER_CHANNELS;
  if (!configured) return [];

  try {
    const result = channelList.safeParse(JSON.parse(configured));
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

export function getSocialPublicationConfig() {
  if (process.env.SOCIAL_PUBLISHING_ENABLED !== "true") return null;

  const token = process.env.BUFFER_API_TOKEN?.trim();
  const channels = getSocialBufferChannels();
  return token && channels.length > 0 ? { token, channels } : null;
}

export function socialPublishingIsConfigured(): boolean {
  return getSocialPublicationConfig() !== null;
}
