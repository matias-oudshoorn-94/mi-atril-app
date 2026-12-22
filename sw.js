// La web ya no es la app (ahora es solo la página para descargarla desde el App Store).
// Este service worker reemplaza al de la versión web vieja: borra su caché, se da de
// baja y recarga las pestañas abiertas para que muestren la página nueva.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
  })());
});
