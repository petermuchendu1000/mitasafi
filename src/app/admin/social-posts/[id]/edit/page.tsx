import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  getSocialBufferChannels,
  socialPostTextMaxLength,
} from "@/lib/social-publishing/channels";
import styles from "../../../announcements/announcements.module.css";
import { readSocialPublicationPost } from "../../data";
import { SocialPostEditor } from "../../SocialPostForms";
import { socialPostHref } from "../../social-post-view";

export const metadata: Metadata = {
  title: "Edit social post draft | MitaSafi Admin",
};

export default async function EditSocialPostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await readSocialPublicationPost(id);
  if (result.kind === "missing") notFound();
  if (result.kind === "found" && result.post.status !== "draft")
    redirect(socialPostHref(id));

  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <Link className={styles.textLink} href={socialPostHref(id)}>
          Back to social post
        </Link>
        <h1>Edit social post draft</h1>
      </header>
      {result.kind === "found" ? (
        <SocialPostEditor
          id={id}
          version={result.post.updated_at}
          channels={getSocialBufferChannels()}
          textLimit={socialPostTextMaxLength}
          initial={{
            channel: result.post.channel_id,
            text: result.post.text,
            media: result.post.media_url,
          }}
        />
      ) : (
        <p role="alert">
          Couldn’t load the draft. Return to the saved post to try again.
        </p>
      )}
    </section>
  );
}
