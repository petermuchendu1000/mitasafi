/**
 * Every window.open in the app must pass "noopener".
 *
 * WHY THIS IS NOT THE SAME AS AN ANCHOR
 *   A `target="_blank"` anchor drops the opener on its own, so the habit of
 *   leaving it off is safe there. `window.open` does not. Measured in
 *   Chromium: `window.open(url, "_blank")` leaves `window.opener` set on the
 *   new page, `window.open(url, "_blank", "noopener")` leaves it null, and
 *   clicking a `target="_blank"` anchor leaves it null.
 *
 *   With the handle, the opened page can navigate ours through
 *   `window.opener.location`. Both call sites today point at wa.me, which is
 *   not going to do that, but the share text carries a listing URL and the
 *   destination is outside our control once WhatsApp redirects.
 *
 * WHY IT SCANS THE SOURCE
 *   The two call sites sit in components with no shared helper, and a third
 *   would be written the same way. A scan catches the next one; a test per
 *   component only catches the ones somebody remembered to write.
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

function sourceFiles(): string[] {
  return execSync(
    'git ls-files --cached --others --exclude-standard -z "src/*"',
  )
    .toString()
    .split("\0")
    .filter(
      (file) =>
        /\.(ts|tsx)$/.test(file) &&
        !file.includes("__tests__") &&
        !file.endsWith(".test.ts") &&
        !file.endsWith(".test.tsx") &&
        existsSync(file),
    );
}

/** `window.open(` through to the closing paren of that call. */
function openCalls(source: string): string[] {
  const calls: string[] = [];
  const pattern = /window\.open\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    let depth = 1;
    let index = match.index + match[0].length;
    while (index < source.length && depth > 0) {
      const character = source[index];
      if (character === "(") depth += 1;
      else if (character === ")") depth -= 1;
      index += 1;
    }
    calls.push(source.slice(match.index, index));
  }
  return calls;
}

it("is reading the whole tree", () => {
  // Without this a bad glob would make the check below vacuous.
  expect(sourceFiles().length).toBeGreaterThan(400);
});

it("passes noopener everywhere it opens a window", () => {
  const offenders = sourceFiles()
    .flatMap((file) =>
      openCalls(readFileSync(file, "utf8")).map((call) => ({ file, call })),
    )
    .filter(({ call }) => !call.includes("noopener"))
    .map(({ file }) => file);
  expect(offenders).toEqual([]);
});

it("finds the calls it is meant to be checking", () => {
  // Two at the time of writing, both WhatsApp share buttons. If this drops to
  // zero the scan has stopped reading anything and the check above is empty.
  const found = sourceFiles().flatMap((file) =>
    openCalls(readFileSync(file, "utf8")),
  );
  expect(found.length).toBeGreaterThanOrEqual(2);
});
