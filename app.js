{
const $ = id => document.getElementById(id);
// ---------------- スキー場。R は今の画面で使っているスキー場。登録外の場所では NONE
const NONE = { id: '', name: 'スキー場の外', short: '登録外', center: [36.2, 137], bounds: [[34.5, 134.5], [37.5, 139]], zone: [0, 0, 0, 0], blocks: [], areas: [], courses: [], other: [], wx: null, snowUrl: 'https://www.google.com/search?q=%E3%82%B9%E3%82%AD%E3%83%BC%E5%A0%B4+%E7%A9%8D%E9%9B%AA', lifts: [] };
const inR = (r, p) => p[1] > r.zone[0] && p[2] > r.zone[1] && p[1] < r.zone[2] && p[2] < r.zone[3];
const resortAt = p => Object.values(RESORTS).find(r => inR(r, p)) || NONE;
const rsMemo = new WeakMap();
function resortOf(d) { // 1日の記録がどのスキー場か: 記録した点の多数決
  if (rsMemo.has(d)) return rsMemo.get(d); const c = new Map(), st = Math.max(1, d.pts.length / 60 | 0); let k = 0; for (let i = 0; i < d.pts.length; i += st, k++) { const r = resortAt(d.pts[i]); c.set(r, (c.get(r) || 0) + 1); }
  const [r, m] = [...c].filter(e => e[0] !== NONE).sort((a, b) => b[1] - a[1])[0] || [NONE, 0], o = m >= k * .25 ? r : NONE; rsMemo.set(d, o); return o;
}
let R = RESORTS.goryu;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kmh = v => (v * 3.6).toFixed(1), km = m => (m / 1000).toFixed(m < 99950 ? 1 : 0), int = v => Math.round(v).toLocaleString('ja-JP');
const p2 = v => String(v).padStart(2, '0');
const hm = t => { const d = new Date(t); return d.getHours() + ':' + p2(d.getMinutes()); };
const dur = s => { s = Math.round(s); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0; return h ? `${h}時間${m}分` : m ? `${m}分${s < 600 ? p2(s % 60) + '秒' : ''}` : `${s}秒`; };
const WD = '日月火水木金土', ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem('goryu.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('goryu.' + k, JSON.stringify(v)); } catch { } } };
// Claude上のお試し表示(iframe内)では位置情報と地図タイルが使えない
const TRIAL = self !== top || !!window.claude || !('geolocation' in navigator);
const set = Object.assign({ layer: 'pale', off: /Android/i.test(navigator.userAgent) ? -40 : 0 }, LS.get('set', {}));

// ---------------- 保存 (IndexedDB。使えないときはメモリ)
const Store = (() => {
  const mem = { days: new Map(), live: [] }; let db = null;
  const ready = new Promise(ok => {
    try {
      const q = indexedDB.open('goryu-log', 1);
      q.onupgradeneeded = () => { q.result.createObjectStore('days', { keyPath: 'id' }); q.result.createObjectStore('live', { autoIncrement: true }); };
      q.onsuccess = () => { db = q.result; ok(); }; q.onerror = q.onblocked = () => ok();
    } catch { ok(); }
  });
  const tx = (s, mode, f) => ready.then(() => new Promise((ok, ng) => { const t = db.transaction(s, mode), r = f(t.objectStore(s)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => ng(t.error); }));
  return {
    ready, get persistent() { return !!db; },
    async all() { await ready; return db ? tx('days', 'readonly', s => s.getAll()) : [...mem.days.values()]; },
    async put(d) { await ready; if (db) await tx('days', 'readwrite', s => s.put(d)); else mem.days.set(d.id, d); },
    async del(id) { await ready; if (db) await tx('days', 'readwrite', s => s.delete(id)); else mem.days.delete(id); },
    async liveAdd(c) { await ready; if (db) await tx('live', 'readwrite', s => s.add(c)); else mem.live.push(c); },
    async live() { await ready; return (db ? await tx('live', 'readonly', s => s.getAll()) : mem.live).flat(); },
    async liveClear() { await ready; if (db) await tx('live', 'readwrite', s => s.clear()); else mem.live = []; },
  };
})();
let days = [], samples = [], pistes = [];
const APP_VER = '14 (2026-12-27)'; let stale = false; // 更新するときは sw.js の VER と一緒に上げる
const fresh = () => { const u = new URL(location.href); u.searchParams.set('u', Date.now()); location.replace(u.href); };
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data !== 'new-version') return; e.ports[0]?.postMessage(1); if (rec || !$('wxForm').hidden) stale = true; else fresh(); });
// スキー場を切り替える。地図の線とコース形状も入れ替える
function use(r) {
  if (r === R) return false; R = r; loadLocal(); maps.forEach(drawBase); return true;
}
function loadLocal() { const c = R.id && LS.get('pistes:' + R.id, null); pistes = c && Array.isArray(c.p) ? c.p : []; }
const home = () => RESORTS[set.rs] || RESORTS.goryu;
function runName(s) {
  const c = Engine.courses(A.r, s, R.courses); if (c.length) return c.join(' → ');
  const m = (s.a + s.b) >> 1, o = R.other.find(x => A.r.LA[m] > x[1] && A.r.LO[m] > x[2] && A.r.LA[m] < x[3] && A.r.LO[m] < x[4]); return o ? o[0] : '';
}
const runShort = s => { const c = Engine.courses(A.r, s, R.courses); return c.length > 1 ? `${c[0]}から${c[c.length - 1]}へ` : runName(s) || `${hm(s.t0)} の滑走`; };
function courseAt(la, lo) { let b = '', bd = 60; for (const c of R.courses) { const d = Engine.lineDist(c.g, la, lo); if (d < bd) { bd = d; b = c.n; } } return b; }
const clock = s => { s = Math.max(0, Math.round(s)); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0; return h ? `${h}:${p2(m)}:${p2(s % 60)}` : `${m}:${p2(s % 60)}`; };
const inZone = p => inR(R, p);
const calc = d => { const r = resortOf(d); return { ...Engine.analyze(d.pts, r.lifts, d).sum, out: r === NONE, rs: r.id }; }; // out: スキー場の外の記録(車での試し記録など)
const shown = () => days.length ? days : samples;

// ---------------- 小さな部品
let tt; function toast(msg, act, fn) {
  const t = $('toast'); t.textContent = msg; clearTimeout(tt);
  if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { t.hidden = true; fn(); }; t.append(b); }
  t.hidden = false; tt = setTimeout(() => t.hidden = true, act ? 7000 : 3500);
}
function ask(t, p, y, n = 'やめる') {
  return new Promise(ok => { $('dlgT').textContent = t; $('dlgP').textContent = p; $('dlgY').textContent = y; $('dlgN').textContent = n; let r = null; $('dlgY').onclick = () => { r = true; $('dlg').close(); }; $('dlgN').onclick = () => { r = false; $('dlg').close(); }; $('dlg').onclose = () => ok(r); $('dlg').showModal(); });
}
async function save(name, text, type) {
  const blob = new Blob([text], { type });
  if (window.claude && claude.use) {
    const d = await claude.use('downloads'); if (!d) return toast('この画面では書き出せません');
    try { await d.save({ filename: name, data: blob }); } catch { toast('書き出しを中止しました'); } return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000);
}

// ---------------- 地図
const css = v => { const e = document.createElement('i'); e.style.color = `var(${v})`; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches; };
const TILE = { pale: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', 18], photo: ['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', 18] };
const maps = [];
function makeMap(id) {
  const m = L.map(id, { preferCanvas: true, zoomControl: false, zoomSnap: .25, attributionControl: true });
  m.attributionControl.setPrefix(false).addAttribution('© OpenStreetMap contributors');
  L.control.zoom({ position: 'topright' }).addTo(m);
  m.fitBounds(R.bounds); m.base = L.layerGroup().addTo(m); m.track = L.layerGroup().addTo(m); maps.push(m); drawBase(m); return m;
}
function drawBase(m) {
  if (m.tile) { m.tile.remove(); m.tile = null; }
  if (!TRIAL && TILE[set.layer]) m.tile = L.tileLayer(TILE[set.layer][0], { maxNativeZoom: 18, maxZoom: 19, minZoom: 10, crossOrigin: 'anonymous', attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>' }).addTo(m);
  m.getContainer().classList.toggle('dk', isDark());
  const lc = css('--lift'), pc = css('--line'), bg = css('--bg'); m.base.clearLayers();
  for (const p of pistes.length ? pistes : R.courses) (p.area ? L.polygon : L.polyline)(p.g, { color: pc, weight: p.area ? 1 : 9, opacity: m.tile ? .75 : 1, fillOpacity: .5, interactive: false }).addTo(m.base);
  for (const l of R.lifts) {
    L.polyline([l.b, l.t], { color: bg, weight: 6, opacity: .9, interactive: false }).addTo(m.base);
    L.polyline([l.b, l.t], { color: lc, weight: l.g ? 3.5 : 2.5 }).bindTooltip(l.n, { sticky: true, className: 'lt' }).addTo(m.base);
    L.circleMarker(l.t, { radius: 3.5, color: lc, fillColor: bg, fillOpacity: 1, weight: 2, interactive: false }).addTo(m.base);
  }
  for (const [n, a, o] of R.areas) L.marker([a, o], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: `<span class="al">${esc(n)}</span>`, iconSize: [0, 0] }) }).addTo(m.base);
}
const redraw = () => { maps.forEach(drawBase); if (cur && !$('day').hidden) { drawProfile(); if (!playing) sync3(A.segs.find(x => x.t0 === sel)); } };
const me = () => L.marker(R.center, { interactive: false, keyboard: false, zIndexOffset: 900, icon: L.divIcon({ className: 'me', iconSize: [20, 20] }) });
const RAMP = ['#f2a516', '#ee7118', '#dd3a1c', '#b0123f', '#7a0f57', '#3f0c52'], bin = v => Math.min(5, v * 3.6 / 70 * 6 | 0);
// 再生と軌跡の対象。滑走もリフトもない記録では、移動全体を1区間として扱う
function parts(a, only) {
  if (only) return [only]; const l = a.segs.filter(s => !s.x);
  return l.length || !a.r || a.r.n < 2 ? l : [{ k: 'move', a: 0, b: a.r.n - 1, t0: a.r.T[0] }];
}
function drawTrack(g, a, only) {
  g.clearLayers(); const { r } = a; if (!r) return;
  const bins = RAMP.map(() => []), lifts = [], all = [];
  for (const s of parts(a, only)) {
    if (s.k !== 'run' && s.k !== 'move') { const l = []; for (let i = s.a; i <= s.b; i += 3) l.push([r.LA[i], r.LO[i]]); lifts.push(l); continue; }
    let c = -1, l; const w = []; for (let i = s.a; i <= s.b; i++) {
      const q = [r.LA[i], r.LO[i]], b = bin(r.V[i]); w.push(q);
      if (b !== c) { if (l) l.push(q); l = [q]; bins[b].push(l); c = b; } else l.push(q);
    }
    all.push(w);
  }
  L.polyline(lifts, { color: css('--lift'), weight: 3, dashArray: '2 7', interactive: false }).addTo(g);
  const base = L.polyline(all, { color: '#fff', weight: 7, opacity: .95, interactive: false }).addTo(g);
  bins.forEach((b, i) => b.length && L.polyline(b, { color: RAMP[i], weight: 4, interactive: false }).addTo(g));
  return base.getBounds().isValid() ? base.getBounds() : null;
}

