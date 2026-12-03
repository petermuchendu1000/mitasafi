import { PRICE_TYPES as standardTypes } from "../../new/types";

export const editPriceTypes = [
  ...standardTypes,
  {
    id: "hourly",
    label: "Hourly rate",
    description: "Charge for each hour of work",
  },
  {
    id: "per_sqm",
    label: "Per square metre",
    description: "Charge by the area covered",
  },
] as const;

export type EditPriceType = (typeof editPriceTypes)[number]["id"];
export const maxServicePhotos = 3;
export const maxPhotoBytes = 5 * 1024 * 1024;
export const servicePhotoTypes = ["image/jpeg", "image/png", "image/webp"];

export function servicePhotoUrls(value: unknown) {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (url): url is string => typeof url === "string" && !!url.trim(),
          ),
        ),
      ]
    : [];
}

export function readServiceEdit(pricing: Record<string, unknown> | null) {
  const type =
    editPriceTypes.find(({ id }) => id === pricing?.type)?.id ??
    (pricing?.type === "quote_only" ? "quote" : "fixed");
  const amount = pricing?.amount;
  return {
    type,
    price:
      (typeof amount === "number" || typeof amount === "string") &&
      amount !== "" &&
      Number.isFinite(Number(amount))
        ? String(amount)
        : "",
    description:
      typeof pricing?.description === "string" ? pricing.description : "",
    photos: servicePhotoUrls(pricing?.image_urls),
  };
}
