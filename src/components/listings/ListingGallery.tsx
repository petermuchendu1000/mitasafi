"use client";

/**
 * A listing's media, photos and video walkthrough in one place.
 *
 * WHY THE VIDEO IS IN HERE
 *   It used to be its own section with its own heading, below the rent card,
 *   while the photos sat above it. A tenant deciding whether a place is worth
 *   an hour in Nairobi traffic was shown the photos in one place and the thing
 *   that would actually settle it somewhere else. So the video is media item
 *   one: the large frame on the left on a desktop, and the first thing on a
 *   phone before any swipe or tap of the arrows.
 *
 * WHERE IT PLAYS, AND WHY NOT IN THE MOSAIC FRAME
 *   These are recorded on a phone held upright, so they are 9:16. The mosaic
 *   frame is 4:3 on a phone and wider still on a desktop. Fitting a portrait
 *   video into that leaves it about 165px wide on a 390px screen, and letting
 *   the frame grow tall enough for it would change the frame's height between
 *   slide one and slide two, so the page would jump on every swipe. The slide
 *   is therefore the still with a play button on it, and the tap opens the full
 *   screen viewer, where a portrait video gets the whole screen. That is both
 *   bigger than the old inline player, which was capped at 280px wide, and
 *   steady under the thumb.
 *
 * THE DATA RULE SURVIVES THE MOVE
 *   No media element exists until a tenant taps a target that printed the
 *   length and the size. Opening the viewer on a photo and swiping to the video
 *   shows the same target again rather than a loaded video, because arriving at
 *   something is not the same as asking for it. See TourPlayer.tsx.
 */

import { useId, useRef, useState, type TouchEvent } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, Images, X } from "lucide-react";
import { HomeIcon } from "@/components/landing/HomeIcons";
import type { ListingPhoto } from "@/lib/listings/types";
import { TourTile, TourVideo, formatTourCost } from "./TourPlayer";
import styles from "./listing-gallery.module.css";

export interface GalleryTour {
  /** Public URL of the tour object. */
  src: string;
  /** Declared length in seconds, already bounded to 20-90 by the database. */
  durationSeconds: number | null;
  /** Measured by storage, so this figure is real. */
  sizeBytes: number | null;
}

interface ListingGalleryProps {
  photos: ListingPhoto[];
  title: string;
  coverPhoto?: string | null;
  /** The video walkthrough, when the listing has one. */
  tour?: GalleryTour | null;
}

const categoryLabels: Record<ListingPhoto["category"], string> = {
  cover: "Cover",
  living: "Living room",
  bedroom: "Bedroom",
  kitchen: "Kitchen",
  bathroom: "Bathroom",
  exterior: "Exterior",
  amenity: "Amenities",
  extra: "Other",
};

type PhotoCategory = ListingPhoto["category"] | "all";

/**
 * One thing a tenant can look at. The video is an item like any other so that
 * the index, the counter, the swipe, the arrows and the filmstrip all count it
 * without a special case at each of them.
 */
type MediaItem =
  | { kind: "tour"; id: "tour" }
  | { kind: "photo"; id: string; photo: ListingPhoto };

function photoLabel(photo: ListingPhoto, index: number) {
  return `${categoryLabels[photo.category] ?? "Listing"} photo ${index + 1}`;
}

/** What the enlarge button on an item announces. */
function itemLabel(item: MediaItem, index: number) {
  return item.kind === "tour"
    ? "Play the video tour"
    : `Enlarge photo ${index + 1}`;
}

