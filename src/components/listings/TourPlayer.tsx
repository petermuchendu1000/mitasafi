"use client";

/**
 * The pieces a listing's video walkthrough is made of, for a tenant on a phone.
 *
 * WHY THESE ARE PIECES AND NOT A PLAYER.
 * This was one self-contained `TourPlayer` section with its own heading, sitting
 * below the rent card while the photos sat above it. A tenant deciding whether a
 * place is worth crossing Nairobi for was shown the photos in one place and the
 * video somewhere else, as though the video were an extra rather than the best
 * thing on the page. So the gallery owns the video now: it is media item one,
 * the large frame on the left on a desktop and the first thing on the phone
 * before any swipe. These are the two parts the gallery needs, the tap target
 * and the element that plays.
 *
 * WHY IT DOES NOT AUTOPLAY, AND WHY THE SIZE IS ON THE BUTTON.
 * Kenyan mobile data is metered and a tour is up to 50 MB. Starting playback
 * on its own would spend a tenant's bundle without asking, and a tenant
 * browsing ten listings would pay for ten videos they did not choose to watch.
 * So: preload="none" (not even metadata, which costs a request and a few
 * hundred KB per listing), one tap to start, and the file size printed on the
 * tap target so the decision is informed before the money is spent.
 *
 * There is no `autoPlay` attribute anywhere, on purpose. TourVideo plays by
 * calling play() on the element, which only ever happens on the tick after a
 * tenant tapped a target that printed the cost. An attribute would play on
 * render, which is a different thing wearing the same name.
 *
 * WHAT THE LABEL CLAIMS. "Video tour", the length, and the size. Not
 * "unedited", not "verified", not "recorded in the app". The first two are not
 * checkable by software at all. The third sounds checkable and is not: the
 * upload goes browser-direct with the public anon key, so any flag saying
 * "this came from our recorder" is written by the same client that could have
 * picked the file from a gallery. A badge is only worth having if it cannot be
 * self-awarded.
 *
 * The poster is the listing's cover photo. Supabase Storage has no video
 * thumbnail, and this project has image transformation disabled, so there is
 * no frame to pull and no reason to pretend otherwise.
 */

import { useEffect, useRef } from "react";

function formatDuration(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${m}m` : `${m}m ${rest}s`;
}

function formatSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / 1_048_576).toFixed(0)} MB`;
}

/**
 * "53s · 8 MB", or whichever half is known, or null when neither is.
 *
 * Returns null rather than a placeholder: an invented figure about someone's
 * data bundle is worse than no figure.
 */
export function formatTourCost(
  durationSeconds: number | null,
  sizeBytes: number | null,
): string | null {
  const parts = [formatDuration(durationSeconds), formatSize(sizeBytes)].filter(
    Boolean,
  );
  return parts.length ? parts.join(" · ") : null;
}

/** The play triangle, at whatever size the caller needs. */
function PlayGlyph({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

interface TourTileProps {
  /** Listing cover photo, used as the still behind the play button. */
  posterUrl?: string | null;
  /** Length and size, from formatTourCost. */
  cost: string | null;
  onPlay: () => void;
  /** Alt text for the still. Empty when a sibling already names the listing. */
  posterAlt?: string;
}

/**
 * The tap target: a still, a play button, and what playing will cost.
 *
 * Fills its positioned parent, so it drops into the gallery's main frame and
 * into the full screen viewer without either of them knowing what a video is.
 * It renders no media element, which is the point: before the tap there is
 * nothing on the page for the browser to fetch.
 */
export function TourTile({
  posterUrl,
  cost,
  onPlay,
  posterAlt = "",
}: TourTileProps) {
  return (
    <button
      type="button"
      onClick={onPlay}
      className="group absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gray-900 text-white"
      // The data cost is in the accessible name, not only in the small pill, so
      // it reaches a screen reader before the bytes are spent.
      aria-label={
        cost
          ? `Play the video tour. ${cost}. Uses mobile data.`
          : "Play the video tour"
      }
    >
      {posterUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={posterUrl}
          alt={posterAlt}
          className="absolute inset-0 h-full w-full object-cover opacity-60"
        />
      )}
      <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-white/95 shadow-lg transition group-active:scale-95">
        <PlayGlyph className="ml-0.5 h-6 w-6 fill-gray-900" />
      </span>
      <span className="relative inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs font-medium">
        <PlayGlyph className="h-3 w-3 fill-current" />
        {cost ? `Video tour · ${cost}` : "Video tour"}
      </span>
    </button>
  );
}

interface TourVideoProps {
  /** Public URL of the tour object. */
  src: string;
  /** Listing cover photo, shown until the first frame decodes. */
  posterUrl?: string | null;
  /**
   * Play on mount. True only when the tenant reached this element by tapping a
   * target that showed the cost, so the play is theirs and so is the gesture
   * that permits sound.
   */
  playOnMount?: boolean;
  onError?: () => void;
  className?: string;
}

/** The element that actually plays. Portrait, so it is fitted, never cropped. */
export function TourVideo({
  src,
  posterUrl,
  playOnMount = false,
  onError,
  className = "absolute inset-0 h-full w-full bg-black object-contain",
}: TourVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!playOnMount) return;
    videoRef.current?.play().catch(() => {
      // A refused play leaves the native controls in place to tap again.
    });
  }, [playOnMount, src]);

  return (
    <video
      ref={videoRef}
      src={src}
      poster={posterUrl ?? undefined}
      controls
      playsInline
      preload="none"
      className={className}
      onError={onError}
    />
  );
}

/** Small marker for a listing card. Says what is true and nothing more. */
export function TourBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-gray-900/80 px-2 py-0.5 text-[11px] font-medium text-white ${className}`}
    >
      <PlayGlyph className="h-3 w-3 fill-current" />
      Video tour
    </span>
  );
}
