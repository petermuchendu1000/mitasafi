/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getSocialBufferChannels } from "@/lib/social-publishing/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  cancelSocialPost,
  saveSocialPostDraft,
  scheduleSocialPost,
} from "./actions";
import { listSocialPublicationPosts, readSocialPublicationPost } from "./data";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/social-publishing/channels", () => ({
  ...jest.requireActual("@/lib/social-publishing/channels"),
  getSocialBufferChannels: jest.fn(),
}));

const postId = "ba3440ed-aecb-4898-a308-8e44a022499f";
const adminId = "1511b099-3c1d-46cc-95ef-018d0df4f21c";
const version = "2026-12-13T16:45:00.000008+00:00";
const href = `/admin/social-posts/${postId}`;
const image = "https://assets.example.com/social/launch.jpg";

function draftForm() {
  const form = new FormData();
  form.set("channel", "brand-page");
  form.set("text", "  Find a verified home.\r\nExplore MitaSafi.  ");
  form.set("media", image);
  return form;
}

function scheduleForm() {
  const form = new FormData();
  form.set("date", "2026-12-14");
  form.set("time", "08:30");
  form.set("confirm", "yes");
  return form;
}

function installDatabase() {
  const inserted = {
    abortSignal: jest.fn().mockResolvedValue({ error: null }),
  };
  const selected = {
    eq: jest.fn().mockReturnThis(),
    abortSignal: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { channel_id: "brand-page", media_url: image },
      error: null,
    }),
  };
  const updated = {
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    abortSignal: jest.fn().mockReturnThis(),
    maybeSingle: jest
      .fn()
      .mockResolvedValue({ data: { id: postId }, error: null }),
  };
  const table = {
    insert: jest.fn().mockReturnValue(inserted),
    select: jest.fn().mockReturnValue(selected),
    update: jest.fn().mockReturnValue(updated),
  };
  jest.mocked(createAdminClient).mockReturnValue({
    from: jest.fn().mockReturnValue(table),
  } as unknown as ReturnType<typeof createAdminClient>);
  return { table, selected, updated };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest
    .mocked(getSocialBufferChannels)
    .mockReturnValue([
      { id: "brand-page", label: "MitaSafi Facebook", requiresImage: false },
    ]);
  jest
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-12-13T17:00:00.000Z"));
});

afterEach(() => jest.restoreAllMocks());

test("denies non-admin readers and writes before using the service role", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  expect(await listSocialPublicationPosts([], 1)).toEqual({
    kind: "unavailable",
  });
  expect(await readSocialPublicationPost(postId)).toEqual({
    kind: "unavailable",
  });
  await expect(
    saveSocialPostDraft(postId, null, {}, draftForm()),
  ).resolves.toMatchObject({ error: expect.any(String) });
  await expect(
    scheduleSocialPost(postId, version, {}, scheduleForm()),
  ).resolves.toMatchObject({ error: expect.any(String) });
  await expect(
    cancelSocialPost(postId, version, "scheduled", {}, scheduleForm()),
  ).resolves.toMatchObject({ error: expect.any(String) });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("saving persists the reviewed draft without scheduling delivery", async () => {
  const { table } = installDatabase();
  await expect(
    saveSocialPostDraft(postId, null, {}, draftForm()),
  ).rejects.toThrow("redirect");
  expect(table.insert).toHaveBeenCalledWith({
    id: postId,
    channel_id: "brand-page",
    text: "Find a verified home.\nExplore MitaSafi.",
    media_url: image,
    status: "draft",
    created_by: adminId,
  });
  expect(table.update).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledWith("/admin/social-posts");
  expect(redirect).toHaveBeenCalledWith(href);
});

test("editing a stale draft cannot overwrite the current draft", async () => {
  const { table, updated } = installDatabase();
  updated.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    saveSocialPostDraft(postId, version, {}, draftForm()),
  ).resolves.toMatchObject({ reload: true });
  expect(updated.eq.mock.calls).toEqual([
    ["id", postId],
    ["status", "draft"],
    ["updated_at", version],
  ]);
  expect(table.insert).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});

test("approval schedules the exact saved draft in Nairobi time", async () => {
  const { table, selected, updated } = installDatabase();
  await expect(
    scheduleSocialPost(postId, version, {}, scheduleForm()),
  ).rejects.toThrow("redirect");
  const filters = [
    ["id", postId],
    ["status", "draft"],
    ["updated_at", version],
  ];
  expect(selected.eq.mock.calls).toEqual(filters);
  expect(updated.eq.mock.calls).toEqual(filters);
  expect(table.update).toHaveBeenCalledWith({
    status: "scheduled",
    approved_by: adminId,
    scheduled_at: "2026-12-14T05:30:00.000Z",
  });
  expect(redirect).toHaveBeenCalledWith(href);
});

test("requires a future valid time and one explicit confirmation", async () => {
  const form = scheduleForm();
  form.delete("confirm");
  await expect(
    scheduleSocialPost(postId, version, {}, form),
  ).resolves.toMatchObject({ error: expect.stringContaining("Confirm") });
  form.append("confirm", "yes");
  form.set("date", "2026-02-30");
  await expect(
    scheduleSocialPost(postId, version, {}, form),
  ).resolves.toMatchObject({ error: expect.stringContaining("future") });
  form.set("date", "2026-12-13");
  await expect(
    scheduleSocialPost(postId, version, {}, form),
  ).resolves.toMatchObject({ error: expect.stringContaining("future") });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("rejects a stale schedule without mutating its status", async () => {
  const { table, selected } = installDatabase();
  selected.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    scheduleSocialPost(postId, version, {}, scheduleForm()),
  ).resolves.toMatchObject({ reload: true });
  expect(table.update).not.toHaveBeenCalled();
});

test("an image-required scheduled channel cannot be approved without the saved image", async () => {
  const { table, selected } = installDatabase();
  jest
    .mocked(getSocialBufferChannels)
    .mockReturnValue([
      { id: "brand-page", label: "MitaSafi Instagram", requiresImage: true },
    ]);
  selected.maybeSingle.mockResolvedValue({
    data: { channel_id: "brand-page", media_url: null },
    error: null,
  });
  await expect(
    scheduleSocialPost(postId, version, {}, scheduleForm()),
  ).resolves.toMatchObject({
    error: expect.stringContaining("requires an image"),
    reload: true,
  });
  expect(table.update).not.toHaveBeenCalled();
});

test("requires a public HTTPS image before persisting a supplied URL", async () => {
  const form = draftForm();
  form.set("media", "https://auth:secret@assets.example.com/launch.png");
  await expect(
    saveSocialPostDraft(postId, null, {}, form),
  ).resolves.toMatchObject({ error: expect.stringContaining("public HTTPS") });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("cancels only the saved unclaimed scheduled version", async () => {
  const { table, updated } = installDatabase();
  updated.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    cancelSocialPost(postId, version, "scheduled", {}, scheduleForm()),
  ).resolves.toMatchObject({ reload: true });
  expect(table.update).toHaveBeenCalledWith({ status: "cancelled" });
  expect(updated.eq.mock.calls).toEqual([
    ["id", postId],
    ["status", "scheduled"],
    ["updated_at", version],
  ]);
  expect(redirect).not.toHaveBeenCalled();
});
