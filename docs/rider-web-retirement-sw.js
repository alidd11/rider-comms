// Compatibility only: this is served at the previous Rider worker URL.
// Existing installations receive the retirement worker on their next online
// update. Staff /staff/sw.js and every other registration stay independent.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith('rider-comms-pwa-v'))
        .map((key) => caches.delete(key)));
    } finally {
      await self.registration.unregister();
    }
  })());
});
// No fetch, push or message handler; no tab claiming or storage clearing.
