// Offline service worker: caches the app shell and static files so the app
// opens and works with no internet. Data itself lives in IndexedDB.
const VERSION = "v5";
const CACHE = `krishi-shop-${VERSION}`;
const ROUTES = ["/", "/billing/", "/sales/", "/purchase/", "/purchases/", "/farmers/", "/suppliers/", "/party/", "/dues/", "/products/", "/stock/", "/cashbook/", "/reports/", "/settings/", "/k/"];

// A farmer app has its own worker per shop (/s/<shop>/), so each shop has its own notifications.
const HOME = new URL(self.registration.scope).pathname;
const FARMER = HOME.startsWith("/s/");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled((FARMER ? ["/k/"] : ROUTES).map((r) => c.add(r)))).then(() => self.skipWaiting()),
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
  // Each shop's home-screen name and icon come fresh from the server (never kept here).
  if (url.pathname.startsWith("/k/m/") || url.pathname.startsWith("/k/i/") || url.pathname.endsWith("/app.webmanifest")) return;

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
          if (url.pathname.startsWith("/s/")) return (await caches.match("/k/")) || Response.error();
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

// Kisan app notifications: bill-date reminders, payment received, booking ready, offers.
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: event.data ? event.data.text() : "" };
  }
  const title = d.title || "Kisan app";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || "",
      icon: d.icon || "/k/icon-192.png",
      badge: "/k/badge-96.png",
      tag: d.tag || undefined,
      data: { url: FARMER ? HOME : d.url || "/k/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/k/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(target) && "focus" in c) return c.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
