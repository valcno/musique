/* Service worker : garde le site en cache pour qu'il s'ouvre même sans réseau.
   La musique téléchargée est dans IndexedDB, elle marche donc hors ligne. */
const VERSION = 21;
const CACHE = "musique-v" + VERSION;
const SHELL = ["./", "index.html", "style.css", "tags.js", "app.js", "rapfr.js", "lyrics.js", "motion.js", "queue.js", "swipe.js", "extras.js", "fx.js", "gestures.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon-64.png"];

self.addEventListener("install", (e) => {
  // « reload » : on prend les fichiers tout neufs sur le serveur, jamais une vieille copie
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(SHELL.map((u) => fetch(new Request(u, { cache: "reload" })).then((r) => r.ok && c.put(u, r)))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== "musique-api").map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => { if (e.data === "version") e.source?.postMessage({ version: VERSION }); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // fichiers du site : réseau d'abord en vérifiant toujours auprès du serveur, cache si hors ligne
  if (url.origin === location.origin) {
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
    return;
  }
  // police : cache d'abord
  if (url.host.endsWith("fonts.googleapis.com") || url.host.endsWith("fonts.gstatic.com")) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })));
  }
});
