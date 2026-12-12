"use client";

import Image from "next/image";
import { Camera, ChevronDown, Plus } from "lucide-react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import {
  repairPhotoHref,
  repairPhotoLimit,
  repairPhotoListHref,
  repairPhotoMaxBytes,
  repairPhotoTypes,
  type RepairPhoto,
  type RepairPhotoList,
} from "@/lib/repairs/photos";

interface RepairPhotosProps {
  requestId: string;
  initiallyOpen?: boolean;
  allowChanges?: boolean;
}

interface PendingPhoto {
  id: string;
  file: File;
  preview: string;
  status: "ready" | "uploading" | "failed";
  error?: string;
}

const textButton =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50";
const loadErrorText = "We couldn’t load repair photos.";
const uploadErrorText = "We couldn’t confirm the upload. Try this photo again.";

class PhotoRequestError extends Error {}

async function responseError(response: Response, fallback: string) {
  const data: unknown = await response.json().catch(() => null);
  if (
    data &&
    typeof data === "object" &&
    "error" in data &&
    typeof data.error === "string" &&
    data.error.length > 0 &&
    data.error.length <= 240
  ) {
    return data.error;
  }
  return fallback;
}

async function loadPhotos(requestId: string, signal: AbortSignal) {
  const response = await fetch(repairPhotoListHref(requestId), {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(loadErrorText);
  const data = (await response.json()) as RepairPhotoList;
  if (
    !data ||
    !Array.isArray(data.photos) ||
    typeof data.canAttach !== "boolean" ||
    !Number.isInteger(data.slotsRemaining) ||
    data.slotsRemaining < 0 ||
    data.slotsRemaining > repairPhotoLimit
  ) {
    throw new Error(loadErrorText);
  }
  return data;
}

function RepairPhotosPanel({
  requestId,
  initiallyOpen = false,
  allowChanges = false,
}: RepairPhotosProps) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const [result, setResult] = useState<RepairPhotoList | "error" | null>(null);
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const panelId = useId();
  const chooseId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const objectUrls = useRef(new Set<string>());
  const mutation = useRef<AbortController | null>(null);

  useEffect(() => {
    const previews = objectUrls.current;
    return () => {
      mutation.current?.abort();
      previews.forEach((url) => URL.revokeObjectURL(url));
      previews.clear();
    };
  }, []);

  useEffect(() => {
    if (!expanded || result !== null) return;
    const controller = new AbortController();
    void loadPhotos(requestId, controller.signal)
      .then((photos) => {
        if (!controller.signal.aborted) setResult(photos);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult("error");
      });
    return () => controller.abort();
  }, [expanded, requestId, result]);

  useEffect(() => {
    if (confirmRemove && expanded) confirm.current?.focus();
  }, [confirmRemove, expanded]);

  const data = result && result !== "error" ? result : null;
  const photos = data?.photos ?? [];
  const canAttach = Boolean(allowChanges && data?.canAttach);
  const photoSlots = data?.slotsRemaining ?? 0;
  const availableSlots = Math.max(0, photoSlots - pending.length);
  const ready = pending.filter(({ status }) => status === "ready");

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!canAttach || mutation.current || selected.length === 0) return;

    const accepted: PendingPhoto[] = [];
    const errors = new Set<string>();
    for (const file of selected) {
      if (!repairPhotoTypes.some((allowed) => allowed === file.type)) {
        errors.add("Choose a JPEG, PNG or WebP photo.");
      } else if (!file.size || file.size > repairPhotoMaxBytes) {
        errors.add("Choose a nonempty photo no larger than 5 MB.");
      } else if (accepted.length >= availableSlots) {
        errors.add(`You can add up to ${repairPhotoLimit} photos per repair.`);
      } else {
        const id = crypto.randomUUID();
        const preview = URL.createObjectURL(file);
        objectUrls.current.add(preview);
        accepted.push({ id, file, preview, status: "ready" });
      }
    }
    setPending((items) => [...items, ...accepted]);
    setMessage(
      errors.size ? { text: [...errors].join(" "), error: true } : undefined,
    );
  }

  function updatePending(id: string, change: Partial<PendingPhoto>) {
    setPending((items) =>
      items.map((item) => (item.id === id ? { ...item, ...change } : item)),
    );
  }

  function discardPhoto(photo: PendingPhoto) {
    if (objectUrls.current.delete(photo.preview))
      URL.revokeObjectURL(photo.preview);
    setPending((items) => items.filter(({ id }) => id !== photo.id));
  }

  function beginMutation() {
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setMessage(undefined);
    return controller;
  }

  function endMutation(signal: AbortSignal) {
    if (signal.aborted) return;
    mutation.current = null;
    setBusy(false);
  }

  async function save(selected: PendingPhoto[]) {
    if (!canAttach || mutation.current || !selected.length) return;
    const { signal } = beginMutation();
    let added = 0;
    try {
      for (const photo of selected) {
        if (signal.aborted) return;
        updatePending(photo.id, { status: "uploading", error: undefined });
        try {
          const response = await fetch(repairPhotoHref(requestId, photo.id), {
            method: "PUT",
            headers: { "Content-Type": photo.file.type },
            body: photo.file,
            signal,
          });
          if (!response.ok) {
            throw new PhotoRequestError(
              await responseError(response, uploadErrorText),
            );
          }
          const latest = await loadPhotos(requestId, signal);
          if (signal.aborted) return;
          setResult(latest);
          if (!latest.photos.some(({ id }) => id === photo.id)) {
            throw new Error(uploadErrorText);
          }
          discardPhoto(photo);
          added++;
        } catch (error) {
          if (signal.aborted) return;
          updatePending(photo.id, {
            status: "failed",
            error:
              error instanceof PhotoRequestError
                ? error.message
                : uploadErrorText,
          });
        }
      }
      if (added) {
        setMessage({
          text: added === 1 ? "Photo added." : `${added} photos added.`,
        });
      }
    } finally {
      endMutation(signal);
    }
  }

  async function remove(photo: RepairPhoto) {
    if (!allowChanges || !photo.canRemove || mutation.current) return;
    const { signal } = beginMutation();
    const fallback = "We couldn’t remove this photo.";
    try {
      const response = await fetch(repairPhotoHref(requestId, photo.id), {
        method: "DELETE",
        signal,
      });
      if (!response.ok)
        throw new PhotoRequestError(await responseError(response, fallback));
      if (signal.aborted) return;
      setResult((previous) =>
        previous && previous !== "error"
          ? {
              ...previous,
              photos: previous.photos.filter(({ id }) => id !== photo.id),
              slotsRemaining: previous.canAttach
                ? Math.min(repairPhotoLimit, previous.slotsRemaining + 1)
                : 0,
            }
          : previous,
      );
      setConfirmRemove(null);
      setMessage({ text: "Photo removed." });
      toggle.current?.focus();
    } catch (error) {
      if (!signal.aborted) {
        setMessage({
          text: error instanceof PhotoRequestError ? error.message : fallback,
          error: true,
        });
      }
    } finally {
      endMutation(signal);
    }
  }

  return (
    <div className="min-w-0 border-t border-gray-200 pt-2">
      <button
        ref={toggle}
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}
        className="flex min-h-11 w-full items-center gap-2 rounded-md text-left text-sm font-semibold text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        <Camera aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
        Repair photos
        <ChevronDown
          aria-hidden="true"
          className={`ml-auto size-4 shrink-0 text-gray-500 transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      <div
        id={panelId}
        hidden={!expanded}
        aria-busy={busy}
        className="space-y-3 pb-2"
      >
        {expanded && (
          <>
            {result === null && (
              <p role="status" className="text-sm text-gray-600">
                Loading photos…
              </p>
            )}
            {result === "error" && (
              <div className="space-y-1">
                <p role="alert" className="text-sm text-gray-700">
                  {loadErrorText}
                </p>
                <button
                  type="button"
                  className={textButton}
                  onClick={() => setResult(null)}
                >
                  Retry loading photos
                </button>
              </div>
            )}
            {data && photos.length === 0 && pending.length === 0 && (
              <p className="text-sm text-gray-600">
                {canAttach && photoSlots < repairPhotoLimit
                  ? "No photos to show."
                  : "No photos attached."}
              </p>
            )}
            {photos.length > 0 && (
              <ul
                aria-label="Attached photos"
                className="grid grid-cols-2 gap-3 sm:grid-cols-3"
              >
                {photos.map((photo, index) => {
                  const href = repairPhotoHref(requestId, photo.id);
                  return (
                    <li key={photo.id} className="min-w-0">
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open repair photo ${index + 1} in a new tab`}
                        className="block overflow-hidden rounded-lg bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                      >
                        <Image
                          src={href}
                          alt={`Repair photo ${index + 1}`}
                          width={photo.width}
                          height={photo.height}
                          unoptimized
                          className="aspect-[4/3] w-full object-cover"
                        />
                      </a>
                      {allowChanges &&
                        photo.canRemove &&
                        (confirmRemove === photo.id ? (
                          <div className="flex flex-wrap gap-x-2">
                            <button
                              ref={confirm}
                              type="button"
                              className={textButton}
                              disabled={busy}
                              onClick={() => void remove(photo)}
                            >
                              Confirm removal
                            </button>
                            <button
                              type="button"
                              className={textButton}
                              disabled={busy}
                              onClick={() => {
                                setConfirmRemove(null);
                                toggle.current?.focus();
                              }}
                            >
                              Keep photo
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Remove repair photo ${index + 1}`}
                            className={textButton}
                            disabled={busy}
                            onClick={() => setConfirmRemove(photo.id)}
                          >
                            Remove
                          </button>
                        ))}
                    </li>
                  );
                })}
              </ul>
            )}
            {pending.length > 0 && (
              <ul aria-label="Photos to upload" className="space-y-2">
                {pending.map((photo, index) => (
                  <li
                    key={photo.id}
                    className="flex min-w-0 items-start gap-3 rounded-lg border border-gray-200 p-2"
                  >
                    <Image
                      src={photo.preview}
                      alt=""
                      width={56}
                      height={56}
                      unoptimized
                      className="size-14 shrink-0 rounded-md bg-gray-100 object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-900">
                        Photo {index + 1}
                      </p>
                      {photo.status === "uploading" && (
                        <p role="status" className="text-xs text-gray-600">
                          Uploading…
                        </p>
                      )}
                      {photo.error && (
                        <p
                          role="alert"
                          className="break-words text-sm text-red-700"
                        >
                          {photo.error}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-x-2">
                        {photo.status === "failed" && (
                          <button
                            type="button"
                            aria-label={`Retry photo ${index + 1}`}
                            className={textButton}
                            disabled={busy || !canAttach}
                            onClick={() => void save([photo])}
                          >
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Discard selected photo ${index + 1}`}
                          className={textButton}
                          disabled={busy}
                          onClick={() => discardPhoto(photo)}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {canAttach && (
              <>
                <p
                  className="text-sm leading-5 text-gray-600"
                  id={`${chooseId}-help`}
                >
                  {photoSlots === 0
                    ? "No upload slots are available for this repair."
                    : `Add up to ${repairPhotoLimit} JPEG, PNG or WebP photos, 5 MB each. Your landlord and assigned repair staff can view them.`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {availableSlots > 0 && (
                    <div className="relative">
                      <input
                        type="file"
                        id={chooseId}
                        aria-describedby={`${chooseId}-help`}
                        accept={repairPhotoTypes.join(",")}
                        multiple
                        onChange={pick}
                        disabled={busy}
                        className="peer sr-only"
                      />
                      <label
                        htmlFor={chooseId}
                        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-sm font-semibold text-gray-900 hover:border-brand-700 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-700 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                      >
                        <Plus aria-hidden="true" className="size-4" />
                        Choose photos
                      </label>
                    </div>
                  )}
                  {ready.length > 0 && (
                    <button
                      type="button"
                      className="action-primary min-h-11 rounded-lg px-3 text-sm font-semibold disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void save(ready)}
                    >
                      {ready.length === 1
                        ? "Upload photo"
                        : `Upload ${ready.length} photos`}
                    </button>
                  )}
                </div>
              </>
            )}
            {message && (
              <p
                role={message.error ? "alert" : "status"}
                className={`text-sm ${message.error ? "text-red-700" : "text-teal-800"}`}
              >
                {message.text}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function RepairPhotos(props: RepairPhotosProps) {
  return <RepairPhotosPanel key={props.requestId} {...props} />;
}
