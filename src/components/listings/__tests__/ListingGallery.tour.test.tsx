/**
 * @jest-environment jsdom
 */

/**
 * The video tour's place in the gallery.
 *
 * WHAT THIS GUARDS
 *   The tour used to be its own section with its own heading, below the rent
 *   card, while the photos were above it. The thing most likely to save a tenant
 *   an hour in traffic was the last thing they would find. It is now media item
 *   one, which means four separate claims that can each break on their own:
 *
 *     - it is first, so the counter reads "1 of N" with the video showing, and
 *       the main frame holds the tour rather than a photo;
 *     - it is counted, so N includes it and the photo thumbnails beside the
 *       frame start at the first photo, not the second;
 *     - it is reachable by every route into the gallery: the arrows, a swipe,
 *       the filmstrip and the full screen viewer;
 *     - and none of that spends a byte of a tenant's bundle until they tap.
 *
 *   The last one is the one that would be silently lost by someone "simplifying"
 *   this later, so it is asserted from both entry paths.
 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { ListingGallery } from "../ListingGallery";
import type { ListingPhoto } from "@/lib/listings/types";

const SRC =
  "https://example.test/storage/v1/object/public/listing-tours/tours/u/1.mp4";

const TOUR = { src: SRC, durationSeconds: 53, sizeBytes: 8_388_608 };

function photo(
  id: string,
  order: number,
  category: ListingPhoto["category"] = "living",
): ListingPhoto {
  return {
    id,
    url: `https://example.test/${id}.jpg`,
    path: `${id}.jpg`,
    category,
    sort_order: order,
  };
}

const PHOTOS = [
  photo("a", 0, "cover"),
  photo("b", 1, "bedroom"),
  photo("c", 2, "kitchen"),
];

function renderGallery(
  props: Partial<Parameters<typeof ListingGallery>[0]> = {},
) {
  return render(
    <ListingGallery
      photos={PHOTOS}
      title="2 bedroom in Kilimani"
      coverPhoto="https://example.test/cover.jpg"
      tour={TOUR}
      {...props}
    />,
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

describe("the tour is the first item", () => {
  it("holds the main frame before any swipe or arrow", () => {
    renderGallery();

    // The play target, not a photo, is what the frame shows first.
    expect(
      screen.getByRole("button", { name: /Play the video tour/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Enlarge photo 1" }),
    ).toBeNull();
  });

  it("is counted, so the counter reads one of four with three photos", () => {
    renderGallery();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 4");
  });

  it("leaves the counter alone on a listing with no tour", () => {
    renderGallery({ tour: null });
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3");
    expect(
      screen.queryByRole("button", { name: /Play the video tour/ }),
    ).toBeNull();
  });

  it("does not take a photo's place in the thumbnails beside the frame", () => {
    // Three photos and a tour: the frame is the tour, so the two thumbnails are
    // the first two photos. If the tour consumed a thumbnail slot, the first
    // photo would be missing from the mosaic entirely.
    const { container } = renderGallery();
    const thumbnailSrcs = Array.from(container.querySelectorAll("img"))
      .map((img) => img.getAttribute("src") ?? "")
      .filter((src) => src.includes("example.test"));
    expect(thumbnailSrcs.some((src) => src.includes("/a.jpg"))).toBe(true);
    expect(thumbnailSrcs.some((src) => src.includes("/b.jpg"))).toBe(true);
  });

  it("names the section for what is in it", () => {
    renderGallery();
    expect(
      screen.getByRole("region", { name: "Property photos and video tour" }),
    ).toBeInTheDocument();
  });
});

describe("moving off the tour and back", () => {
  it("the next arrow goes to the first photo, and the previous arrow returns", () => {
    renderGallery();

    fireEvent.click(screen.getByRole("button", { name: "Next item" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 of 4");
    expect(
      screen.queryByRole("button", { name: /Play the video tour/ }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Previous item" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 of 4");
    expect(
      screen.getByRole("button", { name: /Play the video tour/ }),
    ).toBeInTheDocument();
  });

  it("the previous arrow from the tour wraps to the last photo", () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Previous item" }));
    expect(screen.getByRole("status")).toHaveTextContent("4 of 4");
  });
});

describe("the data rule survives being in the gallery", () => {
  it("mounts no media element on load", () => {
    const { container } = renderGallery();
    expect(container.querySelector("video")).toBeNull();
    expect(container.innerHTML).not.toContain(SRC);
  });

  it("carries the length and the size on the frame's tap target", () => {
    renderGallery();
    const target = screen.getByRole("button", { name: /Play the video tour/ });
    expect(target.getAttribute("aria-label")).toContain("53s · 8 MB");
    expect(target.getAttribute("aria-label")).toContain("mobile data");
  });

  it("plays only after the tap, in the viewer, where a portrait video fits", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const { container } = renderGallery();
    fireEvent.click(
      screen.getByRole("button", { name: /Play the video tour/ }),
    );

    const video = container.querySelector("video");
    expect(video).toHaveAttribute("src", SRC);
    expect(video).toHaveAttribute("preload", "none");
    expect(video).not.toHaveAttribute("autoplay");
    expect(container.querySelector("dialog")).toHaveAttribute("open");
    expect(play).toHaveBeenCalledTimes(1);
    play.mockRestore();
  });

  it("asks again when the tenant arrives at the video instead of asking for it", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const { container } = renderGallery();
    // Into the viewer on the tour slide, but through "View all" rather than the
    // play button. Arriving at something is not asking for it.
    fireEvent.click(screen.getByRole("button", { name: /View all/ }));

    expect(container.querySelector("video")).toBeNull();
    expect(play).not.toHaveBeenCalled();
    // The target is there to tap inside the viewer, cost and all.
    const target = within(container.querySelector("dialog")!).getByRole(
      "button",
      {
        name: /Play the video tour/,
      },
    );
    expect(target.getAttribute("aria-label")).toContain("8 MB");

    fireEvent.click(target);
    expect(container.querySelector("video")).not.toBeNull();
    play.mockRestore();
  });
});

/**
 * The mosaic and the viewer keep separate positions on purpose: the frame on the
 * page stays where the tenant left it while they browse full screen. So an
 * assertion about what the viewer is showing has to be scoped to the dialog, or
 * it finds the mosaic's own tour tile and proves nothing.
 */
