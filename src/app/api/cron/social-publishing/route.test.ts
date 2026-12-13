/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import {
  getBufferPostStatus,
  submitBufferPost,
} from "@/lib/social-publishing/buffer";
import { POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/social-publishing/buffer", () => ({
  getBufferPostStatus: jest.fn(),
  submitBufferPost: jest.fn(),
}));

const secret = "test-cron-bearer";
const draftId = "4e003216-d09e-41be-9cd3-07cb30765f07";
const syncId = "ece40e4e-3162-4bc0-8765-d948ec4fc752";
const lease = "0561ad70-26ac-41bc-bf8e-c9187c82dd23";
const approvedChannel = "channel-1";
const approvedJob = {
  id: draftId,
  claim_token: lease,
  channel_id: approvedChannel,
  text: "Approved fixture",
  media_url: null,
};

const admin = jest.mocked(createAdminClient);
const submit = jest.mocked(submitBufferPost);
const status = jest.mocked(getBufferPostStatus);
const database = jest.fn();

function request(mode?: string, bearer: string | null = secret) {
  return new Request(
    `https://example.test/api/cron/social-publishing${mode ? `?mode=${mode}` : ""}`,
    {
      method: "POST",
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
    },
  );
}

function enablePublishing() {
  process.env.SOCIAL_PUBLISHING_ENABLED = "true";
  process.env.BUFFER_API_TOKEN = "test-provider-key";
  process.env.SOCIAL_BUFFER_CHANNELS = JSON.stringify([
    { id: approvedChannel, label: "Approved Page" },
  ]);
}

function mockDatabase(overrides: Record<string, unknown> = {}) {
  database.mockImplementation((rpc: string) => ({
    abortSignal: async () => ({
      data: Object.hasOwn(overrides, rpc) ? overrides[rpc] : true,
      error: null,
    }),
  }));
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(process, "env", { ...process.env, CRON_SECRET: secret });
  delete process.env.SOCIAL_PUBLISHING_ENABLED;
  delete process.env.BUFFER_API_TOKEN;
  delete process.env.SOCIAL_BUFFER_CHANNELS;
  admin.mockReturnValue({ rpc: database } as unknown as ReturnType<
    typeof createAdminClient
  >);
  mockDatabase();
});

afterEach(() => jest.restoreAllMocks());

it("rejects unauthorized and unknown modes before touching the queue", async () => {
  expect((await POST(request("dispatch", null))).status).toBe(401);
  expect((await POST(request("dispatch", "invalid"))).status).toBe(401);
  expect((await POST(request("other"))).status).toBe(400);
  expect(admin).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("defaults to a read-only preview even with live publishing configured", async () => {
  enablePublishing();
  mockDatabase({ count_due_social_publications: 2 });

  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({
    success: true,
    mode: "preview",
    enabled: true,
    due: 2,
  });
  expect(database.mock.calls).toEqual([["count_due_social_publications"]]);
  expect(submit).not.toHaveBeenCalled();
  expect(status).not.toHaveBeenCalled();
});

it("defaults to paused and rejects duplicate channel IDs in live configuration", async () => {
  expect((await POST(request("dispatch"))).status).toBe(503);

  enablePublishing();
  process.env.SOCIAL_BUFFER_CHANNELS = JSON.stringify([
    { id: approvedChannel, label: "One" },
    { id: approvedChannel, label: "Duplicate" },
  ]);
  expect((await POST(request("dispatch"))).status).toBe(503);
  expect(admin).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("records a new provider receipt as submitted and separately confirms an earlier publication", async () => {
  enablePublishing();
  mockDatabase({
    claim_social_publications: [approvedJob],
    get_social_publications_to_sync: [
      { id: syncId, remote_post_id: "prior-receipt" },
    ],
  });
  submit.mockResolvedValue({
    outcome: "submitted",
    remotePostId: "new-receipt",
  });
  status.mockResolvedValue("published");

  const response = await POST(request("dispatch"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    mode: "dispatch",
    submitted: 1,
    published: 1,
    failed: 0,
    needsReview: 0,
    pending: 0,
    errors: 0,
  });
  expect(database).toHaveBeenCalledWith("finish_social_publication", {
    p_id: draftId,
    p_claim_token: lease,
    p_outcome: "submitted",
    p_remote_post_id: "new-receipt",
    p_error_code: null,
  });
  expect(database).toHaveBeenCalledWith("sync_social_publication", {
    p_id: syncId,
    p_remote_post_id: "prior-receipt",
    p_outcome: "published",
    p_error_code: null,
  });
});

it("parks ambiguous submissions for operator review and does not resend them", async () => {
  enablePublishing();
  mockDatabase({
    claim_social_publications: [approvedJob],
    get_social_publications_to_sync: [],
  });
  submit.mockResolvedValue({
    outcome: "needs_review",
    errorCode: "buffer_outcome_unknown",
  });

  const first = await POST(request("dispatch"));
  expect(first.status).toBe(503);
  expect(await first.json()).toMatchObject({ success: false, needsReview: 1 });
  expect(database).toHaveBeenCalledWith("finish_social_publication", {
    p_id: draftId,
    p_claim_token: lease,
    p_outcome: "needs_review",
    p_remote_post_id: null,
    p_error_code: "buffer_outcome_unknown",
  });

  mockDatabase({
    claim_social_publications: [],
    get_social_publications_to_sync: [],
  });
  expect((await POST(request("dispatch"))).status).toBe(200);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("fails a removed destination closed without blocking an approved row in the same batch", async () => {
  enablePublishing();
  mockDatabase({
    claim_social_publications: [
      { ...approvedJob, id: syncId, channel_id: "removed-channel" },
      approvedJob,
    ],
    get_social_publications_to_sync: [],
  });
  submit.mockResolvedValue({
    outcome: "submitted",
    remotePostId: "new-receipt",
  });

  const response = await POST(request("dispatch"));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    success: false,
    submitted: 1,
    failed: 1,
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(database).toHaveBeenCalledWith("finish_social_publication", {
    p_id: syncId,
    p_claim_token: lease,
    p_outcome: "failed",
    p_remote_post_id: null,
    p_error_code: "channel_not_allowed",
  });
});

it("keeps an approved caption of Unicode characters within the configured character limit", async () => {
  enablePublishing();
  const text = "🎉".repeat(1600);
  mockDatabase({
    claim_social_publications: [{ ...approvedJob, text }],
    get_social_publications_to_sync: [],
  });
  submit.mockResolvedValue({
    outcome: "submitted",
    remotePostId: "new-receipt",
  });

  expect((await POST(request("dispatch"))).status).toBe(200);
  expect(submit).toHaveBeenCalledWith(expect.any(String), {
    channelId: approvedChannel,
    text,
    mediaUrl: null,
  });
});
