/**
 * Use only the provider's own folder in the private verification bucket.
 * Older records may hold a Supabase object URL instead of its path.
 */
export function providerDocumentPath(
  value: string,
  userId: string,
  projectUrl: string | undefined,
): string | null {
  let path = value;
  if (/^https?:\/\//i.test(value)) {
    if (!projectUrl) return null;
    try {
      const url = new URL(value);
      if (url.origin !== new URL(projectUrl).origin) return null;
      const match =
        /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/provider-documents\/(.+)$/.exec(
          url.pathname,
        );
      if (!match) return null;
      path = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }

  const [folder, ...segments] = path.split("/");
  if (
    folder !== userId ||
    segments.length === 0 ||
    segments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        /[\\%?#]/.test(segment),
    )
  )
    return null;

  return path;
}
