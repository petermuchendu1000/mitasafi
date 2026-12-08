/**
 * @jest-environment jsdom
 */

/**
 * The video tour player, and the data-cost promises it makes.
 *
 * WHY THIS EXISTS
 *   A tour is up to 50 MB and these tenants are on metered Kenyan mobile data.
 *   The whole point of this component is that it spends none of that bundle
 *   until a tenant taps, and that the tenant knows the size before tapping. Both
 *   are one-character changes away from being false: a stray `autoPlay`, or a
 *   `preload` left at the browser default of "metadata", and the page quietly
 *   starts fetching on every listing view.
 *
 *   That is exactly the kind of regression nobody notices in review and nobody
 *   notices in staging on wifi. So it is asserted here: no media element exists
 *   at all before the tap, the cost is on the tap target, and preload is "none"
 *   after it.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { TourBadge, TourPlayer } from "../TourPlayer";
import { tourPublicUrl } from "@/lib/listings/tour";

const SRC =
  "https://example.test/storage/v1/object/public/listing-tours/tours/u/1.mp4";

describe("TourPlayer", () => {
  it("fetches nothing before the tenant asks for it", () => {
    const { container } = render(
      <TourPlayer
        src={SRC}
        durationSeconds={42}
        sizeBytes={20_971_520}
        posterUrl={null}
      />,
    );
    // No <video> and no <source>: nothing for the browser to request.
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector("source")).toBeNull();
    // And the src must not be sitting in the markup on an element that would
    // fetch it either.
    expect(container.innerHTML).not.toContain(SRC);
  });

  it("puts the length and the size on the tap target, including for a screen reader", () => {
    render(
      <TourPlayer
        src={SRC}
        durationSeconds={42}
        sizeBytes={20_971_520}
        posterUrl={null}
      />,
    );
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
  });

  it("renders the video only after a tap, and still does not preload", () => {
    const { container } = render(
      <TourPlayer
        src={SRC}
        durationSeconds={42}
        sizeBytes={20_971_520}
        posterUrl={null}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", SRC);
    // preload="none" rather than the browser default, so even after mounting
    // the element the bytes follow the user's own play, not the render.
    expect(video).toHaveAttribute("preload", "none");
    // Never autoplay: that would spend the bundle without being asked.
    expect(video).not.toHaveAttribute("autoplay");
    // playsInline keeps iOS from taking over the whole screen.
    expect(video).toHaveAttribute("playsinline");
    expect(video).toHaveAttribute("controls");
  });

  it("uses the listing cover photo as the poster, because storage has no video frame", () => {
    const { container } = render(
      <TourPlayer
        src={SRC}
        durationSeconds={30}
        sizeBytes={1_048_576}
        posterUrl="https://example.test/cover.jpg"
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "https://example.test/cover.jpg",
    );
  });

  it("says nothing about length or size when it does not know them", () => {
    render(
      <TourPlayer
        src={SRC}
        durationSeconds={null}
        sizeBytes={null}
        posterUrl={null}
      />,
    );
    const button = screen.getByRole("button");
    // No invented figure, and no empty separator left behind.
    expect(button.getAttribute("aria-label")).toBe("Play the video tour");
    expect(screen.queryByText(/MB/)).toBeNull();
  });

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

  it("heading survives a tour that will not play", () => {
    const { container } = render(
      <TourPlayer
        src={SRC}
        durationSeconds={42}
        sizeBytes={1}
        posterUrl={null}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    fireEvent.error(container.querySelector("video")!);
    expect(screen.getByText(/could not be played/i)).toBeInTheDocument();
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
