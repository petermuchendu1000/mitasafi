/** @jest-environment node */

import { socialMediaUrlSchema } from "./channels";

jest.mock("server-only", () => ({}), { virtual: true });

it.each([
  "https://localhost/fixture.jpg",
  "https://127.0.0.1/fixture.png",
  "https://assets.internal/fixture.png",
  "https://user:token@example.com/fixture.webp",
  "https://cdn.example.com/fixture.mp4",
])("rejects non-public or unsupported media input %s", (url) => {
  expect(socialMediaUrlSchema.safeParse(url).success).toBe(false);
});

it("allows a direct HTTPS image link with a cache query", () => {
  const url = "https://cdn.example.com/fixture.webp?v=1";
  expect(socialMediaUrlSchema.parse(url)).toBe(url);
});
