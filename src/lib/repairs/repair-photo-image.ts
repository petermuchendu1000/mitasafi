import "server-only";

import sharp from "sharp";

export const repairPhotoOutputMaxBytes = 384 * 1024;

const maxInputPixels = 30_000_000;
const jpegMagic = Buffer.from([0xff, 0xd8, 0xff]);
const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isRepairPhotoJpeg(bytes: Buffer) {
  return bytes.subarray(0, jpegMagic.length).equals(jpegMagic);
}

function formatOf(bytes: Buffer) {
  if (isRepairPhotoJpeg(bytes)) return "jpeg";
  if (bytes.subarray(0, pngMagic.length).equals(pngMagic)) return "png";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function hasPngAnimation(bytes: Buffer) {
  // libvips can read the cover frame of an APNG without exposing its animation.
  // The APNG control chunk must appear before the first IDAT chunk.
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") break;
    offset += bytes.readUInt32BE(offset) + 12;
  }
  return false;
}

export async function readRepairPhotoInput(request: Request, maxBytes: number) {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return { status: "too_large" } as const;
  }
  const reader = request.body?.getReader();
  if (!reader) return { status: "invalid" } as const;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { status: "too_large" } as const;
      }
      chunks.push(value);
    }
    return { status: "ok", data: Buffer.concat(chunks, length) } as const;
  } catch {
    return { status: "invalid" } as const;
  } finally {
    reader.releaseLock();
  }
}

export async function prepareRepairPhoto(bytes: Buffer, contentType: string) {
  const format = formatOf(bytes);
  if (!format || contentType !== `image/${format}`) return null;
  if (format === "png" && hasPngAnimation(bytes)) return null;

  try {
    const image = sharp(bytes, {
      limitInputPixels: maxInputPixels,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== format ||
      (metadata.pages ?? 1) !== 1 ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > maxInputPixels
    ) {
      return null;
    }

    // Re-encoding strips EXIF, GPS, and all other input metadata by default.
    let result = await image
      .rotate()
      .resize({
        width: 1280,
        height: 1280,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 76 })
      .toBuffer({ resolveWithObject: true });

    if (result.data.length > repairPhotoOutputMaxBytes) {
      result = await sharp(result.data)
        .resize({
          width: 1024,
          height: 1024,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 60 })
        .toBuffer({ resolveWithObject: true });
    }

    if (result.data.length > repairPhotoOutputMaxBytes) return null;
    const { width, height } = result.info;
    return { data: result.data, width, height };
  } catch {
    return null;
  }
}
