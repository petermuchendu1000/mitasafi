import { canonicalizeHomeJourneyPhone } from "./phone";

test.each([
  "0712345678",
  "712345678",
  "254712345678",
  "+254712345678",
  "00254712345678",
  "+254 712 345 678",
  "0712 345 678",
  "+254 (712) 345-678",
  "00 254 712 345 678",
  "0712-345-678",
  "  0712345678  ",
])("canonicalizes equivalent Kenyan formatting: %s", (input) => {
  expect(canonicalizeHomeJourneyPhone(input)).toBe("+254712345678");
});

test.each([
  ["+14155552671", "+14155552671"],
  ["0014155552671", "+14155552671"],
  ["+1 (415) 555-2671", "+14155552671"],
  ["0012345678", "+12345678"],
  ["+123456789012345", "+123456789012345"],
])("preserves an explicit international number: %s", (input, expected) => {
  expect(canonicalizeHomeJourneyPhone(input)).toBe(expected);
});

test.each([
  null,
  undefined,
  "",
  "+",
  "14155552671",
  "012345678",
  "+00254712345678",
  "00012345678",
  "+1234567",
  "+1234567890123456",
  "0712.345.678",
  "0712\t345678",
  "0712345678\n",
  "+254 712 345 678 ext 9",
])("rejects an ambiguous or invalid contact key: %s", (input) => {
  expect(canonicalizeHomeJourneyPhone(input)).toBeNull();
});
