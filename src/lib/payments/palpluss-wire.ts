export function isPalplussTestReceipt(receipt?: string | null) {
  return /^TEST/i.test(receipt?.trim() ?? "");
}

/** Preserve the provider's microsecond ordering after validating an ISO timestamp. */
export function palplussTimestampMicros(value: string) {
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return Date.parse(value) * 1_000 + Number(fraction.padEnd(6, "0").slice(3));
}

export async function readPalplussWireBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
) {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