// ---------------- コース形状 (OpenStreetMap / Overpass)。取れたら端末に保存する
async function loadPistes(force) {
  const r = R; if (!r.id) return false; const c = LS.get('pistes:' + r.id, null);
  if (c && Array.isArray(c.p)) { pistes = c.p; if (!force && Date.now() - c.t < 60 * 864e5) return true; }
  if (TRIAL) return false;
  const q = encodeURIComponent(`[out:json][timeout:20][maxsize:16000000];way["piste:type"="downhill"](${r.pisteBox.join(',')});out tags geom;`);
  for (const h of ['https://overpass-api.de', 'https://overpass.private.coffee', 'https://overpass.kumi.systems']) {
    try {
      const res = await fetch(`${h}/api/interpreter?data=${q}`, { signal: AbortSignal.timeout(25000) }); if (!res.ok) continue;
      const p = (await res.json()).elements.filter(e => e.geometry && e.geometry.length > 1).map(e => {
        const g = e.geometry.map(x => [+x.lat.toFixed(5), +x.lon.toFixed(5)]), a = g.map(x => x[0]), o = g.map(x => x[1]), t = e.tags || {};
        return { n: t['name:ja'] || t.name || t['piste:name'] || null, g, area: t.area === 'yes' || (g.length > 3 && g[0].join() === g[g.length - 1].join()), box: [Math.min(...a), Math.min(...o), Math.max(...a), Math.max(...o)] };
      });
      const q2 = p.filter(e => !(r.pisteCut || []).some(b => e.box[0] > b[0] && e.box[1] > b[1] && e.box[2] < b[2] && e.box[3] < b[3]));
      LS.set('pistes:' + r.id, { t: Date.now(), p: q2 }); if (R === r) { pistes = q2; redraw(); } return true;
    } catch { }
  }
  return !!c;
}

// ---------------- 記録
let mapRec, dot, rec = null; // rec: {pts, buf, t0, a, watch, sim}
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock.request('screen'); return true; } catch { return false; } }
document.addEventListener('visibilitychange', () => {
  if (!rec || rec.sim) return;
  if (document.hidden) { rec.hid = Date.now(); flush(); }
  else { keepAwake(); const s = rec.hid ? (Date.now() - rec.hid) / 1000 : 0; if (s > 20) toast(`画面が消えていた${dur(s)}は、前後の位置からつなぎます`); }
});
addEventListener('beforeunload', e => { if (rec && !rec.sim) { flush(); e.preventDefault(); } });
async function flush() { if (!rec || rec.sim || !rec.buf.length) return; const b = rec.buf; rec.buf = []; try { await Store.liveAdd(b); } catch { if (rec) rec.buf = b.concat(rec.buf); } }

function begin(old) {
  rec = { pts: old || [], buf: [], t0: old ? old[0][0] : Date.now(), a: null, sim: null, rs: home() };
  $('start').hidden = $('recNote').hidden = true; $('liveBox').hidden = $('now').hidden = $('tBox').hidden = false; $('recSub').hidden = true; $('tVal').textContent = '0:00'; $('tLab').textContent = '記録時間'; gMax = gTop = 0; showGauge();
  showV(null); $('now').textContent = 'GPSを待っています'; tick(); fitLive();
}
// 記録中の地図は、下のメニューに隠れない高さにする
function fitLive() { if (!rec || $('rec').hidden) return; const t = $('mapRec').getBoundingClientRect().top + scrollY, n = document.querySelector('nav').offsetHeight; const h = Math.round(Math.max(170, innerHeight - t - n)), m = $('mapRec'); if (Math.abs(h - m.offsetHeight) < 3) return; m.style.minHeight = '0'; m.style.height = h + 'px'; mapRec.invalidateSize(); if (follow && rec.pts.length) mapRec.setView(dot.getLatLng(), mapRec.getZoom(), { animate: false }); }
addEventListener('resize', fitLive);
async function start(old) {
  if (rec) return;
  if (TRIAL) return simulate();
  begin(old);
  if (!await keepAwake()) toast('このブラウザは画面を点けたままにできません。端末の自動消灯を「なし」にしてください');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  rec.watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords; push([Math.round(p.timestamp), +c.latitude.toFixed(6), +c.longitude.toFixed(6), c.altitude == null ? null : +c.altitude.toFixed(1), Math.round(c.accuracy), c.speed == null ? null : +c.speed.toFixed(2)]);
  }, e => {
    $('gps').textContent = 'GPS なし';
    $('now').textContent = e.code === 1 ? '位置情報が許可されていません。ブラウザの設定で許可してください' : 'GPSを受信できません。空の見える場所で待ってください';
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  rec.iv = setInterval(tick, 4000); rec.iv2 = setInterval(flush, 10000);
}
let follow = true;
function push(p) {
  const l = rec.pts[rec.pts.length - 1]; if (l && p[0] <= l[0]) return;
  rec.pts.push(p); rec.buf.push(p); rec.last = Date.now();
  const v = p[4] > 50 ? null : p[5] != null ? p[5] : l && p[0] - l[0] < 15000 ? Engine.dist(l, p) / ((p[0] - l[0]) / 1000) : 0;
  showV(v); showT(p[0]);
  $('gps').textContent = rec.sim ? '模擬GPS' : `GPS ±${Math.round(p[4])}m`;
  if (rec.pts.length === 1 || $('now').textContent.includes('GPS') || $('now').textContent.includes('位置情報')) tick();
  dot.setLatLng([p[1], p[2]]).addTo(mapRec); if (follow && !$('rec').hidden) mapRec.setView([p[1], p[2]], Math.max(mapRec.getZoom(), 15), { animate: false });
}
// 速度の表示: 数字と丸い速度計を、押して切り替える
let gMax = 0, gV = null, gTop = 0;
function showV(v) {
  gV = v == null ? null : Math.round((v < .5 ? 0 : v) * 3.6);
  $('vNow').textContent = gV ?? '測位中'; $('vNow').classList.toggle('w', gV > 99); $('numBox').classList.toggle('na', gV == null);
  if ($('gT')) { $('gT').textContent = gV ?? '測位中'; $('gT').setAttribute('font-size', gV == null ? 34 : gV > 99 ? 92 : 116); $('gN').style.transform = `rotate(${gA(gV || 0)}deg)`; }
}
const gA = v => 135 + Math.min(1, v / gMax) * 270;
function drawGauge() {
  const M = gTop > 78 ? 120 : 80; if (M !== gMax) {
    gMax = M; let k = ''; const st = M / 40, pt = (r, a) => `${(r * Math.cos(a * Math.PI / 180)).toFixed(1)} ${(r * Math.sin(a * Math.PI / 180)).toFixed(1)}`;
    for (let v = 0; v <= M; v += st) { const b = v % (M / 8) === 0, a = gA(v); k += `<path d="M${pt(b ? 133 : 141, a)}L${pt(152, a)}" stroke="${b ? '#fff' : '#8b827c'}" stroke-width="${b ? 4 : 2}"/>`; if (b) { const [x, y] = pt(112, a).split(' '); k += `<text x="${x}" y="${+y + 8}" font-size="24" fill="#fff">${v}</text>`; } }
    $('gauge').innerHTML = `<svg viewBox="-165 -165 330 330" aria-hidden="true"><g font-family="Barlow Condensed,Roboto Condensed,sans-serif" font-weight="700" font-style="italic" text-anchor="middle"><circle r="165" fill="var(--line)"/><circle r="156" fill="#14110f"/>${k}<path id="gX" d="M150 -8L164 0L150 8Z" fill="#fff"/><path id="gN" d="M80 -5L153 -1.500V1.500L80 5Z" fill="#ff4b2b"/><text id="gT" y="40" font-size="116" font-weight="800" fill="#fff" x="-4"></text><text y="70" font-size="24" fill="#d8d1cc">km/h</text><text id="gB" y="122" font-size="22" fill="#d8d1cc"></text></g></svg>`;
    showV(gV == null ? null : gV / 3.6);
  }
  $('gX').style.transform = `rotate(${gA(gTop)}deg)`; $('gX').style.display = gTop > 1 ? '' : 'none'; $('gB').textContent = gTop > 1 ? `MAX ${Math.round(gTop)}` : '';
}
function showGauge() { const g = !!set.gauge; $('gauge').hidden = !g; $('numBox').hidden = g; $('spdSw').textContent = g ? '数字にする' : '速度計にする'; if (g) drawGauge(); }
$('spd').onclick = () => { set.gauge = !set.gauge; LS.set('set', set); showGauge(); fitLive(); };
function showT(t) { if (!rec) return; $('tVal').textContent = clock((t - (rec.run0 || rec.t0)) / 1000); $('tLab').textContent = rec.run0 ? 'この1本' : '記録時間'; }
// 位置からスキー場を決めて、そのスキー場のリフトで判定する。ほかの画面を見ている間は、その画面の表示を変えない
function tick() {
  if (!rec) return; const p = rec.pts[rec.pts.length - 1], r = p && !rec.sim ? resortAt(p) : NONE, off = $('rec').hidden, keep = R;
  if (r !== NONE && r !== rec.rs) { rec.rs = r; if (set.rs !== r.id) { set.rs = r.id; LS.set('set', set); $('rs').value = r.id; } toast(`${r.name}として記録します`); if (!off) { use(r); loadPistes(); } }
  if (off) R = rec.rs; else use(rec.rs);
  try { tick0(); } finally { if (off) R = keep; }
}
function tick0() {
  if (!rec) return;
  const a = rec.a = Engine.analyze(rec.pts, R.lifts, { off: rec.sim ? 0 : set.off }), s = a.sum, p = rec.pts[rec.pts.length - 1];
  const ls = a.segs[a.segs.length - 1], act = ls && a.r && p[0] - ls.t1 < 14000 ? ls : null;
  if (p) {
    const far = !inZone(p), r = a.r, nowH = r ? r.H[r.n - 1] : 0, rest = ls && ls.k === 'run' && p[0] - ls.t1 < 9e5;
    $('now').textContent = !rec.sim && Date.now() - rec.last > 20000 ? 'GPSの更新が止まっています' : p[4] > 50 ? `GPSの精度が低いです(±${Math.round(p[4])}m)。距離はおおまかです` : act ? act.k === 'run' ? `滑走中 ${act.no || ''}本目` : act.k === 'lift' ? 'リフトに乗車中' : '登り' : nowH > 1.2 ? '移動中' + (far ? '(白馬五竜の外)' : '') : rest ? `停止中(${ls.no || ''}本目の途中)` : far ? '白馬五竜の外です(記録はできます)' : '待機中';
  }
  const on = act && act.k === 'run', far1 = p && !inZone(p); rec.run0 = on ? act.t0 : 0; if (p) showT(p[0]);
  $('recTitle').textContent = act && act.k === 'lift' ? act.n || R.name : p && far1 ? 'スキー場の外' : (on && courseAt(p[1], p[2])) || R.name;
  $('recTitle').classList.toggle('lg', $('recTitle').textContent.length > 8);
  $('rnNo').textContent = on ? act.no || s.runs : s.runs; $('rnLab').textContent = on ? '本目' : '本'; gTop = Math.max(s.max, far1 ? s.mmax : 0) * 3.6; if (set.gauge) drawGauge();
  const z = a.r && a.r.has ? int(a.r.Z[a.r.n - 1]) : p && p[3] != null ? int(p[3] + (rec.sim ? 0 : set.off)) : '–';
  const T = (v, u, l) => `<div><b class="n">${v}<small> ${u}</small></b><small>${l}</small></div>`, el = p ? Math.max(0, p[0] - rec.t0) / 6e4 | 0 : 0;
  $('liveTiles').innerHTML = `<div class="sl"><div><span>最高</span><b class="n">${Math.round(gTop)}<small> km/h</small></b></div><div><span>標高</span><b class="n">${z}${z === '–' ? '' : '<small> m</small>'}</b></div></div><div class="tiles">${T(int(s.vert), 'm', '滑走標高差')}${far1 ? T(km(s.move), 'km', '移動距離') : T(km(s.dist), 'km', '滑走距離')}${T(`${el / 60 | 0}:${p2(el % 60)}`, '', '経過')}</div>`;
  $('darkTxt').textContent = `${hm(p ? p[0] : Date.now())}  ${s.runs}本  ${km(s.dist)}km`;
  if (a.r && !$('rec').hidden) drawTrack(mapRec.track, a); fitLive();
}
async function stop() {
  if (!rec) return;
  if (!rec.sim && !await ask('記録を終了しますか？', 'ここまでの滑走を保存して、結果を表示します。', '終了して保存', '続ける')) return;
  const r = rec; if (!r) return; await flush();
  if (r.sim) cancelAnimationFrame(r.sim); else { navigator.geolocation.clearWatch(r.watch); clearInterval(r.iv); clearInterval(r.iv2); }
  if (wake) { wake.release().catch(() => { }); wake = null; }
  const ok = await store(r.pts, r.sim ? { demo: 1, off: 0, memo: '模擬GPSで作った記録' } : { off: set.off });
  if (!ok && r.pts.length > 4) return;
  rec = null; if (!r.sim) await Store.liveClear();
  $('start').hidden = false; $('recNote').hidden = TRIAL; $('liveBox').hidden = $('now').hidden = $('tBox').hidden = true; $('recSub').hidden = false; $('recTitle').textContent = R.name; $('gps').textContent = 'GPS 未使用';
  $('mapRec').style.height = $('mapRec').style.minHeight = ''; mapRec.track.clearLayers(); dot.remove(); mapRec.invalidateSize(); mapRec.fitBounds(R.bounds);
  if (ok) location.hash = 'day-' + ok.id; else toast('記録が短すぎるため保存しませんでした');
  if (stale) fresh();
}
async function store(pts, ex, quiet) {
  if (pts.length < 5) return null;
  const d = { id: String(pts[0][0]), t0: pts[0][0], t1: pts[pts.length - 1][0], pts, memo: '', ex: [], off: 0, ...ex };
  d.sum = calc(d);
  try { await Store.put(d); } catch { toast('端末に保存できませんでした。空き容量を確認してください'); return null; }
  days = days.filter(x => x.id !== d.id).concat(d).sort((a, b) => b.t0 - a.t0); if (!d.wx && !quiet) loadWx(d); return d;
}
$('start').onclick = () => start(); $('stop').onclick = stop;

