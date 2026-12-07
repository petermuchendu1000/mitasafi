/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import {
  archiveAdminAnnouncement,
  getAdminAnnouncement,
  listAdminAnnouncements,
  previewAdminAnnouncement,
  publishAdminAnnouncement,
  saveAdminAnnouncement,
} from "../admin-announcements";
import {
  announcementDraftSchema,
  readAnnouncementFilters,
  type AnnouncementDraftInput,
} from "../announcement-model";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const operator = "e0906b3b-e959-40ca-af7e-7d8668126401";
const id = "429aa872-7730-4689-a147-8979a0bdce00";
const eventId = "fc41b883-a5b9-4b0f-bfc1-15ca85c431c2";
const version = "2026-12-07T03:25:17.011234+00:00";
const confidentialText = "Synthetic draft announcement text";
const draft: AnnouncementDraftInput = {
  title: "Schedule update",
  message: confidentialText,
  audience: "landlord",
};
const row = {
  id,
  title: draft.title,
  audience: draft.audience,
  status: "draft",
  created_at: version,
  updated_at: version,
  published_at: null,
  archived_at: null,
  recipient_count: null,
};

type RequestData = {
  url: URL;
  method: string | undefined;
  headers: Headers;
  body: unknown;
};

function stubDatabase(...responses: Response[]) {
  const calls: RequestData[] = [];
  jest.mocked(createAdminClient).mockReturnValue(
    createClient<Database>("https://example.test", "synthetic-service-token", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, options) => {
          calls.push({
            url: new URL(String(url)),
            method: options?.method,
            headers: new Headers(options?.headers),
            body: options?.body ? JSON.parse(String(options.body)) : null,
          });
          const response = responses.shift();
          if (!response) throw new Error("Unexpected synthetic request");
          return response;
        },
      },
    }),
  );
  return calls;
}

function databaseResponse(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: operator, error: null });
});

afterEach(() => jest.restoreAllMocks());

test("only accepts published status vocabulary and bounded page numbers", () => {
  expect(readAnnouncementFilters({ status: "published", page: "3" })).toEqual({
    status: "published",
    page: 3,
  });
  expect(readAnnouncementFilters({})).toEqual({ status: "draft", page: 1 });
  expect(
    readAnnouncementFilters({ status: ["all", "draft"], page: ["1", "2"] }),
  ).toEqual({ status: "draft", page: 1 });
  expect(
    readAnnouncementFilters({ status: "unknown", page: "9999999" }),
  ).toEqual({ status: "draft", page: 1 });
  expect(readAnnouncementFilters({ status: "archived", page: "0" })).toEqual({
    status: "archived",
    page: 1,
  });
});

test("keeps multiline plain text and counts Unicode code points consistently with PostgreSQL", () => {
  const title = "✨".repeat(98) + "🤝";
  expect(
    announcementDraftSchema.parse({
      title: `  ${title}  `,
      message: "  First line.\r\n\rSecond line.  ",
      audience: "all",
    }),
  ).toEqual({ title, message: "First line.\n\nSecond line.", audience: "all" });
  expect(
    announcementDraftSchema.safeParse({ ...draft, title: "🌟".repeat(100) })
      .success,
  ).toBe(true);
  expect(
    announcementDraftSchema.safeParse({ ...draft, title: "🌟".repeat(101) })
      .success,
  ).toBe(false);
  expect(
    announcementDraftSchema.safeParse({ ...draft, message: "🌟".repeat(1201) })
      .success,
  ).toBe(false);
  expect(
    announcementDraftSchema.safeParse({ ...draft, message: "  \n\t " }).success,
  ).toBe(false);
  expect(
    announcementDraftSchema.safeParse({
      ...draft,
      title: "Title\nAnother line",
    }).success,
  ).toBe(false);
  expect(
    announcementDraftSchema.safeParse({
      ...draft,
      title: "Title\u2028Another line",
    }).success,
  ).toBe(false);
  expect(
    announcementDraftSchema.safeParse({
      ...draft,
      message: "Leading\u0000character",
    }).success,
  ).toBe(false);
});

