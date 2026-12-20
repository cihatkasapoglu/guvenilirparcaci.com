const CACHE = "guvenilirparcaci-app-v12";
const SHELL = ["/app/", "/app/index.html", "/app/firma-giris.html", "/app/uye-giris.html", "/app/kategoriler/", "/app/kategoriler/index.html", "/app/markalar/", "/app/markalar/index.html", "/app/app.css", "/app/app.js", "/app/manifest.webmanifest", "/app/ilanlar/", "/app/ilanlar/index.html", "/app/ilanlar/listings.css", "/app/ilanlar/listings.js", "/app/ilan.html", "/app/ilan-detail.js", "/guvenilir-parcaci.jpg", "/favicon.svg"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("guvenilirparcaci-app-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith("/app/")) return;
  const freshRequired = request.mode === "navigate" || /\\.(?:html|js|mjs)$/.test(url.pathname);
  if (freshRequired) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request) || await caches.match(url.pathname);
      return cached || Response.error();
    }));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); }
    return response;
  })));
});