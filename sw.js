const CACHE_NAME = "mathcalc-studio-pwa-v2";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./math_engine.js",
  "./plot_engine.js",
  "./games.js",
  "./app.js",
  "./manifest.json",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/anime_twilight.jpg",
  "./assets/anime_station.jpg",
  "./assets/anime_sakura.jpg",
  "./assets/chibi_idle.png",
  "./assets/chibi_jump.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return resp;
      }).catch(() => caches.match("./index.html"));
    })
  );
});
