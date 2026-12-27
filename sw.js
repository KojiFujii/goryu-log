// オフライン対応。アプリ本体を更新したら VER を上げる
const VER = 'app-11', SHELL = ['./', 'index.html', 'app.js', 'engine.js', 'data.js', 'relief.js', 'leaflet.js', 'leaflet.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(x => x.startsWith('app-') && x !== VER);
  await Promise.all(old.map(x => caches.delete(x))); await clients.claim();
  if (old.length) refresh(); // await しない。待つと、切り替え先の読み込みと待ち合って固まる
})()));
// 開いたままの古い画面を新しい版に切り替える。新しい画面は自分で判断する(記録中は切り替えない)
async function refresh() {
  for (const c of await clients.matchAll({ type: 'window' })) {
    const own = await new Promise(ok => { const m = new MessageChannel(); m.port1.onmessage = () => ok(true); setTimeout(() => ok(false), 800); c.postMessage('new-version', [m.port2]); });
    const u = new URL(c.url); if (own || !/^#(log|day|season|data|at-)/.test(u.hash)) continue;
    u.searchParams.set('u', VER); await c.navigate(u.href).catch(() => { });
  }
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url), box = u.origin === location.origin ? VER : /cyberjapandata\.gsi\.go\.jp|fonts\.(googleapis|gstatic)\.com/.test(u.host) ? 'tiles' : null;
  if (!box) return;
  e.respondWith(caches.open(box).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: box === VER }); if (hit) return hit;
    const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r;
  }));
});
