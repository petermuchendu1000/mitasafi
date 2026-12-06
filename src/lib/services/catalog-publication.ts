export const unavailableCatalogService =
  "This service is currently unavailable.";

export const catalogPublicationSelect = `
  is_active,
  category_id,
  subcategory_id,
  category:service_categories!services_category_id_fkey (is_active),
  subcategory:service_subcategories!services_subcategory_id_fkey (is_active, category_id)
`;

type CatalogServicePublication = {
  is_active: boolean | null;
  category_id: string;
  subcategory_id: string | null;
  category?: { is_active: boolean | null } | null;
  subcategory?: {
    is_active: boolean | null;
    category_id: string | null;
  } | null;
};

export function isCatalogServicePublished(
  service?: CatalogServicePublication | null,
) {
  return Boolean(
    service?.is_active === true &&
    service.category?.is_active === true &&
    (service.subcategory_id === null ||
      (service.subcategory?.is_active === true &&
        service.subcategory.category_id === service.category_id)),
  );
}
