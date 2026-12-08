"use client";

/**
 * Record or pick a short property walkthrough and put it in the listing-tours
 * bucket.
 *
 * WHAT THIS IS NOT. It does not establish that a video is unedited, or that it
 * shows the property it is attached to. Neither is checkable by software:
 * every file-level editing signal (container atoms, encoder tags, GOP
 * structure, timestamp continuity) survives one re-encode or is simply written
 * by hand, C2PA's own security notes list pointing a camera at a screen as a
 * valid-but-misleading capture, and browser geolocation has a normative
 * emulation API plus an Android mock-location setting. So nothing here claims
 * it, and no column records a claim about it. Recording in the app narrows the
 * opportunity for deception; it proves nothing, and the tenant-facing label is
 * just "Video tour".
 *
 * WHY RECORDING IS THE PRIMARY PATH AND PICKING A FILE IS THE FALLBACK.
 * The project's storage ceiling is 50 MiB per object, which over 60 seconds is
 * a budget of about 6.99 Mbps. Stock phone camera profiles are far above that:
 * documented Pixel 4 figures are 33 Mbps at 1080p30 and 18 Mbps at 720p30, so
 * a raw camera file will usually be refused on size. Recording here instead
 * lets us ask for 720p at a modest bitrate and land around 15-22 MiB.
 *
 * WHY THE SIZE IS CHECKED AFTER RECORDING ANYWAY.
 * videoBitsPerSecond is a hint. Safari has historically ignored it and emitted
 * roughly 9.7 Mbps, and has produced zero-byte blobs on longer recordings. So
 * the blob is measured once it exists, and the bucket enforces the same limit
 * server-side regardless of what this file believes.
 *
 * WHY DURATION COMES FROM A TIMER AND NOT FROM THE FILE.
 * MediaRecorder output does not carry dependable duration metadata in either
 * engine, so asking a <video> element for it returns Infinity or 0 often
 * enough to be useless. The recorder's own wall clock is the honest source,
 * and the database bounds whatever it reports to 20-90 seconds.
 */

import { useCallback, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  TOUR_BUCKET,
  TOUR_MAX_BYTES,
  TOUR_MAX_SECONDS,
  TOUR_MIN_SECONDS,
} from "@/lib/listings/tour";

export {
  TOUR_BUCKET,
  TOUR_MAX_BYTES,
  TOUR_MAX_SECONDS,
  TOUR_MIN_SECONDS,
  tourPublicUrl,
} from "@/lib/listings/tour";
/** Targets roughly 15-22 MiB for a 60 second take, when the encoder obeys. */
const TARGET_VIDEO_BITS_PER_SECOND = 2_500_000;
const TARGET_AUDIO_BITS_PER_SECOND = 64_000;

/**
 * Probed in this order. mp4 first because Safari produces it and Chrome plays
 * it, so one container covers both targets; webm is the Chrome-era fallback.
 */
const CANDIDATE_TYPES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  "video/mp4",
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  "video/webm",
] as const;

const ACCEPTED_UPLOAD_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

export interface TourResult {
  path: string;
  durationSeconds: number;
  sizeBytes: number;
  /** Object URL for local preview. The caller revokes it. */
  previewUrl: string;
}

export function pickRecordingType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const type of CANDIDATE_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // isTypeSupported throws rather than returning false on some engines.
    }
  }
  return null;
}

export function canRecordInBrowser(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    pickRecordingType() !== null
  );
}

