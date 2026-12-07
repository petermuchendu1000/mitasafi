import { fullDateRange } from "./analytics-view";

test.each([
  ["2026-12-07", "2026-12-07", "7 Dec 2026"],
  ["2026-11-08", "2026-11-14", "8–14 Nov 2026"],
  ["2026-11-08", "2026-12-07", "8 Nov–7 Dec 2026"],
  ["2025-12-30", "2026-01-05", "30 Dec 2025 – 5 Jan 2026"],
])("formats %s through %s with hydration-safe spacing", (from, to, label) => {
  expect(fullDateRange(from, to)).toBe(label);
});
