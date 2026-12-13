/** @jest-environment node */

import { getBufferPostStatus, submitBufferPost } from "./buffer";

jest.mock("server-only", () => ({}), { virtual: true });

const graphql = "https://api.buffer.com";
const uploads = "https://uploads.buffer.com/uploads/url";
const token = "buffer-test-token";
const content = {
  channelId: "channel-1",
  text: "Approved fixture",
  mediaUrl: null,
};

function channel(service: string, type = "account") {
  return Response.json({
    data: {
      channel: {
        id: "channel-1",
        organizationId: "org-1",
        service,
        type,
        isDisconnected: false,
        isLocked: false,
        isQueuePaused: false,
      },
    },
  });
}

function accepted(id = "remote-1") {
  return Response.json({
    data: {
      createPost: {
        __typename: "PostActionSuccess",
        post: { id },
      },
    },
  });
}

afterEach(() => jest.restoreAllMocks());

it("passes approved text as variables to Buffer and returns its receipt", async () => {
  const fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel("facebook", "page"))
    .mockResolvedValueOnce(accepted());

  await expect(submitBufferPost(token, content)).resolves.toEqual({
    outcome: "submitted",
    remotePostId: "remote-1",
  });
  expect(fetchMock.mock.calls[1][0]).toBe(graphql);
  const options = fetchMock.mock.calls[1][1];
  const body = JSON.parse(String(options?.body));
  expect(options).toMatchObject({
    redirect: "error",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(body.query).not.toContain(content.text);
  expect(body.variables.input).toEqual({
    text: content.text,
    channelId: content.channelId,
    schedulingType: "automatic",
    mode: "shareNow",
    needsApproval: false,
    assets: [],
    metadata: { facebook: { type: "post", annotations: [] } },
  });
});

it("uploads a public image and attaches its asset ID to an Instagram feed post", async () => {
  const mediaUrl = "https://example.com/approved.jpg";
  const fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel("instagram", "business"))
    .mockResolvedValueOnce(
      Response.json({ id: "asset-1", type: "image", status: "ready" }),
    )
    .mockResolvedValueOnce(accepted());

  await expect(
    submitBufferPost(token, { ...content, mediaUrl }),
  ).resolves.toMatchObject({ outcome: "submitted" });
  expect(fetchMock.mock.calls[1][0]).toBe(uploads);
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
    url: mediaUrl,
    metadata: { name: "social-image.jpg", organizationId: "org-1" },
  });
  expect(
    JSON.parse(String(fetchMock.mock.calls[2][1]?.body)).variables.input,
  ).toMatchObject({
    assets: [{ image: { id: "asset-1" } }],
    metadata: { instagram: { type: "post", shouldShareToFeed: true } },
  });
});

it("does not attempt a post when an upload fails", async () => {
  const fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel("instagram", "business"))
    .mockResolvedValueOnce(
      Response.json({ error: "internal report" }, { status: 422 }),
    );

  await expect(
    submitBufferPost(token, {
      ...content,
      mediaUrl: "https://example.com/approved.jpg",
    }),
  ).resolves.toEqual({
    outcome: "failed",
    errorCode: "buffer_image_unavailable",
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("checks a processing upload once and sends only after the asset is ready", async () => {
  jest.useFakeTimers();
  try {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(channel("linkedin"))
      .mockResolvedValueOnce(
        Response.json({ id: "asset-1", status: "processing" }, { status: 202 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          data: {
            assets: {
              edges: [
                { node: { id: "asset-1", type: "image", status: "ready" } },
              ],
            },
          },
        }),
      )
      .mockResolvedValueOnce(accepted());
    const result = submitBufferPost(token, {
      ...content,
      mediaUrl: "https://example.com/approved.jpg",
    });

    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({
      outcome: "submitted",
      remotePostId: "remote-1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  } finally {
    jest.useRealTimers();
  }
});

it.each([
  ["instagram", "profile"],
  ["facebook", "group"],
])("does not automate notification-only %s %s", async (service, type) => {
  const fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel(service, type));

  await expect(submitBufferPost(token, content)).resolves.toEqual({
    outcome: "failed",
    errorCode: "buffer_channel_unsupported",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("marks an uncertain create response for review without sending twice", async () => {
  const fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel("linkedin"))
    .mockRejectedValueOnce(new Error("timed out after accepting the write"));

  await expect(submitBufferPost(token, content)).resolves.toEqual({
    outcome: "needs_review",
    errorCode: "buffer_outcome_unknown",
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("records a typed Buffer rejection without storing its raw error", async () => {
  jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(channel("linkedin"))
    .mockResolvedValueOnce(
      Response.json({
        data: {
          createPost: {
            __typename: "InvalidInputError",
            message: "raw fixture",
          },
        },
      }),
    );

  await expect(submitBufferPost(token, content)).resolves.toEqual({
    outcome: "failed",
    errorCode: "buffer_rejected",
  });
});

it.each([
  ["sending", "automatic", null, "pending"],
  ["sent", "automatic", null, "published"],
  ["sent", "notification", "notified", "pending"],
  ["sent", "notification", "markedAsPublished", "published"],
  ["error", "automatic", null, "failed"],
])(
  "interprets Buffer status %s for %s publishing (%s)",
  async (status, schedulingType, notificationStatus, outcome) => {
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        data: {
          post: { id: "remote-1", status, schedulingType, notificationStatus },
        },
      }),
    );

    await expect(getBufferPostStatus(token, "remote-1")).resolves.toBe(outcome);
    expect(
      JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).variables,
    ).toEqual({ input: { id: "remote-1" } });
  },
);
