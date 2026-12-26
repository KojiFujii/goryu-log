// オフライン対応。アプリ本体を更新したら VER を上げる
const VER = 'app-2', SHELL = ['./', 'index.html', 'app.js', 'engine.js', 'data.js', 'leaflet.js', 'leaflet.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('app-') && x !== VER).map(x => caches.delete(x)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url), box = u.origin === location.origin ? VER : /cyberjapandata\.gsi\.go\.jp|fonts\.(googleapis|gstatic)\.com/.test(u.host) ? 'tiles' : null;
  if (!box) return;
  e.respondWith(caches.open(box).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: box === VER }); if (hit) return hit;
    const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r;
  }));
});
