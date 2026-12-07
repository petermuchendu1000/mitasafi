/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  archiveAdminAnnouncement,
  publishAdminAnnouncement,
  saveAdminAnnouncement,
} from "@/lib/services/admin-announcements";
import {
  archiveAnnouncement,
  publishAnnouncement,
  saveAnnouncement,
} from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));
jest.mock("@/lib/services/admin-announcements", () => ({
  archiveAdminAnnouncement: jest.fn(),
  publishAdminAnnouncement: jest.fn(),
  saveAdminAnnouncement: jest.fn(),
}));

const id = "c6272d34-4510-4ec0-aaae-ac12c98ae47e";
const version = "2026-12-07T14:00:00.000007+00:00";
const href = `/admin/announcements/${id}`;

beforeEach(() => jest.clearAllMocks());

test("publishing requires confirmation before invoking the delivery function", async () => {
  expect(
    await publishAnnouncement(id, version, 3, {}, new FormData()),
  ).toMatchObject({ error: expect.any(String) });
  expect(publishAdminAnnouncement).not.toHaveBeenCalled();
});

test("changed audience prompts a new preview", async () => {
  const form = new FormData();
  form.set("confirm", "yes");
  jest
    .mocked(publishAdminAnnouncement)
    .mockResolvedValue({ outcome: "audience_changed", id, recipientCount: 4 });
  expect(await publishAnnouncement(id, version, 3, {}, form)).toMatchObject({
    reload: true,
  });
  expect(publishAdminAnnouncement).toHaveBeenCalledWith(id, version, 3);
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("already published retries show the saved case and refresh the inbox", async () => {
  const form = new FormData();
  form.set("confirm", "yes");
  jest
    .mocked(publishAdminAnnouncement)
    .mockResolvedValue({ outcome: "unchanged", id, recipientCount: 3 });
  await expect(publishAnnouncement(id, version, 3, {}, form)).rejects.toThrow(
    "redirect",
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/notifications");
  expect(redirect).toHaveBeenCalledWith(href);
});

test("archiving explicitly confirms and does not revalidate delivery", async () => {
  const form = new FormData();
  expect(await archiveAnnouncement(id, version, {}, form)).toMatchObject({
    error: expect.any(String),
  });
  expect(archiveAdminAnnouncement).not.toHaveBeenCalled();
  form.set("archive", "yes");
  jest
    .mocked(archiveAdminAnnouncement)
    .mockResolvedValue({ outcome: "archived", id, recipientCount: 3 });
  await expect(archiveAnnouncement(id, version, {}, form)).rejects.toThrow(
    "redirect",
  );
  expect(redirect).toHaveBeenCalledWith(href);
  expect(revalidatePath).not.toHaveBeenCalledWith("/dashboard/notifications");
});

test("an invalid draft gets field errors and no write", async () => {
  const form = new FormData();
  form.set("title", "");
  form.set("message", "Planned maintenance");
  form.set("audience", "unrecognized");
  expect(await saveAnnouncement(id, null, {}, form)).toMatchObject({
    fields: { title: expect.any(String), audience: expect.any(String) },
  });
  expect(saveAdminAnnouncement).not.toHaveBeenCalled();
});
