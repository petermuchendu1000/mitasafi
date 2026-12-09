/**
 * Kenyan phone helpers for the listing contact card.
 *
 * The listing page never receives a landlord's full number. The server reads it,
 * calls maskPhone() on it, and sends only the mask to the browser. The full
 * number comes back from POST /api/inquiries with reveal_contact set, after the
 * enquirer has given their own name and number and a lead row has been written.
 *
 * A card that shipped the whole number and hid four digits with CSS would not
 * be a gate: anyone can read the page source. These two functions are what
 * keep the gate real, so they live apart from any component and are tested on
 * every stored shape production actually holds.
 */

/**
 * The last four digits replaced by dots, the rest shown.
 *
 * `0742421234`, `254742421234` and `+254 742 421 234` all mask to
 * `+254 742 42••••`. Returns null when there is nothing worth masking, so a
 * caller can tell "no number on file" from "number withheld".
 */
export function maskPhone(raw: string | null | undefined): string | null {
  const national = nationalDigits(raw);
  if (!national) return null;

  const shown = national.slice(0, national.length - 4);
  const head = shown.slice(0, 3);
  const rest = shown.slice(3);
  return `+254 ${head}${rest ? ` ${rest}` : ""}••••`;
}

/**
 * The number in E.164, or null if it is not a usable Kenyan number.
 *
 * Used for the tel: link, the wa.me link, and the reveal response. Kenyan
 * mobile numbers are nine digits after the country code; anything shorter is
 * treated as unusable rather than guessed at.
 */
export function toE164Kenyan(raw: string | null | undefined): string | null {
  const national = nationalDigits(raw);
  if (!national || national.length !== 9) return null;
  return `+254${national}`;
}

/** wa.me wants the digits with no plus and no spaces. */
export function whatsappLink(raw: string | null | undefined): string | null {
  const e164 = toE164Kenyan(raw);
  return e164 ? `https://wa.me/${e164.slice(1)}` : null;
}

/**
 * Strip everything but digits, then drop whichever Kenyan prefix is present.
 * Returns null below six digits: there is no honest way to mask four digits
 * out of five, and a short string in the phone column is bad data, not a
 * number to publish half of.
 */
function nationalDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  const national = digits.startsWith("254")
    ? digits.slice(3)
    : digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return national.length >= 6 ? national : null;
}
