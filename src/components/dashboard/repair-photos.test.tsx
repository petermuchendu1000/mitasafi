import { randomUUID } from "node:crypto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RepairPhotos } from "./repair-photos";
import { repairPhotoHref, repairPhotoListHref } from "@/lib/repairs/photos";

const requestId = "9e220000-2100-4601-8d2a-000000000010";
const photoId = "9e220000-2100-4601-8d2a-000000000020";
const image = {
  id: photoId,
  width: 200,
  height: 100,
  canRemove: true,
  createdAt: "2026-12-12T10:00:00Z",
};
const fetchMock = jest.fn();
const makePreview = jest.fn<string, [Blob]>(() => "blob:fixture-preview");
const revokePreview = jest.fn();
const originalFetch = globalThis.fetch;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
const originalRandomUUID = globalThis.crypto.randomUUID;

function response(status: number, payload?: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  makePreview
    .mockReset()
    .mockImplementation(() => `blob:fixture-${makePreview.mock.calls.length}`);
  revokePreview.mockClear();
  globalThis.fetch = fetchMock;
  URL.createObjectURL = makePreview;
  URL.revokeObjectURL = revokePreview;
  globalThis.crypto.randomUUID = randomUUID;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  globalThis.crypto.randomUUID = originalRandomUUID;
});

it("loads on demand and shows the protected original and preview with owner/team controls absent", async () => {
  fetchMock.mockResolvedValueOnce(
    response(200, { photos: [image], canAttach: true, slotsRemaining: 2 }),
  );
  render(<RepairPhotos requestId={requestId} />);
  const toggle = screen.getByRole("button", { name: "Repair photos" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(toggle);
  expect(
    await screen.findByRole("img", { name: "Repair photo 1" }),
  ).toHaveAttribute("src", repairPhotoHref(requestId, photoId));
  expect(
    screen.getByRole("link", { name: "Open repair photo 1 in a new tab" }),
  ).toHaveAttribute("href", repairPhotoHref(requestId, photoId));
  expect(screen.queryByLabelText("Choose photos")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Remove repair photo 1" }),
  ).toBeNull();
  expect(fetchMock).toHaveBeenCalledWith(
    repairPhotoListHref(requestId),
    expect.objectContaining({ cache: "no-store" }),
  );
});

it("keeps the same file token after a lost upload response and reconciles after a retry", async () => {
  let stableId = "";
  fetchMock
    .mockResolvedValueOnce(
      response(200, { photos: [], canAttach: true, slotsRemaining: 3 }),
    )
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockImplementationOnce(async (href: string) => {
      stableId = href.split("/").at(-1) ?? "";
      return response(200, { photoId: stableId });
    })
    .mockImplementationOnce(async () =>
      response(200, {
        photos: [{ ...image, id: stableId }],
        canAttach: true,
        slotsRemaining: 2,
      }),
    );
  render(<RepairPhotos requestId={requestId} initiallyOpen allowChanges />);
  const chooser = await screen.findByLabelText("Choose photos");
  const file = new File(["jpeg bytes"], "sample.jpg", { type: "image/jpeg" });
  fireEvent.change(chooser, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Upload photo" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Try this photo again.",
  );
  const [firstUrl, firstInit] = fetchMock.mock.calls[1];
  expect(firstInit).toEqual(
    expect.objectContaining({
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: file,
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry photo 1" }));

  expect(await screen.findByText("Photo added.")).toBeVisible();
  expect(fetchMock.mock.calls[2][0]).toBe(firstUrl);
  expect(
    await screen.findByRole("img", { name: "Repair photo 1" }),
  ).toBeVisible();
  expect(screen.queryByRole("list", { name: "Photos to upload" })).toBeNull();
  expect(revokePreview).toHaveBeenCalledWith("blob:fixture-1");
});

it("makes a failed list read actionable", async () => {
  fetchMock
    .mockResolvedValueOnce(response(503))
    .mockResolvedValueOnce(
      response(200, { photos: [], canAttach: false, slotsRemaining: 0 }),
    );
  render(<RepairPhotos requestId={requestId} initiallyOpen allowChanges />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We couldn’t load repair photos.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry loading photos" }));
  expect(await screen.findByText("No photos attached.")).toBeVisible();
  expect(screen.queryByLabelText("Choose photos")).toBeNull();
});

it("validates the type and size, and limits selected files to the remaining slots", async () => {
  fetchMock.mockResolvedValueOnce(
    response(200, { photos: [image], canAttach: true, slotsRemaining: 2 }),
  );
  const { unmount } = render(
    <RepairPhotos requestId={requestId} initiallyOpen allowChanges />,
  );
  const chooser = await screen.findByLabelText("Choose photos");
  const file = new File(["data"], "sample.png", { type: "image/png" });
  const unsupported = new File(["data"], "sample.svg", {
    type: "image/svg+xml",
  });
  const tooBig = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.jpg", {
    type: "image/jpeg",
  });

  fireEvent.change(chooser, {
    target: { files: [unsupported, tooBig, file, file, file] },
  });

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose a JPEG, PNG or WebP photo.",
  );
  expect(screen.getByRole("alert")).toHaveTextContent("no larger than 5 MB.");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "up to 3 photos per repair",
  );
  expect(screen.getByRole("button", { name: "Upload 2 photos" })).toBeVisible();
  expect(screen.queryByLabelText("Choose photos")).toBeNull();
  expect(makePreview).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  unmount();
  expect(revokePreview).toHaveBeenCalledTimes(2);
});

it("honors remove rights separately from upload rights and requires confirmation", async () => {
  fetchMock
    .mockResolvedValueOnce(
      response(200, { photos: [image], canAttach: false, slotsRemaining: 0 }),
    )
    .mockResolvedValueOnce(response(204));
  render(<RepairPhotos requestId={requestId} initiallyOpen allowChanges />);
  const remove = await screen.findByRole("button", {
    name: "Remove repair photo 1",
  });
  expect(screen.queryByLabelText("Choose photos")).toBeNull();
  fireEvent.click(remove);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Confirm removal" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));

  expect(await screen.findByText("Photo removed.")).toBeVisible();
  expect(fetchMock).toHaveBeenLastCalledWith(
    repairPhotoHref(requestId, photoId),
    expect.objectContaining({ method: "DELETE" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("img", { name: "Repair photo 1" })).toBeNull(),
  );
  expect(screen.getByRole("button", { name: "Repair photos" })).toHaveFocus();
});

it("honors repair capacity separately from the renter's visible photos", async () => {
  fetchMock.mockResolvedValueOnce(
    response(200, { photos: [], canAttach: true, slotsRemaining: 0 }),
  );
  render(<RepairPhotos requestId={requestId} initiallyOpen allowChanges />);
  expect(await screen.findByText("No photos to show.")).toBeVisible();
  expect(
    screen.getByText("No upload slots are available for this repair."),
  ).toBeVisible();
  expect(screen.queryByLabelText("Choose photos")).toBeNull();
});
