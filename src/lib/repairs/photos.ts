export const repairPhotoLimit = 3;
export const repairPhotoMaxBytes = 5 * 1024 * 1024;
export const repairPhotoTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type RepairPhoto = {
  id: string;
  width: number;
  height: number;
  createdAt: string;
  canRemove: boolean;
};

export type RepairPhotoList = {
  canAttach: boolean;
  slotsRemaining: number;
  photos: RepairPhoto[];
};

export function repairPhotoListHref(requestId: string) {
  return `/api/repair-photos/${encodeURIComponent(requestId)}`;
}

export function repairPhotoHref(requestId: string, photoId: string) {
  return `${repairPhotoListHref(requestId)}/${encodeURIComponent(photoId)}`;
}
