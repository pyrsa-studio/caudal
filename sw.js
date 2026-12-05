// Service worker de Caudal: permite abrir la app sin conexión.
// Estrategia "red primero": con conexión siempre se usa la versión más reciente
// (y se guarda una copia); sin conexión se sirve la copia guardada.
// Solo actúa sobre archivos de la propia app: las peticiones a Supabase y a los
// proveedores de precios van siempre directas a la red y nunca se guardan aquí.

const CACHE = 'caudal-__BUILD__';
// En la versión publicada (npm run build) esta lista incluye TODOS los archivos de la app,
// para que funcione sin conexión desde la primera apertura.
const SHELL = /*PRECACHE*/['./', './index.html', './css/styles.css', './js/app.js', './manifest.webmanifest', './icons/icon-192.png']/*END*/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('caudal-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Las navegaciones no admiten opciones; el resto se revalida para no usar copias viejas del navegador.
      const res = req.mode === 'navigate' ? await fetch(req) : await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
      if (res.ok && res.type === 'basic') cache.put(req.mode === 'navigate' ? './index.html' : req, res.clone());
      return res;
    } catch (e) {
      const hit = req.mode === 'navigate'
        ? await cache.match('./index.html')
        : await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw e;
    }
  })());
});
