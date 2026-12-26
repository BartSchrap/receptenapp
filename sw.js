// Service worker: maakt de app offline bruikbaar.
// De bestanden voor tekstherkenning en PDF (vendor/) worden pas bewaard als je ze een keer gebruikt.
// Verhoog CACHE bij elke nieuwe versie, dan halen apparaten de update op.
const CACHE = 'recepten-v0.9.10';
// Grote bibliotheken en modellen (vendor/) apart bewaren, zodat ze bij een update niet opnieuw geladen worden.
// Verhoog VENDOR alleen als er in vendor/ iets verandert.
const VENDOR = 'recepten-vendor-1';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/styles.css',
  './js/app.js', './js/db.js', './js/util.js', './js/render.js', './js/cook.js', './js/timers.js', './js/sample.js',
  './js/import.js', './js/importers.js', './js/parse.js', './js/ai.js', './js/imageedit.js', './js/ocrlayout.js', './js/handwriting.js', './js/bookmarklet.js', './js/dialog.js', './js/icons.js', './js/cloud.js', './js/circles.js', './js/signin.js', './js/bulk.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== VENDOR).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Eerst netwerk (zodat updates direct binnenkomen), bij geen verbinding uit de cache.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (new URL(req.url).pathname.includes('/vendor/')) {
    e.respondWith(caches.open(VENDOR).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  e.respondWith(
    // cache: 'no-cache' zodat de browser niet een oude versie uit zijn eigen cache geeft.
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
