/**
 * @jest-environment jsdom
 */

/**
 * The video tour pieces, and the data-cost promises they make.
 *
 * WHY THIS EXISTS
 *   A tour is up to 50 MB and these tenants are on metered Kenyan mobile data.
 *   The whole point of these components is that they spend none of that bundle
 *   until a tenant taps, and that the tenant knows the size before tapping. Both
 *   are one-character changes away from being false: a stray `autoPlay`, or a
 *   `preload` left at the browser default of "metadata", and the page quietly
 *   starts fetching on every listing view.
 *
 *   That is exactly the kind of regression nobody notices in review and nobody
 *   notices in staging on wifi. So it is asserted here: the tap target carries
 *   no media element at all, the cost is on that target, and preload is "none"
 *   on the element that replaces it.
 *
 *   The player used to be one component with its own heading. It is now a tile
 *   and a video element, because the gallery owns the video and the gallery
 *   decides where each half goes. ListingGallery.tour.test.tsx covers the
 *   wiring; this file covers the two halves on their own.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { TourBadge, TourTile, TourVideo, formatTourCost } from "../TourPlayer";
import { tourPublicUrl } from "@/lib/listings/tour";

const SRC =
  "https://example.test/storage/v1/object/public/listing-tours/tours/u/1.mp4";

describe("TourTile, the tap target", () => {
  it("fetches nothing before the tenant asks for it", () => {
    const { container } = render(
      <TourTile cost="42s · 20 MB" onPlay={() => {}} posterUrl={null} />,
    );
    // No <video> and no <source>: nothing for the browser to request.
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector("source")).toBeNull();
    // And the src must not be sitting in the markup on an element that would
    // fetch it either.
    expect(container.innerHTML).not.toContain(SRC);
  });

  it("puts the length and the size on the tap target, including for a screen reader", () => {
    render(<TourTile cost="42s · 20 MB" onPlay={() => {}} posterUrl={null} />);

    const button = screen.getByRole("button");
    expect(button).toHaveAttribute(
      "aria-label",
      expect.stringContaining("42s"),
    );
    expect(button).toHaveAttribute(
      "aria-label",
      expect.stringContaining("20 MB"),
    );
    expect(button.getAttribute("aria-label")).toContain("mobile data");
    // And visibly, not only to a screen reader.
    expect(button.textContent).toContain("42s · 20 MB");
  });

  it("says nothing about length or size when it does not know them", () => {
    render(<TourTile cost={null} onPlay={() => {}} posterUrl={null} />);

    const button = screen.getByRole("button");
    // No invented figure, and no empty separator left behind.
    expect(button.getAttribute("aria-label")).toBe("Play the video tour");
    expect(button.textContent).toBe("Video tour");
  });

  it("uses the cover photo as the still, because storage has no video frame", () => {
    const { container } = render(
      <TourTile
        cost="30s · 1 MB"
        onPlay={() => {}}
        posterUrl="https://example.test/cover.jpg"
        posterAlt=""
      />,
    );
    const img = container.querySelector("img");
    expect(img).toHaveAttribute("src", "https://example.test/cover.jpg");
    // The listing name is already on the frame beside it, so the still is
    // decorative here rather than announced twice.
    expect(img).toHaveAttribute("alt", "");
  });

  it("reports the tap", () => {
    const onPlay = jest.fn();
    render(<TourTile cost={null} onPlay={onPlay} posterUrl={null} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });
});

describe("TourVideo, the element that plays", () => {
  it("does not preload, and never carries autoplay", () => {
    const { container } = render(<TourVideo src={SRC} posterUrl={null} />);

    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", SRC);
    // preload="none" rather than the browser default, so even after mounting
    // the element the bytes follow the user's own play, not the render.
    expect(video).toHaveAttribute("preload", "none");
    // Never the attribute: playback is a play() call after a tap on a target
    // that printed the cost, which is a different thing wearing the same name.
    expect(video).not.toHaveAttribute("autoplay");
    // playsInline keeps iOS from taking over the whole screen.
    expect(video).toHaveAttribute("playsinline");
    expect(video).toHaveAttribute("controls");
  });

  it("still carries no autoplay attribute when told to play on mount", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const { container } = render(
      <TourVideo src={SRC} posterUrl={null} playOnMount />,
    );

    expect(container.querySelector("video")).not.toHaveAttribute("autoplay");
    expect(play).toHaveBeenCalledTimes(1);
    play.mockRestore();
  });

  it("does not play on mount unless asked", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    render(<TourVideo src={SRC} posterUrl={null} />);

    expect(play).not.toHaveBeenCalled();
    play.mockRestore();
  });

  it("survives a browser that refuses to play", () => {
    const play = jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValue(new Error("not allowed"));

    expect(() =>
      render(<TourVideo src={SRC} posterUrl={null} playOnMount />),
    ).not.toThrow();
    play.mockRestore();
  });

  it("shows the cover photo until the first frame decodes", () => {
    const { container } = render(
      <TourVideo src={SRC} posterUrl="https://example.test/cover.jpg" />,
    );
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "https://example.test/cover.jpg",
    );
  });

  it("reports an unplayable tour to its owner", () => {
    const onError = jest.fn();
    const { container } = render(
      <TourVideo src={SRC} posterUrl={null} onError={onError} />,
    );
    fireEvent.error(container.querySelector("video")!);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("formatTourCost", () => {
  it("joins what it knows and invents nothing", () => {
    expect(formatTourCost(42, 20_971_520)).toBe("42s · 20 MB");
    expect(formatTourCost(90, null)).toBe("1m 30s");
    expect(formatTourCost(120, null)).toBe("2m");
    expect(formatTourCost(null, 8_388_608)).toBe("8 MB");
    expect(formatTourCost(null, null)).toBeNull();
    expect(formatTourCost(0, 0)).toBeNull();
  });
});

describe("TourBadge", () => {
  it("claims only that a tour exists", () => {
    const { container } = render(<TourBadge />);
    expect(container.textContent).toContain("Video tour");
    // None of these are checkable by software, so none of them may be printed.
    for (const lie of [
      /unedited/i,
      /verified/i,
      /recorded in/i,
      /authentic/i,
    ]) {
      expect(container.textContent).not.toMatch(lie);
    }
  });
});

describe("tourPublicUrl", () => {
  it("addresses the public bucket without signing", () => {
    const url = tourPublicUrl("tours/abc/123.mp4");
    expect(url).toContain(
      "/storage/v1/object/public/listing-tours/tours/abc/123.mp4",
    );
    expect(url).not.toContain("token=");
  });
});
