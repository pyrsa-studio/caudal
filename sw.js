// Service worker de Caudal: permite abrir la app sin conexión.
// Estrategia "red primero": con conexión siempre se usa la versión más reciente
// (y se guarda una copia); sin conexión se sirve la copia guardada.
// Solo actúa sobre archivos de la propia app: las peticiones a Supabase y a los
// proveedores de precios van siempre directas a la red y nunca se guardan aquí.

const CACHE = 'caudal-20261205141528';
// En la versión publicada (npm run build) esta lista incluye TODOS los archivos de la app,
// para que funcione sin conexión desde la primera apertura.
const SHELL = ["./","./css/styles.css","./icons/apple-touch-icon.png","./icons/icon-192.png","./icons/icon-512.png","./index.html","./js/app.js","./js/config.js","./js/crypto/e2ee.js","./js/dates.js","./js/demo.js","./js/env.js","./js/investments.js","./js/movements.js","./js/prices/fx.js","./js/prices/priceService.js","./js/prices/providers/coingecko.js","./js/prices/providers/finnhub.js","./js/prices/providers/index.js","./js/prices/providers/twelvedata.js","./js/store.js","./js/sync/account.js","./js/sync/e2eeControl.js","./js/sync/e2eeLayer.js","./js/sync/supabaseBackend.js","./js/sync/syncEngine.js","./js/ui/chart.js","./js/ui/components.js","./js/ui/format.js","./js/ui/forms.js","./js/ui/icons.js","./js/ui/views/assets.js","./js/ui/views/dashboard.js","./js/ui/views/debts.js","./js/ui/views/flow.js","./js/ui/views/movements.js","./js/ui/views/performance.js","./js/ui/views/settings.js","./js/ui/views/subscriptions.js","./js/valuation.js","./js/vendor/libsodium-sumo.mjs","./js/vendor/libsodium-wrappers.mjs","./js/vendor/supabase.js","./manifest.webmanifest"];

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
