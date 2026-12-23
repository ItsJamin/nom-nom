const CACHE_NAME = "nomnom-shell-v4";
const BASE_URL = new URL("./", self.location.href);
const BASE_PATH = BASE_URL.pathname; // "/" or "/example_prefix/"

function assetPath(relPath) {
  return new URL(relPath, BASE_URL).pathname;
}

const SHELL_ASSETS = [
  BASE_PATH,
  assetPath("manifest.webmanifest"),
  assetPath("static/css/style.css"),
  assetPath("static/js/base.js"),
  assetPath("static/js/icons.js"),
  assetPath("static/js/db.js"),
  assetPath("static/js/categorizer.js"),
  assetPath("static/js/sync.js"),
  assetPath("static/js/utils.js"),
  assetPath("static/js/app.js"),
  assetPath("static/js/views/auth.js"),
  assetPath("static/js/views/chrome.js"),
  assetPath("static/js/views/grocery.js"),
  assetPath("static/js/views/recipes.js"),
  assetPath("static/js/views/manager.js"),
  assetPath("static/js/views/modals/index.js"),
  assetPath("static/js/views/modals/pick-category.js"),
  assetPath("static/js/views/modals/edit-grocery.js"),
  assetPath("static/js/views/modals/recipe-to-cart.js"),
  assetPath("static/js/views/modals/recipe-editor.js"),
  assetPath("static/js/views/modals/import-recipe.js"),
  assetPath("static/js/views/modals/item-editor.js"),
  assetPath("static/js/views/modals/export-history.js"),
  assetPath("static/js/views/modals/category-editor.js"),
  assetPath("static/icons/icon.svg"),
  assetPath("static/icons/icon-192.png"),
  assetPath("static/icons/icon-512.png"),
];

const API_PREFIX = assetPath("api/");
const RULES_PATH = assetPath("api/categorizer/rules");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.pathname === RULES_PATH) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  if (url.pathname.startsWith(API_PREFIX)) {
    return;
  }

  if (req.mode === "navigate" || url.pathname === BASE_PATH || url.pathname === BASE_PATH.replace(/\/$/, "")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(BASE_PATH, copy));
          }
          return res;
        })
        .catch(() => caches.match(BASE_PATH))
    );
    return;
  }

  if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
