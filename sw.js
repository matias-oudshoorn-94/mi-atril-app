// Service worker: la app funciona offline (clave para tocar sin wifi).
// Estrategia "stale-while-revalidate": responde al instante desde caché y
// actualiza en segundo plano. Después de un deploy, la versión nueva se ve
// en la siguiente apertura. Subí CACHE si cambia la lista de PRECACHE.
const CACHE = 'mi-atril-v10';

const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/ui.js',
  'js/db.js',
  'js/chords.js',
  'js/sheet.js',
  'js/ink.js',
  'js/files.js',
  'js/parts.js',
  'js/audio.js',
  'js/follow.js',
  'js/merge.js',
  'js/api.js',
  'js/sync.js',
  'js/space.js',
  'js/env.js',
  'js/musicians.js',
  'js/marks.js',
  'js/views/library.js',
  'js/views/editor.js',
  'js/views/reader.js',
  'js/views/home.js',
  'js/views/projects.js',
  'js/views/project.js',
  'js/views/account.js',
  'assets/logo-360.webp',
  'assets/icons/favicon-64.png',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/icon-192.png',
  'assets/fonts/courier-prime-400.woff2',
  'assets/fonts/courier-prime-700.woff2',
  'assets/fonts/lobster.woff2',
  'assets/fonts/roboto-slab.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // La API (datos de la banda, audios, sesión) va siempre directo al servidor.
  if (url.pathname.startsWith(new URL('api/', self.registration.scope).pathname)) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached || (req.mode === 'navigate' ? cache.match('index.html') : Response.error()));
      if (cached) {
        event.waitUntil(network.catch(() => {}));
        return cached;
      }
      return network;
    }),
  );
});
