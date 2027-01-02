// Conserva solo l'interfaccia, per aprire l'app anche senza rete. I dati (/api) non vengono mai salvati qui.
const CACHE = 'fytto-shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/theme.js', '/charts.js', '/icons.js', '/measures.js', '/food.js', '/health.js', '/demo.js', '/favicon.svg', '/manifest.webmanifest', '/fonts/google-sans-flex.woff2', '/icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const key = url.pathname;
  // Tutto ciò che non è interfaccia (dati, login) passa direttamente alla rete.
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(key)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Prima la rete, così un aggiornamento si vede subito; la copia serve se manca o tarda troppo.
    const network = fetch(e.request).then(async res => {
      if (res.ok && !res.redirected) await cache.put(key, res.clone());
      return res;
    });
    network.catch(() => {});
    const saved = await cache.match(key);
    if (!saved) return network;
    return Promise.race([network.catch(() => saved), new Promise(r => setTimeout(r, 4000, saved))]);
  })());
});
