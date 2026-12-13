import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageSquareText } from "lucide-react";
import {
  getSocialBufferChannels,
  socialMediaUrlSchema,
  socialPublishingIsConfigured,
} from "@/lib/social-publishing/channels";
import styles from "../../announcements/announcements.module.css";
import { readSocialPublicationPost } from "../data";
import { CancelSocialPost, ScheduleSocialPost } from "../SocialPostForms";
import {
  socialPostDate,
  socialPostHref,
  socialPostStatusLabel,
  socialPostsPath,
} from "../social-post-view";

export const metadata: Metadata = { title: "Social post | MitaSafi Admin" };

export default async function SocialPostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await readSocialPublicationPost(id);
  if (result.kind === "missing") notFound();

  const back = (
    <Link className={styles.textLink} href={socialPostsPath} prefetch={false}>
      Back to social posts
    </Link>
  );
  if (result.kind === "unavailable")
    return (
      <section className={styles.workspace}>
        {back}
        <header className={styles.heading}>
          <h1>Social post unavailable</h1>
        </header>
        <a className={styles.textLink} href={socialPostHref(id)}>
          Try again
        </a>
      </section>
    );

  const { post } = result;
  const channel = getSocialBufferChannels().find(
    (item) => item.id === post.channel_id,
  );
  const image = socialMediaUrlSchema.safeParse(post.media_url);
  const status = post.status;
  const failureCode =
    post.error_code && /^[\w-]{1,64}$/.test(post.error_code)
      ? post.error_code
      : null;
  return (
    <section className={styles.workspace}>
      {back}
      <header className={styles.queueHeader}>
        <div className={styles.heading}>
          <h1>Social post</h1>
          <p>
            <span className={styles.status} data-status={status}>
              {socialPostStatusLabel(status)}
            </span>{" "}
            · {channel?.label ?? "Unavailable channel"}
          </p>
        </div>
        {status === "draft" && (
          <Link
            className={styles.secondary}
            href={`${socialPostHref(id)}/edit`}
            prefetch={false}
          >
            Edit draft
          </Link>
        )}
      </header>

      <div className={styles.caseGrid}>
        <section
          className={styles.panel}
          aria-labelledby="social-preview-heading"
        >
          <h2 id="social-preview-heading">Saved post</h2>
          <div className={styles.preview}>
            <MessageSquareText size={19} aria-hidden="true" />
            <div>
              <strong>{channel?.label ?? "Unavailable channel"}</strong>
              <p>{post.text}</p>
            </div>
          </div>
          {image.success && (
            <a
              className={styles.textLink}
              href={image.data}
              target="_blank"
              rel="noreferrer"
            >
              Open attached image (new tab)
            </a>
          )}
        </section>
        <section
          className={styles.panel}
          aria-labelledby="social-delivery-heading"
        >
          <h2 id="social-delivery-heading">Publishing</h2>
          {channel &&
            (status === "draft" || status === "scheduled") &&
            !socialPublishingIsConfigured() && (
              <p className={styles.hint} role="status">
                Automatic delivery is paused in this environment.
              </p>
            )}
          {status === "draft" && !channel && (
            <p className={styles.error}>
              This destination is unavailable. Edit the draft and choose a
              configured channel.
            </p>
          )}
          {status === "draft" && channel?.requiresImage && !image.success && (
            <p className={styles.error}>
              This channel requires an image. Edit the draft to add one before
              scheduling.
            </p>
          )}
          {status === "draft" &&
            channel &&
            (!channel.requiresImage || image.success) && (
              <ScheduleSocialPost id={id} version={post.updated_at} />
            )}
          {post.scheduled_at && (
            <p>
              Planned publish time:{" "}
              <time dateTime={post.scheduled_at}>
                {socialPostDate(post.scheduled_at)}
              </time>
            </p>
          )}
          {status === "processing" && (
            <p className={styles.hint}>The post is being sent to Buffer.</p>
          )}
          {status === "submitted" && (
            <p className={styles.hint}>
              Buffer accepted this post. Check the destination in Buffer for
              publication status.
            </p>
          )}
          {status === "failed" && (
            <p className={styles.error}>
              Publishing failed. Check the delivery code and the destination in
              Buffer before creating a replacement.
            </p>
          )}
          {status === "needs_review" && (
            <p className={styles.error}>
              Check the channel in Buffer for this post before scheduling a
              replacement.
            </p>
          )}
          {failureCode &&
            (status === "failed" || status === "needs_review") && (
              <p className={styles.hint}>
                Delivery code <code>{failureCode}</code>
              </p>
            )}
          {post.remote_post_id && (
            <p className={styles.hint}>
              Buffer reference <code>{post.remote_post_id}</code>
            </p>
          )}
          {(status === "draft" || status === "scheduled") && (
            <CancelSocialPost
              id={id}
              status={status}
              version={post.updated_at}
            />
          )}
          {(status === "scheduled" || status === "processing") && (
            <a className={styles.textLink} href={socialPostHref(id)}>
              Refresh status
            </a>
          )}
        </section>
      </div>
    </section>
  );
}
