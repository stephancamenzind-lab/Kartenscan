/* Kartenscan Service Worker: App offline verfügbar machen */
const VERSION = "ks-v34";
const SHELL = ["./", "index.html", "style.css", "app.js", "parse.js", "drive.js", "config.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png",
  "vendor/tesseract/tesseract.min.js", "vendor/tesseract/worker.min.js", "vendor/jsQR.js"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const isVendor = u.pathname.includes("/vendor/");
  if (isVendor) { // gross, ändert sich nie: Cache zuerst
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { if (res.ok) { const cl = res.clone(); caches.open(VERSION).then(c => c.put(e.request, cl)); } return res; })));
  } else { // App-Dateien: Netz zuerst, offline aus dem Cache
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then(res => { if (res.ok) { const cl = res.clone(); caches.open(VERSION).then(c => c.put(e.request, cl)); } return res; }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
  }
});
