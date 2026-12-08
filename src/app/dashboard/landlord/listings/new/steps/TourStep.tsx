"use client";

/**
 * Record a walkthrough, in the wizard, on a phone.
 *
 * Mobile first and deliberately short on words: a title, one button, a timer,
 * and a single line about what it does for the listing. The landlord is
 * standing in a flat holding a phone, not reading.
 *
 * Recording here is the main path rather than a convenience. The storage
 * ceiling is 50 MB, which over 60 seconds is about 7 Mbps, and stock phone
 * camera profiles run far above that (documented Pixel 4: 33 Mbps at 1080p,
 * 18 Mbps at 720p). So a file straight from the camera roll will usually be
 * refused on size, while recording here asks for 720p at a modest bitrate.
 * Picking a file stays available because some browsers cannot record at all,
 * and the error explains the size when it bites.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useWizard } from "../context";
import {
  TOUR_MAX_SECONDS,
  TOUR_MIN_SECONDS,
  formatMegabytes,
  tourPublicUrl,
  useTourUpload,
} from "../useTourUpload";

export function TourStep() {
  const { state, updateFormData } = useWizard();
  const { formData } = state;
  const {
    isRecording,
    isUploading,
    elapsedSeconds,
    error,
    clearError,
    startRecording,
    stopRecording,
    cancelRecording,
    upload,
    uploadPickedFile,
    remove,
  } = useTourUpload();

  const previewRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    },
    [localPreview],
  );

  const hasTour = !!formData.tourPath;
  const longEnough = elapsedSeconds >= TOUR_MIN_SECONDS;

  const beginRecording = useCallback(async () => {
    clearError();
    const settled = await startRecording(previewRef.current);
    if (!settled) return;
    const take = await settled;
    if (!take) return;

    const result = await upload(take.blob, take.seconds);
    if (result) {
      setLocalPreview(result.previewUrl);
      updateFormData({
        tourPath: result.path,
        tourDurationSeconds: result.durationSeconds,
      });
    }
  }, [clearError, startRecording, upload, updateFormData]);

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const result = await uploadPickedFile(file);
    if (result) {
      setLocalPreview(result.previewUrl);
      updateFormData({
        tourPath: result.path,
        tourDurationSeconds: result.durationSeconds,
      });
    }
  };

  const onRemove = async () => {
    const path = formData.tourPath;
    if (localPreview) {
      URL.revokeObjectURL(localPreview);
      setLocalPreview(null);
    }
    updateFormData({ tourPath: "", tourDurationSeconds: null });
    if (path) await remove(path);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Video tour</h2>
        <p className="mt-1 text-sm text-gray-600">
          A {TOUR_MIN_SECONDS} to {TOUR_MAX_SECONDS} second walk through the
          place. Listings with one show higher in search.
        </p>
      </div>

      {/* 9:16 for the viewfinder and the saved tour, because both show a phone
          video and anything else would letterbox it. The empty state does not:
          measured on a 390x844 phone, a 9:16 placeholder was 462px of the
          viewport for the words "No tour yet", and it pushed "Record now" past
          the fold. The frame changing height between empty and recording costs
          nothing, since opening the camera redraws the screen anyway. */}
      {isRecording || hasTour ? (
        <div className="relative mx-auto w-full max-w-[260px] aspect-[9/16] overflow-hidden rounded-xl bg-gray-900">
          {isRecording ? (
            <>
              <video
                ref={previewRef}
                playsInline
                muted
                className="h-full w-full object-cover"
              />
              <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/60 px-2.5 py-1">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                <span className="text-xs font-medium tabular-nums text-white">
                  {elapsedSeconds}s
                </span>
              </div>
              {!longEnough && (
                <div className="absolute bottom-3 left-3 right-3 rounded-lg bg-black/60 px-3 py-2 text-center text-xs text-white">
                  Keep going to {TOUR_MIN_SECONDS}s
                </div>
              )}
            </>
          ) : (
            <video
              src={localPreview ?? tourPublicUrl(formData.tourPath)}
              controls
              playsInline
              preload="metadata"
              className="h-full w-full object-contain"
            />
          )}
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-[260px] items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 py-7 text-sm text-gray-500">
          No tour yet
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {isUploading && <p className="text-sm text-gray-600">Uploading…</p>}

      <div className="flex flex-col gap-2">
        {isRecording ? (
          <>
            <button
              type="button"
              onClick={stopRecording}
              disabled={!longEnough}
              className="w-full rounded-xl bg-red-600 py-3 text-sm font-semibold text-white disabled:bg-gray-300"
            >
              {longEnough ? "Stop and save" : `Stop at ${TOUR_MIN_SECONDS}s`}
            </button>
            <button
              type="button"
              onClick={cancelRecording}
              className="w-full rounded-xl border border-gray-300 py-3 text-sm font-medium text-gray-700"
            >
              Cancel
            </button>
          </>
        ) : hasTour ? (
          <>
            <p className="text-sm text-gray-600">
              {formData.tourDurationSeconds
                ? `${Math.round(formData.tourDurationSeconds)}s tour saved`
                : "Tour saved"}
            </p>
            <button
              type="button"
              onClick={onRemove}
              disabled={isUploading}
              className="w-full rounded-xl border border-gray-300 py-3 text-sm font-medium text-gray-700 disabled:opacity-50"
            >
              Remove
            </button>
          </>
        ) : (
          <>
            {/* Offered unconditionally. Probing MediaRecorder during render
                would either read a missing global on the server or disagree
                with the server's HTML on hydration, and the hook already
                answers a browser that cannot record with a plain message
                pointing at the file picker. */}
            <button
              type="button"
              onClick={beginRecording}
              disabled={isUploading}
              className="w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              Record now
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={isUploading}
              className="w-full rounded-xl border border-gray-300 py-3 text-sm font-medium text-gray-700 disabled:opacity-50"
            >
              Choose a file
            </button>
            <p className="text-xs text-gray-500">
              Up to {formatMegabytes(52_428_800)}. Recording here keeps the file
              small enough.
            </p>
          </>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        // capture opens the camera directly on Chrome on Android and on iOS
        // Safari. It is a hint, not a control: desktop browsers ignore it.
        capture="environment"
        onChange={onPickFile}
        className="hidden"
      />
    </div>
  );
}
