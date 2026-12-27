// 立体の雪山。国土地理院の標高タイル(DEM10B)から、指定した範囲の山をその場で作る。
// スキー場ごとの作り込みは不要で、範囲(緯度・経度)とコース・リフトの線だけを受け取る。
const Relief = (() => {
  const D = Math.PI / 180, TS = 256, NZ = 14, FZ = 11; // 手前の山は約8m間隔、遠くの山なみは約60m間隔
  const url = (z, x, y) => `https://cyberjapandata.gsi.go.jp/xyz/dem_png/${z}/${x}/${y}.png`;
  const gx = (lo, z) => (lo + 180) / 360 * 2 ** z * TS - .5, gy = (la, z) => (1 - Math.asinh(Math.tan(la * D)) / Math.PI) / 2 * 2 ** z * TS - .5;
  const mpp = (la, z) => 156543.03392 * Math.cos(la * D) / 2 ** z;
  const mix = (a, b, t) => a + (b - a) * t, cl = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, sm = (a, b, v) => { v = cl((v - a) / (b - a)); return v * v * (3 - 2 * v); };

  // ---- 標高
  async function tile(z, x, y) {
    const r = await fetch(url(z, x, y)); if (r.status === 404) return null; if (!r.ok) throw Error('dem ' + r.status); // 404 は海
    const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = document.createElement('canvas'); c.width = c.height = TS;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); const p = g.getImageData(0, 0, TS, TS).data, h = new Float32Array(TS * TS);
    for (let i = 0; i < h.length; i++) { const v = p[i * 4] * 65536 + p[i * 4 + 1] * 256 + p[i * 4 + 2]; h[i] = v === 8388608 ? NaN : (v < 8388608 ? v : v - 16777216) * .01; }
    return h;
  }
  function need([s, w, n, e], z) { const o = []; for (let y = Math.floor((gy(n, z)) / TS); y <= Math.floor((gy(s, z) + 1) / TS); y++) for (let x = Math.floor(gx(w, z) / TS); x <= Math.floor((gx(e, z) + 1) / TS); x++) o.push([x, y]); return o; }
  async function dem(box, z) {
    const [s, w, n, e] = box, x0 = Math.floor(gx(w, z)), x1 = Math.ceil(gx(e, z)), y0 = Math.floor(gy(n, z)), y1 = Math.ceil(gy(s, z)), W = x1 - x0 + 1, H = y1 - y0 + 1, h = new Float32Array(W * H), T = {};
    await Promise.all(need(box, z).map(async ([x, y]) => { T[x + '/' + y] = await tile(z, x, y); }));
    let last = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const X = x0 + i, Y = y0 + j, tx = Math.floor(X / TS), ty = Math.floor(Y / TS), t = T[tx + '/' + ty], v = t ? t[(Y - ty * TS) * TS + X - tx * TS] : 0;
      h[j * W + i] = last = v === v ? v : last;
    }
    return { x0, y0, W, H, h, z };
  }
  const urls = (box, c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]) => [...need(box, NZ).map(t => url(NZ, ...t)), ...need(farBox(c), FZ).map(t => url(FZ, ...t))];
  const farBox = ([la, lo]) => { const a = 9500 / 111000, o = a / Math.cos(la * D); return [la - a, lo - o, la + a, lo + o]; };

  // ---- 光の当たり方: 低い夕日。向き、影、くぼみの暗さを地形に焼き込む
  function bake(G, sun) {
    const { W, H, h, m } = G, n = W * H, L = new Float32Array(n), bl = new Float32Array(n), t = new Float32Array(n), R = Math.max(2, Math.round(70 / m));
    for (let j = 0; j < H; j++) { let s = 0; for (let i = -R; i <= R; i++) s += h[j * W + cl(i, 0, W - 1)]; for (let i = 0; i < W; i++) { t[j * W + i] = s / (2 * R + 1); s += h[j * W + Math.min(W - 1, i + R + 1)] - h[j * W + Math.max(0, i - R)]; } }
    for (let i = 0; i < W; i++) { let s = 0; for (let j = -R; j <= R; j++) s += t[cl(j, 0, H - 1) * W + i]; for (let j = 0; j < H; j++) { bl[j * W + i] = s / (2 * R + 1); s += t[Math.min(H - 1, j + R + 1) * W + i] - t[Math.max(0, j - R) * W + i]; } }
    const [sx, sy, sz] = sun, hl = Math.hypot(sx, sy), ux = sx / hl, uy = -sy / hl, tan = sz / hl;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, z = h[k], dx = (h[k + (i < W - 1 ? 1 : 0)] - h[k - (i ? 1 : 0)]) / (2 * m), dy = -(h[k + (j < H - 1 ? W : 0)] - h[k - (j ? W : 0)]) / (2 * m);
      const nd = cl((-dx * sx - dy * sy + sz) / Math.hypot(dx, dy, 1)); let sh = 0;
      if (nd > 0) for (let q = 2; q < 200; q *= 1.22) { const a = Math.round(i + ux * q), b = Math.round(j + uy * q); if (a < 0 || b < 0 || a >= W || b >= H) break; const o = (h[b * W + a] - z - q * m * tan) / (q * m * .07 + 3); if (o > sh) { sh = o; if (sh >= 1) { sh = 1; break; } } }
      L[k] = cl(.1 + nd * 1.12 * (1 - sh * .85) + cl((z - bl[k]) / 90 / (m / 12 + .4), -.16, .14));
    }
    return L;
  }

  // ---- 描画の部品
  const NOISE = `float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}`;
  const TONE = `vec3 tone(float l){vec3 c=mix(vec3(.172,.160,.310),vec3(.330,.314,.505),smoothstep(0.,.2,l));c=mix(c,vec3(.610,.560,.725),smoothstep(.16,.38,l));c=mix(c,vec3(.930,.770,.765),smoothstep(.34,.54,l));c=mix(c,vec3(1.,.915,.860),smoothstep(.5,.7,l));return mix(c,vec3(1.,.985,.97),smoothstep(.68,.92,l));}
vec3 haze(vec3 c,float d){return mix(c,vec3(.742,.545,.610),1.-exp(-d/uH));}`;
  const VS = `#version 300 es
precision highp float;`, FS = `#version 300 es
precision highp float;out vec4 o;`;
  const SRC = {
    land: [`${VS}in vec3 p;in vec3 a;uniform mat4 M;uniform vec3 E;out vec3 w;out vec3 q;out float d;void main(){w=p;q=a;d=distance(p,E);gl_Position=M*vec4(p,1.);}`,
      `${FS}in vec3 w;in vec3 q;in float d;uniform float uH;uniform vec4 uB;uniform float uG;${NOISE}${TONE}
void main(){float uF=uG>.5?1.:1.-smoothstep(0.,420.,min(min(w.x-uB.x,uB.z-w.x),min(w.y-uB.y,uB.w-w.y)));float n=vn(w.xy/19.)*.6+vn(w.xy/7.)*.4,f=vn(w.xy/3.),l=q.x;l+=(n-.5)*.15*(1.-q.y*.75)*(1.-uF);l+=(f-.5)*.05*(1.-smoothstep(900.,2600.,d));l+=q.y*.13;
vec3 c=tone(clamp(l,0.,1.));float t=q.z*mix(.55,smoothstep(.12,.5,vn(w.xy/210.)*.5+vn(w.xy/70.)*.3+vn(w.xy/24.)*.2+q.z*.12),uF);c=mix(c,mix(vec3(.175,.165,.285),vec3(.45,.35,.42),l),t*mix(.62,.86,uF));o=vec4(haze(c,d),1.);}`],
    tree: [`${VS}in vec4 p;in float s;in vec2 c;uniform mat4 M;uniform vec3 E,R;uniform float uX;out float l;out float d;out float e;void main(){d=distance(p.xyz,E);float g=1.+smoothstep(1500.,4200.,d)*.7;vec3 v=p.xyz+R*c.x*p.w*.23*g+vec3(0,0,c.y*p.w*g*uX);l=s;e=c.x;gl_Position=M*vec4(v,1.);}`,
      `${FS}in float l;in float d;in float e;uniform float uH;${TONE}void main(){vec3 c=mix(vec3(.115,.115,.215),vec3(.40,.30,.36),clamp(l*(e>0.?.45:1.15),0.,1.));o=vec4(haze(c,d),1.);}`],
    line: [`${VS}in vec3 a;in vec3 b;in vec4 ca;in vec4 cb;in vec2 k;uniform mat4 M;uniform vec3 E;uniform vec2 S;uniform float W;out vec4 c;out vec2 q;out float r;
vec4 pr(vec3 p){vec3 v=E-p;float d=length(v);return M*vec4(p+v/d*min(34.,d*.022),1.);}
void main(){vec4 A=pr(a),B=pr(b);float n=.5;if(A.w<n&&B.w<n){gl_Position=vec4(2.,2.,2.,1.);return;}if(A.w<n)A=mix(A,B,(n-A.w)/(B.w-A.w));if(B.w<n)B=mix(B,A,(n-B.w)/(A.w-B.w));
vec2 x=A.xy/A.w*S,y=B.xy/B.w*S,t=y-x;float L=length(t);t=L>.01?t/L:vec2(1,0);vec2 u=vec2(-t.y,t.x);vec4 P=k.x<.5?A:B;P.xy+=(u*k.y+t*(k.x*2.-1.))*W/S*P.w;gl_Position=P;c=mix(ca,cb,k.x);q=vec2(k.x*(L+2.*W)-W,k.y*W);r=L;}`,
      `${FS}in vec4 c;in vec2 q;in float r;uniform float W,A;uniform vec4 O;void main(){float x=q.x<0.?-q.x:max(0.,q.x-r),e=clamp(W-length(vec2(x,q.y)),0.,1.);if(e<=0.)discard;o=vec4(mix(c.rgb,O.rgb,O.a),A*e);}`],
    sky: [`${VS}in vec2 k;uniform vec3 F,R,U;uniform vec2 T;out vec3 v;void main(){v=F+R*k.x*T.x+U*k.y*T.y;gl_Position=vec4(k,1.,1.);}`,
      `${FS}in vec3 v;void main(){float e=normalize(v).z;vec3 c=mix(vec3(.742,.545,.610),vec3(.930,.640,.560),smoothstep(-.02,.05,e));c=mix(c,vec3(.560,.390,.560),smoothstep(.05,.2,e));c=mix(c,vec3(.200,.175,.360),smoothstep(.16,.5,e));o=vec4(c,1.);}`],
  };
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nrm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const FOV = 40 * D, EX = 1.2; // 高さは1.2倍に強調する

  let dbgL;
  function create(el) {
    const cv = document.createElement('canvas'), ov = document.createElement('div'); cv.className = 'rc'; ov.className = 'ro'; el.append(cv, ov);
    const gl = cv.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' }); if (!gl) { cv.remove(); ov.remove(); return null; }
    const P = {}, ck = s => { if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s)); };
    for (const k in SRC) {
      const p = gl.createProgram(); SRC[k].forEach((t, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, t); gl.compileShader(s); ck(s); gl.attachShader(p, s); });
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); P[k] = p; p.u = n => p[n] ??= gl.getUniformLocation(p, n);
    }
    const buf = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); return b; };
    // [名前, 個数, 型, 正規化, 間隔, 位置, インスタンス]
    const vao = (p, L) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); for (const [b, n, c, ty, nm, st, of, dv] of L) { const i = gl.getAttribLocation(p, n); if (i < 0) continue; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, c, ty, nm, st, of); if (dv) gl.vertexAttribDivisor(i, dv); } return v; };
    const F = gl.FLOAT, quad = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])), skyV = vao(P.sky, [[quad, 'k', 2, F, false, 0, 0]]), cor = buf(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]));
    let G = null, N = null, land = [], tree = null, trk = null, lft = null, labels = [], mk = null, tk = null, home = null, cam = { t: [0, 0, 0], d: 4000, y: 0, p: 28 * D }, go = null, fol = false, raf = 0, lost = false, bufs = [], lastT = 0, ready = '', slow = .02, cap = 2;
    const keep = b => (bufs.push(b), b);
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; ready = ''; api.onlost && api.onlost(); });

    // 緯度経度 → 地形の座標(m)。x=東, y=北, z=標高(強調後)
    const X = lo => (gx(lo, NZ) - G.cx) * G.m, Y = la => -(gy(la, NZ) - G.cy) * G.m;
    function zAt(x, y) { // 標高(強調前)
      let g = N, i = x / g.m + g.ox, j = -y / g.m + g.oy; if (i < 0 || j < 0 || i > g.W - 1.01 || j > g.H - 1.01) { g = G.far; i = cl(x / g.m + g.ox, 0, g.W - 1.01); j = cl(-y / g.m + g.oy, 0, g.H - 1.01); }
      const a = i | 0, b = j | 0, k = b * g.W + a, u = i - a, v = j - b; return mix(mix(g.h[k], g.h[k + 1], u), mix(g.h[k + g.W], g.h[k + g.W + 1], u), v);
    }
    const pt = (la, lo, up = 0) => { const x = X(lo), y = Y(la); return [x, y, (zAt(x, y) - G.z0) * EX + up]; };
    const line = (g, up, st = 9) => { const o = []; let p = null; for (const [la, lo] of g) { const x = X(lo), y = Y(la); if (p) { const n = Math.max(1, Math.ceil(Math.hypot(x - p[0], y - p[1]) / st)); for (let i = 1; i <= n; i++) { const a = mix(p[0], x, i / n), b = mix(p[1], y, i / n); o.push([a, b, (zAt(a, b) - G.z0) * EX + up]); } } else o.push([x, y, (zAt(x, y) - G.z0) * EX + up]); p = [x, y]; } return o; };

    function mesh(g, att, skip) {
      const { W, H, h, m } = g, V = new Float32Array(W * H * 3), A = new Uint8Array(W * H * 4), I = new Uint32Array((W - 1) * (H - 1) * 6); let c = 0;
      for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k++) { V[k * 3] = (i - g.ox) * m; V[k * 3 + 1] = (g.oy - j) * m; V[k * 3 + 2] = (h[k] - G.z0) * EX - (skip ? 0 : 0); att(k, A); }
      for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) { if (skip && skip(i, j)) continue; const a = j * W + i; I[c++] = a; I[c++] = a + W; I[c++] = a + 1; I[c++] = a + 1; I[c++] = a + W; I[c++] = a + W + 1; }
      const v = vao(P.land, [[keep(buf(V)), 'p', 3, F, false, 0, 0], [keep(buf(A)), 'a', 3, gl.UNSIGNED_BYTE, true, 4, 0]]); keep(buf(I.subarray(0, c), gl.ELEMENT_ARRAY_BUFFER)); gl.bindVertexArray(null); return { v, n: c };
    }
    // 森があるか(0〜1)。標高が森林限界に近いほど、また平らな里では少なくする
    const wood = (z, slope, la) => { const lim = 1780 - (la - 36.6) * 115; return sm(lim + 60, lim - 420, z) * (z < G.lo + 130 ? .2 + .8 * sm(.05, .16, slope) : 1); };

    async function load(key, o) { // o: {box, pistes:[{g,area}], lifts:[[b,t]], yaw}
      if (ready === key) return; if (lost) throw Error('lost'); ready = '';
      const c = [(o.box[0] + o.box[2]) / 2, (o.box[1] + o.box[3]) / 2], [n, f] = await Promise.all([dem(o.box, NZ), dem(farBox(c), FZ)]); if (lost) throw Error('lost');
      if (n.W * n.H > 420000) { const W = n.W >> 1, H = n.H >> 1, h = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) h[j * W + i] = n.h[j * 2 * n.W + i * 2]; Object.assign(n, { W, H, h, st: 2 }); }
      bufs.forEach(b => gl.deleteBuffer(b)); bufs = []; land = []; tree = lft = trk = null; labels = []; ov.querySelectorAll('.rl').forEach(e => e.remove());
      const la = c[0], st = n.st || 1; G = { m: mpp(la, NZ), cx: gx(c[1], NZ), cy: gy(la, NZ), la, far: f }; N = n; n.m = G.m * st; n.ox = (G.cx - n.x0) / st; n.oy = (G.cy - n.y0) / st; f.m = mpp(la, FZ); f.ox = gx(c[1], FZ) - f.x0; f.oy = gy(la, FZ) - f.y0;
      let lo = 1e9, hi = -1e9; for (const v of n.h) { if (v < lo) lo = v; if (v > hi) hi = v; } G.lo = lo; G.hi = hi; G.z0 = lo;
      // 見る向き: 低い側から高い側を見上げる。真正面では奥行きがつぶれるので、少し斜めにする
      let sx = 0, sy = 0; for (let j = 0; j < n.H; j += 6) for (let i = 0; i < n.W; i += 6) { const w = n.h[j * n.W + i] - (lo + hi) / 2; sx += w * (i - n.W / 2) / n.W; sy -= w * (j - n.H / 2) / n.H; }
      G.up = Math.atan2(sy, sx); G.yaw = o.yaw != null ? (90 - o.yaw) * D : G.up;
      const sa = G.yaw + 118 * D, se = 24 * D, sun = nrm([Math.cos(sa) * Math.cos(se), Math.sin(sa) * Math.cos(se), Math.sin(se)]), L = bake(n, sun), LF = bake(f, sun); dbgL = [L, LF, null, new Float32Array(n.W * n.H), new Float32Array(f.W * f.H)];
      // コースとリフトの下は木を切り開く
      const pm = new Uint8Array(n.W * n.H), stamp = (g, r) => { for (let q = 1; q < g.length; q++) { const x1 = X(g[q - 1][1]) / n.m + n.ox, y1 = -Y(g[q - 1][0]) / n.m + n.oy, x2 = X(g[q][1]) / n.m + n.ox, y2 = -Y(g[q][0]) / n.m + n.oy, R = r / n.m + 1, dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy || 1; for (let j = Math.max(0, Math.floor(Math.min(y1, y2) - R)); j <= Math.min(n.H - 1, Math.max(y1, y2) + R); j++) for (let i = Math.max(0, Math.floor(Math.min(x1, x2) - R)); i <= Math.min(n.W - 1, Math.max(x1, x2) + R); i++) { const t = cl(((i - x1) * dx + (j - y1) * dy) / l), d = Math.hypot(i - x1 - dx * t, j - y1 - dy * t) * n.m, v = 255 * sm(r + 7, r - 5, d); if (v > pm[j * n.W + i]) pm[j * n.W + i] = v; } } };
      for (const p of o.pistes || []) { if (p.area) { const g = p.g.map(q => [X(q[1]) / n.m + n.ox, -Y(q[0]) / n.m + n.oy]), xs = g.map(q => q[0]), ys = g.map(q => q[1]); for (let j = Math.max(0, Math.floor(Math.min(...ys))); j <= Math.min(n.H - 1, Math.max(...ys)); j++) for (let i = Math.max(0, Math.floor(Math.min(...xs))); i <= Math.min(n.W - 1, Math.max(...xs)); i++) { let c2 = false; for (let a = 0, b = g.length - 1; a < g.length; b = a++) if ((g[a][1] > j) !== (g[b][1] > j) && i < (g[b][0] - g[a][0]) * (j - g[a][1]) / (g[b][1] - g[a][1]) + g[a][0]) c2 = !c2; if (c2) pm[j * n.W + i] = 255; } } else stamp(p.g, p.n ? 24 : 18); }
      for (const l of o.lifts || []) stamp(l, 7); for (const t of o.tracks || []) stamp(t, 14);
      const slope = (g, k, i, j) => Math.hypot(g.h[k + (i < g.W - 1 ? 1 : 0)] - g.h[k], g.h[k + (j < g.H - 1 ? g.W : 0)] - g.h[k]) / g.m;
      dbgL[2] = pm; land.push(mesh(n, (k, A) => { dbgL[3][k] = wood(n.h[k], slope(n, k, k % n.W, k / n.W | 0), la) * (1 - pm[k] / 255); const i = k % n.W, j = k / n.W | 0; A[k * 4] = L[k] * 255; A[k * 4 + 1] = pm[k]; A[k * 4 + 2] = 255 * wood(n.h[k], slope(n, k, i, j), la) * (1 - pm[k] / 255); }));
      const ix = i => (i - f.ox) * f.m / n.m + n.ox, iy = j => (j - f.oy) * f.m / n.m + n.oy; // 手前の地形がある所は遠景を抜き、境目は少し重ねる
      const inN = (i, j) => { const a = ix(i), b = iy(j); return a > 1 && b > 1 && a < n.W - 2 && b < n.H - 2; };
      const fh = f.h; f.h = fh.slice(); for (let j = 0; j < f.H; j++) for (let i = 0; i < f.W; i++) if (inN(i, j)) f.h[j * f.W + i] -= 45;
      land.push(mesh(f, (k, A) => { dbgL[4][k] = wood(fh[k], slope(f, k, k % f.W, k / f.W | 0), la); const i = k % f.W, j = k / f.W | 0; A[k * 4] = LF[k] * 255; A[k * 4 + 1] = 0; A[k * 4 + 2] = 255 * wood(f.h[k], slope(f, k, i, j), la); }, (i, j) => inN(i - 1, j - 1) && inN(i + 2, j + 2) && inN(i - 1, j + 2) && inN(i + 2, j - 1))); land[1].far = true; f.h = fh;
      // 木
      let sd = 7; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, T = [], q = Math.max(17, Math.sqrt(n.W * n.H * n.m * n.m / 34000));
      for (let y = q; y < (n.H - 2) * n.m; y += q) for (let x = q; x < (n.W - 2) * n.m; x += q) {
        const i = (x + (rnd() - .5) * q * 1.5) / n.m, j = (y + (rnd() - .5) * q * 1.5) / n.m, a = Math.round(i), b = Math.round(j), k = b * n.W + a, ed = Math.min(i, j, n.W - i, n.H - j) * n.m; if (rnd() > sm(0, 420, ed)) continue; if (a < 1 || b < 1 || a > n.W - 2 || b > n.H - 2 || pm[k] > 60) continue;
        const cp = Math.sin(i * n.m / 83 + 1.7 * Math.sin(j * n.m / 131)) * Math.sin(j * n.m / 97 + 1.3 * Math.sin(i * n.m / 71)); if (rnd() > wood(n.h[k], slope(n, k, a, b), la) * (.86 + cp * .3)) continue;
        const wx = (i - n.ox) * n.m, wy = (n.oy - j) * n.m; T.push([wx, wy, (zAt(wx, wy) - G.z0) * EX - 1.5, 15 + rnd() * 11, L[k]]);
      }
      const tv = new Float32Array(T.length * 5); T.forEach((t, i) => tv.set(t, i * 5)); const tb = keep(buf(tv)), tc = keep(buf(new Float32Array([-1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0])));
      // 幹の線で左右に分け、片側を明るくする。色の境目を保つため、c.x の符号で塗り分ける
      tree = { n: T.length, v: vao(P.tree, [[tb, 'p', 4, F, false, 20, 0, 1], [tb, 's', 1, F, false, 20, 16, 1], [tc, 'c', 2, F, false, 0, 0]]) };
      lft = strip((o.lifts || []).map(l => { const g = line(l, 0, 60), a = g[0], b = g[g.length - 1]; return g.map((p, i) => { const t = i / (g.length - 1); return [p[0], p[1], Math.max(p[2] + 9, mix(a[2] + 9, b[2] + 9, t) - 40 * t * (1 - t))]; }); }).map(p => ({ p, c: p.map(() => [66, 52, 92, 255]) })), true);
      gl.bindVertexArray(null); ready = key;
    }
    function strip(list, kp) {
      let n = 0; for (const l of list) n += l.p.length - 1; if (n < 1) return null; const v = new Float32Array(n * 6), c = new Uint8Array(n * 8); let k = 0;
      for (const l of list) for (let i = 1; i < l.p.length; i++, k++) { v.set(l.p[i - 1], k * 6); v.set(l.p[i], k * 6 + 3); c.set(l.c[i - 1], k * 8); c.set(l.c[i], k * 8 + 4); }
      const a = buf(v), b = buf(c); if (kp) keep(a), keep(b); const U = gl.UNSIGNED_BYTE;
      return { n, a, b, v: vao(P.line, [[a, 'a', 3, F, false, 24, 0, 1], [a, 'b', 3, F, false, 24, 12, 1], [b, 'ca', 4, U, true, 8, 0, 1], [b, 'cb', 4, U, true, 8, 4, 1], [cor, 'k', 2, F, false, 0, 0]]) };
    }
    // 軌跡。list: {g:[[緯度,経度]], c:[[r,g,b]]}
    function track(list, ext = []) {
      if (trk) { gl.deleteBuffer(trk.a); gl.deleteBuffer(trk.b); trk = null; } if (!ready) return; const S = [], all = [];
      for (const { g, c } of list) { if (g.length < 2) continue; const p = [], q = []; for (let i = 1; i < g.length; i++) { const s = line([g[i - 1], g[i]], 3); s.forEach((e, j) => { if (j || i === 1) { p.push(e); const t = j / (s.length - 1), a = c[i - 1], b = c[i]; q.push([mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t), 255]); } }); } S.push({ p, c: q }); all.push(...p); }
      trk = strip(S); gl.bindVertexArray(null); api.pts = all.concat(ext.map(e => pt(...e, 3))); home = null; frame();
    }
    // 軌跡全体が収まる位置を探す。左右の斜めのうち、山に隠れる点が少ないほうを選ぶ
    function fit(yaw, pitch) {
      const A = api.pts.length ? api.pts.filter((_, i, a) => i % Math.ceil(a.length / 160) === 0) : [[0, 0, zAt(0, 0) - G.z0]], c = basis(yaw, pitch), w = el.clientWidth || 390, h = el.clientHeight || 320, ty = Math.tan(FOV / 2), tx = ty * w / h; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const p of A) { const a = dot(p, c.r), b = dot(p, c.u); x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
      const m = A.reduce((s, p) => s + dot(p, c.f), 0) / A.length, t0 = [0, 1, 2].map(i => c.r[i] * (x0 + x1) / 2 + c.u[i] * (y0 + y1) / 2 + c.f[i] * m); let lo = 900, hi = 14000, best = null;
      for (let q = 0; q < 18; q++) { // 上は山と空、下は文字の分をあける
        const d = (lo + hi) / 2, t = t0.map((v, i) => v + c.u[i] * d * ty * .13), e = t.map((v, i) => v - c.f[i] * d); let ok = true;
        for (const p of A) { const v = p.map((s, i) => s - e[i]), z = dot(v, c.f), a = dot(v, c.r) / z / tx, b = dot(v, c.u) / z / ty; if (z < 60 || Math.abs(a) > .82 || b > .42 || b < -.66) { ok = false; break; } }
        if (ok) { hi = d; best = { t, d, y: yaw, p: pitch }; } else lo = d;
      }
      best ||= { t: t0, d: 14000, y: yaw, p: pitch }; const e = best.t.map((v, i) => v - c.f[i] * best.d); best.hid = A.filter(p => hidden(p, e)).length / A.length; return best;
    }
    const basis = (y, p) => { const f = [Math.cos(y) * Math.cos(p), Math.sin(y) * Math.cos(p), -Math.sin(p)], r = nrm(cross(f, [0, 0, 1])); return { f, r, u: cross(r, f) }; };
    function hidden(p, e) { for (let i = 1; i < 40; i++) { const t = i / 40, x = mix(p[0], e[0], t), y = mix(p[1], e[1], t), z = mix(p[2] + 8, e[2], t); if (z > (G.hi - G.z0) * EX + 900) return false; if ((zAt(x, y) - G.z0) * EX > z + 4) return true; } return false; }
    function frame() { if (!ready) return; if (!home) { const c = [38, -38, 20, -20].flatMap(a => [13, 19, 30].map(b => fit(G.yaw + a * D, b * D))); home = c.sort((a, b) => a.hid * 9000 + a.d + a.p * 1500 - b.hid * 9000 - b.d - b.p * 1500)[0]; } go = null; Object.assign(cam, { t: [...home.t], d: home.d, y: home.y, p: home.p }); kick(); }

    function eye() { const b = basis(cam.y, cam.p), e = cam.t.map((v, i) => v - b.f[i] * cam.d), g = (zAt(e[0], e[1]) - G.z0) * EX + 45; if (e[2] < g) { e[2] = g; b.f = nrm(cam.t.map((v, i) => v - e[i])); b.r = nrm(cross(b.f, [0, 0, 1])); b.u = cross(b.r, b.f); } b.e = e; return b; }
    const kick = () => { if (!raf && !lost) raf = requestAnimationFrame(draw); };
    function draw(now) {
      raf = 0; if (!ready || lost || !el.clientWidth) return; const dt = Math.min(.1, (now - lastT) / 1000 || .016); lastT = now;
      if (fol && mk) { const k = 1 - Math.exp(-dt * 2.6), d = cl(home.d * .5, 420, 1500); cam.t = cam.t.map((v, i) => mix(v, mk[i], k)); if (go !== 'z') cam.d = mix(cam.d, d, 1 - Math.exp(-dt * 1.6)); }
      else if (go && go.t) { const k = 1 - Math.exp(-dt * 5); cam.t = cam.t.map((v, i) => mix(v, go.t[i], k)); cam.d = mix(cam.d, go.d, k); cam.y += Math.atan2(Math.sin(go.y - cam.y), Math.cos(go.y - cam.y)) * k; cam.p = mix(cam.p, go.p, k); if (Math.abs(cam.d - go.d) < 2 && Math.hypot(...cam.t.map((v, i) => v - go.t[i])) < 2) go = null; else kick(); }
      if (fol) { slow = slow * .92 + dt * .08; if (slow > .055 && cap > 1) { cap = Math.max(1, cap - .5); slow = .02; } } // 重い端末では細かさを下げる
      const dpr = Math.min(cap, devicePixelRatio || 1), w = el.clientWidth, h = el.clientHeight, W = Math.round(w * dpr), H = Math.round(h * dpr); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const b = eye(), { f, r, u, e } = b, ty = Math.tan(FOV / 2), tx = ty * w / h, zn = Math.max(8, cam.d * .03), zf = 26000, V = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, e), -dot(u, e), dot(f, e), 1]);
      const M = mul(new Float32Array([1 / tx, 0, 0, 0, 0, 1 / ty, 0, 0, 0, 0, -(zf + zn) / (zf - zn), -1, 0, 0, -2 * zf * zn / (zf - zn), 0]), V), uH = 13000 + cam.d;
      gl.viewport(0, 0, W, H); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); let p = P.sky; gl.useProgram(p); gl.uniform3fv(p.u('F'), f); gl.uniform3fv(p.u('R'), r); gl.uniform3fv(p.u('U'), u); gl.uniform2f(p.u('T'), tx, ty); gl.bindVertexArray(skyV); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); const set = p => { gl.useProgram(p); gl.uniformMatrix4fv(p.u('M'), false, M); gl.uniform3fv(p.u('E'), e); };
      set(p = P.land); gl.uniform1f(p.u('uH'), uH); for (const l of land) { gl.uniform1f(p.u('uG'), l.far ? 1 : 0); gl.uniform4f(p.u('uB'), -N.ox * N.m, (N.oy - N.H + 1) * N.m, (N.W - 1 - N.ox) * N.m, N.oy * N.m); gl.bindVertexArray(l.v); gl.drawElements(gl.TRIANGLES, l.n, gl.UNSIGNED_INT, 0); }
      if (tree && tree.n) { set(p = P.tree); gl.uniform1f(p.u('uH'), uH); gl.uniform1f(p.u('uX'), 1.25); gl.uniform3fv(p.u('R'), r); gl.bindVertexArray(tree.v); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, tree.n); }
      set(p = P.line); gl.uniform2f(p.u('S'), W / 2, H / 2); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const ln = (s, wd, al, o) => { gl.uniform1f(p.u('W'), wd * dpr / 2 + .5); gl.uniform1f(p.u('A'), al); gl.uniform4fv(p.u('O'), o); gl.bindVertexArray(s.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n); };
      if (lft) ln(lft, 1.4, .85, [0, 0, 0, 0]);
      if (trk) { gl.depthMask(false); gl.depthFunc(gl.GREATER); ln(trk, 3, .3, [1, 1, 1, .5]); gl.depthFunc(gl.LEQUAL); ln(trk, 7.5, 1, [1, 1, 1, 1]); ln(trk, 4.4, 1, [0, 0, 0, 0]); gl.depthMask(true); }
      gl.bindVertexArray(null);
      const pj = q => { const v = q.map((s, i) => s - e[i]), z = dot(v, f); return z < zn ? null : [(dot(v, r) / z / tx + 1) * w / 2, (1 - dot(v, u) / z / ty) * h / 2, z]; }, box = [];
      if (tk) { const q = mk && pj(mk); tk.style.display = q ? '' : 'none'; if (q) { tk.style.transform = `translate(${q[0].toFixed(1)}px,${q[1].toFixed(1)}px)`; tk.style.opacity = hidden(mk, e) ? .45 : 1; box.push([q[0] - 14, q[1] - 14, q[0] + 14, q[1] + 14]); } }
      for (const l of labels) { const q = pj(l.p); let ok = q && q[0] > 30 && q[0] < w - 30 && q[1] > 26 && q[1] < h - 14 && !hidden(l.p, e); if (ok) { l.w ||= l.e.offsetWidth; const c = [q[0] - l.w / 2 - 3, q[1] - 34, q[0] + l.w / 2 + 3, q[1] - 4]; ok = c[0] > 2 && c[2] < w - 2 && !box.some(k => c[0] < k[2] && c[2] > k[0] && c[1] < k[3] && c[3] > k[1]) && !(c[2] > w - 54 && c[1] < 150) && !(c[0] < 150 && c[1] < 56); if (ok) { box.push(c); l.e.style.transform = `translate(${(q[0] - l.w / 2).toFixed(1)}px,${(q[1] - 32).toFixed(1)}px)`; } } l.e.style.visibility = ok ? 'visible' : 'hidden'; }
      if (fol) kick(); api.shown = true;
    }

    // ---- 操作: 1本指の横なぞりで回す(縦はページ送り)、2本指で拡大と傾き
    const pts = new Map(); let pin = null;
    cv.onpointerdown = e => { pts.set(e.pointerId, [e.clientX, e.clientY]); try { cv.setPointerCapture(e.pointerId); } catch { } pin = null; go = null; };
    cv.onpointermove = e => {
      const o = pts.get(e.pointerId); if (!o || !ready) return; const n = [e.clientX, e.clientY]; pts.set(e.pointerId, n);
      if (pts.size === 1) { cam.y -= (n[0] - o[0]) * .006; if (e.pointerType === 'mouse') cam.p = cl(cam.p + (n[1] - o[1]) * .005, 8 * D, 80 * D); }
      else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), y = (a[1] + b[1]) / 2, x = (a[0] + b[0]) / 2; if (pin) { zoom(pin.d / d); cam.p = cl(cam.p + (y - pin.y) * .005, 8 * D, 80 * D); cam.y -= (x - pin.x) * .004; } pin = { d, y, x }; }
      kick();
    };
    cv.onpointerup = cv.onpointercancel = e => { pts.delete(e.pointerId); pin = null; };
    function zoom(k) { cam.d = cl(cam.d * k, 220, 12000); if (fol) go = 'z'; kick(); }
    const api = { dbg: () => ({ G, N, zAt, eye, hidden, L: dbgL }),
      pts: [], load, track, zoom, redraw: kick, get ready() { return ready; }, get lost() { return lost; },
      turn: a => { cam.y += a * D; kick(); }, tilt: a => { cam.p = cl(cam.p + a * D, 8 * D, 80 * D); kick(); },
      home(anim = true) { if (!ready) return; home = null; const c = { ...cam, t: [...cam.t] }; frame(); if (anim && api.shown) { Object.assign(cam, c); go = { ...home }; } },
      marker(la, lo) { if (!tk) { tk = document.createElement('i'); tk.className = 'rm'; ov.append(tk); } if (la == null || !G) { mk = null; } else mk = pt(la, lo, 5); kick(); },
      follow(on) { if (on === fol) return; fol = on; go = null; lastT = performance.now(); kick(); },
      labels(list) { labels.forEach(l => l.e.remove()); labels = list.map(([t, la, lo]) => { const e = document.createElement('span'); e.className = 'rl'; e.textContent = t; ov.append(e); return { e, p: pt(la, lo, 6), w: 0 }; }); kick(); },
      get cam() { return { ...cam }; }, get info() { return { trees: tree && tree.n, W: N && N.W, H: N && N.H, lo: G && G.lo, hi: G && G.hi, hid: home && home.hid }; },
    };
    new ResizeObserver(() => { if (ready && el.clientWidth && api.shown && !fol) { home = null; frame(); } else kick(); }).observe(el);
    return api;
  }
  return { create, urls };
})();
