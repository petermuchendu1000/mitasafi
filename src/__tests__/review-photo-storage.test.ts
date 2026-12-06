import {
  archivePublicReviewPhotos,
  downloadReviewPhoto,
} from "@/lib/storage/review-photo-storage";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin");

const path = "review-photos/10000000-0000-4000-8000-000000000001/photo.jpg";
const photo = { path, legacyPublic: true };
const missing = Object.assign(new Error("Object not found"), {
  statusCode: "404",
});

function mockStorage() {
  const downloadPrivate = jest.fn();
  const downloadPublic = jest.fn();
  const move = jest.fn();
  const info = jest.fn();
  const from = jest.fn((bucket) =>
    bucket === "review-photos"
      ? { download: downloadPrivate }
      : { download: downloadPublic, move, info },
  );
  jest.mocked(createAdminClient).mockReturnValue({
    storage: { from },
  } as unknown as ReturnType<typeof createAdminClient>);
  return { downloadPrivate, downloadPublic, move, info };
}

it("moves each legacy original once and accepts an already completed move on retry", async () => {
  const { move, info } = mockStorage();
  move
    .mockResolvedValueOnce({ error: null })
    .mockResolvedValueOnce({ error: missing });
  info.mockResolvedValue({ error: missing });

  await expect(
    archivePublicReviewPhotos([photo, photo]),
  ).resolves.toBeUndefined();
  expect(move).toHaveBeenCalledTimes(1);
  expect(move).toHaveBeenCalledWith(path, path, {
    destinationBucket: "review-photos",
  });
  await expect(archivePublicReviewPhotos([photo])).resolves.toBeUndefined();
  expect(info).toHaveBeenCalledWith(path);
});

it("requires the original to be absent if the move cannot be confirmed", async () => {
  const { move, info } = mockStorage();
  const unavailable = new Error("Unavailable");
  move.mockResolvedValue({ error: unavailable });
  info.mockResolvedValue({ error: null });
  await expect(archivePublicReviewPhotos([photo])).rejects.toThrow(
    "Unavailable",
  );
});

it("reads the private copy after relocation and only falls back for a legacy link", async () => {
  const image = new Blob(["image"]);
  const { downloadPublic, downloadPrivate } = mockStorage();
  downloadPrivate
    .mockResolvedValueOnce({ data: image, error: null })
    .mockResolvedValue({
      error: Object.assign(new Error("StorageUnknownError"), {
        originalError: { status: 404 },
      }),
    });
  downloadPublic.mockResolvedValue({ data: image, error: null });

  await expect(downloadReviewPhoto(photo)).resolves.toBe(image);
  expect(downloadPublic).not.toHaveBeenCalled();
  await expect(downloadReviewPhoto(photo)).resolves.toBe(image);
  expect(downloadPublic).toHaveBeenCalledWith(path);
  await expect(
    downloadReviewPhoto({ path, legacyPublic: false }),
  ).resolves.toBeNull();
  expect(downloadPublic).toHaveBeenCalledTimes(1);
});