// お試し: 模擬の滑走を約20倍速で流す
const SIM = [['L', '五竜テレキャビン'], ['R', 'toA1'], ['L', 'アルプス第1ペア'], ['R', 'down'], ['L', 'とおみスカイフォー'], ['R', 'toomi']];
function simulate() {
  use(RESORTS.goryu); const src = Engine.sample(Date.now(), SIM, Date.now() % 9999 + 1, R.lifts); begin();
  let i = 0, last = performance.now(), acc = 0, k = 0;
  const f = t => {
    if (!rec) return; acc += Math.min(200, t - last) / 1000 * 40; last = t;
    while (acc >= 1 && i < src.length) { push(src[i++]); acc--; if (++k % 40 === 0) tick(); }
    if (i >= src.length) { tick(); stop(); return; }
    rec.sim = requestAnimationFrame(f);
  };
  rec.sim = requestAnimationFrame(f);
}
// ポケットモード: 真っ黒の画面で誤タッチを防ぐ。1.2秒の長押しで解除
$('lock').onclick = () => { $('dark').hidden = false; document.documentElement.requestFullscreen?.().catch(() => { }); };
{
  let h, bar = $('hold').firstChild;
  const off = () => { clearTimeout(h); bar.style.transition = ''; bar.style.width = '0'; };
  $('dark').onpointerdown = e => { e.preventDefault(); bar.style.transition = 'width 1.2s linear'; bar.style.width = '100%'; clearTimeout(h); h = setTimeout(() => { off(); $('dark').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); }, 1200); };
  $('dark').onpointerup = $('dark').onpointercancel = off; $('dark').oncontextmenu = e => e.preventDefault();
}

// ---------------- ログ一覧
let picking = false; const picked = new Set();
function renderLog() {
  const D = shown(), demo = D === samples; if (!D.length) picking = false;
  for (const i of picked) if (!picking || !D.some(d => d.id === i)) picked.delete(i);
  $('pick').hidden = !D.length; $('pick').textContent = picking ? 'やめる' : '選択'; $('imp1').hidden = picking; $('list').classList.toggle('sel', picking);
  $('pickBar').hidden = !picking; $('pickDel').disabled = !picked.size; $('pickDel').textContent = picked.size ? `${picked.size}件を削除` : '削除'; $('pickAll').textContent = D.length && picked.size === D.length ? '選択を解除' : 'すべて選択';
  $('tryS').hidden = picking || demo;
  $('logNote').textContent = demo && D.length ? '表示中はサンプル(架空の滑走)です。最初の記録を保存すると消えます。' : '';
  $('list').innerHTML = D.length ? D.map(d => {
    const t = new Date(d.t0), s = d.sum;
    return `<button class="day" data-id="${esc(d.id)}"${picking ? ` aria-pressed="${picked.has(d.id)}"` : ''}>${picking ? '<span class="ck"><svg viewBox="0 0 24 24"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg></span>' : ''}<span class="d">${t.getMonth() + 1}/${t.getDate()}<small>${t.getFullYear()} ${WD[t.getDay()]}</small></span><span><strong>${s.runs ? `${s.runs}本 ・ ${km(s.dist)}km` : `移動 ${s.move < 1000 ? int(s.move) + 'm' : km(s.move) + 'km'}`}</strong><span class="m"><span style="margin-right:.7em">${esc(resortOf(d).short)}</span><span style="margin-right:.7em">最高 ${kmh(s.runs ? s.max : s.mmax)}km/h</span><span>${hm(d.t0)}–${hm(d.t1)}</span></span>${wxLine(d) ? `<span class="m" style="display:block">${esc(wxLine(d))}</span>` : ''}</span><span class="v">${int(s.vert)}<small>m</small></span></button>`;
  }).join('') : `<div class="empty"><h2>まだ記録がありません</h2><p class="mute">ゲレンデで「記録を始める」を押すと、ここに1日ずつ残ります。</p><button class="btn" id="showS">サンプルを見る</button></div>`;
  if ($('showS')) $('showS').onclick = () => { makeSamples(); renderLog(); };
}
$('list').onclick = e => { const b = e.target.closest('.day'); if (!b) return;
  if (!picking) { location.hash = 'day-' + b.dataset.id; return; }
  const i = b.dataset.id; picked.has(i) ? picked.delete(i) : picked.add(i); renderLog();
};
$('tryS').onclick = () => { makeSamples(); location.hash = 'day-s0'; };
$('pick').onclick = () => { picking = !picking; $('toast').hidden = true; renderLog(); };
$('pickAll').onclick = () => { const D = shown(), all = picked.size === D.length; picked.clear(); if (!all) D.forEach(d => picked.add(d.id)); renderLog(); };
$('pickDel').onclick = async () => {
  const L = shown().filter(d => picked.has(d.id)); if (!L.length) return;
  if (!await ask(`${L.length}件の記録を削除しますか？`, '滑走データとメモを端末から消します。', '削除する')) return;
  if (await removeDays(L)) picking = false; renderLog();
};
// 削除して、数秒間は元に戻せるようにする
async function removeDays(L) {
  const demo = L.every(d => samples.includes(d));
  try { if (!demo) for (const d of L) await Store.del(d.id); } catch { toast('削除できなかった記録があります'); days = (await Store.all().catch(() => days)).sort((a, b) => b.t0 - a.t0); return false; }
  if (demo) samples = samples.filter(d => !L.includes(d)); else days = days.filter(d => !L.includes(d));
  if (L.includes(cur)) cur = null;
  toast(`${L.length}件を削除しました`, '元に戻す', async () => {
    const by = (a, b) => b.t0 - a.t0;
    if (demo) samples = samples.concat(L).sort(by); else { try { for (const d of L) await Store.put(d); } catch { toast('元に戻せませんでした'); return; } days = days.concat(L).sort(by); }
    if (!$('log').hidden) renderLog(); if (!$('season').hidden) renderSeason();
  });
  return true;
}
function makeSamples() {
  if (samples.length) return;
  const at = (n, h, m) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, m, 0, 0); return d.getTime(); };
  const G = ['L', '五竜テレキャビン'], A1 = ['L', 'アルプス第1ペア'], A3 = ['L', 'アルプス第3ペア'], A4 = ['L', 'アルプス第4ペア'], S4 = ['L', 'とおみスカイフォー'], P = ['R', 'pano'], g = ['R', 'gp'], T = ['R', 'toomi'];
  const plans = [
    [at(1, 8, 42), 11, [G, ['R', 'toA1'], A1, P, A1, ['R', 'pano', 1.15], A1, ['R', 'pano', 1.05], A1, ['R', 'down'], S4, T, S4, ['R', 'toomi', 1.2], ['R', 'toGon', .5], ['W', 2700], G, ['R', 'toGp'], A3, g, A4, ['R', 'al4', 1.1], A3, ['R', 'gp', 1.2], A3, g, ['R', 'low', 1.05]]],
    [at(7, 9, 15), 29, [S4, T, S4, ['R', 'toomi', 1.15], ['R', 'toGon', .5], G, ['R', 'toGp'], A4, ['R', 'al4'], A3, g, A3, ['R', 'gp', 1.1], ['R', 'low', .9]]],
    [at(14, 10, 5), 53, [S4, ['R', 'toomi', .8], S4, ['R', 'toomi', .85], S4, T, ['R', 'toGon', .5], G, ['R', 'toA1'], A1, ['R', 'pano', .9], A1, ['R', 'down', .85]]],
  ];
  const W = [[[1, -9, -7, 4.2, 9.1, 95, 6], [1, -4, -1, 1.8, 5.2, 40, 3]], [[73, -11, -9, 7.5, 15.3, 82, 18], [71, -5, -3, 2.9, 8, 32, 9]], [[3, -6, -4, 3.1, 7.4, 60, 0], [3, -1, 2, 1.2, 4.1, 15, 0]]].map(v => ({ n: ['山頂', 'ふもと'], v: v.map(([c, lo, hi, w, g, sd, sf]) => ({ c, lo, hi, w, g, sd, sf })) }));
  samples = plans.map(([t, s, pl], i) => { const pts = Engine.sample(t, pl, s, RESORTS.goryu.lifts); return { id: 's' + i, demo: 1, t0: t, t1: pts[pts.length - 1][0], pts, memo: i ? '' : '晴れ。朝いちのパノラマが気持ちよかった。', ex: [], off: 0, wx: W[i], wm: i ? {} : { ss: 90, sb: 35, q: 'パウダー' }, sum: Engine.analyze(pts, R.lifts).sum }; });
}

