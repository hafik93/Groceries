// Caches the app shell so the app opens instantly and works offline.
// Live data is handled by Firestore's own offline cache, not by this file.
const CACHE = "groceries-v3";
const SHELL = ["./", "index.html", "style.css", "app.js", "config.js", "seed.js", "manifest.json",
  "icon-192.png", "icon-512.png", "apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  const sdk = url.hostname === "www.gstatic.com";           // Firebase SDK modules
  if (!sameOrigin && !sdk) return;                          // leave Firebase API traffic alone
  // stale-while-revalidate: instant from cache, refresh in the background
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
