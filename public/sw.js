/* Service worker — Québec Recharge. Fonctionne hors ligne une fois visité. */
const VERSION = 'qr-__BUILD__';
const SHELL = [
  './', 'index.html', 'css/app.css', 'css/vendor/leaflet.css', 'css/vendor/MarkerCluster.css',
  'js/app.js', 'js/vendor/leaflet.js', 'js/vendor/leaflet.markercluster.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
];
const TILE_CACHE = 'qr-tiles-v1';
const DATA_CACHE = 'qr-data-v1';
const MAX_TILES = 600;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((k) => k.startsWith('qr-') && ![VERSION, TILE_CACHE, DATA_CACHE].includes(k))
    .map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trimTiles() {
  const c = await caches.open(TILE_CACHE); const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Tuiles de carte : cache d'abord (navigation hors ligne dans les zones déjà vues)
  if (url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(caches.open(TILE_CACHE).then(async (c) => {
      const hit = await c.match(req); if (hit) return hit;
      try { const res = await fetch(req); if (res.ok) { c.put(req, res.clone()); trimTiles(); } return res; }
      catch { return new Response('', { status: 504 }); }
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Données : réseau d'abord, copie locale si hors ligne
  if (url.pathname.endsWith('/data/stations.json')) {
    e.respondWith(caches.open(DATA_CACHE).then(async (c) => {
      try { const res = await fetch(req, { cache: 'no-cache' }); if (res.ok) c.put(url.pathname, res.clone()); return res; }
      catch { const hit = await c.match(url.pathname); return hit || new Response('{"error":"offline"}', { status: 503, headers: { 'Content-Type': 'application/json' } }); }
    }));
    return;
  }

  // Pages : réseau d'abord ; fichiers de l'application : cache puis mise à jour
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req);
    const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
