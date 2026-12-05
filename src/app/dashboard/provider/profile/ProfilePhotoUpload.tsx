"use client";

import { Check, ImagePlus, UserRound } from "lucide-react";
import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import { uploadProfilePhoto } from "./actions";
import styles from "./profile.module.css";

export function ProfilePhotoUpload({
  initialPhotoUrl,
}: {
  initialPhotoUrl: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState(initialPhotoUrl);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError("");
    setNotice("");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Choose an image that’s 5 MB or smaller.");
      return;
    }

    startTransition(async () => {
      try {
        const data = new FormData();
        data.append("file", await compressImage(file), "profile.jpg");
        const result = await uploadProfilePhoto(data);
        if (result.success && result.url) {
          setPhoto(result.url);
          setNotice("Photo saved.");
        } else {
          setError(result.error || "We couldn’t save your photo. Try again.");
        }
      } catch {
        setError("We couldn’t upload that image. Try again.");
      }
    });
  }

  return (
    <div className={styles.photoEditor}>
      <div className={styles.photoPreview}>
        {photo ? (
          <Image
            src={photo}
            unoptimized
            alt="Your profile photo"
            width={128}
            height={128}
          />
        ) : (
          <UserRound size={40} strokeWidth={1.4} aria-hidden="true" />
        )}
      </div>
      <div>
        <p>Choose a well-lit photo where clients can see your face.</p>
        <p className={styles.hint}>JPG, PNG or WebP · Up to 5 MB</p>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={chooseFile}
        />
        <button
          type="button"
          className={styles.save}
          onClick={() => input.current?.click()}
          disabled={pending}
        >
          <ImagePlus size={17} aria-hidden="true" />
          {pending ? "Uploading…" : photo ? "Change photo" : "Upload photo"}
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.saved} role="status">
          <Check size={16} aria-hidden="true" />
          {notice}
        </p>
      )}
    </div>
  );
}

async function compressImage(file: File) {
  const source = URL.createObjectURL(file);
  try {
    const image = new window.Image();
    image.src = source;
    await image.decode();

    const scale = Math.min(1, 800 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));

    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image editing unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Image encoding failed"));
        },
        "image/jpeg",
        0.85,
      );
    });
  } finally {
    URL.revokeObjectURL(source);
  }
}
