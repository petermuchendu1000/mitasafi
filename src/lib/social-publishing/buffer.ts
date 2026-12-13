import "server-only";

import { z } from "zod";
import { socialMediaUrlSchema } from "./channels";

const apiUrl = "https://api.buffer.com";
const mediaUploadUrl = "https://uploads.buffer.com/uploads/url";
const apiTimeoutMs = 6500;

const getChannel = `query SocialChannel($input: ChannelInput!) {
  channel(input: $input) { id organizationId service type isDisconnected isLocked isQueuePaused }
}`;

const getImageAsset = `query SocialImage($input: AssetsInput!) {
  assets(input: $input) { edges { node { id status type } } }
}`;

const createPost = `mutation SubmitSocialPost($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id } }
    ... on MutationError { message }
  }
}`;

const getPost = `query SocialPostStatus($input: PostInput!) {
  post(input: $input) { id status schedulingType notificationStatus }
}`;

const channelResponse = z.object({
  data: z.object({
    channel: z.object({
      id: z.string(),
      organizationId: z.string().min(1),
      service: z.string(),
      type: z.string(),
      isDisconnected: z.boolean(),
      isLocked: z.boolean(),
      isQueuePaused: z.boolean(),
    }),
  }),
});

const assetId = z.string().trim().min(1).max(200);
const uploadResponse = z.object({
  id: assetId,
  status: z.string(),
  type: z.string().optional(),
});

const assetStatusResponse = z.object({
  data: z.object({
    assets: z.object({
      edges: z.array(z.object({ node: uploadResponse })),
    }),
  }),
});

const remotePostId = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);
const createdPostResponse = z.object({
  data: z.object({
    createPost: z.object({
      __typename: z.literal("PostActionSuccess"),
      post: z.object({ id: remotePostId }),
    }),
  }),
});

const rejectedPostResponse = z.object({
  data: z.object({
    createPost: z.object({
      __typename: z.string(),
      message: z.string(),
    }),
  }),
});

const errorResponse = z.object({
  errors: z
    .array(
      z.object({
        extensions: z.object({ code: z.string() }).optional(),
      }),
    )
    .nonempty(),
});

const rejectedBeforePublish = new Set([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "INSUFFICIENT_SCOPE",
  "NOT_FOUND",
  "RATE_LIMIT_EXCEEDED",
  "GRAPHQL_VALIDATION_FAILED",
]);

const postStatusResponse = z.object({
  data: z.object({
    post: z.object({
      id: remotePostId,
      status: z.enum([
        "draft",
        "needs_approval",
        "scheduled",
        "sending",
        "sent",
        "error",
      ]),
      schedulingType: z.enum(["automatic", "notification"]).nullable(),
      notificationStatus: z.string().nullable(),
    }),
  }),
});

type BufferResponse = { status: number; data: unknown };

async function bufferRequest(
  endpoint: typeof apiUrl | typeof mediaUploadUrl,
  token: string,
  body: object,
): Promise<BufferResponse | null> {
  try {
    const upload = endpoint === mediaUploadUrl;
    const response = await fetch(endpoint, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(upload && { Prefer: "wait=8" }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(upload ? 10000 : apiTimeoutMs),
    });

    return {
      status: response.status,
      data: await response.json().catch(() => null),
    };
  } catch {
    return null;
  }
}

function succeeded(
  response: BufferResponse | null,
): response is BufferResponse {
  return response !== null && response.status >= 200 && response.status < 300;
}

async function uploadImage(
  token: string,
  organizationId: string,
  mediaUrl: string,
) {
  if (!socialMediaUrlSchema.safeParse(mediaUrl).success) return null;
  const extension = new URL(mediaUrl).pathname.split(".").pop();
  const response = await bufferRequest(mediaUploadUrl, token, {
    url: mediaUrl,
    metadata: { name: `social-image.${extension}`, organizationId },
  });
  if (!succeeded(response)) return null;

  const asset = uploadResponse.safeParse(response.data);
  if (!asset.success) return null;
  if (asset.data.status === "ready")
    return asset.data.type === "image" ? asset.data.id : null;
  if (asset.data.status !== "processing") return null;

  // Buffer requests a five-second wait before the first status check.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const statusResponse = await bufferRequest(apiUrl, token, {
    query: getImageAsset,
    variables: { input: { organizationId, ids: [asset.data.id] } },
  });
  if (!succeeded(statusResponse)) return null;
  const status = assetStatusResponse.safeParse(statusResponse.data);
  const readyAsset =
    status.success &&
    status.data.data.assets.edges.some(
      ({ node }) =>
        node.id === asset.data.id &&
        node.status === "ready" &&
        node.type === "image",
    );
  return readyAsset ? asset.data.id : null;
}

