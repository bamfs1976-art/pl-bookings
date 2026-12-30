/* The old address's last service worker. A phone or browser that has opened the
   site before keeps a saved copy of it, and would go on showing that copy when
   the network is slow. This one deletes the saved pages, removes itself, and
   sends any open tab back to the network, which forwards it to the new address.
   It never answers a request itself. Settings and picks are not touched. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.clients.claim();
    const tabs = await self.clients.matchAll({ type: 'window' });
    await self.registration.unregister();
    for (const t of tabs) t.navigate(t.url).catch(() => {});
  })());
});