export function ListingGallery({
  photos,
  title,
  coverPhoto,
  tour,
}: ListingGalleryProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [category, setCategory] = useState<PhotoCategory>("all");
  // Whether the tenant has asked for the video on this page view. Once asked,
  // the element stays mounted across viewer opens; preload="none" means a
  // paused video costs nothing, so asking twice would be friction for no saving.
  const [tourAsked, setTourAsked] = useState(false);
  const [tourAutoPlay, setTourAutoPlay] = useState(false);
  const [tourFailed, setTourFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);

  const sortedPhotos = photos
    .filter((photo) => photo.url)
    .sort((a, b) => a.sort_order - b.sort_order);
  if (sortedPhotos.length === 0 && coverPhoto) {
    sortedPhotos.push({
      id: "listing-cover",
      url: coverPhoto,
      path: "",
      category: "cover",
      sort_order: 0,
    });
  }

  // The still behind the play button. Storage has no video thumbnail and image
  // transformation is off, so this is the cover photo or nothing.
  const tourPoster = coverPhoto ?? sortedPhotos[0]?.url ?? null;
  const tourCost = tour
    ? formatTourCost(tour.durationSeconds, tour.sizeBytes)
    : null;
  const hasTour = Boolean(tour) && !tourFailed;

  const items: MediaItem[] = [
    ...(hasTour ? [{ kind: "tour", id: "tour" } as const] : []),
    ...sortedPhotos.map(
      (photo) => ({ kind: "photo", id: photo.id, photo }) as const,
    ),
  ];

  const categories = Array.from(
    new Set(sortedPhotos.map((photo) => photo.category)),
  );
  // A category is a property of a photo, so filtering to one drops the video.
  const filtered =
    category === "all"
      ? items
      : items.filter(
          (item) => item.kind === "photo" && item.photo.category === category,
        );
  const mainIndex = Math.min(currentIndex, items.length - 1);
  const viewerItem = filtered[viewerIndex];

  function openViewer(index: number) {
    if (swiped.current) return;
    setCategory("all");
    setViewerIndex(index);
    dialog.current?.showModal();
    setViewerOpen(true);
  }

  /** The tap that spends data. Its target carried the length and the size. */
  function askForTour() {
    setTourAsked(true);
    setTourAutoPlay(true);
  }

  /** From the mosaic: open the viewer on the video and start it there. */
  function openTourFromMosaic() {
    if (swiped.current) return;
    askForTour();
    openViewer(items.findIndex((item) => item.kind === "tour"));
  }

  function moveMain(step: number) {
    setCurrentIndex(
      (index) =>
        (Math.min(index, items.length - 1) + step + items.length) %
        items.length,
    );
  }

  function moveViewer(step: number) {
    // Landing on the video by navigating is not asking for it to play.
    setTourAutoPlay(false);
    setViewerIndex(
      (index) => (index + step + filtered.length) % filtered.length,
    );
  }

  function startSwipe(event: TouchEvent<HTMLElement>) {
    swiped.current = false;
    const touch = event.touches[0];
    touchStart.current =
      event.touches.length === 1
        ? { x: touch.clientX, y: touch.clientY }
        : null;
  }

  function finishSwipe(
    event: TouchEvent<HTMLElement>,
    move: (step: number) => void,
  ) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || event.touches.length) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.3) return;
    swiped.current = true;
    move(dx > 0 ? -1 : 1);
  }

  if (items.length === 0) {
    return (
      <div className={styles.placeholder}>
        <HomeIcon name="home" size={30} />
        <p>No photos available</p>
      </div>
    );
  }

  const item = items[mainIndex];
  const mediaLabel = hasTour
    ? "Property photos and video tour"
    : "Property photos";
  return (
    <section aria-label={mediaLabel} className={styles.gallery}>
      <div
        className={styles.mosaic}
        data-thumbnails={Math.min(items.length - 1, 2)}
      >
        <div
          className={styles.mainFrame}
          onTouchStart={items.length > 1 ? startSwipe : undefined}
          onTouchEnd={
            items.length > 1
              ? (event) => finishSwipe(event, moveMain)
              : undefined
          }
          onTouchCancel={() => {
            touchStart.current = null;
          }}
        >
          {item.kind === "tour" ? (
            <TourTile
              posterUrl={tourPoster}
              cost={tourCost}
              onPlay={openTourFromMosaic}
              posterAlt={`${title}, cover photo`}
            />
          ) : (
            <button
              type="button"
              className={styles.photo}
              onClick={() => openViewer(mainIndex)}
              onPointerDown={(event) => {
                if (event.pointerType !== "touch") swiped.current = false;
              }}
              onKeyDown={() => {
                swiped.current = false;
              }}
              aria-label={itemLabel(item, mainIndex)}
            >
              <Image
                key={item.photo.url}
                src={item.photo.url}
                alt={`${title}, ${photoLabel(item.photo, mainIndex)}`}
                fill
                priority={mainIndex === 0}
                sizes="(max-width: 720px) 100vw, (max-width: 950px) 70vw, 52vw"
                unoptimized
                draggable={false}
              />
            </button>
          )}
          {items.length > 1 && (
            <div className={styles.steps}>
              <button
                type="button"
                className={styles.photoControl}
                onClick={() => moveMain(-1)}
                aria-label="Previous item"
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.photoControl}
                onClick={() => moveMain(1)}
                aria-label="Next item"
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </div>
          )}
          {items.length > 1 && (
            <span className={styles.counter} role="status">
              {mainIndex + 1} of {items.length}
            </span>
          )}
        </div>

        {items.slice(1, 3).map(
          (thumbnail, index) =>
            thumbnail.kind === "photo" && (
              <button
                key={thumbnail.id}
                type="button"
                className={styles.thumbnail}
                aria-label={itemLabel(thumbnail, index + 1)}
                onClick={() => {
                  swiped.current = false;
                  openViewer(index + 1);
                }}
              >
                <Image
                  src={thumbnail.photo.url}
                  alt={`${title}, ${photoLabel(thumbnail.photo, index + 1)}`}
                  fill
                  sizes="280px"
                  unoptimized
                />
              </button>
            ),
        )}
        <button
          className={styles.viewPhotos}
          type="button"
          onClick={() => {
            swiped.current = false;
            openViewer(mainIndex);
          }}
        >
          <Images size={17} aria-hidden="true" />{" "}
          {hasTour
            ? "View all"
            : items.length === 1
              ? "View photo"
              : "View all photos"}
        </button>
      </div>

      <dialog
        ref={dialog}
        className={styles.viewer}
        aria-labelledby={titleId}
        onClose={() => setViewerOpen(false)}
        onKeyDown={(event) => {
          // Left and right belong to the video's own scrubber while it has
          // focus. Taking them would make seeking skip the slide instead.
          if ((event.target as HTMLElement).tagName === "VIDEO") return;
          if (
            filtered.length < 2 ||
            !["ArrowLeft", "ArrowRight"].includes(event.key)
          )
            return;
          event.preventDefault();
          moveViewer(event.key === "ArrowLeft" ? -1 : 1);
        }}
      >
        <header className={styles.viewerHeader}>
          <h2 id={titleId}>{mediaLabel}</h2>
          <span role="status">
            {viewerIndex + 1} of {filtered.length}
          </span>
          <button
            type="button"
            className={styles.viewerControl}
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X size={23} aria-hidden="true" />
          </button>
        </header>
        {categories.length > 1 && (
          <div
            className={styles.categories}
            role="group"
            aria-label="Filter photos"
          >
            {(["all", ...categories] as PhotoCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={category === cat}
                onClick={() => {
                  setCategory(cat);
                  setViewerIndex(0);
                  setTourAutoPlay(false);
                }}
              >
                {cat === "all"
                  ? hasTour
                    ? "All"
                    : "All photos"
                  : (categoryLabels[cat] ?? "Other")}
              </button>
            ))}
          </div>
        )}
        <div
          className={styles.viewerImage}
          onTouchStart={filtered.length > 1 ? startSwipe : undefined}
          onTouchEnd={
            filtered.length > 1
              ? (event) => finishSwipe(event, moveViewer)
              : undefined
          }
        >
          {viewerOpen && viewerItem?.kind === "photo" && (
            <Image
              src={viewerItem.photo.url}
              alt={`${title}, ${photoLabel(viewerItem.photo, viewerIndex)}`}
              fill
              sizes="100vw"
              unoptimized
              draggable={false}
            />
          )}
          {viewerOpen &&
            viewerItem?.kind === "tour" &&
            tour &&
            (tourAsked ? (
              <TourVideo
                src={tour.src}
                posterUrl={tourPoster}
                playOnMount={tourAutoPlay}
                onError={() => {
                  setTourFailed(true);
                  dialog.current?.close();
                }}
              />
            ) : (
              <TourTile
                posterUrl={tourPoster}
                cost={tourCost}
                onPlay={askForTour}
                posterAlt={`${title}, cover photo`}
              />
            ))}
          {filtered.length > 1 && (
            <>
              <button
                type="button"
                className={styles.viewerControl}
                onClick={() => moveViewer(-1)}
                aria-label="Previous item"
              >
                <ChevronLeft size={24} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.viewerControl}
                onClick={() => moveViewer(1)}
                aria-label="Next item"
              >
                <ChevronRight size={24} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        {viewerOpen && filtered.length > 1 && (
          <div
            className={styles.filmstrip}
            role="group"
            aria-label="Thumbnails"
          >
            {filtered.map((thumbnail, index) => (
              <button
                key={thumbnail.id}
                type="button"
                aria-label={
                  thumbnail.kind === "tour"
                    ? "Show the video tour"
                    : `Show photo ${index + 1}`
                }
                aria-current={viewerIndex === index ? "true" : undefined}
                onClick={() => {
                  setTourAutoPlay(false);
                  setViewerIndex(index);
                }}
              >
                {thumbnail.kind === "photo" ? (
                  <Image
                    src={thumbnail.photo.url}
                    alt=""
                    fill
                    sizes="68px"
                    unoptimized
                  />
                ) : (
                  <span className={styles.filmstripTour} aria-hidden="true">
                    {tourPoster && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={tourPoster} alt="" />
                    )}
                    <svg viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </dialog>
    </section>
  );
}

export default ListingGallery;
