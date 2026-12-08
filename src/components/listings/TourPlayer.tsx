"use client";

/**
 * A listing's video walkthrough, for a tenant on a phone.
 *
 * WHY IT DOES NOT AUTOPLAY, AND WHY THE SIZE IS ON THE BUTTON.
 * Kenyan mobile data is metered and a tour is up to 50 MB. Starting playback
 * on its own would spend a tenant's bundle without asking, and a tenant
 * browsing ten listings would pay for ten videos they did not choose to watch.
 * So: preload="none" (not even metadata, which costs a request and a few
 * hundred KB per listing), one tap to start, and the file size printed on the
 * tap target so the decision is informed before the money is spent.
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

import { useRef, useState } from "react";

interface TourPlayerProps {
  /** Public URL of the tour object. */
  src: string;
  /** Declared length in seconds, already bounded to 20-90 by the database. */
  durationSeconds: number | null;
  /** Measured by storage, so this figure is real. */
  sizeBytes: number | null;
  /** Listing cover photo, used as the poster frame. */
  posterUrl?: string | null;
}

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

export function TourPlayer({
  src,
  durationSeconds,
  sizeBytes,
  posterUrl,
}: TourPlayerProps) {
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const length = formatDuration(durationSeconds);
  const size = formatSize(sizeBytes);
  const cost = [length, size].filter(Boolean).join(" · ");

  const start = () => {
    setStarted(true);
    // The element mounts in the same tick, so playing is deferred until it is
    // there. The tap is still the user gesture that permits sound.
    requestAnimationFrame(() => {
      videoRef.current?.play().catch(() => {
        // A refused play leaves the native controls in place to tap again.
      });
    });
  };

  if (failed) {
    return (
      <section aria-labelledby="tour-heading" className="mb-6">
        <h2
          id="tour-heading"
          className="text-base font-semibold text-gray-900 mb-2"
        >
          Video tour
        </h2>
        <p className="text-sm text-gray-500">This tour could not be played.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="tour-heading" className="mb-6">
      <div className="flex items-baseline justify-between gap-3 mb-2">
        <h2 id="tour-heading" className="text-base font-semibold text-gray-900">
          Video tour
        </h2>
        {cost && !started && (
          <span className="text-xs text-gray-500">{cost}</span>
        )}
      </div>

      {/* 9:16, because these are recorded on a phone held upright. Capped in
          height so it does not push the rent and the contact button off a
          small screen. */}
      <div className="relative mx-auto w-full max-w-[280px] aspect-[9/16] max-h-[65vh] overflow-hidden rounded-xl bg-gray-900">
        {started ? (
          <video
            ref={videoRef}
            src={src}
            poster={posterUrl ?? undefined}
            controls
            playsInline
            preload="none"
            className="h-full w-full object-contain"
            onError={() => setFailed(true)}
          />
        ) : (
          <button
            type="button"
            onClick={start}
            className="group absolute inset-0 flex flex-col items-center justify-center gap-3 text-white"
            // The data cost is in the accessible name, not only in the small
            // grey text beside the heading, so it reaches a screen reader too.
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
                alt=""
                className="absolute inset-0 h-full w-full object-cover opacity-60"
              />
            )}
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-white/95 shadow-lg transition group-active:scale-95">
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="ml-0.5 h-6 w-6 fill-gray-900"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
            {cost && (
              <span className="relative rounded-full bg-black/55 px-3 py-1 text-xs font-medium">
                {cost}
              </span>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

/** Small marker for a listing card. Says what is true and nothing more. */
export function TourBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-gray-900/80 px-2 py-0.5 text-[11px] font-medium text-white ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-3 w-3 fill-current"
      >
        <path d="M8 5v14l11-7z" />
      </svg>
      Video tour
    </span>
  );
}