function extensionFor(mimeType: string): string {
  if (mimeType.startsWith("video/mp4")) return "mp4";
  if (mimeType.startsWith("video/webm")) return "webm";
  if (mimeType === "video/quicktime") return "mov";
  return "mp4";
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export function useTourUpload() {
  const [isRecording, setIsRecording] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const settleRef = useRef<
    ((r: { blob: Blob; seconds: number } | null) => void) | null
  >(null);

  const cleanUp = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setIsRecording(false);
  }, []);

  /**
   * Opens the rear camera and starts recording. The returned promise settles
   * when stopRecording is called, or with null if the take was unusable.
   */
  const startRecording = useCallback(
    async (previewEl?: HTMLVideoElement | null) => {
      setError(null);
      const mimeType = pickRecordingType();
      if (!mimeType) {
        setError("This browser cannot record video. Choose a file instead.");
        return null;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // facingMode is a preference, not a guarantee: a laptop has only one
          // camera and will hand back whatever it has.
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: true,
        });
      } catch (e) {
        setError(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "Camera access was declined. Allow it, or choose a file instead."
            : "The camera could not be opened. Choose a file instead.",
        );
        return null;
      }

      streamRef.current = stream;
      if (previewEl) {
        previewEl.srcObject = stream;
        previewEl.muted = true;
        try {
          await previewEl.play();
        } catch {
          // Autoplay of a muted local preview is normally allowed; if it is
          // not, the recording still runs and only the preview is blank.
        }
      }

      chunksRef.current = [];
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: TARGET_VIDEO_BITS_PER_SECOND,
          audioBitsPerSecond: TARGET_AUDIO_BITS_PER_SECOND,
        });
      } catch {
        // Some engines reject the options object but accept the bare stream.
        try {
          recorder = new MediaRecorder(stream);
        } catch {
          cleanUp();
          setError("This browser cannot record video. Choose a file instead.");
          return null;
        }
      }

      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsedSeconds(0);

      const settled = new Promise<{ blob: Blob; seconds: number } | null>(
        (resolve) => {
          settleRef.current = resolve;
        },
      );

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const seconds = Math.round((Date.now() - startedAtRef.current) / 1000);
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mimeType,
        });
        cleanUp();
        // A zero-byte result is a known Safari failure on longer takes, so it
        // is reported as a failed take rather than uploaded as an empty file.
        settleRef.current?.(blob.size > 0 ? { blob, seconds } : null);
        settleRef.current = null;
        if (blob.size === 0) {
          setError("That recording came back empty. Try a shorter take.");
        }
      };

      // A timeslice keeps data flowing instead of buffering one huge chunk.
      recorder.start(1000);
      setIsRecording(true);

      tickRef.current = setInterval(() => {
        const s = Math.round((Date.now() - startedAtRef.current) / 1000);
        setElapsedSeconds(s);
        // Hard stop, so a landlord who walks away cannot produce a 10 minute
        // file that the bucket will refuse after the whole upload.
        if (
          s >= TOUR_MAX_SECONDS &&
          recorderRef.current?.state === "recording"
        ) {
          recorderRef.current.stop();
        }
      }, 250);

      return settled;
    },
    [cleanUp],
  );

  const stopRecording = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const cancelRecording = useCallback(() => {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    settleRef.current?.(null);
    settleRef.current = null;
    cleanUp();
    setElapsedSeconds(0);
  }, [cleanUp]);

  /** Puts a blob in the bucket under tours/<uid>/ and returns its path. */
  const upload = useCallback(
    async (blob: Blob, durationSeconds: number): Promise<TourResult | null> => {
      setError(null);

      if (blob.size === 0) {
        setError("That file is empty.");
        return null;
      }
      if (blob.size > TOUR_MAX_BYTES) {
        setError(
          `That video is ${formatMegabytes(blob.size)}. The limit is 50 MB, so record one here instead of uploading from your camera roll.`,
        );
        return null;
      }
      if (durationSeconds < TOUR_MIN_SECONDS) {
        setError(`A tour needs to be at least ${TOUR_MIN_SECONDS} seconds.`);
        return null;
      }
      if (durationSeconds > TOUR_MAX_SECONDS) {
        setError(`A tour needs to be ${TOUR_MAX_SECONDS} seconds or less.`);
        return null;
      }

      const type = blob.type?.split(";")[0] || "video/mp4";
      if (!ACCEPTED_UPLOAD_TYPES.includes(type)) {
        setError("That file is not an mp4, webm or mov video.");
        return null;
      }

      setIsUploading(true);
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) {
          setError("Sign in again to upload a tour.");
          return null;
        }

        // The storage policy requires exactly tours/<own uid>/, and the table
        // trigger checks the same prefix against landlord_id.
        const path = `tours/${user.id}/${Date.now()}.${extensionFor(type)}`;
        const { error: uploadError } = await supabase.storage
          .from(TOUR_BUCKET)
          .upload(path, blob, { contentType: type, upsert: false });

        if (uploadError) {
          setError(
            uploadError.message || "The upload did not finish. Try again.",
          );
          return null;
        }

        return {
          path,
          durationSeconds,
          sizeBytes: blob.size,
          previewUrl: URL.createObjectURL(blob),
        };
      } catch {
        setError("The upload did not finish. Try again.");
        return null;
      } finally {
        setIsUploading(false);
      }
    },
    [],
  );

  /**
   * Fallback path for a file the landlord already has. Duration is read from a
   * <video> element here because a camera-app file, unlike a MediaRecorder
   * blob, generally does carry it; a file that will not report a finite
   * duration is refused rather than guessed at.
   */
  const uploadPickedFile = useCallback(
    async (file: File): Promise<TourResult | null> => {
      setError(null);
      const seconds = await readDuration(file);
      if (seconds === null) {
        setError(
          "That file's length could not be read. Record a tour here instead.",
        );
        return null;
      }
      return upload(file, Math.round(seconds));
    },
    [upload],
  );

  const remove = useCallback(async (path: string) => {
    setError(null);
    try {
      const supabase = createClient();
      await supabase.storage.from(TOUR_BUCKET).remove([path]);
    } catch {
      // The row is what the tenant sees, and the caller clears that. An
      // orphaned object is harmless and the landlord should not be blocked by
      // a failed cleanup.
    }
  }, []);

  return {
    isRecording,
    isUploading,
    elapsedSeconds,
    error,
    clearError: () => setError(null),
    startRecording,
    stopRecording,
    cancelRecording,
    upload,
    uploadPickedFile,
    remove,
  };
}

function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    const done = (value: number | null) => {
      URL.revokeObjectURL(url);
      el.removeAttribute("src");
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 8000);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      const d = el.duration;
      done(Number.isFinite(d) && d > 0 ? d : null);
    };
    el.onerror = () => {
      clearTimeout(timer);
      done(null);
    };
    el.src = url;
  });
}
