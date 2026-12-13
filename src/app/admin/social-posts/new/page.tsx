import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getSocialBufferChannels,
  socialPostTextMaxLength,
} from "@/lib/social-publishing/channels";
import styles from "../../announcements/announcements.module.css";
import { SocialPostEditor } from "../SocialPostForms";
import { socialPostsPath } from "../social-post-view";

export const metadata: Metadata = { title: "New social post | MitaSafi Admin" };

export default async function NewSocialPostPage() {
  const { userId } = await requireAdmin();

  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <Link className={styles.textLink} href={socialPostsPath}>
          Back to social posts
        </Link>
        <h1>New social post draft</h1>
      </header>
      {userId ? (
        <SocialPostEditor
          id={randomUUID()}
          version={null}
          channels={getSocialBufferChannels()}
          textLimit={socialPostTextMaxLength}
        />
      ) : (
        <p role="alert">
          Your admin session couldn’t be verified. Sign in again.
        </p>
      )}
    </section>
  );
}
