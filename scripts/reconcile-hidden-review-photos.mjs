#!/usr/bin/env node

import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { credentials } from "./ops/_lib.mjs";

const require = createRequire(import.meta.url);
require("ts-node").register({
  skipProject: true,
  transpileOnly: true,
  compilerOptions: { module: "CommonJS", moduleResolution: "Node" },
});
const {
  getReviewPhotoReferences,
  publicReviewPhotoBucket,
  reviewPhotoBucket,
} = require("../src/lib/storage/review-photos.ts");

const pageSize = 100;
const reviewColumns = "id, reviewer_id, review_photos";

const usage = `Usage: node scripts/reconcile-hidden-review-photos.mjs [--apply]

Dry-run is the default. It counts legacy photos on hidden reviews and makes no writes.
--apply moves the public originals to the private review-photos bucket.
Use the intended project's NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
A nonzero exit means some part of the reconciliation could not be verified.`;

function isMissing(error) {
  return (
    error?.status === 404 ||
    ["404", "NoSuchKey", "ObjectNotFound"].includes(error?.statusCode)
  );
}

function legacyPath(value, owner) {
  const [reference] = getReviewPhotoReferences([value], owner);
  return reference?.legacyPublic ? reference.path : null;
}

function isUnverifiedLegacyLink(value, projectOrigin) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.origin === projectOrigin &&
      url.pathname.startsWith(
        `/storage/v1/object/public/${publicReviewPhotoBucket}/review-photos/`,
      )
    );
  } catch {
    return false;
  }
}

async function reconcileObject(source, destination, path, stillHidden) {
  const originalPrivate = await destination.info(path);
  if (!originalPrivate.error && originalPrivate.data) {
    // Do not overwrite either object when both keys exist.
    const originalPublic = await source.info(path);
    return isMissing(originalPublic.error) ? "alreadyPrivate" : "moveFailures";
  }
  if (!isMissing(originalPrivate.error)) return "moveFailures";

  if (!(await stillHidden())) return "changedSinceScan";

  let moved = false;
  try {
    const result = await source.move(path, path, {
      destinationBucket: reviewPhotoBucket,
    });
    moved = !result.error;
  } catch {
    // A failed response can still leave a completed move. Check both keys.
  }

  const [publicObject, privateObject] = await Promise.all([
    source.info(path),
    destination.info(path),
  ]);
  if (
    !isMissing(publicObject.error) ||
    privateObject.error ||
    !privateObject.data
  ) {
    return "moveFailures";
  }
  return moved ? "moved" : "alreadyPrivate";
}

export async function reconcileHiddenReviewPhotos(
  client,
  { apply, projectOrigin },
) {
  const totals = {
    reviews: 0,
    legacyPhotos: 0,
    moved: 0,
    alreadyPrivate: 0,
    changedSinceScan: 0,
    unverifiedLegacyLinks: 0,
    moveFailures: 0,
    readFailures: 0,
    bucketFailures: 0,
  };

  let source;
  let destination;
  if (apply) {
    try {
      const bucket = await client.storage.getBucket(reviewPhotoBucket);
      if (bucket.error || bucket.data?.public !== false) {
        totals.bucketFailures++;
        return totals;
      }
      source = client.storage.from(publicReviewPhotoBucket);
      destination = client.storage.from(reviewPhotoBucket);
    } catch {
      totals.bucketFailures++;
      return totals;
    }
  }

  const scannedPaths = new Set();
  const completedPaths = new Set();
  let after = null;
  while (true) {
    let rows;
    try {
      const query = client
        .from("reviews")
        .select(reviewColumns)
        .not("is_hidden", "is", false)
        .not("review_photos", "is", null)
        .order("id", { ascending: true })
        .limit(pageSize);
      const { data, error } = await (after ? query.gt("id", after) : query);
      if (error || !Array.isArray(data)) {
        totals.readFailures++;
        break;
      }
      rows = data;
    } catch {
      totals.readFailures++;
      break;
    }
    if (rows.length === 0) break;

    for (const row of rows) {
      totals.reviews++;
      if (!Array.isArray(row.review_photos)) continue;

      for (const value of row.review_photos) {
        const path = legacyPath(value, row.reviewer_id);
        if (!path) {
          if (isUnverifiedLegacyLink(value, projectOrigin)) {
            totals.unverifiedLegacyLinks++;
          }
          continue;
        }
        if (!scannedPaths.has(path)) {
          scannedPaths.add(path);
          totals.legacyPhotos++;
        }
        if (!apply || completedPaths.has(path)) continue;

        const stillHidden = async () => {
          const { data: current, error } = await client
            .from("reviews")
            .select(reviewColumns)
            .eq("id", row.id)
            .not("is_hidden", "is", false)
            .maybeSingle();
          if (error)
            throw new Error("Could not verify current review visibility");
          return (
            Array.isArray(current?.review_photos) &&
            current.review_photos.some(
              (photo) => legacyPath(photo, current.reviewer_id) === path,
            )
          );
        };

        try {
          const outcome = await reconcileObject(
            source,
            destination,
            path,
            stillHidden,
          );
          totals[outcome]++;
          if (outcome === "moved" || outcome === "alreadyPrivate") {
            completedPaths.add(path);
          }
        } catch {
          totals.moveFailures++;
        }
      }
    }

    after = rows.at(-1).id;
  }

  return totals;
}

async function main() {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.length === 1 && cliArgs[0] === "--help") {
    console.log(usage);
    return;
  }
  const apply = cliArgs.length === 1 && cliArgs[0] === "--apply";
  if (cliArgs.length > 0 && !apply) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  const { url, key } = credentials();
  const projectOrigin = new URL(url).origin;
  process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  const client = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const totals = await reconcileHiddenReviewPhotos(client, {
    apply,
    projectOrigin,
  });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...totals }));
  if (
    totals.moveFailures ||
    totals.readFailures ||
    totals.bucketFailures ||
    totals.unverifiedLegacyLinks
  ) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  await main().catch(() => {
    console.error(
      "Reconciliation could not start. Check the project credentials.",
    );
    process.exitCode = 2;
  });
}
