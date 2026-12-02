const CACHE_NAME = "nettara-shell-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./Budget.css",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
].map((path) => new URL(path, self.registration.scope).href);

self.addEventListener("install", (event) => {
  const freshRequests = APP_SHELL.map(
    (url) => new Request(url, { cache: "reload" }),
  );

  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(freshRequests))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => name.startsWith("nettara-shell-") && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "reload" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(APP_SHELL[1], copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(APP_SHELL[1])) || Response.error()),
    );
    return;
  }

  event.respondWith(
    fetch(request, { cache: "reload" })
      .then(async (response) => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      })
      .catch(async () => (await caches.match(request)) || Response.error()),
  );
});
