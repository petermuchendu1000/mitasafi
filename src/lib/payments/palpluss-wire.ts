export function isPalplussTestReceipt(receipt?: string | null) {
  return /^TEST/i.test(receipt?.trim() ?? "");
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