function viewer(container: HTMLElement) {
  return within(container.querySelector("dialog")!);
}

describe("inside the viewer", () => {
  it("offers the tour in the filmstrip alongside the photos", () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: /View all/ }));

    expect(
      screen.getByRole("button", { name: "Show the video tour" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show photo 2" }),
    ).toBeInTheDocument();
  });

  it("drops the tour when the tenant filters to one kind of room", () => {
    const { container } = renderGallery();
    fireEvent.click(screen.getByRole("button", { name: /View all/ }));
    fireEvent.click(screen.getByRole("button", { name: "Bedroom" }));

    // A category is a property of a photo. One bedroom photo, no video.
    expect(
      viewer(container).queryByRole("button", { name: /Play the video tour/ }),
    ).toBeNull();
    expect(viewer(container).getByRole("status")).toHaveTextContent("1 of 1");
  });

  it("leaves the arrow keys to the video's own scrubber while it has focus", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const { container } = renderGallery();
    fireEvent.click(
      screen.getByRole("button", { name: /Play the video tour/ }),
    );
    const video = container.querySelector("video")!;

    fireEvent.keyDown(video, { key: "ArrowRight" });

    // Still on item one: the key went to the video, not to the slide.
    expect(container.querySelector("video")).not.toBeNull();
    play.mockRestore();
  });

  it("steps off the tour on an arrow key pressed anywhere else", () => {
    const { container } = renderGallery();
    fireEvent.click(screen.getByRole("button", { name: /View all/ }));

    fireEvent.keyDown(container.querySelector("dialog")!, {
      key: "ArrowRight",
    });

    expect(
      viewer(container).queryByRole("button", { name: /Play the video tour/ }),
    ).toBeNull();
    expect(viewer(container).getByRole("status")).toHaveTextContent("2 of 4");
  });
});

describe("a listing with a tour and nothing else", () => {
  it("shows the tour rather than the no-photos placeholder", () => {
    renderGallery({ photos: [], coverPhoto: null });

    expect(
      screen.getByRole("button", { name: /Play the video tour/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No photos available/)).toBeNull();
  });

  it("still shows the placeholder when there is neither", () => {
    renderGallery({ photos: [], coverPhoto: null, tour: null });
    expect(screen.getByText(/No photos available/)).toBeInTheDocument();
  });
});

describe("an unplayable tour", () => {
  it("falls back to the photos instead of stranding the tenant on a dead frame", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const { container } = renderGallery();
    fireEvent.click(
      screen.getByRole("button", { name: /Play the video tour/ }),
    );
    fireEvent.error(container.querySelector("video")!);

    expect(container.querySelector("video")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Play the video tour/ }),
    ).toBeNull();
    // Back to three photos, counted as three.
    expect(screen.getByRole("status")).toHaveTextContent("of 3");
    play.mockRestore();
  });
});
