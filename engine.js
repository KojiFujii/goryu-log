// 滑走判定エンジン(画面に依存しない純粋関数だけ)
// 点の形式: [時刻ms, 緯度, 経度, 標高m|null, 水平誤差m|null, 速度m/s|null]
const Engine = (() => {
  const VER = 6, STEP = 2000, D2R = Math.PI / 180, RE = 6371000;
  const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

  function projector(lat0, lon0) {
    const k = Math.cos(lat0 * D2R);
    return (lat, lon) => [(lon - lon0) * D2R * RE * k, (lat - lat0) * D2R * RE];
  }
  function dist(a, b) {
    const k = Math.cos((a[1] + b[1]) / 2 * D2R);
    return Math.hypot((b[2] - a[2]) * D2R * RE * k, (b[1] - a[1]) * D2R * RE);
  }

  // 誤差の大きい点と、ありえない飛びを捨てる
  function clean(pts, lim = 50) {
    const out = []; let rej = 0;
    for (const p of pts) {
      const q = out[out.length - 1];
      if (p[4] != null && p[4] > lim) {
        // 精度が悪い間も記録を止めない。15秒以上あき、誤差より大きく動いたときだけ使う
        if (p[4] > 250 || !q || p[0] - q[0] < 15000 || dist(q, p) < Math.max(60, p[4] * .8) || dist(q, p) / ((p[0] - q[0]) / 1000) > 40) continue;
        out.push([p[0], p[1], p[2], null, p[4], null]); rej = 0; continue;
      }
      if (q) {
        const dt = (p[0] - q[0]) / 1000;
        if (dt <= 0) continue;
        const d = dist(q, p);
        if (d > 60 && d / dt > 45 && rej < 5) { rej++; continue; }
      }
      rej = 0; out.push(p);
    }
    return out;
  }

  // 2秒間隔にそろえ、位置と標高をならす
  function resample(pts, off) {
    const n = Math.floor((pts[pts.length - 1][0] - pts[0][0]) / STEP) + 1;
    const pr = projector(pts[0][1], pts[0][2]);
    const T = new Array(n), X = new Array(n), Y = new Array(n), LA = new Array(n), LO = new Array(n), Z = new Array(n), V = new Array(n), G = new Array(n), N = new Array(n);
    // 標高なしの点は前後から補う
    const alt = pts.map(p => p[3]), nul = alt.map(a => a == null); let has = alt.some(a => a != null);
    if (has) {
      let last = null;
      for (let i = 0; i < alt.length; i++) {
        if (alt[i] != null) { last = i; continue; }
        let j = i; while (j < alt.length && alt[j] == null) j++;
        const a = last != null ? alt[last] : alt[j], b = j < alt.length ? alt[j] : a;
        const t0 = last != null ? pts[last][0] : pts[i][0], t1 = j < alt.length ? pts[j][0] : t0 + 1;
        for (let k = i; k < j; k++) alt[k] = a + (b - a) * Math.min(1, (pts[k][0] - t0) / Math.max(1, t1 - t0));
        last = j - 1; i = j - 1;
      }
    }
    let j = 0;
    for (let i = 0; i < n; i++) {
      const t = pts[0][0] + i * STEP;
      while (j < pts.length - 2 && pts[j + 1][0] <= t) j++;
      const a = pts[j], b = pts[Math.min(j + 1, pts.length - 1)], w = b[0] > a[0] ? Math.min(1, (t - a[0]) / (b[0] - a[0])) : 0;
      T[i] = t; LA[i] = a[1] + (b[1] - a[1]) * w; LO[i] = a[2] + (b[2] - a[2]) * w;
      Z[i] = has ? alt[j] + (alt[Math.min(j + 1, pts.length - 1)] - alt[j]) * w + off : 0;
      G[i] = b[0] - a[0] > 15000; N[i] = nul[j] || nul[Math.min(j + 1, pts.length - 1)]; // N: 標高が不明で補った点
      V[i] = G[i] ? null : (w < .5 ? a[5] : b[5]);
    }
    const sm = (A, r) => { // 移動平均
      const P = [0]; for (let i = 0; i < n; i++) P.push(P[i] + A[i]);
      return A.map((_, i) => { const l = Math.max(0, i - r), h = Math.min(n - 1, i + r), q = Math.min(i - l, h - i); return (P[i + q + 1] - P[i - q]) / (2 * q + 1); });
    };
    const la = sm(LA, 1), lo = sm(LO, 1);
    const z0 = Z.map((_, i) => median(Z.slice(Math.max(0, i - 2), i + 3)));
    const z = sm(z0, 5);
    for (let i = 0; i < n; i++) [X[i], Y[i]] = pr(la[i], lo[i]);
    const S = new Array(n).fill(0); // 前の点からの距離
    for (let i = 1; i < n; i++) S[i] = Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
    const H = new Array(n); // 位置から求めた速度
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2); H[i] = b > a ? Math.hypot(X[b] - X[a], Y[b] - Y[a]) / ((b - a) * STEP / 1000) : 0; }
    for (let i = 0; i < n; i++) if (V[i] == null || !(V[i] >= 0)) V[i] = H[i];
    return { n, T, X, Y, LA: la, LO: lo, Z: z, V, H, S, G, N, has, pr };
  }

  // リフト線上の位置: along=下駅からの距離, off=線からの距離
  function onLift(L, x, y) {
    const a = (x - L.x) * L.ux + (y - L.y) * L.uy, o = Math.abs((x - L.x) * L.uy - (y - L.y) * L.ux);
    return [a, o + Math.max(0, -a, a - L.len)];
  }

  function analyze(raw, lifts = [], opt = {}) {
    let pts = clean(raw), rough = false;
    if (pts.length < 5) { const q = clean(raw, 1000); if (q.length > pts.length) { pts = q; rough = true; } } // 屋内など。軌跡だけ出す
    if (pts.length < 2) return { ver: VER, segs: [], r: null, sum: summary([], null) };
    const r = resample(pts, opt.off || 0), { n, T, X, Y, Z, H, V, S } = r; r.rough = rough;
    if (rough || pts.length < 5 || n < 6) return { ver: VER, segs: [], r, sum: summary([], r) };
    const LL = lifts.map(l => {
      const [x, y] = r.pr(...l.b), [x2, y2] = r.pr(...l.t), len = Math.hypot(x2 - x, y2 - y);
      return { n: l.n, d: l.d || l.g, g: l.g, x, y, len, ux: (x2 - x) / len, uy: (y2 - y) / len };
    });
    // --- 0) 下りのリフト: 下り乗車できるリフトの真下を、一定の速さで真っすぐ下っている所。滑走に数えない
    const dn = new Uint8Array(n);
    LL.forEach((L, li) => {
      if (!L.d) return; const cap = L.g ? 7.5 : L.d * 1.3 + .1;
      for (let i = 0; i < n; i++) {
        let p = onLift(L, X[i], Y[i]); if (p[1] > 22) continue;
        let j = i, lost = 0, last = i, stop = 0; const q0 = p[0]; let q = p[0];
        while (j + 1 < n) { const m = onLift(L, X[j + 1], Y[j + 1]); if (m[1] > 26 || m[0] > q + 4) break; stop = H[j + 1] < .5 ? stop + 1 : 0; if (stop * STEP > 6e5) break; j++; q = Math.min(q, m[0]); }
        const go = q0 - q; if (go > Math.max(100, L.len * .55)) {
          let a = i, b = j; while (a < b && H[a] < .8) a++; while (b > a && H[b] < .8) b--;
          let pa = 0, v = [], off = 0, sw = 0; const sg = k => (X[k] - L.x) * L.uy - (Y[k] - L.y) * L.ux; for (let k = a + 4; k <= b - 4; k++) sw += (sg(k) - (sg(k - 2) + sg(k + 2) + sg(k - 4) + sg(k + 4)) / 4) ** 2;
          const wob = Math.sqrt(sw / Math.max(1, b - a - 8)); // 横ブレ: ターンしていれば大きい
          for (let k = a + 1; k <= b; k++) { pa += Math.hypot(X[k] - X[k - 1], Y[k] - Y[k - 1]); if (H[k] > .8) v.push(H[k]); off += onLift(L, X[k], Y[k])[1]; }
          v.sort((x, y) => x - y); const md = v[v.length >> 1], sp = v[Math.floor(v.length * .85)] - v[Math.floor(v.length * .15)];
          if (md < cap && md > 1.1 && v[Math.floor(v.length * .95)] < cap * 1.25 && sp < Math.max(.9, md * .3) && off / (b - a) < 13 && wob < 1.9 && pa < 1.12 * go + 25) for (let k = a; k <= b; k++) dn[k] = li + 1;
        }
        i = Math.max(i, j);
      }
    });
    // --- 1) 点ごとの分類: 1=上り 2=滑走 0=その他
    const W = 10, st = new Uint8Array(n), up = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - W), b = Math.min(n - 1, i + W), sec = (b - a) * STEP / 1000;
      const vr = (Z[b] - Z[a]) / sec, mv = Math.hypot(X[b] - X[a], Y[b] - Y[a]) / sec; // mv: 前後20秒で実際に進んだ速さ(停止中の標高のふらつきを除く)
      for (const L of LL) {
        const m = onLift(L, X[i], Y[i]); if (m[1] > 35) continue;
        const p = onLift(L, X[a], Y[a]), q = onLift(L, X[b], Y[b]);
        const go = q[0] - p[0];
        if (p[1] < 45 && q[1] < 45 && go > sec * .7 && go > .85 * Math.hypot(X[b] - X[a], Y[b] - Y[a])) { up[i] = 1; break; }
      }
      if (dn[i]) { st[i] = 1; continue; }
      if (r.has ? (vr > .3 && mv > .5) || (up[i] && vr > -.05) : up[i]) st[i] = 1;
      else if (mv > .4 && ((r.has && H[i] > .8 && vr < -.2) || H[i] > 2.5)) st[i] = 2; // 下っている、または歩きより速く進んでいる
    }
    // --- 2) 区間にまとめる
    const runs = () => { const o = []; for (let i = 0; i < n; i++) { const l = o[o.length - 1]; if (l && l.s === st[i] && dn[i] === l.d) l.b = i; else o.push({ s: st[i], d: dn[i], a: i, b: i }); } return o; };
    const set = (g, s) => { for (let i = g.a; i <= g.b; i++) st[i] = s; };
    const sec = g => (g.b - g.a + 1) * STEP / 1000;
    const moved = g => Math.hypot(X[g.b] - X[g.a], Y[g.b] - Y[g.a]);
    for (let k = 0; k < 6; k++) {
      let ch = false; const g = runs();
      for (let i = 0; i < g.length; i++) {
        const c = g[i], p = g[i - 1], q = g[i + 1];
        if (p && q && p.s === q.s && p.s && !p.d && !q.d && !c.d) {
          if (p.s === 2 && c.s === 0 && sec(c) < 900) { set(c, 2); ch = true; break; }                       // 途中で立ち止まった
          if (p.s === 2 && c.s === 1 && Z[c.b] - Z[c.a] < 15 && sec(c) < 60) { set(c, 2); ch = true; break; }  // 小さな登り返し
          if (p.s === 1 && c.s === 0 && sec(c) < 900 && moved(c) < 60) { set(c, 1); ch = true; break; }       // リフトの一時停止
          if (p.s === 1 && c.s === 2 && sec(c) < 40 && Z[c.a] - Z[c.b] < 12) { set(c, 1); ch = true; break; } // 標高のゆらぎ
        }
        if (c.s && sec(c) < 12) { set(c, 0); ch = true; break; }
      }
      if (ch) k = -1; else break;
    }
    // 滑走の前後で、まだ滑っている緩斜面を足す
    for (const g of runs()) if (g.s === 2) {
      for (let i = g.b + 1; i < n && i < g.b + 16 && !st[i] && H[i] > 1.2 && !up[i]; i++) st[i] = 2;
      for (let i = g.a - 1; i >= 0 && i > g.a - 16 && !st[i] && H[i] > 1.2 && !up[i]; i--) st[i] = 2;
    }
    // --- 3) 区間の確定
    const segs = [], todo = [];
    for (const g of runs()) { // 続けて乗った別のリフトが1つにまとまっていたら、乗り換えた所で分ける
      if (g.s === 1 && !g.d && !match(g.a, g.b)) {
        const hit = []; LL.forEach(L => { let f = -1, l = -1, lo = 1e9, hi = -1e9; for (let i = g.a; i <= g.b; i++) { const m = onLift(L, X[i], Y[i]); if (m[1] > 25 || H[i] < .6) continue; if (f < 0) f = i; l = i; lo = Math.min(lo, m[0]); hi = Math.max(hi, m[0]); } if (f >= 0 && hi - lo > L.len * .6 && match(f, l)) hit.push([f, l]); });
        hit.sort((x, y) => x[0] - y[0]); const cut = []; for (const h of hit) { const p = cut[cut.length - 1]; if (!p || h[0] > p[1] - 6) cut.push(h); else if (h[1] - h[0] > p[1] - p[0]) cut[cut.length - 1] = h; }
        if (cut.length > 1) { cut.forEach(([a, b]) => todo.push({ s: 1, d: 0, a, b })); continue; }
      }
      todo.push(g);
    }
    for (const g of todo) {
      if (!g.s) continue;
      let { a, b } = g; const th = g.s === 2 ? 1.6 : .7;
      while (a < b && H[a] < th) a++; while (b > a && H[b] < th) b--;
      if (b - a < 5) continue;
      const dz = Z[b] - Z[a], cand = seg(a, b);
      if (g.s === 2) { let u = 0; for (let i = a; i <= b; i++) if (r.N[i]) u++;
        const blind = !r.has || u > (b - a) * .3; // 標高が分からない区間は、距離と速さで判断する
        if (cand.dist < (blind ? 250 : 120) || (blind ? cand.dist / Math.max(1, cand.mov) < 2.5 : dz > -15)) continue; cand.k = 'run'; }
      else {
        const L = g.d ? LL[g.d - 1] : match(a, b);
        const fast = cand.dist / cand.dur > 1.3;
        if (!L && (dz < 20 || (fast && (dz < 40 || cand.dur < 90)))) continue; // 名称不明のリフトは控えめに判定
        cand.k = L || fast ? 'lift' : 'hike'; cand.n = L ? L.n + (g.d ? '(下り)' : '') : null; if (g.d) cand.dn = 1;
      }
      segs.push(cand);
    }
    function match(a, b) {
      let best = null, bs = 1e9;
      for (const L of LL) {
        let o = 0, c = 0; for (let i = a; i <= b; i += 3) { o += onLift(L, X[i], Y[i])[1]; c++; } o /= c;
        const s = onLift(L, X[a], Y[a])[0], e = onLift(L, X[b], Y[b])[0];
        if (o > 45 || e - s < L.len * .3) continue;
        const score = o + .25 * Math.abs(L.len - e) + .1 * Math.abs(s);
        if (score < bs) { bs = score; best = L; }
      }
      return best;
    }
    function seg(a, b) {
      let d = 0, mv = 0, gap = 0, hi = -1e9, lo = 1e9;
      for (let i = a + 1; i <= b; i++) { const dz = Z[i] - Z[i - 1]; if (H[i] > .6) { d += Math.hypot(S[i], dz); mv++; } if (r.G[i]) gap++; }
      for (let i = a; i <= b; i++) { hi = Math.max(hi, Z[i]); lo = Math.min(lo, Z[i]); }
      return { a, b, t0: T[a], t1: T[b], dur: (T[b] - T[a]) / 1000, mov: mv * STEP / 1000, dist: d, dz: Z[b] - Z[a], hi, lo, est: gap > (b - a) * .3 };
    }
    // --- 4) 最高速度: 3点の中央値を通した瞬間速度(1点だけの跳ねを除く)
    let pi = 0;
    for (const s of segs) {
      let mx = 0, at = s.a;
      while (pi < pts.length && pts[pi][0] < s.t0) pi++;
      let any = false;
      for (let i = pi; i < pts.length && pts[i][0] <= s.t1; i++) {
        if (i < 1 || i > pts.length - 2) continue;
        const w = [pts[i - 1], pts[i], pts[i + 1]];
        if (w.some(p => p[5] == null || p[5] < 0 || (p[4] != null && p[4] > 25)) || w[2][0] - w[0][0] > 12000) continue;
        any = true; const v = median(w.map(p => p[5])); if (v > mx) { mx = v; at = Math.round((pts[i][0] - T[0]) / STEP); }
      }
      if (!any) for (let i = s.a; i <= s.b; i++) if (!r.G[i] && H[i] > mx) { mx = H[i]; at = i; }
      s.max = mx; s.at = at; s.avg = s.mov ? s.dist / s.mov : 0;
      s.deg = s.dist > 0 ? Math.asin(Math.min(1, Math.abs(s.dz) / s.dist)) / D2R : 0;
    }
    let no = 0; for (const s of segs) { s.x = !!(opt.ex && opt.ex.some(t => Math.abs(t - s.t0) < 20000)); if (s.k === 'run' && !s.x) s.no = ++no; }
    return { ver: VER, segs, r, sum: summary(segs, r) };
  }

  function summary(segs, r) {
    const o = { ver: VER, runs: 0, dist: 0, vert: 0, max: 0, best: 0, move: 0, mmax: 0, hi: null, lo: null, tRun: 0, tLift: 0, tAll: 0, lifts: {} };
    if (r) { o.tAll = (r.T[r.n - 1] - r.T[0]) / 1000; for (let i = 1; i < r.n; i++) { if (r.H[i] > .5) o.move += r.S[i]; if (!r.G[i]) o.mmax = Math.max(o.mmax, r.H[i]); } }
    for (const s of segs) {
      if (s.x) continue;
      if (r && r.has) { o.hi = Math.max(o.hi ?? -1e9, s.hi); o.lo = Math.min(o.lo ?? 1e9, s.lo); }
      if (s.k === 'run') { o.runs++; o.dist += s.dist; o.vert += Math.max(0, -s.dz); o.max = Math.max(o.max, s.max); o.best = Math.max(o.best, s.dist); o.tRun += s.mov; }
      else if (s.k === 'lift') { o.tLift += s.dur; const k = s.n || 'リフト(名称不明)'; o.lifts[k] = (o.lifts[k] || 0) + 1; }
    }
    return o;
  }

  // 滑走区間がどのコースを通ったか(コース形状があるときだけ)
  function courses(r, s, pistes) {
    const seq = new Map();
    let tot = 0;
    for (let i = s.a; i <= s.b; i += 2) {
      if (r.H[i] < .8) continue; tot++; // 立ち止まっている間は数えない
      let bn = null, bd = 60;
      for (const p of pistes) {
        const la = r.LA[i], lo = r.LO[i];
        if (la < p.box[0] - .0005 || la > p.box[2] + .0005 || lo < p.box[1] - .0005 || lo > p.box[3] + .0005) continue;
        const d = p.area && inside(p.g, la, lo) ? 0 : lineDist(p.g, la, lo);
        if (d < bd) { bd = d; bn = p.n; }
      }
      if (bn) seq.set(bn, (seq.get(bn) || 0) + 1);
    }
    return [...seq].filter(e => e[1] >= Math.max(4, tot * .07)).map(e => e[0]).slice(0, 6);
  }
  // 1本をコースごとの区間に分ける。コースから外れた所は n=null
  function sections(r, s, list) {
    // 線からの離れの合計が一番小さくなる並びを選ぶ。乗り換えには重みを付け、平行するコースや合流で行き来しないようにする
    const nm = [null, ...new Set(list.map(p => p.n))], at = {}, K = nm.length, N = s.b - s.a + 1, SW = 150, bk = new Int16Array(N * K); nm.forEach((n, i) => at[n] = i);
    let C = new Float64Array(K);
    for (let q = 0; q < N; q++) {
      const la = r.LA[s.a + q], lo = r.LO[s.a + q], D = new Float64Array(K).fill(120); D[0] = 60;
      for (const p of list) if (!(la < p.box[0] - .0007 || la > p.box[2] + .0007 || lo < p.box[1] - .0007 || lo > p.box[3] + .0007)) { const d = lineDist(p.g, la, lo), k = at[p.n]; if (d < 60 && d < D[k]) D[k] = d; }
      let m = 0; for (let k = 1; k < K; k++) if (C[k] < C[m]) m = k;
      const X = new Float64Array(K); for (let k = 0; k < K; k++) { const sw = q && C[m] + SW < C[k]; X[k] = (sw ? C[m] + SW : C[k]) + D[k]; bk[q * K + k] = sw ? m : k; } C = X;
    }
    const id = new Array(N); let k0 = 0; for (let k = 1; k < K; k++) if (C[k] < C[k0]) k0 = k;
    for (let q = N - 1; q >= 0; q--) { id[q] = nm[k0]; k0 = bk[q * K + k0]; }
    let g = []; id.forEach((n, k) => { const l = g[g.length - 1]; if (l && l.n === n) l.b = s.a + k; else g.push({ n, a: s.a + k, b: s.a + k }); });
    const len = x => { let d = 0; for (let i = x.a + 1; i <= x.b; i++) if (r.H[i] > .6) d += r.S[i]; return d; };
    for (;;) { // 短い切れ端は隣の区間へ入れる
      let m = -1, ml = 80; g.forEach((x, i) => { const d = len(x); if (d < ml) { ml = d; m = i; } });
      if (m < 0 || g.length < 2) break;
      const x = g[m], p = g[m - 1], q = g[m + 1]; if (p && (!q || len(p) >= len(q))) p.b = x.b; else q.a = x.a;
      g.splice(m, 1); for (let i = g.length - 1; i; i--) if (g[i].n === g[i - 1].n) { g[i - 1].b = g[i].b; g.splice(i, 1); }
    }
    return g.map((x, j) => {
      let d = 0, mv = 0, mx = 0; // 境目の距離は後ろの区間に入れる
      for (let i = j ? x.a : x.a + 1; i <= x.b; i++) if (r.H[i] > .6) { d += Math.hypot(r.S[i], r.Z[i] - r.Z[i - 1]); mv++; }
      for (let i = x.a; i <= x.b; i++) { const a = Math.max(s.a, i - 1), b = Math.min(s.b, i + 1); let v = 0; for (let k = a; k <= b; k++) v += r.V[k]; mx = Math.max(mx, v / (b - a + 1)); } // 前後2秒でならした速度
      if (s.at >= x.a && s.at <= x.b) mx = s.max; else mx = Math.min(mx, s.max);
      const t = mv * STEP / 1000; return { ...x, dist: d, mov: t, max: mx, avg: t ? Math.min(mx, d / t) : 0, dz: r.Z[x.b] - r.Z[x.a] };
    });
  }
  function inside(g, la, lo) { let c = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][0] > la) !== (g[j][0] > la) && lo < (g[j][1] - g[i][1]) * (la - g[i][0]) / (g[j][0] - g[i][0]) + g[i][1]) c = !c; return c; }
  function lineDist(g, la, lo) {
    const pr = projector(la, lo); let m = 1e9;
    for (let i = 1; i < g.length; i++) {
      const [x1, y1] = pr(...g[i - 1]), [x2, y2] = pr(...g[i]), dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / l)) : 0; m = Math.min(m, Math.hypot(x1 + dx * t, y1 + dy * t));
    }
    return m;
  }

  // ---- サンプル(架空の1日)を作る。リフト座標は実物、滑走ラインと標高は概略
  const ALT = { '五竜テレキャビン': [816, 1515], 'とおみ第2ペア': [830, 1016], 'とおみスカイフォー': [770, 950], 'アルプス第1ペア': [1490, 1621], 'アルプス第3ペア': [1366, 1600], 'アルプス第4ペア': [1372, 1609] };
  // サンプルの滑走ライン。実際のコース形状をなぞり、標高は両端から距離で割り振る(概略)
  const P = t => t.split(' ').map(p => p.split(',')).map(([a, o]) => [36 + a / 1e5, 137 + o / 1e5]);
  const grade = (g, z0, z1) => {
    const d = [0]; for (let i = 1; i < g.length; i++) d.push(d[i - 1] + dist([0, ...g[i - 1]], [0, ...g[i]]));
    return g.map((p, i) => [...p, z0 + (z1 - z0) * d[i] / d[g.length - 1]]);
  };
  const T0 = P('66055,81133 66120,81132 66205,81308 66227,81330'), T1 = P('66227,81330 66178,81408 66124,81566 66086,81629 66118,81763');
  const DYN = P('66118,81763 66166,81967 66177,82114 66158,82282 66131,82336'), WOOD = P('66131,82336 66172,82325 66235,82294 66297,82245 66376,82208 66411,82177 66403,82247 66418,82302 66417,82371');
  const TOM = P('66417,82371 66392,82537 66344,82835 66321,83083 66299,83307 66260,83498 66248,83636 66204,83622');
  const LOW = [...grade(DYN, 1405, 1210), ...grade(WOOD, 1210, 1040).slice(1), ...grade(TOM, 1040, 770).slice(1)];
  const PATH = {
    pano: grade(P('66055,81133 66120,81132 66205,81308 66272,81357 66370,81363 66429,81446 66516,81467'), 1621, 1490),
    gp: grade(P('66077,81188 66057,81263 66067,81524 66086,81629 66118,81763 66160,81840 66198,81876'), 1600, 1366),
    al4: grade(P('65917,81107 65895,81170 65973,81285 66031,81403 66067,81524 66086,81629 66107,81865'), 1609, 1372),
    toGp: grade(P('66351,81452 66333,81400 66318,81464 66247,81538 66171,81649 66121,81731 66150,81830 66198,81876'), 1515, 1366),
    toA1: grade(P('66351,81452 66429,81446 66516,81467'), 1515, 1490),
    down: [...grade(T0, 1621, 1550), ...grade(T1, 1550, 1405).slice(1), ...LOW.slice(1)],
    low: [[36.66198, 137.81876, 1366], ...LOW.slice(2)],
    toomi: grade(P('66336,82637 66344,82835 66321,83083 66299,83307 66260,83498 66248,83636 66204,83622'), 950, 770),
    toGon: grade(P('66204,83622 66290,83560 66367,83498'), 770, 816),
  };
  function sample(t0, plan, seed, lifts) {
    let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, g = () => rnd() + rnd() + rnd() - 1.5;
    const out = []; let t = t0, cur = null, bias = 0, bx = 0, by = 0;
    const put = (la, lo, z, v) => { bias = bias * .98 + g() * .5; bx = bx * .9 + g() * .7; by = by * .9 + g() * .7; out.push([t, +(la + by / 111195).toFixed(6), +(lo + bx / 89200).toFixed(6), +(z + bias).toFixed(1), +(4 + rnd() * 5).toFixed(1), +Math.max(0, v + g() * .25).toFixed(2)]); t += 1000; cur = [la, lo, z]; };
    const wait = n => { for (let i = 0; i < n; i++) put(cur[0], cur[1], cur[2], 0); };
    const go = (line, vf, turn) => {
      const pr = projector(line[0][0], line[0][1]), q = line.map(p => [...pr(p[0], p[1]), p[2]]), L = [0];
      for (let i = 1; i < q.length; i++) L.push(L[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
      const tot = L[L.length - 1]; let d = 0, v = 1, ph = 0;
      while (d < tot) {
        let i = 1; while (L[i] < d) i++; const w = (d - L[i - 1]) / (L[i] - L[i - 1]), a = q[i - 1], b = q[i], sl = (a[2] - b[2]) / (L[i] - L[i - 1]);
        const x = a[0] + (b[0] - a[0]) * w, y = a[1] + (b[1] - a[1]) * w, nx = -(b[1] - a[1]) / (L[i] - L[i - 1]), ny = (b[0] - a[0]) / (L[i] - L[i - 1]);
        const o = turn ? Math.sin(ph) * 11 * Math.min(1, d / 40, (tot - d) / 40) : 0;
        put(line[0][0] + (y + ny * o) / 111195, line[0][1] + (x + nx * o) / (111195 * Math.cos(line[0][0] * D2R)), a[2] + (b[2] - a[2]) * w, v);
        v += (vf(sl, d / tot) * (1 + g() * .12) - v) * .22; v = Math.max(1.5, v); ph += .75; d += v * (turn ? .86 : 1);
      }
    };
    for (const [k, a, b] of plan) {
      if (k === 'L') { const l = lifts.find(x => x.n === a), z = ALT[a]; if (cur) wait(30 + rnd() * 90 | 0); go([[...l.b, z[0]], [...l.t, z[1]]], () => l.g ? 4.6 : 2.5, 0); wait(12); }
      else if (k === 'R') go(PATH[a], sl => (4 + sl * 23) * (b || 1), 1);
      else wait(a);
    }
    return out;
  }
  return { VER, STEP, analyze, summary, courses, sections, dist, sample, lineDist };
})();
if (typeof module !== 'undefined') module.exports = Engine;