// ---------------- 1日の詳細
let mapDay, mark, cur = null, A = null, sel = null, pos = 0, playing = 0, seq = [];
// ---------------- 天気と雪 (Open-Meteo)。d.wx=自動取得, d.wm=手入力
const WMO = c => c == null ? '' : c === 0 ? '快晴' : c === 1 ? '晴れ' : c === 2 ? '晴れ時々曇り' : c === 3 ? '曇り' : c < 50 ? '霧' : c < 60 ? '霧雨' : c < 70 ? '雨' : c === 71 ? '小雪' : c === 73 ? '雪' : c === 75 ? '大雪' : c === 77 ? '霧雪' : c < 83 ? 'にわか雨' : c === 85 ? 'にわか雪' : c === 86 ? '強いにわか雪' : '雷雨';
const SKY = ['快晴', '晴れ', '曇り', '小雪', '雪', '大雪', '吹雪', '霧・ガス', '雨'], SNOW = ['パウダー', '圧雪', '締まった雪', 'アイスバーン', '湿雪・重い雪', 'シャバ雪', 'コブ', '腐れ雪'];
const num = (v, lo, hi) => { v = typeof v === 'string' ? v.replace(/[０-９．－−ー]/g, c => '０１２３４５６７８９'.includes(c) ? '０１２３４５６７８９'.indexOf(c) : c === '．' ? '.' : '-').trim() : v; return v === '' || v == null || !isFinite(+v) ? null : Math.max(lo, Math.min(hi, +v)); };
function wxPlaces(d) {
  const p = d.pts[d.pts.length >> 1], rs = resortOf(d); if (rs.wx) return rs.wx;
  const s = d.sum || {}, r = v => Math.round(v * 100) / 100; return [['最高地点', r(p[1]), r(p[2]), Math.round(s.hi ?? 0)], ['最低地点', r(p[1]), r(p[2]), Math.round(s.lo ?? 0)]];
}
function wxPick(h, t0, t1) { // 滑走時間帯の値にまとめる
  const T = h.time, a = Math.floor(t0 / 36e5) * 3600, b = Math.ceil(t1 / 36e5) * 3600, ix = T.map((t, i) => t >= a && t <= b ? i : -1).filter(i => i >= 0);
  const get = k => ix.map(i => (h[k] || [])[i]).filter(v => v != null), avg = v => v.length ? v.reduce((x, y) => x + y, 0) / v.length : null, r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const c = get('weather_code'), cnt = {}; c.forEach(v => cnt[v] = (cnt[v] || 0) + 1); const code = Object.keys(cnt).map(Number).sort((x, y) => cnt[y] - cnt[x] || y - x)[0] ?? null;
  const t = get('temperature_2m'), g = get('wind_gusts_10m'), sd = get('snow_depth'), end = Math.ceil(t0 / 36e5) * 3600;
  const sf = T.map((x, i) => x > end - 86400 && x <= end ? h.snowfall?.[i] : null).filter(v => v != null);
  if (!t.length && !c.length) return null;
  return { c: code, lo: t.length ? r1(Math.min(...t)) : null, hi: t.length ? r1(Math.max(...t)) : null, w: r1(avg(get('wind_speed_10m'))), g: g.length ? r1(Math.max(...g)) : null, sd: sd.length ? Math.round(sd[sd.length - 1] * 100) : null, sf: sf.length ? r1(sf.reduce((x, y) => x + y, 0)) : null };
}
const wxBusy = new Set();
async function loadWx(d, tell) {
  if (TRIAL || d.demo || wxBusy.has(d.id)) return; wxBusy.add(d.id); d.wxErr = 0; if (cur === d) renderWx();
  const P = wxPlaces(d), day = t => new Date(t + 324e5).toISOString().slice(0, 10); // 日本時間の日付
  const q = `latitude=${P.map(p => p[1])}&longitude=${P.map(p => p[2])}&elevation=${P.map(p => p[3])}&hourly=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,snow_depth,snowfall&wind_speed_unit=ms&timeformat=unixtime&timezone=Asia%2FTokyo&start_date=${day(d.t0 - 864e5)}&end_date=${day(d.t1)}`;
  const hosts = ['api', 'historical-forecast-api']; if (Date.now() - d.t0 > 80 * 864e5) hosts.reverse();
  let wx = null;
  for (const h of hosts) {
    try {
      const res = await fetch(`https://${h}.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(15000) }); if (!res.ok) continue;
      let j = await res.json(); j = Array.isArray(j) ? j : [j]; const v = j.map(x => x.hourly && wxPick(x.hourly, d.t0, d.t1));
      if (v[0]) { wx = { n: P.map(p => p[0]), v: [v[0], v[1] || v[0]] }; break; }
    } catch { }
  }
  wxBusy.delete(d.id); const live = days.includes(d);
  if (wx) { d.wx = wx; delete d.wxErr; if (live) await Store.put(d).catch(() => { }); } else { d.wxErr = 1; if (tell) toast('天気を取得できませんでした。時間をおいて試してください'); }
  if (cur === d) renderWx(); if (live && !$('log').hidden && !picking) renderLog();
}
const deg = v => String(v).replace('-', '−');
function wxLine(d) { // 一覧に出す1行
  const m = d.wm || {}, a = d.wx?.v[0] || {}, o = [m.c || WMO(a.c), m.t != null ? deg(m.t) + '℃' : a.lo != null ? deg(Math.round((a.lo + a.hi) / 2)) + '℃' : '', m.w != null ? `風${m.w}m/s` : a.w != null ? `風${Math.round(a.w)}m/s` : '', m.ss != null ? `積雪${m.ss}cm` : m.sb != null ? `積雪${m.sb}cm` : ''].filter(Boolean);
  return o.join(' ・ ');
}
function renderWx() {
  const d = cur, m = d.wm || {}, x = d.wx, n = x?.n || wxPlaces(d).map(p => p[0]), a = x?.v || [{}, {}], no = '<small>–</small>';
  const N = (v, u) => `<span class="n">${v}</span><small> ${u}</small>`, tag = '<small> 入力</small>', one = h => `<td colspan="2">${h}${tag}</td>`, two = f => a.map((v, i) => `<td>${f(v, i) || no}</td>`).join('');
  const rows = [
    ['天気', m.c ? one(esc(m.c)) : two(v => WMO(v.c))],
    ['気温', m.t != null ? one(N(deg(m.t), '℃')) : two(v => v.lo == null ? '' : N(Math.round(v.lo) === Math.round(v.hi) ? deg(Math.round(v.lo)) : deg(Math.round(v.lo)) + '〜' + deg(Math.round(v.hi)), '℃'))],
    ['風速', m.w != null ? one(N(m.w, 'm/s')) : two(v => v.w == null ? '' : N(v.w, 'm/s') + (v.g == null ? '' : `<br><small>最大瞬間 ${v.g}</small>`))],
    ['積雪', two((v, i) => { const h = i ? m.sb : m.ss; return h != null ? N(h, 'cm') + tag : v.sd == null ? '' : N(v.sd, 'cm') + '<small> 推定</small>'; })],
    ['前日からの降雪', two(v => v.sf == null ? '' : N(v.sf, 'cm'))]];
  if (m.q) rows.push(['雪質', one(esc(m.q))]);
  const busy = wxBusy.has(d.id), msg = busy ? '天気を取得しています…' : TRIAL && !x ? 'お試し版では自動取得できません。' : d.wxErr ? '天気を取得できませんでした。電波のある場所で取り直せます。' : '';
  $('wx').innerHTML = `<table><thead><tr><th></th><th>${esc(n[0])}</th><th>${esc(n[1])}</th></tr></thead><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th>${v}</tr>`).join('')}</tbody></table>${msg ? `<p class="mute">${msg}</p>` : ''}<div class="acts"><button class="btn quiet" id="wxEd">積雪・雪質を入力</button>${!d.demo && !TRIAL && !busy ? `<button class="btn quiet" id="wxRe">${x ? '天気を取り直す' : '天気を取得'}</button>` : ''}</div>`;
  $('wxEd').onclick = () => { fillWx(); $('wxForm').hidden = false; $('wxForm').scrollIntoView({ block: 'nearest' }); };
  if ($('wxRe')) $('wxRe').onclick = () => loadWx(d, true);
}
$('mC').innerHTML = '<option value="">自動</option>' + SKY.map(v => `<option>${v}</option>`).join(''); $('mQ').innerHTML = '<option value="">未入力</option>' + SNOW.map(v => `<option>${v}</option>`).join('');
function fillWx() {
  const m = cur.wm || {}, n = cur.wx?.n || wxPlaces(cur).map(p => p[0]); $('mC').value = m.c || ''; $('mQ').value = m.q || ''; $('mW').value = m.w ?? ''; $('mT').value = m.t ?? ''; $('mS').value = m.ss ?? ''; $('mB').value = m.sb ?? '';
  document.querySelector('.p0').textContent = n[0]; document.querySelector('.p1').textContent = n[1]; $('mW').placeholder = $('mT').placeholder = '自動';
}
const cleanWm = m => { const o = {}; if (!m || typeof m !== 'object') return o; if (SKY.includes(m.c)) o.c = m.c; if (SNOW.includes(m.q)) o.q = m.q; for (const [k, lo, hi] of [['w', 0, 60], ['t', -40, 40], ['ss', 0, 900], ['sb', 0, 900]]) { const v = num(m[k], lo, hi); if (v != null) o[k] = v; } return o; };
const cleanWx = x => { if (!x || !Array.isArray(x.v) || !Array.isArray(x.n)) return undefined; const f = v => Object.fromEntries(['c', 'lo', 'hi', 'w', 'g', 'sd', 'sf'].map(k => [k, num(v?.[k], -99, 9999)])); return { n: [String(x.n[0]), String(x.n[1])], v: [f(x.v[0]), f(x.v[1])] }; };
$('wxNo').onclick = () => $('wxForm').hidden = true;
$('wxForm').onsubmit = async e => {
  e.preventDefault(); const d = cur; d.wm = cleanWm({ c: $('mC').value, q: $('mQ').value, w: $('mW').value, t: $('mT').value, ss: $('mS').value, sb: $('mB').value }); $('wxForm').hidden = true; renderWx();
  if (!samples.includes(d)) try { await Store.put(d); toast('保存しました'); } catch { toast('保存できませんでした'); }
};
const NAME = s => s.k === 'lift' ? s.n || 'リフト(名称不明)' : s.k === 'hike' ? '登り' : s.k === 'move' ? '移動' : `滑走 ${s.no || ''}`;
function openDay(id) {
  const d = days.concat(samples).find(x => x.id === id); if (!d) { location.hash = 'log'; return; }
  if (cur !== d) { sel = null; tab = 'sum'; } cur = d; use(resortOf(d)); $('snowUrl').href = R.snowUrl; if (R.id && !d.demo) loadPistes(); A = Engine.analyze(d.pts, R.lifts, d); pause();
  const t = new Date(d.t0); $('dayTitle').textContent = `${t.getMonth() + 1}月${t.getDate()}日(${WD[t.getDay()]})`; $('dayTag').textContent = (d.demo ? 'サンプル ・ ' : '') + R.short; $('memo').value = d.memo || '';
  if (!mapDay) { mapDay = makeMap('mapDay'); mark = me(); } showTab(); mapDay.invalidateSize(); renderDay();
  $('wxForm').hidden = true; renderWx(); if (!d.wx && !d.wxErr) loadWx(d);
}
// まとめ / 分析 の切り替え。分析は1本を選んだ状態から始める
let tab = 'sum';
function showTab() { const a = tab === 'ana'; $('day').classList.toggle('ana', a); $('ana').hidden = !a; $('sumBox').hidden = a; $('tabS').setAttribute('aria-selected', !a); $('tabA').setAttribute('aria-selected', a); }
const runsOf = () => A.segs.filter(s => s.k === 'run' && !s.x);
function setTab(t, t0) {
  pause(); tab = t; const L = runsOf();
  if (t0) sel = t0; else if (t === 'sum') sel = null; else if (!L.some(s => s.t0 === sel)) sel = L.length ? L.reduce((a, s) => s.max > a.max ? s : a).t0 : null;
  showTab(); mapDay.invalidateSize(); renderSegs(); focusSeg(true); if (t === 'ana') { const c = $('chips').querySelector('[aria-pressed=true]'); if (c) $('chips').scrollLeft = c.offsetLeft - $('chips').offsetLeft - 60; }
  const y = document.querySelector('.tabs').getBoundingClientRect().top + scrollY - 8; if (t === 'ana') scrollTo(0, y); else if (scrollY > y) scrollTo(0, y);
}
$('tabS').onclick = () => tab !== 'sum' && setTab('sum'); $('tabA').onclick = () => tab !== 'ana' && setTab('ana');
$('chips').onclick = e => { const b = e.target.closest('button'); if (!b) return; pause(); sel = +b.dataset.t || null; focusSeg(true); };
$('rank').onclick = e => { const b = e.target.closest('button'); if (b) setTab('ana', +b.dataset.t); };
function renderDay() {
  const s = A.sum, rest = Math.max(0, s.tAll - s.tRun - s.tLift);
  $('dayBig').innerHTML = !A.segs.length ? big([s.move < 1000 ? [int(s.move), 'm', '移動距離'] : [km(s.move), 'km', '移動距離'], [Math.max(1, Math.round(s.tAll / 60)), '分', '記録時間'], [kmh(s.mmax), 'km/h', '最高速度']]) : big([[s.runs, '本', '滑走本数'], [km(s.dist), 'km', '滑走距離'], [int(s.vert), 'm', '滑走標高差'], [kmh(s.max), 'km/h', '最高速度'], [kmh(s.tRun ? s.dist / s.tRun : 0), 'km/h', '平均速度'], [km(s.best), 'km', '最長の1本'], [s.hi == null ? '–' : int(s.hi), 'm', '最高地点'], [Object.values(s.lifts).reduce((a, b) => a + b, 0), '回', 'リフト']]);
  const sh = [[s.tRun, 'var(--red)', '滑走'], [s.tLift, 'var(--lift)', 'リフト'], [rest, 'var(--line)', '待ち・休憩']], T = s.tAll || 1;
  $('share').innerHTML = sh.map(x => `<i style="width:${x[0] / T * 100}%;background:${x[1]}"></i>`).join('');
  $('shareKey').innerHTML = sh.map(x => `<span><b style="color:${x[2] === '待ち・休憩' ? 'var(--mute)' : x[1] === 'var(--red)' ? 'var(--redt)' : x[1]}">${x[2]}</b> ${dur(x[0])}</span>`).join('');
  $('hero2').innerHTML = s.runs ? `<b class="n">${int(s.vert)}<small> m</small></b><p>滑った標高差 ・ ${s.runs}本 ・ ${km(s.dist)}km</p>` : `<b class="n">${s.move < 1000 ? int(s.move) + '<small> m</small>' : km(s.move) + '<small> km</small>'}</b><p>移動した距離</p>`;
  const top = runsOf().sort((a, b) => b.max - a.max).slice(0, 5); $('rankBox').hidden = top.length < 2;
  $('rank').innerHTML = top.map((x, i) => `<button data-t="${x.t0}"><b class="n">${i + 1}</b><span><strong>${esc(runShort(x))}</strong><small>${x.no}本目 ・ ${hm(x.t0)}</small></span><b class="n">${kmh(x.max)}</b></button>`).join('');
  renderSegs(); focusSeg(true);
}
const big = a => a.map(([v, u, l]) => `<div><b class="n">${v}<small> ${u}</small></b><span>${l}</span></div>`).join('');
function renderSegs() {
  const mx = Math.max(1, ...A.segs.filter(s => s.k === 'run').map(s => s.max));
  $('segs').innerHTML = A.segs.map((s, i) => {
    const on = sel === s.t0, run = s.k === 'run', c = run ? runName(s) : '';
    return `<div class="s ${s.k}${on ? ' on' : ''}${s.x ? ' x' : ''}"><b>${run ? s.no || '–' : s.dn ? '↓' : '↑'}</b><button class="o" data-i="${i}" aria-expanded="${on}"><span class="t"><span>${esc(run ? c || `${hm(s.t0)} の滑走` : NAME(s))}</span><span class="n">${run ? kmh(s.max) + ' km/h' : dur(s.dur)}</span></span><span class="q">${run ? `${c ? hm(s.t0) + ' ・ ' : ''}${s.dist < 1000 ? int(s.dist) + 'm' : km(s.dist) + 'km'} ・ 標高差 ${int(Math.abs(s.dz))}m ・ ${dur(s.mov)}${s.dur - s.mov > 45 ? `(ほか停止${dur(s.dur - s.mov)})` : ''}` : `${hm(s.t0)} ・ ${int(Math.abs(s.dz))}m${s.dn ? '下降' : '上昇'}`}${s.est ? ' ・ 一部推定' : ''}${s.x ? ' ・ 集計外' : ''}</span>${run ? `<i style="width:${s.max / mx * 100}%"></i>` : ''}</button>${on ? `<div class="more">${run ? `<div><b class="n">${kmh(s.avg)}</b>平均 km/h</div><div><b class="n">${s.deg.toFixed(0)}°</b>平均斜度</div>` : `<div><b class="n">${int(s.dist)}m</b>乗車距離</div>`}<div><b class="n">${Math.round(s.hi)}→${Math.round(s.lo)}</b>${run ? '標高 m' : '上→下 m'}</div>${run && !s.x ? `<button class="btn" data-g="${s.t0}">この1本を分析</button>` : ''}<button class="btn quiet" data-x="${i}">${s.x ? '集計に戻す' : '集計から外す'}</button></div>` : ''}</div>`;
  }).join('') || `<p class="mute">${!A.r ? '位置を受信できなかったため、軌跡がありません。' : A.r.rough ? '滑走とリフトは見つかりませんでした。GPSの精度が低いため、おおまかな移動の軌跡だけを表示しています。' : '滑走とリフトは見つかりませんでした。移動の軌跡を表示しています。'}</p>`;
}
$('segs').onclick = async e => {
  const an = e.target.closest('[data-g]'); if (an) return setTab('ana', +an.dataset.g);
  const x = e.target.closest('[data-x]'), o = e.target.closest('[data-i]');
  if (x) {
    const s = A.segs[x.dataset.x]; cur.ex = s.x ? cur.ex.filter(t => Math.abs(t - s.t0) >= 20000) : [...(cur.ex || []), s.t0];
    A = Engine.analyze(cur.pts, R.lifts, cur); cur.sum = calc(cur); if (!samples.includes(cur)) await Store.put(cur).catch(() => toast('保存できませんでした')); renderDay();
  } else if (o) { const s = A.segs[o.dataset.i]; sel = sel === s.t0 ? null : s.t0; pause(); renderSegs(); focusSeg(true); if (sel) $('mapDay').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
};
// リプレイの対象: 選んだ1本、または1日の全区間(待ち時間は飛ばす)
function focusSeg(fit) {
  const s = A.segs.find(x => x.t0 === sel); seq = [];
  for (const g of parts(A, s)) for (let i = g.a; i <= g.b; i++) seq.push([i, g]);
  const b = drawTrack(mapDay.track, A, s); pos = 0;
  if (fit) { const c = b || (s ? L.latLngBounds([[A.r.LA[s.a], A.r.LO[s.a]], [A.r.LA[s.b], A.r.LO[s.b]]]) : null); mapDay.fitBounds(c || R.bounds, { padding: [22, 22], maxZoom: A.segs.length ? 17 : 19, animate: false }); }
  scale(s); drawProfile(); if (tab === 'ana') drawAna(s); seek(0); sync3(s);
}
// ---------------- 立体の雪山。地形が読めないとき・範囲が広すぎるときは地図のまま
let v3 = null, v3n = 0;
const v3want = () => set.v3 !== false && !TRIAL;
const boxPad = ([s, w, n, e]) => { const q = v => Math.round(v * 500) / 500, a = Math.max(.0042, (.02 - n + s) / 2), o = Math.max(.0052, (.026 - e + w) / 2); return [q(s - a), q(w - o), q(n + a), q(e + o)]; };
const uni = L => [Math.min(...L.map(b => b[0])), Math.min(...L.map(b => b[1])), Math.max(...L.map(b => b[2])), Math.max(...L.map(b => b[3]))], resortBoxes = () => (R.blocks.length > 1 ? [...R.blocks, uni(R.blocks)] : R.blocks).map(boxPad);
function dayBox() {
  const r = A.r; if (!r || !r.n) return null; let s = 90, w = 180, n = -90, e = -180; for (const g of parts(A)) for (let i = g.a; i <= g.b; i++) { s = Math.min(s, r.LA[i]); n = Math.max(n, r.LA[i]); w = Math.min(w, r.LO[i]); e = Math.max(e, r.LO[i]); }
  if (s > n || n - s > .075 || e - w > .09) return null; // 約8kmまで
  if (!inZone([0, s, w]) || !inZone([0, n, e])) return boxPad([s, w, n, e]); // 滑ったエリアの地形をまるごと使う
  const hit = R.blocks.map(b => { let k = 0, t = 0; for (const g of parts(A)) for (let i = g.a; i <= g.b; i += 5) { t++; if (r.LA[i] > b[0] && r.LA[i] < b[2] && r.LO[i] > b[1] && r.LO[i] < b[3]) k++; } return [b, k / Math.max(1, t)]; });
  const one = hit.find(h => h[1] > .97 && s > h[0][0] - .003 && n < h[0][2] + .003 && w > h[0][1] - .003 && e < h[0][3] + .003); return boxPad(uni([[s, w, n, e], ...(one ? [one[0]] : hit.filter(h => h[1] > .02).map(h => h[0]))]));
}
const MIXC = RAMP.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))), vcol = v => { const x = Math.max(0, Math.min(4.999, v * 3.6 / 70 * 6 - .5)), i = x | 0, t = x - i; return MIXC[i].map((c, k) => c + (MIXC[i + 1][k] - c) * t); };
function v3ui(on) { $('v3d').classList.toggle('on', on); $('v3on').setAttribute('aria-pressed', on || !$('v3w').hidden); $('v3off').setAttribute('aria-pressed', !on && $('v3w').hidden); $('mapDay').inert = on; }
function v3hide() { v3n++; $('v3w').hidden = true; if (v3) v3.follow(false); v3ui(false); $('v3d').hidden = true; }
async function sync3(s, say) {
  if (!v3want()) return v3hide(); const box = dayBox(), day = cur, me = ++v3n, no = m => { v3hide(); if (say) toast(m); }; if (!box) return no('移動の範囲が広いため、立体では表示できません');
  try {
    $('v3d').hidden = false; if (v3 && v3.lost) { $('v3d').querySelectorAll('.rc,.ro').forEach(e => e.remove()); v3 = null; }
    if (!v3) { v3 = Relief.create($('v3d')); if (!v3) return no('この端末のブラウザは立体の表示に対応していません'); v3.onlost = () => v3hide(); $('v3d').api = v3; }
    const key = [day.id, box, pistes.length].join(), r = A.r, seg = (g, st = 1) => { const o = []; for (let i = g.a; i <= g.b; i += st) o.push(i); return o; }, in3 = inZone([0, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
    if (v3.ready !== key) {
      $('v3w').hidden = false; v3ui(false); await new Promise(q => setTimeout(q, 30));
      await v3.load(key, { box, pistes: in3 ? pistes.concat(R.courses) : [], lifts: in3 ? R.lifts.map(l => [l.b, l.t]) : [], tracks: parts(A).filter(g => g.k !== 'lift').map(g => seg(g, 2).map(i => [r.LA[i], r.LO[i]])) });
    }
    if (me !== v3n || day !== cur) return; $('v3w').hidden = true;
    v3.track(parts(A, s).filter(g => g.k !== 'lift').map(g => { const q = seg(g); return { g: q.map(i => [r.LA[i], r.LO[i]]), c: q.map(i => vcol(r.V[i])) }; }), seq.length ? [seq[0], seq[seq.length - 1]].map(q => [r.LA[q[0]], r.LO[q[0]]]) : []);
    const L = {}; for (const g of s ? (s.k === 'run' ? [s] : []) : runsOf()) for (const q of Engine.sections(r, g, R.courses)) if (q.n && (!L[q.n] || q.dist > L[q.n].dist)) L[q.n] = q;
    v3.labels(Object.values(L).sort((a, b) => b.dist - a.dist).slice(0, 7).map(q => { const i = (q.a + q.b) >> 1; return [q.n, r.LA[i], r.LO[i]]; }));
    if (seq.length) { const i = seq[Math.round(pos * (seq.length - 1))][0]; v3.marker(r.LA[i], r.LO[i]); } else v3.marker(); v3ui(true); if (playing) v3.follow(true);
  } catch (e) { console.warn(e); if (me === v3n) no(navigator.onLine ? '地形データを読み込めませんでした。地図で表示します' : '電波がないため地形を読み込めません。地図で表示します'); }
}
$('v3on').onclick = () => { set.v3 = true; LS.set('set', set); if (TRIAL) return toast('お試し版では使えません'); sync3(A.segs.find(x => x.t0 === sel), true); };
$('v3off').onclick = () => { set.v3 = false; LS.set('set', set); v3hide(); mapDay.invalidateSize(); };
$('v3in').onclick = () => v3 && v3.zoom(.75); $('v3out').onclick = () => v3 && v3.zoom(1.33); $('v3home').onclick = () => v3 && v3.home();
// 横軸の位置 U(0〜1)。1本を分析するときは滑った距離、それ以外は時間(待ち時間は飛ばす)
let U = [], V3 = [], D1 = 0, secs = [];
function scale(s) {
  const n = seq.length, r = A.r; U = []; D1 = 0; V3 = seq.map(([i, g]) => { let t = 0, c = 0; for (let j = Math.max(g.a, i - 1); j <= Math.min(g.b, i + 1); j++) { t += r.V[j]; c++; } return t / c; }); // 前後2秒でならした速度
  if (tab === 'ana' && s && s.k === 'run') { for (let k = 0; k < n; k++) { const i = seq[k][0]; if (k && r.H[i] > .6) D1 += Math.hypot(r.S[i], r.Z[i] - r.Z[i - 1]); U.push(D1); } if (D1 > 0) U = U.map(v => v / D1); }
  if (!(D1 > 0)) U = seq.map((_, k) => k / Math.max(1, n - 1));
}
const toK = u => { let a = 0, b = U.length - 1; while (a < b) { const m = (a + b) >> 1; if (U[m] < u) a = m + 1; else b = m; } return a && u - U[a - 1] < U[a] - u ? a - 1 : a; };
const seekU = u => seek(toK(Math.max(0, Math.min(1, u))) / Math.max(1, seq.length - 1));
function drawProfile() {
  const el = $('prof'), w = el.clientWidth || 340, h = 110; el.setAttribute('viewBox', `0 0 ${w} ${h}`);
  if (!seq.length || !A.r.has) { el.innerHTML = `<text x="0" y="60" fill="var(--mute)" font-size="14">${seq.length ? '標高データがありません' : ''}</text>`; return; }
  const Z = A.r.Z; let lo = 1e9, hi = -1e9; for (const [i] of seq) { lo = Math.min(lo, Z[i]); hi = Math.max(hi, Z[i]); }
  if (hi - lo < 40) hi = lo + 40; const y = z => 20 + (hi - z) / (hi - lo) * (h - 34), n = seq.length, step = Math.max(1, n / w * 1.2 | 0), px = k => U[k] * w;
  let out = '', def = '', k = 0;
  while (k < n) {
    const g = seq[k][1]; let e = k; while (e < n - 1 && seq[e + 1][1] === g) e++; const run = g.k === 'run' || g.k === 'move', x0 = px(k), x1 = Math.max(x0 + .5, px(e));
    let d = `M${x0.toFixed(1)} ${h}`; for (let i = k; i < e; i += step) d += `L${px(i).toFixed(1)} ${y(Z[seq[i][0]]).toFixed(1)}`; d += `L${x1.toFixed(1)} ${y(Z[seq[e][0]]).toFixed(1)}L${x1.toFixed(1)} ${h}Z`;
    if (run) { let q = ''; const m = Math.max(2, Math.min(40, (x1 - x0) / 5 | 0)); for (let j = 0; j <= m; j++) q += `<stop offset="${(j / m).toFixed(3)}" stop-color="${RAMP[bin(V3[k + Math.round((e - k) * j / m)])]}"/>`; def += `<linearGradient id="p${k}">${q}</linearGradient>`; }
    out += `<path d="${d}" fill="${run ? `url(#p${k})` : 'var(--lift)'}" opacity="${run ? 1 : .32}"/>`; k = e + 1;
  }
  el.innerHTML = `<defs>${def}</defs>${out}<text x="0" y="13" font-size="13" fill="var(--mute)">標高 ${int(lo)}–${int(hi)}m</text><line class="cl" y1="18" y2="${h}" stroke="var(--ink)" stroke-width="2"/>`;
}
// 分析: 速度と標高を同じ横軸に並べる
function drawAna(s) {
  const L = runsOf(), r = A.r, n = seq.length, run = s && s.k === 'run'; secs = [];
  $('chips').hidden = !L.length; $('chips').innerHTML = `<button aria-pressed="${!run}">全体</button>` + L.map(x => `<button data-t="${x.t0}" aria-pressed="${x === s}" aria-label="${x.no}本目"><b class="n">${x.no}</b></button>`).join('');
  $('charts').hidden = !n; $('secT').hidden = $('sec').hidden = !run; $('secN').textContent = !n ? '位置を受信できなかったため、グラフがありません。' : run ? '' : L.length ? '番号を選ぶと、1本ごとの詳しいグラフと区間記録が出ます。全体のグラフは、待ち時間を省いています。' : '滑走が見つからなかったため、移動全体のグラフを表示しています。';
  if (!n) return; const w = $('cS').clientWidth || 340, st = Math.max(1, n / w | 0), X = k => (U[k] * w).toFixed(1);
  if (run) secs = Engine.sections(r, s, R.courses);
  const bands = h => { let o = ''; if (run) { for (const q of secs.slice(1)) { const x = X(q.a - s.a); o += `<path d="M${x} 0V${h}" stroke="#6b625c" stroke-dasharray="3 4"/>`; } } else { let k = 0; while (k < n) { const g = seq[k][1]; let e = k; while (e < n - 1 && seq[e + 1][1] === g) e++; if (g.k !== 'run' && g.k !== 'move') o += `<rect x="${X(k)}" width="${(X(e) - X(k)).toFixed(1)}" height="${h}" fill="#a897cf" opacity=".2"/>`; k = e + 1; } } return o; };
  const curve = (f, h) => { let d = `M${X(0)} ${f(0)}`; for (let k = st; k < n; k += st) d += `L${X(k)} ${f(k)}`; return [d + `L${X(n - 1)} ${f(n - 1)}`, h]; };
  const grid = (vs, y, u = '') => vs.map(v => `<path d="M0 ${y(v)}H${w}" stroke="#3b342f"/><text x="0" y="${y(v) - 4}" font-size="13" fill="#cfc8c4" stroke="#14110f" stroke-width="3" paint-order="stroke">${v}${u}</text>`).join('');
  const tk = run ? (() => { const o = [], q = D1 > 6000 ? 2000 : D1 > 1800 ? 1000 : D1 > 700 ? 500 : 200; for (let d = 0; d < D1 * .93; d += q) o.push([d / D1, d ? q % 1000 ? int(d) + 'm' : d / 1000 + 'km' : '0']); return o; })() : [0, .33, .66].map(u => [u, hm(r.T[seq[toK(u)][0]])]);
  let vm = 20; for (const v of V3) vm = Math.max(vm, v * 3.6); if (run) vm = Math.max(vm, s.max * 3.6); const H = 124, B = 122, ys = v => (B - v / (vm * 1.1) * (B - 14)).toFixed(1), g = vm > 90 ? 40 : vm > 45 ? 20 : 10, gs = []; for (let v = g; v < vm * 1.02; v += g) gs.push(v);
  const [c1] = curve(k => ys(V3[k] * 3.6)), S = $('cS'); S.setAttribute('viewBox', `0 0 ${w} ${H}`);
  let peak = ''; if (run) { const k = Math.max(0, Math.min(n - 1, s.at - s.a)), x = +X(k), y = +ys(V3[k] * 3.6), l = x > w - 60 ? 'end' : x < 60 ? 'start' : 'middle'; peak = `<circle cx="${x}" cy="${y}" r="5" fill="#fff"/><text x="${x}" y="${Math.max(12, y - 10)}" text-anchor="${l}" font-size="14" font-weight="700" fill="#fff" stroke="#14110f" stroke-width="4" paint-order="stroke">最高 ${kmh(s.max)}</text>`; }
  S.innerHTML = `<defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#ff4b2b" stop-opacity=".55"/><stop offset="1" stop-color="#ff4b2b" stop-opacity=".04"/></linearGradient></defs>${bands(H)}<path d="${c1}L${w} ${B}L0 ${B}Z" fill="url(#sg)"/>${grid(gs, ys)}<path d="${c1}" fill="none" stroke="#ff5a3c" stroke-width="2.5" stroke-linejoin="round"/>${peak}<line class="cl" y2="${H}" stroke="#fff" stroke-width="2"/>`;
  const Zs = $('cZ'), h2 = 104, b2 = 82; Zs.setAttribute('viewBox', `0 0 ${w} ${h2}`); let ax = tk.map(([u, t]) => `<text x="${(u * w).toFixed(1)}" y="${h2 - 4}" font-size="13" fill="#cfc8c4" text-anchor="${u ? 'middle' : 'start'}">${t}</text>`).join('');
  if (r.has) {
    let lo = 1e9, hi = -1e9; for (const [i] of seq) { lo = Math.min(lo, r.Z[i]); hi = Math.max(hi, r.Z[i]); } if (hi - lo < 40) hi = lo + 40; const yz = z => (10 + (hi - z) / (hi - lo) * (b2 - 14)).toFixed(1), q = [20, 50, 100, 200, 300, 500].find(v => v >= (hi - lo) / 3.6) || 1000, zs = []; for (let z = Math.ceil((lo + 5) / q) * q; z < hi - (hi - lo) * .12; z += q) zs.push(z);
    const [c2] = curve(k => yz(r.Z[seq[k][0]])); ax = `${bands(b2)}${grid(zs, yz)}<path d="${c2}L${w} ${b2}L0 ${b2}Z" fill="#fff" opacity=".1"/><path d="${c2}" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>` + ax;
  } else ax += '<text x="0" y="46" font-size="14" fill="#b8aca5">標高データがありません</text>';
  Zs.innerHTML = ax + `<line class="cl" y2="${b2}" stroke="#fff" stroke-width="2"/>`;
  if (run) { const mx = Math.max(...secs.map(q => q.max)); $('sec').innerHTML = `<thead><tr><th>区間</th><th>距離</th><th>時間</th><th>平均</th><th>最高</th></tr></thead><tbody>${secs.map((q, i) => `<tr><th><button data-k="${i}">${esc(q.n || 'コース外')}</button></th><td>${q.dist < 995 ? int(q.dist / 10) * 10 + 'm' : (q.dist / 1000).toFixed(2) + 'km'}</td><td>${clock(q.mov)}</td><td>${(q.avg * 3.6).toFixed(0)}</td><td${q.max === mx ? ' class="mx"' : ''}>${kmh(q.max)}</td></tr>`).join('')}</tbody>`; $('secN').textContent = '区間名を押すと、その始まりへ移動します。平均と最高は km/h。止まっていた時間は含みません。'; }
}
$('sec').onclick = e => { const b = e.target.closest('[data-k]'); if (b && seq.length > 1) { pause(); seek((secs[b.dataset.k].a - seq[0][0]) / (seq.length - 1)); } };
function seek(p) {
  if (!seq.length) { $('read').textContent = ''; mark.remove(); return; }
  pos = Math.max(0, Math.min(1, p)); const k = Math.round(pos * (seq.length - 1)), [i, g] = seq[k], r = A.r, ana = tab === 'ana', v = V3[k];
  mark.setLatLng([r.LA[i], r.LO[i]]).addTo(mapDay); if (v3 && v3.ready) v3.marker(r.LA[i], r.LO[i]); $('seek').value = U[k] * 1000;
  for (const el of ana ? [$('cS'), $('cZ')] : [$('prof')]) { const c = el.querySelector('.cl'); if (c) { const x = U[k] * el.viewBox.baseVal.width; c.setAttribute('x1', x); c.setAttribute('x2', x); } }
  let q = null; if (ana) { $('charts').setAttribute('aria-valuenow', Math.round(U[k] * 100)); $('charts').setAttribute('aria-valuetext', `時速${kmh(v)}キロ、標高${Math.round(r.Z[i])}メートル`); q = secs.findIndex(x => i >= x.a && i <= x.b); $('vS').textContent = kmh(v); $('vZ').textContent = r.has ? int(r.Z[i]) : '–'; [...$('sec').querySelectorAll('tbody tr')].forEach((e, j) => e.classList.toggle('on', j === q)); q = secs[q]; }
  $('read').innerHTML = `${esc(NAME(g))}${q && q.n ? ' ・ ' + esc(q.n) : ''}<br>${D1 > 0 ? `<b class="n">${(U[k] * D1 / 1000).toFixed(2)}</b> km地点 ・ ` : ''}<b class="n">${hm(r.T[i])}</b>${ana ? '' : ` ・ <b class="n">${kmh(v)}</b> km/h${r.has ? ` ・ <b class="n">${int(r.Z[i])}</b> m` : ''}`}`;
}
const PLAY = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l14 8-14 8z"/></svg>', PAUSE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';
function pause() { cancelAnimationFrame(playing); playing = 0; if (v3) v3.follow(false); $('play').innerHTML = PLAY; $('play').setAttribute('aria-label', 'リプレイを再生'); }
$('play').onclick = () => {
  if (playing) return pause();
  if (seq.length < 2) return toast('位置データがほとんどないため、この記録は再生できません');
  { const r = A.r, X = seq.map(q => r.X[q[0]]), Y = seq.map(q => r.Y[q[0]]), rg = v => v.reduce((a, b) => Math.max(a, b), -1e9) - v.reduce((a, b) => Math.min(a, b), 1e9); if (Math.max(rg(X), rg(Y)) < 5) toast('ほとんど動いていない記録です。再生しても地図の印は動きません'); }
  if (pos >= 1) seek(0); if (v3 && v3.ready) v3.follow(true); $('play').innerHTML = PAUSE; $('play').setAttribute('aria-label', '一時停止');
  const mv = seq[0][1].k === 'move', total = sel || mv ? Math.max(6, Math.min(mv ? 60 : 20, seq.length / 8)) : Math.max(20, Math.min(90, A.segs.length * 3)); let last = performance.now();
  const f = t => { seek(pos + (t - last) / 1000 / total); last = t; if (!mapDay.getBounds().pad(-.1).contains(mark.getLatLng())) mapDay.panTo(mark.getLatLng(), { animate: false }); if (pos >= 1) { pause(); if (v3) v3.home(); } else playing = requestAnimationFrame(f); };
  playing = requestAnimationFrame(f);
};
$('seek').oninput = e => { pause(); seekU(e.target.value / 1000); };
for (const id of ['prof', 'charts']) { // グラフを指でなぞる
  const el = $(id), m = e => { const b = (id === 'prof' ? el : $('cS')).getBoundingClientRect(); pause(); seekU((e.clientX - b.left) / b.width); };
  el.onpointerdown = e => { el.setPointerCapture(e.pointerId); m(e); }; el.onpointermove = e => { if (e.buttons) m(e); };
}
$('charts').onkeydown = e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d || seq.length < 2) return; e.preventDefault(); pause(); seek(pos + d * Math.max(1, seq.length / 100 | 0) / (seq.length - 1)); };
addEventListener('resize', () => { if (!$('day').hidden && cur && A) { const p = pos, s = A.segs.find(x => x.t0 === sel); drawProfile(); if (tab === 'ana') drawAna(s); seek(p); } });
$('back').onclick = () => location.hash = 'log';
$('memo').onchange = async e => { cur.memo = e.target.value; if (!samples.includes(cur)) await Store.put(cur).catch(() => toast('保存できませんでした')); };
$('del').onclick = async () => {
  const d = cur;
  if (!await ask('この日を削除しますか？', '滑走データとメモを端末から消します。', '削除する')) return;
  if (await removeDays([d])) location.hash = 'log';
};

// ---------------- GPX・バックアップ
$('gpx').onclick = () => {
  const d = cur, o = d.off || 0;
  save(`goryu-${ymd(d.t0)}.gpx`, `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Goryu Log" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>白馬五竜 ${ymd(d.t0)}</name><trkseg>\n` + d.pts.map(p => `<trkpt lat="${p[1]}" lon="${p[2]}">${p[3] == null ? '' : `<ele>${(p[3] + o).toFixed(1)}</ele>`}<time>${new Date(p[0]).toISOString()}</time></trkpt>`).join('\n') + '\n</trkseg></trk></gpx>', 'application/gpx+xml');
};
$('imp1').onclick = $('imp2').onclick = () => $('fGpx').click();
$('fGpx').onchange = async e => {
  let n = 0, last = null;
  for (const f of e.target.files) {
    const x = new DOMParser().parseFromString(await f.text(), 'application/xml'), by = {};
    for (const t of x.getElementsByTagNameNS('*', 'trkpt')) {
      const tm = Date.parse(t.getElementsByTagNameNS('*', 'time')[0]?.textContent), la = +t.getAttribute('lat'), lo = +t.getAttribute('lon'), el = parseFloat(t.getElementsByTagNameNS('*', 'ele')[0]?.textContent), sp = parseFloat(t.getElementsByTagNameNS('*', 'speed')[0]?.textContent);
      if (tm && la && lo) (by[ymd(tm)] ||= []).push([tm, la, lo, isNaN(el) ? null : el, null, isNaN(sp) ? null : sp]);
    }
    for (const p of Object.values(by)) { const d = await store(p.sort((a, b) => a[0] - b[0]), { memo: f.name }); if (d) { n++; last = d; } }
  }
  e.target.value = ''; if (last) { location.hash = 'day-' + last.id; toast(`${n}日分を読み込みました`); } else toast('時刻付きの軌跡が見つかりませんでした');
};
$('bak').onclick = () => days.length ? save(`goryu-backup-${ymd(Date.now())}.json`, JSON.stringify({ app: 'goryu-log', v: 1, days }), 'application/json') : toast('書き出す記録がまだありません');
$('res').onclick = () => $('fBak').click();
$('fBak').onchange = async e => {
  try {
    const j = JSON.parse(await e.target.files[0].text()); if (j.app !== 'goryu-log' || !Array.isArray(j.days)) throw 0;
    let n = 0; for (const d of j.days) if (Array.isArray(d.pts) && !days.some(x => x.id === String(d.id))) { if (await store(d.pts, { memo: String(d.memo || ''), ex: Array.isArray(d.ex) ? d.ex : [], off: +d.off || 0, wm: cleanWm(d.wm), wx: cleanWx(d.wx), ...(d.demo ? { demo: 1 } : {}) }, true)) n++; }
    toast(n ? `${n}日分を戻しました` : '新しい記録はありませんでした');
  } catch { toast('このアプリのバックアップではないようです'); } e.target.value = '';
};

// ---------------- シーズン
const seasonOf = t => { const d = new Date(t), y = d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); return `${y}-${p2((y + 1) % 100)}`; };
let season = null;
function renderSeason() {
  const D = shown(), keys = [...new Set(D.map(d => seasonOf(d.t0)))]; if (!keys.length) keys.push(seasonOf(Date.now())); if (!keys.includes(season)) season = keys[0];
  $('selSeason').innerHTML = keys.map(k => `<option${k === season ? ' selected' : ''}>${k}</option>`).join('');
  const S = D.filter(d => seasonOf(d.t0) === season && d.sum.runs && (set.away || !d.sum.out)), byDay = new Map(S.map(d => [ymd(d.t0), []])), sum = k => S.reduce((a, d) => a + d.sum[k], 0), max = k => S.reduce((a, d) => Math.max(a, d.sum[k]), 0), vert = sum('vert'), nd = new Set(S.map(d => ymd(d.t0))).size;
  S.forEach(d => byDay.get(ymd(d.t0)).push(d));
  $('seaVert').innerHTML = `${int(vert)}<small> m</small>`; $('seaCap').textContent = S.length ? `滑った標高差の合計${vert >= 378 ? `。富士山 約${(vert / 3776).toFixed(1)}個分` : ''}` : '記録すると、滑った標高差がここに積み上がります';
  $('seaBig').innerHTML = big([[nd, '日', '滑走日数'], [sum('runs'), '本', '滑走本数'], [km(sum('dist')), 'km', '滑走距離'], [kmh(max('max')), 'km/h', '最高速度'], [km(max('best')), 'km', '最長の1本'], [(sum('tRun') / 3600).toFixed(1), '時間', '滑走時間'], [nd ? int(vert / nd) : 0, 'm', '1日平均の標高差'], [S.length ? Math.max(...[...byDay.values()].map(l => l.reduce((a, d) => a + d.sum.runs, 0))) : 0, '本', '1日の最多本数']]);
  const L2 = [...byDay.values()].map(l => ({ t: l[0].t0, v: l.reduce((a, d) => a + d.sum.vert, 0) })).reverse(), m = Math.max(1, ...L2.map(x => x.v)); $('seaDays').innerHTML = L2.map(x => { const t = new Date(x.t); return `<div><span>${t.getMonth() + 1}月${t.getDate()}日(${WD[t.getDay()]})</span><i style="width:${x.v / m * 100}%"></i><span class="n">${int(x.v)}m</span></div>`; }).join('') || '<p class="mute">まだ記録がありません</p>';
  const pl = {}; S.forEach(d => { const k = resortOf(d).name; (pl[k] ||= { v: 0, n: new Set() }).v += d.sum.vert; pl[k].n.add(ymd(d.t0)); }); const pe = Object.entries(pl).sort((a, b) => b[1].n.size - a[1].n.size || b[1].v - a[1].v); $('seaPlace').hidden = pe.length < 2;
  $('seaPl').innerHTML = pe.map(([k, x]) => `<div><span>${esc(k)}</span><i style="width:${x.n.size / pe[0][1].n.size * 100}%"></i><span class="n">${x.n.size}日</span></div>`).join('');
  const lf = {}; S.forEach(d => Object.entries(d.sum.lifts).forEach(([k, v]) => lf[k] = (lf[k] || 0) + v)); const e = Object.entries(lf).sort((a, b) => b[1] - a[1]);
  $('seaLifts').innerHTML = e.map(([k, v]) => `<div><span>${esc(k)}</span><i style="width:${v / e[0][1] * 100}%"></i><span class="n">${v}回</span></div>`).join('') || '<p class="mute">まだ記録がありません</p>';
  $('seaNote').textContent = D === samples && D.length ? 'サンプル(架空の滑走)の集計です。' : '';
}
$('selSeason').onchange = e => { season = e.target.value; renderSeason(); };

// ---------------- いまここを知らせる。位置はリンクの # 以降に入れる(サーバーには送られない)
const MSG = ['ここにいるよ', 'ここで待ってる', '先に行くね', 'いまからリフトに乗るよ', '休憩中', 'もう帰るよ', 'ここに来て'];
function placeName(la, lo) {
  const p = [0, la, lo]; let b = null, bd = 120;
  for (const l of R.lifts) for (const [q, n] of [[l.b, '乗り場'], [l.t, '降り場']]) { const d = Engine.dist(p, [0, ...q]); if (d < bd) { bd = d; b = `${l.n} ${n}付近`; } }
  if (b) return b;
  bd = 70; for (const c of R.courses) { const d = Engine.lineDist(c.g, la, lo); if (d < bd) { bd = d; b = `${c.n} コース付近`; } }
  if (b) return b;
  const o = R.other.find(x => la > x[1] && lo > x[2] && la < x[3] && lo < x[4]); if (o) return `${o[0]} エリア`;
  let a = null, ad = 1200; for (const x of R.areas) { const d = Engine.dist(p, [0, x[1], x[2]]); if (d < ad) { ad = d; a = `${x[0]} エリア`; } }
  return a || 'スキー場の外';
}
let hp = null, hSeq = 0; // hp: {la, lo, al, ac, t}
function hereText() {
  if (!hp) return ''; const R0 = R; R = resortAt([0, hp.la, hp.lo]); try { return hereText0(); } finally { R = R0; }
}
function hereText0() {
  const n = $('hName').value.trim().slice(0, 12), i = $('hMsg').selectedIndex;
  const u = `${location.origin}${location.pathname}#at-${hp.la.toFixed(5)}_${hp.lo.toFixed(5)}_${Math.round(hp.t / 1000).toString(36)}_${i}_${Math.round(hp.ac)}${n ? '_' + encodeURIComponent(n).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16)) : ''}`;
  return `【${R.short === '登録外' ? 'いまここ' : R.short}】${n ? n + ': ' : ''}${MSG[i]}(${hm(hp.t)})\n${placeName(hp.la, hp.lo)}${hp.al == null ? '' : `・標高約${int(Math.round(hp.al / 10) * 10)}m`}${hp.ac > 100 ? `\n※位置はおおまかです(誤差 約${int(hp.ac)}m)` : ''}\n地図で見る\n${u}`;
}
let names = LS.get('names', LS.get('name', '') ? [LS.get('name', '')] : []); if (!Array.isArray(names)) names = []; // 使った名前(新しい順、最大6つ)
function hereShow(m) {
  const n = $('hName').value.trim(), t = hereText(); $('hName').classList.toggle('need', !n);
  $('hereTxt').textContent = m || (n ? t : '名前を入れると送れます。だれの位置か、相手に伝わります。'); $('hSend').disabled = $('hCopy').disabled = !t || !n;
  $('hNames').innerHTML = names.map(x => `<button type="button" class="btn" aria-pressed="${x === n}">${esc(x)}</button>`).join('');
}
$('hNames').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('hName').value = b.textContent; LS.set('name', b.textContent); hereShow(hp ? '' : '現在地を調べています…'); };
function keepName() { const n = $('hName').value.trim(); if (!n) return; names = [n, ...names.filter(x => x !== n)].slice(0, 6); LS.set('names', names); LS.set('name', n); }
$('hMsg').innerHTML = MSG.map(m => `<option>${m}</option>`).join(''); $('hName').value = LS.get('name', '');
$('hMsg').onchange = () => hp && hereShow(); $('hName').oninput = () => { LS.set('name', $('hName').value.trim()); if (hp) hereShow(); };
$('here').onclick = () => {
  if (TRIAL) return toast('お試し版では使えません'); hp = null; const k = ++hSeq; hereShow('現在地を調べています…'); $('hereDlg').showModal();
  const l = rec && rec.pts[rec.pts.length - 1];
  if (l && Date.now() - rec.last < 10000 && l[4] <= 50) { hp = { la: l[1], lo: l[2], al: l[3] == null ? null : l[3] + set.off, ac: l[4], t: Date.now() }; return hereShow(); }
  navigator.geolocation.getCurrentPosition(p => { if (k !== hSeq) return; const c = p.coords; hp = { la: c.latitude, lo: c.longitude, al: c.altitude == null ? null : c.altitude + set.off, ac: c.accuracy, t: p.timestamp > 1e12 ? p.timestamp : Date.now() }; hereShow(); },
    e => { if (k === hSeq) hereShow(e.code === 1 ? '位置情報が許可されていません。ブラウザの設定で許可してから、もう一度押してください。' : '現在地が分かりませんでした。空の見える場所で、もう一度押してください。'); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
};
$('hNo').onclick = () => $('hereDlg').close(); $('hereDlg').onclose = () => { hSeq++; };
$('hSend').onclick = async () => {
  const text = hereText(); if (!text || !$('hName').value.trim()) return; keepName();
  if (!navigator.share) { window.open('https://line.me/R/share?text=' + encodeURIComponent(text), '_blank', 'noopener'); return; }
  try { await navigator.share({ text }); $('hereDlg').close(); } catch (e) { if (e.name !== 'AbortError') hereShow('共有画面を開けませんでした。「文をコピー」でLINEに貼り付けてください。\n\n' + text); }
};
$('hCopy').onclick = async () => { keepName(); try { await navigator.clipboard.writeText(hereText()); $('hCopy').textContent = 'コピーしました'; setTimeout(() => $('hCopy').textContent = '文をコピー', 2000); } catch { $('hCopy').textContent = 'コピーできませんでした。文を長押ししてください'; } };

// 届いたリンクを開いたときの画面
let mapAt, at = null, atIv;
function openAt(h) {
  const m = /^at-(-?\d+\.\d+)_(-?\d+\.\d+)_([0-9a-z]+)_(\d+)_(\d+)(?:_(.*))?$/.exec(h), t = m ? parseInt(m[3], 36) * 1000 : 0; let n = '';
  if (!m || Math.abs(+m[1]) > 85 || Math.abs(+m[2]) > 180 || !(t > 1.6e12 && t < 1e13)) { toast('リンクが正しくありません'); location.hash = 'rec'; return; }
  try { n = decodeURIComponent(m[6] || '').slice(0, 12); } catch { }
  at = { la: +m[1], lo: +m[2], t, msg: MSG[+m[4]] || MSG[0], ac: +m[5], n };
  use(resortAt([0, at.la, at.lo]));
  $('atMsg').textContent = (n || '名前なし') + ': ' + at.msg; $('atG').href = `https://www.google.com/maps?q=${at.la},${at.lo}`; $('atMe').hidden = TRIAL;
  $('atInfo').textContent = `${placeName(at.la, at.lo)}${at.ac > 30 ? `(誤差 約${int(at.ac)}m)` : ''}`;
  if (!mapAt) mapAt = makeMap('mapAt'); mapAt.invalidateSize(); mapAt.track.clearLayers();
  const g = [at.la, at.lo]; if (at.ac > 30) L.circle(g, { radius: at.ac, color: '#c4301c', weight: 1.5, fillOpacity: .1, interactive: false }).addTo(mapAt.track);
  L.marker(g, { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: `<div class="pin" style="transform:translate(-50%,-100%) translateY(8px);width:max-content"><b>${esc(n || '名前なし')}</b><i></i></div>`, iconSize: [0, 0] }) }).addTo(mapAt.track);
  mapAt.setView(g, 16, { animate: false }); atWhen(); clearInterval(atIv); atIv = setInterval(atWhen, 20000);
}
function atWhen() {
  const s = Math.max(0, (Date.now() - at.t) / 1000), d = new Date(at.t), same = ymd(at.t) === ymd(Date.now());
  $('atWhen').textContent = `${s < 90 ? 'たった今' : s < 3600 ? Math.round(s / 60) + '分前' : s < 86400 ? Math.floor(s / 3600) + '時間前' : Math.floor(s / 86400) + '日前'}の位置(${same ? '' : `${d.getMonth() + 1}/${d.getDate()} `}${hm(at.t)})`; $('atOld').hidden = s < 1800;
}
$('atMe').onclick = () => {
  $('atMe').disabled = true; $('atMe').textContent = '調べています…'; const a = at, done = () => { $('atMe').disabled = false; $('atMe').textContent = '自分の位置も表示'; };
  navigator.geolocation.getCurrentPosition(p => {
    done(); if (a !== at || $('at').hidden) return; const c = p.coords, d = Engine.dist([0, c.latitude, c.longitude], [0, a.la, a.lo]);
    if (mapAt.mine) mapAt.mine.remove(); mapAt.mine = L.circleMarker([c.latitude, c.longitude], { radius: 9, color: '#fff', weight: 3, fillColor: '#6a5a8c', fillOpacity: 1 }).bindTooltip('自分', { permanent: true, direction: 'top', className: 'lt', offset: [0, -8] }).addTo(mapAt.track);
    $('atInfo').textContent = `${placeName(a.la, a.lo)}。ここから直線で約${d < 1000 ? int(Math.round(d / 10) * 10) + 'm' : km(d) + 'km'}`; mapAt.fitBounds([[a.la, a.lo], [c.latitude, c.longitude]], { padding: [60, 60], maxZoom: 17, animate: false });
  }, e => { done(); toast(e.code === 1 ? '位置情報が許可されていません' : '自分の位置が分かりませんでした'); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
};

// ---------------- 設定
$('layer').value = set.layer; $('off').value = set.off;
$('rs').innerHTML = Object.values(RESORTS).map(r => `<option value="${r.id}">${r.name}</option>`).join('');
$('rs').onchange = e => { set.rs = e.target.value; LS.set('set', set); use(home()); loadPistes(); $('offNote').textContent = ''; };
$('layer').onchange = e => { set.layer = e.target.value; LS.set('set', set); redraw(); };
$('away').checked = !!set.away;
$('away').onchange = e => { set.away = e.target.checked; LS.set('set', set); toast(set.away ? 'シーズンの集計に含めます' : 'シーズンの集計から外します'); };
$('off').onchange = e => { set.off = Math.max(-200, Math.min(200, +e.target.value || 0)); e.target.value = set.off; LS.set('set', set); };
$('prep').onclick = async () => {
  if (TRIAL) return toast('お試し版では地図を保存できません');
  const [[s, w], [n, e]] = R.bounds, tx = (o, z) => Math.floor((o + 180) / 360 * 2 ** z), ty = (a, z) => { const r = a * Math.PI / 180; return Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * 2 ** z); };
  const k = TILE[set.layer] ? set.layer : 'pale', u = []; for (const z of [14, 15, 16]) for (let x = tx(w, z); x <= tx(e, z); x++) for (let y = ty(n, z); y <= ty(s, z); y++) u.push(TILE[k][0].replace('{z}', z).replace('{x}', x).replace('{y}', y));
  for (const b of resortBoxes()) for (const x of Relief.urls(b)) if (!u.includes(x)) u.push(x); // 立体の地形
  $('prep').disabled = true; let ok = 0, i = 0;
  const work = async () => { while (i < u.length) { try { if ((await fetch(u[i++], { mode: 'cors' })).ok) ok++; } catch { } $('prep').textContent = `保存中 ${Math.min(i, u.length)}/${u.length}`; } };
  await Promise.all([work(), work(), work()]); const p = await loadPistes(true);
  $('prep').disabled = false; $('prep').textContent = 'ゲレンデの地図を保存';
  $('offNote').textContent = `地図 ${ok}/${u.length}枚${navigator.serviceWorker?.controller ? 'を保存しました。' : 'を取得しましたが、オフライン機能がまだ有効ではありません。ページを開き直してもう一度押してください。'}${p ? 'コース形状も保存済みです。' : 'コース形状は取得できませんでした。時間をおいて再度お試しください(記録には影響しません)。'}`;
};

$('ver').textContent = APP_VER;
$('upd').onclick = async () => {
  if (TRIAL) return toast('お試し版では使えません'); if (rec) return toast('記録中は更新できません。終了してから押してください'); if (!navigator.onLine) return toast('電波のある場所で押してください');
  $('upd').disabled = true; $('upd').textContent = '更新しています…';
  try { const g = await navigator.serviceWorker.getRegistration(); if (g) await g.unregister(); for (const k of await caches.keys()) if (k.startsWith('app-')) await caches.delete(k); await Promise.all(['./', 'index.html', 'app.js', 'engine.js', 'data.js', 'relief.js', 'leaflet.js', 'leaflet.css'].map(u => fetch(u, { cache: 'reload' }))); } catch { }
  fresh();
};

// ---------------- 画面の切り替え
function route() {
  const h = location.hash.slice(1), v = h.startsWith('day-') ? 'day' : h.startsWith('at-') ? 'at' : ['rec', 'log', 'season', 'data'].includes(h) ? h : TRIAL ? 'day' : 'rec';
  for (const s of ['rec', 'log', 'day', 'season', 'data', 'at']) $(s).hidden = s !== v;
  document.querySelectorAll('nav a').forEach(a => a.toggleAttribute('aria-current', a.hash === '#' + (v === 'day' ? 'log' : v)));
  pause(); scrollTo(0, 0); if (v === 'rec' || v === 'data') { use(rec && v === 'rec' ? rec.rs : home()); if (!rec) { $('recTitle').textContent = R.name; $('recTitle').classList.toggle('lg', R.name.length > 8); } $('rs').value = home().id; if (!TRIAL) loadPistes(); }
  if (v === 'rec') { if (!mapRec) { mapRec = makeMap('mapRec'); dot = me(); mapRec.on('dragstart', () => { follow = false; clearTimeout(mapRec.ft); mapRec.ft = setTimeout(() => follow = true, 15000); }); } mapRec.invalidateSize(); if (!rec) mapRec.fitBounds(R.bounds, { animate: false }); else { tick(); fitLive(); } }
  if (v !== 'log') picking = false; if (v === 'log') renderLog(); if (v === 'season') renderSeason();
  clearInterval(atIv); if (v === 'at') openAt(h);
  if (v === 'day') openDay(h.startsWith('day-') ? h.slice(4) : shown()[0]?.id);
}
(async () => {
  if (TRIAL) { $('trialBox').hidden = false; $('recNote').hidden = true; $('start').textContent = '模擬の滑走で試す'; $('layerNote').textContent = 'お試し版では背景地図を表示できません。リフトの位置だけを表示します。'; }
  try { days = (await Store.all()).sort((a, b) => b.t0 - a.t0); } catch { }
  for (const d of days) if (!d.sum || d.sum.ver !== Engine.VER || d.sum.out == null) { d.sum = calc(d); Store.put(d).catch(() => { }); }
  if (TRIAL || /^#day-s\d/.test(location.hash)) makeSamples();
  { const c = LS.get('pistes', null); if (c) { if (!LS.get('pistes:goryu', null) && Array.isArray(c.p)) LS.set('pistes:goryu', { t: 0, p: c.p }); /* 範囲が広がったので取り直す */ try { localStorage.removeItem('goryu.pistes'); } catch { } } } // 以前の保存名から引き継ぐ
  R = home(); loadLocal();
  addEventListener('hashchange', route); route();
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); matchMedia('(prefers-color-scheme:dark)').addEventListener('change', redraw);
  if (!TRIAL) {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
    const l = await Store.live().catch(() => []);
    if (l.length > 4) {
      const go = await ask('途中の記録が残っています', `${hm(l[0][0])}から${hm(l[l.length - 1][0])}までの記録です。続きから再開できます。`, '再開する', '保存して終える');
      if (go) { location.hash = 'rec'; route(); start(l); } else { const d = await store(l, { off: set.off }); if (d) { await Store.liveClear(); location.hash = 'day-' + d.id; } }
    }
    loadPistes();
  }
})();
}
