/**
 * The mask and the E.164 conversion are what make the contact gate real, so
 * they are tested against every shape the phone column holds in production
 * (read 2026-12-09: 6 landlords at +254XXXXXXXXX, 1 empty) plus the shapes a
 * person can type into the profile form.
 */

import { maskPhone, toE164Kenyan, whatsappLink } from "@/lib/listings/phone";

describe("maskPhone", () => {
  it("hides the last four digits and keeps the rest", () => {
    expect(maskPhone("+254742421234")).toBe("+254 742 42••••");
  });

  it("reads a number stored with a leading zero", () => {
    expect(maskPhone("0742421234")).toBe("+254 742 42••••");
  });

  it("reads a number stored without the plus", () => {
    expect(maskPhone("254742421234")).toBe("+254 742 42••••");
  });

  it("ignores spaces, dashes and brackets", () => {
    expect(maskPhone("+254 (742) 421-234")).toBe("+254 742 42••••");
  });

  it("gives back null, not a half-masked string, for no number", () => {
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone(undefined)).toBeNull();
    expect(maskPhone("")).toBeNull();
    expect(maskPhone("   ")).toBeNull();
  });

  it("refuses a string too short to mask honestly", () => {
    expect(maskPhone("12345")).toBeNull();
    expect(maskPhone("+2547")).toBeNull();
  });

  it("never leaks the last four digits it was given", () => {
    const masked = maskPhone("+254712345678");
    expect(masked).not.toBeNull();
    expect(masked).not.toContain("5678");
    expect(masked).toBe("+254 712 34••••");
  });
});

describe("toE164Kenyan", () => {
  it("normalises every stored shape to one form", () => {
    expect(toE164Kenyan("+254742421234")).toBe("+254742421234");
    expect(toE164Kenyan("0742421234")).toBe("+254742421234");
    expect(toE164Kenyan("254742421234")).toBe("+254742421234");
    expect(toE164Kenyan("+254 742 421 234")).toBe("+254742421234");
  });

  it("refuses a number that is not nine digits after the country code", () => {
    expect(toE164Kenyan("+25474242123")).toBeNull();
    expect(toE164Kenyan("+2547424212345")).toBeNull();
    expect(toE164Kenyan(null)).toBeNull();
    expect(toE164Kenyan("")).toBeNull();
  });
});

describe("whatsappLink", () => {
  it("builds a wa.me link with no plus and no spaces", () => {
    expect(whatsappLink("+254 742 421 234")).toBe("https://wa.me/254742421234");
  });

  it("gives back null when there is no usable number", () => {
    expect(whatsappLink(null)).toBeNull();
    expect(whatsappLink("12345")).toBeNull();
  });
});
