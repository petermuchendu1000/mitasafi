#!/usr/bin/env node
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const maxRows = 1000;
const maxRowBytes = 2048;
const maxAttempts = 4;
const sourcePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const rowFields = new Set([
  "externalId",
  "postedOn",
  "amount",
  "currency",
  "receipt",
]);

function config(env) {
  const sourceId = env.RENT_SETTLEMENT_SOURCE_ID?.trim();
  const sourceKey = env.RENT_SETTLEMENT_SOURCE_KEY?.trim();
  if (
    !sourceId ||
    !sourcePattern.test(sourceId) ||
    !sourceKey ||
    !/^[A-Za-z0-9+/]{43}=?$/.test(sourceKey)
  )
    return null;

  const key = Buffer.from(sourceKey, "base64");
  const canonical = key.toString("base64");
  if (
    key.length !== 32 ||
    (sourceKey !== canonical && sourceKey !== canonical.slice(0, -1))
  )
    return null;
  try {
    const url = new URL(env.RENT_SETTLEMENT_FEED_URL);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      /[?#]/.test(url.href) ||
      url.pathname !== "/api/payments/rent/settlement-feed"
    )
      return null;
    return { url: url.href, sourceId, key };
  } catch {
    return null;
  }
}

function civilDate(value) {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

function normalizedBody(row, sourceId) {
  if (
    row === null ||
    typeof row !== "object" ||
    Array.isArray(row) ||
    Object.keys(row).some((name) => !rowFields.has(name))
  )
    return null;

  const externalId =
    typeof row.externalId === "string" ? row.externalId.trim() : "";
  const { postedOn, amount, currency } = row;
  const receipt = typeof row.receipt === "string" ? row.receipt.trim() : "";
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(externalId) ||
    !civilDate(postedOn) ||
    !Number.isFinite(amount) ||
    amount < 0.01 ||
    amount > 9_999_999_999.99 ||
    amount !== Number(amount.toFixed(2)) ||
    currency !== "KES" ||
    (Object.hasOwn(row, "receipt") &&
      !/^(?=.*[A-Za-z])[A-Za-z0-9]{10}$/.test(receipt))
  )
    return null;

  return JSON.stringify({
    sourceId,
    externalId,
    postedOn,
    amount,
    currency,
    ...(receipt && { receipt: receipt.toUpperCase() }),
  });
}

async function readRows(input, sourceId) {
  const chunks = [];
  let received = 0;
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    received += bytes.length;
    if (received > (maxRowBytes + 1) * maxRows) return null;
    chunks.push(bytes);
  }

  const lines = new TextDecoder("utf-8", { fatal: true })
    .decode(Buffer.concat(chunks, received))
    .split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length > maxRows) return null;

  const rows = [];
  for (const line of lines) {
    if (Buffer.byteLength(line) > maxRowBytes) return null;
    if (!line.trim()) continue;
    const body = normalizedBody(JSON.parse(line), sourceId);
    if (!body) return null;
    rows.push(body);
  }
  return rows;
}

function retryDelay(response, attempt, now) {
  const retryAfter = response?.headers.get("Retry-After");
  const requested = /^\d{1,7}$/.test(retryAfter ?? "")
    ? Number(retryAfter) * 1000
    : Date.parse(retryAfter) - now();
  return Number.isFinite(requested) && requested > 0
    ? requested
    : 500 * 2 ** attempt;
}

async function deliver(body, { url, key }, { send, wait, now }) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const timestamp = String(Math.floor(now() / 1000));
    const signature = createHmac("sha256", key)
      .update(`v1.${timestamp}.`)
      .update(body)
      .digest("hex");
    let response;
    try {
      response = await send(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Rent-Settlement-Timestamp": timestamp,
          "X-Rent-Settlement-Signature": `v1=${signature}`,
        },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      // No response is ambiguous. Keep the original entry ID and body.
    }

    const status = response?.status;
    if (status === 204) return null;
    await response?.body?.cancel().catch(() => {});
    if (status !== undefined && status !== 429 && status !== 503)
      return { code: "entry_refused", status };
    if (attempt < maxAttempts - 1) {
      const nextDelay = retryDelay(response, attempt, now);
      if (nextDelay > 30_000) break;
      await wait(nextDelay);
    }
  }
  return { code: "temporarily_unavailable" };
}

export async function sendSettlementFeed(
  input,
  { env = process.env, send = fetch, wait = delay, now = Date.now } = {},
) {
  const settings = config(env);
  if (!settings)
    return { accepted: 0, total: 0, error: { code: "invalid_configuration" } };

  let rows;
  try {
    rows = await readRows(input, settings.sourceId);
  } catch {
    return { accepted: 0, total: 0, error: { code: "invalid_input" } };
  }
  if (!rows) return { accepted: 0, total: 0, error: { code: "invalid_input" } };

  let accepted = 0;
  for (const body of rows) {
    const error = await deliver(body, settings, { send, wait, now });
    if (error) return { accepted, total: rows.length, error };
    accepted++;
  }
  return { accepted, total: rows.length };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result =
    process.argv.length === 2
      ? await sendSettlementFeed(process.stdin)
      : { accepted: 0, total: 0, error: { code: "invalid_arguments" } };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (result.error) process.exitCode = 1;
}