const feedPostMetadata: Record<string, object> = {
  facebook: { facebook: { type: "post", annotations: [] } },
  instagram: { instagram: { type: "post", shouldShareToFeed: true } },
  linkedin: {},
  twitter: {},
  threads: {},
  bluesky: {},
  mastodon: {},
  substack: {},
};

export type BufferSubmission =
  | { outcome: "submitted"; remotePostId: string }
  | { outcome: "failed" | "needs_review"; errorCode: string };

export async function submitBufferPost(
  token: string,
  {
    channelId,
    text,
    mediaUrl,
  }: { channelId: string; text: string; mediaUrl: string | null },
): Promise<BufferSubmission> {
  const account = await bufferRequest(apiUrl, token, {
    query: getChannel,
    variables: { input: { id: channelId } },
  });
  const parsed = channelResponse.safeParse(account?.data);
  if (
    !succeeded(account) ||
    !parsed.success ||
    parsed.data.data.channel.id !== channelId
  ) {
    return { outcome: "failed", errorCode: "buffer_channel_unavailable" };
  }
  const channel = parsed.data.data.channel;
  if (channel.isDisconnected || channel.isLocked || channel.isQueuePaused) {
    return { outcome: "failed", errorCode: "buffer_channel_unavailable" };
  }
  if (
    !Object.hasOwn(feedPostMetadata, channel.service) ||
    (channel.service === "facebook" && channel.type !== "page") ||
    (channel.service === "instagram" && channel.type === "profile")
  ) {
    return { outcome: "failed", errorCode: "buffer_channel_unsupported" };
  }
  if (channel.service === "instagram" && !mediaUrl) {
    return { outcome: "failed", errorCode: "image_required" };
  }

  const imageId =
    mediaUrl && (await uploadImage(token, channel.organizationId, mediaUrl));
  if (mediaUrl && !imageId)
    return { outcome: "failed", errorCode: "buffer_image_unavailable" };

  const response = await bufferRequest(apiUrl, token, {
    query: createPost,
    variables: {
      input: {
        text,
        channelId,
        schedulingType: "automatic",
        mode: "shareNow",
        needsApproval: false,
        assets: imageId ? [{ image: { id: imageId } }] : [],
        metadata: feedPostMetadata[channel.service],
      },
    },
  });

  const accepted = createdPostResponse.safeParse(response?.data);
  if (accepted.success) {
    return {
      outcome: "submitted",
      remotePostId: accepted.data.data.createPost.post.id,
    };
  }

  const rejected = rejectedPostResponse.safeParse(response?.data);
  const errors = errorResponse.safeParse(response?.data);
  if (
    (rejected.success &&
      rejected.data.data.createPost.__typename !== "PostActionSuccess") ||
    [401, 403, 429].some((status) => status === response?.status) ||
    (errors.success &&
      errors.data.errors.every(
        ({ extensions }) =>
          extensions && rejectedBeforePublish.has(extensions.code),
      ))
  ) {
    return { outcome: "failed", errorCode: "buffer_rejected" };
  }

  // The provider may have accepted a write even when its response is lost.
  return { outcome: "needs_review", errorCode: "buffer_outcome_unknown" };
}

export type BufferPublicationStatus =
  | "published"
  | "failed"
  | "pending"
  | "unavailable";

export async function getBufferPostStatus(
  token: string,
  remoteId: string,
): Promise<BufferPublicationStatus> {
  const response = await bufferRequest(apiUrl, token, {
    query: getPost,
    variables: { input: { id: remoteId } },
  });
  const parsed = postStatusResponse.safeParse(response?.data);
  if (
    !succeeded(response) ||
    !parsed.success ||
    parsed.data.data.post.id !== remoteId
  )
    return "unavailable";

  const post = parsed.data.data.post;
  if (post.status === "error") return "failed";
  if (
    post.status === "sent" &&
    (post.schedulingType === "automatic" ||
      post.notificationStatus === "markedAsPublished")
  )
    return "published";
  return "pending";
}
