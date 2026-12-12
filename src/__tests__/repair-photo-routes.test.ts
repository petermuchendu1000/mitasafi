/** @jest-environment node */

import sharp from "sharp";
import {
  DELETE,
  GET,
  PUT,
} from "@/app/api/repair-photos/[requestId]/[photoId]/route";
import { GET as GET_LIST } from "@/app/api/repair-photos/[requestId]/route";
import { getCachedUser } from "@/lib/cache/queries";
import {
  repairPhotoHref,
  repairPhotoListHref,
  repairPhotoMaxBytes,
} from "@/lib/repairs/photos";
import {
  prepareRepairPhoto,
  repairPhotoOutputMaxBytes,
} from "@/lib/repairs/repair-photo-image";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const origin = "https://mitasafi.example.test";
const requestId = "563ad1a2-fa91-43ad-8a9a-5f544f10ca56";
const photoId = "de90a6d3-ad01-45b5-8268-0e2d0b8a30ea";
const actorId = "f4b7a99a-7d0a-43e9-97dc-38653a2408f9";
const now = "2026-12-12T10:00:00+00:00";
const context = { params: Promise.resolve({ requestId, photoId }) };
const listContext = { params: Promise.resolve({ requestId }) };
const rpc = jest.fn();

const storedPhoto = {
  id: photoId,
  width: 904,
  height: 1280,
  created_at: now,
  can_remove: true,
};

function access(
  canAttach: boolean,
  photos: (typeof storedPhoto)[] = [],
  slotsRemaining = canAttach ? 3 - photos.length : 0,
) {
  return {
    data: {
      status: "ok",
      can_attach: canAttach,
      slots_remaining: slotsRemaining,
      photos,
    },
    error: null,
  };
}

let inputJpeg: Buffer;
beforeAll(async () => {
  inputJpeg = await sharp({
    create: { width: 1700, height: 1200, channels: 3, background: "purple" },
  })
    .withMetadata({
      orientation: 6,
      exif: { IFD0: { Artist: "Synthetic photo author" } },
    })
    .jpeg()
    .toBuffer();
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({
    user: {
      id: actorId,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: now,
    },
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

function list() {
  return GET_LIST(
    new Request(origin + repairPhotoListHref(requestId)),
    listContext,
  );
}

function photo(method = "GET", headers?: Record<string, string>) {
  return new Request(origin + repairPhotoHref(requestId, photoId), {
    method,
    headers,
  });
}

function upload(data = inputJpeg, contentType = "image/jpeg") {
  return PUT(
    new Request(origin + repairPhotoHref(requestId, photoId), {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: Uint8Array.from(data),
    }),
    context,
  );
}

test("scoped list returns only metadata with private cache controls", async () => {
  rpc.mockResolvedValueOnce(
    access(true, [Object.assign({}, storedPhoto, { bytes: "private" })]),
  );
  const response = await list();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe(
    "same-origin",
  );
  expect(await response.json()).toEqual({
    canAttach: true,
    slotsRemaining: 2,
    photos: [
      {
        id: photoId,
        width: 904,
        height: 1280,
        createdAt: now,
        canRemove: true,
      },
    ],
  });
  expect(rpc).toHaveBeenCalledWith("list_repair_photos", {
    p_request_id: requestId,
    p_actor_id: actorId,
  });
});

test("missing sessions and cross-origin callers receive no repair metadata or bytes", async () => {
  jest
    .mocked(getCachedUser)
    .mockResolvedValueOnce({ user: null, error: "signed out" });
  expect((await list()).status).toBe(404);
  expect(
    (await GET(photo("GET", { "Sec-Fetch-Site": "cross-site" }), context))
      .status,
  ).toBe(404);
  expect(
    (
      await DELETE(
        photo("DELETE", { Origin: "https://outside.example.test" }),
        context,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await GET(photo(), {
        params: Promise.resolve({ requestId, photoId: "not-a-photo" }),
      })
    ).status,
  ).toBe(404);
  expect(rpc).not.toHaveBeenCalled();
});

test("denied or read-only repair stops an upload at the scoped preflight", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "not_eligible" }, error: null });
  expect((await upload()).status).toBe(404);
  rpc.mockResolvedValueOnce(
    access(false, [{ ...storedPhoto, can_remove: false }]),
  );
  expect((await upload()).status).toBe(404);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "list_repair_photos",
    "list_repair_photos",
  ]);
});

test("one upload stores bounded oriented JPEG without EXIF metadata", async () => {
  rpc
    .mockResolvedValueOnce(access(true))
    .mockResolvedValueOnce({ data: { status: "created" }, error: null });
  const response = await upload();
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ photoId });
  expect(rpc).toHaveBeenNthCalledWith(2, "add_repair_photo", {
    p_actor_id: actorId,
    p_request_id: requestId,
    p_photo_id: photoId,
    p_bytes_base64: expect.any(String),
    p_width: 904,
    p_height: 1280,
  });
  const bytes = Buffer.from(rpc.mock.calls[1][1].p_bytes_base64, "base64");
  const metadata = await sharp(bytes).metadata();
  expect(metadata).toMatchObject({ format: "jpeg", width: 904, height: 1280 });
  expect(metadata.exif).toBeUndefined();
  expect(metadata.orientation).toBeUndefined();
  expect(bytes.length).toBeLessThanOrEqual(repairPhotoOutputMaxBytes);
});

test("an uploader can retry their existing photo after attaching closes", async () => {
  rpc
    .mockResolvedValueOnce(access(false, [storedPhoto]))
    .mockResolvedValueOnce({ data: { status: "existing" }, error: null });
  const response = await upload();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ photoId });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "list_repair_photos",
    "add_repair_photo",
  ]);
});

