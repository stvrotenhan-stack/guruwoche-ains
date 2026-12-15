/**
 * GuRu-Woche Interaktiv — Smart PWA Service Worker
 * - App-Shell (HTML/CSS/JS/Icons): Stale-While-Revalidate → sofortiger Start + nahtloses Update
 * - Wochen-Daten (`data/weeks/*.json`): Network-First → zieht neue Montag-Updates sofort,
 *   fällt im Klinik-Keller/Aufzug automatisch auf den Offline-Cache zurück!
 */

const CACHE_NAME = "guruwoche-ains-pwa-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./js/app.js",
  "./js/icons.js",
  "./js/storage.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./data/weeks/index.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. Wochen-JSONs: Network-First (immer die neueste GuRu-Woche holen, offline aus Cache)
  if (url.pathname.includes("/data/weeks/")) {
    event.respondWith(
      fetch(req)
        .then((netResp) => {
          if (netResp && netResp.ok) {
            const clone = netResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return netResp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // 2. App-Shell: Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((netResp) => {
          if (netResp && netResp.ok) {
            const clone = netResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return netResp;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
