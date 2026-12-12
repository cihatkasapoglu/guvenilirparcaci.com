const CACHE = "guvenilirparcaci-app-v10";
const SHELL = ["/app/", "/app/index.html", "/app/firma-giris.html", "/app/uye-giris.html", "/app/kategoriler/", "/app/kategoriler/index.html", "/app/markalar/", "/app/markalar/index.html", "/app/app.css", "/app/app.js", "/app/manifest.webmanifest", "/app/ilanlar/", "/app/ilanlar/index.html", "/app/ilanlar/listings.css", "/app/ilanlar/listings.js", "/app/ilan.html", "/app/ilan-detail.js", "/guvenilir-parcaci.jpg", "/favicon.svg"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("guvenilirparcaci-app-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/app/")) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); }
      return response;
    })));
  }
});