test("a different photo cannot use an already filled request", async () => {
  rpc.mockResolvedValueOnce(
    access(true, [
      { ...storedPhoto, id: "fc14fe77-aa39-48e4-804c-d1bfdf0be835" },
      { ...storedPhoto, id: "4da4b7d1-c79d-4ff3-a453-374bf1e28ce3" },
      { ...storedPhoto, id: "81de00a7-554e-4816-bb85-b9f786a843ed" },
    ]),
  );
  expect((await upload()).status).toBe(409);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("private photos with another uploader still count against available slots", async () => {
  rpc.mockResolvedValueOnce(access(true, [], 0));
  expect((await upload()).status).toBe(409);
  expect(rpc).toHaveBeenCalledTimes(1);

  rpc.mockResolvedValueOnce(access(true, [], 0));
  const response = await list();
  expect(await response.json()).toEqual({
    canAttach: true,
    slotsRemaining: 0,
    photos: [],
  });
});

test("an uploader can replay an existing photo when capacity is exhausted", async () => {
  rpc
    .mockResolvedValueOnce(access(true, [storedPhoto], 0))
    .mockResolvedValueOnce({ data: { status: "existing" }, error: null });
  expect((await upload()).status).toBe(200);
  expect(rpc).toHaveBeenCalledTimes(2);
});

test.each([
  ["not_eligible", 404],
  ["conflict", 409],
  ["limit", 409],
  ["invalid", 422],
  ["unavailable", 503],
])("returns a safe result when final admission is %s", async (status, code) => {
  rpc
    .mockResolvedValueOnce(access(true))
    .mockResolvedValueOnce({ data: { status }, error: null });
  expect((await upload()).status).toBe(code);
});

test("rejects unsupported MIME and mislabeled images before creating a record", async () => {
  expect((await upload(inputJpeg, "text/html")).status).toBe(415);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce(access(true));
  expect((await upload(inputJpeg, "image/png")).status).toBe(422);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("rejects streamed bodies that exceed the cap even with a small Content-Length", async () => {
  rpc.mockResolvedValueOnce(access(true));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(repairPhotoMaxBytes));
      controller.enqueue(Uint8Array.of(1));
      controller.close();
    },
  });
  const request = new Request(origin + repairPhotoHref(requestId, photoId), {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg", "Content-Length": "16" },
    body,
    duplex: "half",
  } as RequestInit);
  expect((await PUT(request, context)).status).toBe(413);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("serves authorized same-origin JPEG bytes, including wrapped SQL Base64", async () => {
  const bytes = (await prepareRepairPhoto(inputJpeg, "image/jpeg"))!.data;
  const wrapped = bytes
    .toString("base64")
    .match(/.{1,76}/g)!
    .join("\n");
  rpc.mockResolvedValueOnce({ data: wrapped, error: null });
  const response = await GET(photo(), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("image/jpeg");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("location")).toBeNull();
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect(rpc).toHaveBeenCalledWith("get_repair_photo", {
    p_request_id: requestId,
    p_photo_id: photoId,
    p_actor_id: actorId,
  });
  rpc.mockResolvedValueOnce({ data: null, error: null });
  expect((await GET(photo(), context)).status).toBe(404);
  rpc.mockResolvedValueOnce({ data: "PGh0bWw+", error: null });
  expect((await GET(photo(), context)).status).toBe(503);
});

test("removal delegates authorization and returns no attachment data", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "removed" }, error: null });
  const response = await DELETE(photo("DELETE"), context);
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(rpc).toHaveBeenCalledWith("remove_repair_photo", {
    p_request_id: requestId,
    p_photo_id: photoId,
    p_actor_id: actorId,
  });
  rpc.mockResolvedValueOnce({ data: { status: "not_eligible" }, error: null });
  expect((await DELETE(photo("DELETE"), context)).status).toBe(404);
});

test("converts still PNG and WebP and rejects both animated variants", async () => {
  const still = sharp({
    create: { width: 4, height: 4, channels: 4, background: "red" },
  });
  for (const format of ["png", "webp"] as const) {
    const source = await still.clone().toFormat(format).toBuffer();
    const result = await prepareRepairPhoto(source, `image/${format}`);
    expect(result).toMatchObject({ width: 4, height: 4 });
    expect((await sharp(result!.data).metadata()).format).toBe("jpeg");
  }
  // Synthetic two-frame 4×4 color samples.
  const webp = Buffer.from(
    "UklGRsQAAABXRUJQVlA4WAoAAAACAAAAAwAAAwAAQU5JTQYAAAAAAAAAAABBTk1GSgAAAAAAAAAAAAMAAAMAAGQAAAJWUDggMgAAADABAJ0BKgQABAABQCYloAADcAD+8ut///mwP/bz/wR6Af//0uD//pcH//S4P/SkAAAAQU5NRkYAAAAAAAAAAAADAAADAABkAAAAVlA4IC4AAAA0AQCdASoEAAQAAAAmJaAAA3AA/vtV4///S4P/+lwf/9Lg/9Lg//rV5Vesq6AA",
    "base64",
  );
  const apng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAABAAAAAAAAAAAAAEACgAAV3ID4QAAABFJREFUeJxj/M+AAExIbDwcADPRAQcw5+FMAAAAGmZjVEwAAAABAAAABAAAAAQAAAAAAAAAAAABAAoAAMwB6TUAAAAXZmRBVAAAAAJ4nGNkYPjPAANMcBZeDgAx0wEHYUI4+QAAAABJRU5ErkJggg==",
    "base64",
  );
  expect(await prepareRepairPhoto(webp, "image/webp")).toBeNull();
  expect(await prepareRepairPhoto(apng, "image/png")).toBeNull();
});
