// Resolves the app's base path (e.g. "/" or "/example_prefix/") from this module's URL
// so frontend requests work behind any subpath reverse proxy.

export const APP_BASE_URL = new URL("../../", import.meta.url);
export const APP_BASE_PATH = APP_BASE_URL.pathname;

export function appUrl(relPath = "") {
  const clean = String(relPath).replace(/^\/+/, "");
  return new URL(clean, APP_BASE_URL).pathname;
}
