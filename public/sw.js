// Offline service worker: caches the app shell and static files so the app
// opens and works with no internet. Data itself lives in IndexedDB.
const VERSION = "v2";
const CACHE = `krishi-shop-${VERSION}`;
const ROUTES = ["/", "/billing/", "/sales/", "/purchase/", "/purchases/", "/farmers/", "/suppliers/", "/party/", "/dues/", "/products/", "/stock/", "/cashbook/", "/reports/", "/settings/", "/k/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled(ROUTES.map((r) => c.add(r)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages and RSC payloads: network first, fall back to cache when offline.
  if (req.mode === "navigate" || url.searchParams.has("_rsc") || req.headers.get("RSC")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return cached;
          const path = url.pathname.endsWith("/") ? url.pathname : url.pathname + "/";
          return (await caches.match(path)) || (await caches.match("/")) || Response.error();
        }),
    );
    return;
  }

  // Static files (JS, CSS, icons): cache first.
  event.respondWith(
    caches.match(req).then(
      (cached) =>
        cached ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
