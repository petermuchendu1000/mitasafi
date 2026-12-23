import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateLocationFiles } from "./generate-location-catalogue.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const generatorPath = path.join(path.dirname(scriptPath), "generate-location-catalogue.mjs");
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const catalogueRelativePath = "src/lib/locations/catalogue.json";
const catalogue = JSON.parse(readFileSync(path.join(repositoryRoot, catalogueRelativePath), "utf8"));
const copyCatalogue = () => structuredClone(catalogue);

function createTemporaryCatalogueRoot() {
  const temporaryRoot = mkdtempSync(path.join(tmpdir(), "mitasafi-locations-"));
  const temporaryScript = path.join(temporaryRoot, "scripts/ci/generate-location-catalogue.mjs");
  mkdirSync(path.dirname(temporaryScript), { recursive: true });
  cpSync(generatorPath, temporaryScript);
  const generated = generateLocationFiles(copyCatalogue()).files;
  const files = { [catalogueRelativePath]: `${JSON.stringify(catalogue, null, 2)}\n`, ...generated };
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(temporaryRoot, relativePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
  }
  return { temporaryRoot, temporaryScript, files };
}

test("generation is deterministic and covers the reviewed baseline", () => {
  const first = generateLocationFiles(copyCatalogue());
  const second = generateLocationFiles(copyCatalogue());
  assert.deepEqual(first, second);
  assert.deepEqual(first.summary, {
    counties: 27,
    towns: 42,
    areas: 1381,
    findMyHomeMemberships: 1368,
    staticMemberships: 52,
    providerMappings: 94,
  });
  assert.deepEqual(Object.keys(first.files).sort(), [
    "src/app/dashboard/landlord/listings/new/location-areas.ts",
    "src/lib/constants/areas.ts",
    "src/lib/find-my-home/neighbourhoods.ts",
    "src/lib/site/places.ts",
  ]);
});

test("validation rejects a town-scoped alias collision", () => {
  const mutated = copyCatalogue();
  const nairobi = mutated.towns.find((town) => town.slug === "nairobi");
  const upperHill = nairobi.areas.find((area) => area.id === "area:nairobi:upper-hill");
  upperHill.aliases.push("Buruburu");
  assert.throws(() => generateLocationFiles(mutated), /alias buruburu is ambiguous/);
});

test("validation rejects membership in another town", () => {
  const mutated = copyCatalogue();
  const juja = mutated.towns.find((town) => town.slug === "juja");
  juja.fmhAreaIds.push("area:ruiru:githurai-45");
  assert.throws(() => generateLocationFiles(mutated), /belongs to another town/);
});

test("validation rejects duplicate provider slug mappings", () => {
  const mutated = copyCatalogue();
  const nairobi = mutated.towns.find((town) => town.slug === "nairobi");
  const upperHill = nairobi.areas.find((area) => area.id === "area:nairobi:upper-hill");
  upperHill.providerSlugs.push("buruburu");
  assert.throws(() => generateLocationFiles(mutated), /provider slug buruburu maps to both/);
});

test("validation rejects UUIDs in source data", () => {
  const mutated = copyCatalogue();
  mutated.description += " 00000000-0000-4000-8000-000000000000";
  assert.throws(() => generateLocationFiles(mutated), /contains a production UUID/);
});

test("check mode passes on fresh files and fails without rewriting stale files", () => {
  const { temporaryRoot, temporaryScript } = createTemporaryCatalogueRoot();
  try {
    const fresh = spawnSync(process.execPath, [temporaryScript, "--check"], { encoding: "utf8" });
    assert.strictEqual(fresh.status, 0, fresh.stderr);

    const stalePath = path.join(temporaryRoot, "src/lib/constants/areas.ts");
    writeFileSync(stalePath, "// stale\n");
    const stale = spawnSync(process.execPath, [temporaryScript, "--check"], { encoding: "utf8" });
    assert.strictEqual(stale.status, 1);
    assert.match(stale.stderr, /Stale or missing generated file: src\/lib\/constants\/areas.ts/);
    assert.strictEqual(readFileSync(stalePath, "utf8"), "// stale\n");
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("check mode accepts CRLF files but still rejects content changes", () => {
  const { temporaryRoot, temporaryScript, files } = createTemporaryCatalogueRoot();
  try {
    const crlfFiles = Object.fromEntries(
      Object.entries(files).map(([relativePath, content]) => [
        relativePath,
        content.replace(/\n/g, "\r\n"),
      ]),
    );
    for (const [relativePath, content] of Object.entries(crlfFiles)) {
      writeFileSync(path.join(temporaryRoot, relativePath), content);
    }

    const crlf = spawnSync(process.execPath, [temporaryScript, "--check"], { encoding: "utf8" });
    assert.strictEqual(crlf.status, 0, crlf.stderr);
    for (const [relativePath, content] of Object.entries(crlfFiles)) {
      assert.strictEqual(
        readFileSync(path.join(temporaryRoot, relativePath), "utf8"),
        content,
        `${relativePath} was rewritten during check mode`,
      );
    }

    const staleRelativePath = "src/lib/constants/areas.ts";
    const stalePath = path.join(temporaryRoot, staleRelativePath);
    const staleContent = crlfFiles[staleRelativePath].replace("\"Westlands\"", "\"Westlands Changed\"");
    assert.notStrictEqual(staleContent, crlfFiles[staleRelativePath]);
    writeFileSync(stalePath, staleContent);

    const stale = spawnSync(process.execPath, [temporaryScript, "--check"], { encoding: "utf8" });
    assert.strictEqual(stale.status, 1, stale.stderr);
    assert.match(stale.stderr, /Stale or missing generated file: src\/lib\/constants\/areas.ts/);
    assert.strictEqual(readFileSync(stalePath, "utf8"), staleContent);
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