test("does not create a service client when admin authorization fails", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  await expect(
    listAdminAnnouncements({ status: "all", page: 1 }),
  ).resolves.toMatchObject({ error: expect.any(String) });
  await expect(getAdminAnnouncement(id)).resolves.toEqual({ kind: "error" });
  await expect(previewAdminAnnouncement("provider")).resolves.toMatchObject({
    recipientCount: null,
  });
  await expect(saveAdminAnnouncement(id, draft)).resolves.toMatchObject({
    outcome: "error",
  });
  await expect(publishAdminAnnouncement(id, version, 5)).resolves.toMatchObject(
    { outcome: "error" },
  );
  await expect(archiveAdminAnnouncement(id, version)).resolves.toMatchObject({
    outcome: "error",
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("loads a filtered page in deterministic order with a body-free summary", async () => {
  const calls = stubDatabase(
    databaseResponse([{ ...row, message: confidentialText }], {
      headers: { "Content-Range": "20-20/21" },
      status: 206,
    }),
  );
  const result = await listAdminAnnouncements({ status: "draft", page: 2 });
  expect(result.total).toBe(21);
  expect(result.data).toEqual([
    {
      id,
      title: draft.title,
      audience: draft.audience,
      status: "draft",
      recipientCount: null,
      createdAt: version,
      updatedAt: version,
      publishedAt: null,
      archivedAt: null,
    },
  ]);
  expect(calls[0].url.pathname).toBe("/rest/v1/admin_system_announcements");
  expect(calls[0].url.searchParams.get("status")).toBe("eq.draft");
  expect(calls[0].url.searchParams.get("order")).toBe(
    "updated_at.desc,id.desc",
  );
  expect(calls[0].url.searchParams.get("offset")).toBe("20");
  expect(calls[0].url.searchParams.get("limit")).toBe("20");
  expect(calls[0].url.searchParams.get("select")?.split(",")).not.toContain(
    "message",
  );
});

test("recounts the same status if the selected page no longer exists", async () => {
  const calls = stubDatabase(
    databaseResponse(
      { code: "PGRST103", message: "Invalid range" },
      { status: 416 },
    ),
    new Response(null, { headers: { "Content-Range": "*/7" } }),
  );
  await expect(
    listAdminAnnouncements({ status: "published", page: 2 }),
  ).resolves.toEqual({
    data: [],
    total: 7,
    error: null,
  });
  expect(calls[1].method).toBe("HEAD");
  expect(calls[1].url.searchParams.get("status")).toBe("eq.published");
});

test("opens an exact detail and projects only announcement history fields", async () => {
  const calls = stubDatabase(
    databaseResponse([
      {
        ...row,
        message: confidentialText,
        author_email: "kept-out@example.test",
      },
    ]),
    databaseResponse([
      {
        id: eventId,
        action: "system_announcement_created",
        created_at: version,
        audience: "landlord",
        recipient_count: null,
        details: { phone: "kept-out" },
        user_id: operator,
      },
    ]),
  );
  const result = await getAdminAnnouncement(id);
  expect(result).toMatchObject({
    kind: "found",
    announcement: { id, message: confidentialText, updatedAt: version },
    history: [
      {
        id: eventId,
        action: "created",
        audience: "landlord",
        createdAt: version,
        recipientCount: null,
      },
    ],
    historyHasMore: false,
  });
  expect(JSON.stringify(result)).not.toContain("kept-out");
  expect(JSON.stringify(result)).not.toContain(operator);
  expect(calls[0].url.searchParams.get("id")).toBe(`eq.${id}`);
  expect(calls[1].url.searchParams.get("entity_id")).toBe(`eq.${id}`);
  expect(calls[1].url.searchParams.get("entity_type")).toBe(
    "eq.system_announcement",
  );
  expect(calls[1].url.searchParams.get("select")).toBe(
    "id,action,created_at,audience:details->>audience,recipient_count:details->>recipient_count",
  );
});

test("distinguishes an unknown announcement from an unavailable activity feed", async () => {
  let calls = stubDatabase(databaseResponse([]));
  await expect(getAdminAnnouncement(id)).resolves.toEqual({ kind: "missing" });
  expect(calls).toHaveLength(1);
  const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
  calls = stubDatabase(
    databaseResponse([{ ...row, message: confidentialText }]),
    databaseResponse(
      { code: "42501", message: confidentialText },
      { status: 403 },
    ),
  );
  await expect(getAdminAnnouncement(id)).resolves.toMatchObject({
    kind: "found",
    history: null,
    historyHasMore: false,
  });
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(log.mock.calls)).not.toContain(confidentialText);
});

test("reads only the recipient count and treats zero as valid", async () => {
  const calls = stubDatabase(databaseResponse(0));
  await expect(previewAdminAnnouncement("tenant")).resolves.toEqual({
    recipientCount: 0,
    error: null,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    method: "POST",
    body: { p_admin_id: operator, p_audience: "tenant" },
  });
  expect(calls[0].url.pathname).toBe("/rest/v1/rpc/preview_admin_announcement");
});

test("keeps a retry on the same draft ID and never publishes on save", async () => {
  const calls = stubDatabase(
    databaseResponse({ outcome: "created", id }),
    databaseResponse({ outcome: "unchanged", id }),
    databaseResponse({ outcome: "updated", id }),
  );
  expect((await saveAdminAnnouncement(id, draft)).outcome).toBe("created");
  expect((await saveAdminAnnouncement(id, draft)).outcome).toBe("unchanged");
  expect(
    (
      await saveAdminAnnouncement(
        id,
        { ...draft, message: "Edited message" },
        version,
      )
    ).outcome,
  ).toBe("updated");
  expect(calls[0].body).toEqual({
    p_admin_id: operator,
    p_action: "create",
    p_announcement_id: id,
    p_title: draft.title,
    p_message: draft.message,
    p_audience: draft.audience,
  });
  expect(calls[1].body).toEqual(calls[0].body);
  expect(calls[2].body).toMatchObject({
    p_action: "edit",
    p_expected_updated_at: version,
    p_message: "Edited message",
  });
});

test("passes confirmation count and exact timestamp and surfaces an audience change without retrying", async () => {
  const calls = stubDatabase(
    databaseResponse({ outcome: "audience_changed", id, recipient_count: 13 }),
  );
  await expect(publishAdminAnnouncement(id, version, 12)).resolves.toEqual({
    outcome: "audience_changed",
    id,
    recipientCount: 13,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].body).toEqual({
    p_admin_id: operator,
    p_action: "publish",
    p_announcement_id: id,
    p_expected_updated_at: version,
    p_expected_recipient_count: 12,
  });
  expect(calls[0].url.pathname).toBe("/rest/v1/rpc/mutate_admin_announcement");
});

test("archives by exact version without sending content or recipient data", async () => {
  const calls = stubDatabase(
    databaseResponse({ outcome: "archived", id, recipient_count: 12 }),
  );
  await expect(archiveAdminAnnouncement(id, version)).resolves.toEqual({
    outcome: "archived",
    id,
    recipientCount: 12,
  });
  expect(calls[0].body).toEqual({
    p_admin_id: operator,
    p_action: "archive",
    p_announcement_id: id,
    p_expected_updated_at: version,
  });
});

test("rejects invalid versions, recipient counts or content before consulting the database", async () => {
  await expect(getAdminAnnouncement("invalid id")).resolves.toEqual({
    kind: "missing",
  });
  await expect(
    publishAdminAnnouncement(id, version, -1),
  ).resolves.toMatchObject({ outcome: "error" });
  await expect(
    publishAdminAnnouncement(id, "yesterday", 10),
  ).resolves.toMatchObject({ outcome: "error" });
  await expect(
    saveAdminAnnouncement(id, { ...draft, title: "" }),
  ).resolves.toMatchObject({ outcome: "error" });
  expect(requireAdmin).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("fails closed on a malformed or unrelated mutation response", async () => {
  const calls = stubDatabase(
    databaseResponse({ outcome: "sent", id, recipient_count: 12 }),
    databaseResponse({
      outcome: "published",
      id: eventId,
      recipient_count: 12,
    }),
    databaseResponse({ outcome: "published", recipient_count: 12 }),
  );
  for (let index = 0; index < 3; index++) {
    await expect(
      publishAdminAnnouncement(id, version, 12),
    ).resolves.toMatchObject({ outcome: "error" });
  }
  expect(calls).toHaveLength(3);
});
