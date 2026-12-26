// Offline-Betrieb. Versionskennung und Liste schreibt werkzeug/version.mjs.
const VERSION = 'f43e349d587f';
const DATEIEN = ["./","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","js/db.js","js/jpeg.js","js/main.js","js/standort.js","js/stapel.js","js/text.js","js/xml.js","js/zip.js","manifest.webmanifest","style.css"];
const LAGER = `stichwoerter-${VERSION}`;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(LAGER).then(c => c.addAll(DATEIEN.map(d => new Request(d, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const n of await caches.keys()) if (n.startsWith('stichwoerter-') && n !== LAGER) await caches.delete(n);
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => { if (e.data === 'uebernehmen') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const lager = await caches.open(LAGER);
    const treffer = await lager.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return treffer ?? fetch(e.request);
  })());
});
