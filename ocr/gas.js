/* 從血氣畫面的照片讀出數字。全部在這台裝置上執行，照片不會上傳、也不會保存。
   做法：整張辨識找出項目名稱 → 推算表格位置並拉正 → 逐格辨識數字三次 → 交叉核對。看不準的留空。 */
const GasOCR = (() => {
  const BASE = new URL('ocr/', document.baseURI).href;
  /* 表格由上而下的列（含標題列）；小數位數固定，用來補回漏認的小數點 */
  const ROWS = ['TEST','BLOOD','HB','HCT','PCO2','PH','PO2','SO2','CHEM','CA','CL','GLU','K','LAC','MG','NA','CALC','A','AA','BEB','BEECF','HCO3','PF','SBC'];
  const NEED = {HB:'hgb', HCT:'hct', PCO2:'pco2', PH:'ph', PO2:'po2', SO2:'svO2', CA:'ca2', K:'k', LAC:'lac', NA:'na', HCO3:'hco3'}, DEC = {PH:3, CA:2, K:2, HCT:0};
  const UNIT = {HB:'g', PCO2:'hg', PO2:'hg', CA:'mol', CL:'mol', GLU:'mg', K:'mol', LAC:'mol', MG:'mol', NA:'mol', A:'hg', BEB:'mol', BEECF:'mol', HCO3:'mol', PF:'hg', SBC:'mol'};
  const W = 900, RH = 104, XL = 308 / W, XU = 877 / W;
  let sched = null, main = null, net = null, clockNet = null, tempNet = null;
  /* --- 專門看血氣數字的小型模型（卷積網路 + CTC），與 Tesseract 互相核對 --- */
  const NH = 48, NW = 140, CH = '0123456789.-', LAYERS = [[3,3,1,16],[3,3,16,32],[3,3,32,48],[3,3,48,64],[3,3,64,80],[1,5,80,80],[1,3,80,13]], POOL = [[2,2],[2,1],[2,1],[2,1]];
  async function loadNet(file) {
    const r = await fetch(BASE + file); if (!r.ok) throw new Error('辨識程式下載失敗，請確認網路'); const dv = new DataView(await r.arrayBuffer()); let o = 0;
    const take = n => { const k = dv.getFloat32(o, true); o += 4; const a = new Float32Array(n); for (let i = 0; i < n; i++, o += 2) a[i] = dv.getInt16(o, true) * k; return a; };
    return LAYERS.map(s => ({s, w:take(s[0] * s[1] * s[2] * s[3]), b:take(s[3])}));
  }
  function forward(x, net) { // x: NH×NW，回傳每個橫向位置的機率
    let h = NH, w = NW, d = x;
    net.forEach(({s:[kh, kw, ci, co], w:K, b}, L) => {
      const py = L < 4 ? 1 : 0, px = L < 4 ? 1 : kw >> 1, H = h + 2 * py - kh + 1, o = new Float32Array(co * H * w), pw = w + 2 * px, e = new Float32Array(ci * h * pw);
      for (let i = 0; i < ci * h; i++) e.set(d.subarray(i * w, (i + 1) * w), i * pw + px); // 左右先補 0，內圈就不用判斷邊界
      for (let c = 0; c < co; c++) { const oc = c * H * w; o.fill(b[c], oc, oc + H * w);
        for (let i = 0; i < ci; i++) for (let ky = 0; ky < kh; ky++) { const k = (ky * kw * ci + i) * co + c, t = ci * co, k0 = K[k], k1 = K[k + t], k2 = K[k + 2 * t], k3 = kw > 3 ? K[k + 3 * t] : 0, k4 = kw > 3 ? K[k + 4 * t] : 0;
          for (let y = 0; y < H; y++) { const sy = y + ky - py; if (sy < 0 || sy >= h) continue; const a = (i * h + sy) * pw, q = oc + y * w;
            if (kw > 3) for (let X = 0; X < w; X++) o[q + X] += k0 * e[a + X] + k1 * e[a + X + 1] + k2 * e[a + X + 2] + k3 * e[a + X + 3] + k4 * e[a + X + 4];
            else for (let X = 0; X < w; X++) o[q + X] += k0 * e[a + X] + k1 * e[a + X + 1] + k2 * e[a + X + 2]; } } }
      if (L < 6) for (let i = 0; i < o.length; i++) if (o[i] < 0) o[i] = 0;
      h = H; d = o;
      if (POOL[L]) { const [a, e] = POOL[L], h2 = h / a | 0, w2 = w / e | 0, p = new Float32Array(co * h2 * w2); for (let c = 0; c < co; c++) for (let y = 0; y < h2; y++) for (let X = 0; X < w2; X++) { let m = -Infinity; for (let j = 0; j < a; j++) for (let k = 0; k < e; k++) m = Math.max(m, d[c * h * w + (y * a + j) * w + X * e + k]); p[c * h2 * w2 + y * w2 + X] = m; } d = p; h = h2; w = w2; }
    });
    let text = '', prev = 0; const lp = [], ids = [];
    for (let X = 0; X < w; X++) { let m = 0, z = 0; for (let c = 0; c < 13; c++) if (d[c * w + X] > d[m * w + X]) m = c; for (let c = 0; c < 13; c++) z += Math.exp(d[c * w + X] - d[m * w + X]); lp.push(Array.from({length:13}, (_, c) => Math.exp(d[c * w + X] - d[m * w + X]) / z)); if (m && m !== prev) { text += CH[m - 1]; ids.push(m); } prev = m; }
    /* 把握程度：所有能組成這串數字的對齊方式的機率總和（CTC 前向演算法） */
    const L = [0, ...ids.flatMap(c => [c, 0])]; let a = L.map((c, i) => i < 2 ? lp[0][c] : 0);
    for (let X = 1; X < w; X++) a = L.map((c, i) => (a[i] + (i ? a[i - 1] : 0) + (i > 1 && c && c !== L[i - 2] ? a[i - 2] : 0)) * lp[X][c]);
    const conf = a.at(-1) + (a.length > 1 ? a.at(-2) : 0);
    return {text, conf};
  }
  function look(raw, use = net) { // 縮成模型的大小，背景 0、筆畫 1
    const o = new Float32Array(NH * NW), fx = raw.w / NW, fy = raw.h / NH;
    for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) { let s = 0, n = 0; for (let j = y * fy | 0; j < Math.min(raw.h, Math.ceil((y + 1) * fy)); j++) for (let i = x * fx | 0; i < Math.min(raw.w, Math.ceil((x + 1) * fx)); i++) { s += raw.d[j * raw.w + i]; n++; } o[y * NW + x] = s / n; }
    const q = o.slice().sort(), bg = q[q.length >> 1], k = Math.max(bg - q[q.length * .015 | 0], 8); for (let i = 0; i < o.length; i++) o[i] = Math.max(-.5, Math.min(1.3, (bg - o[i]) / k)); return forward(o, use);
  }
  /* 讀「時:分」：在標題列附近找位置，找到後稍微錯開再讀四次，五次中至少三次一樣且沒有別的讀法才算數。
     模型學過「上半截被捲動遮住就不讀」，避免 17 看成 11 */
  async function clock(g, f, hint) {
    const at = (u, v, w) => { const r = look(warp(g, f, u, u + w, v, v + 1), clockNet); return r.conf > .5 && /^([01]\d|2[0-3])\.[0-5]\d$/.test(r.text) ? r.text.replace('.', ':') : ''; };
    const V = [-2, -1.8, -2.2, -1.6, -2.4, -1.4, -2.6, -1.2, -2.8, -1, -3]; let tries = 0;
    /* 版面或字型不同時位置會偏左、字較窄：另一套辨識多次讀到同一時間才多找這幾處 */
    for (const [U, n, w] of [[[.59, .62], 11, .21], [[.65, .56, .68], 6, .21], ...(hint ? [[[.52, .55, .49, .58], 9, .175]] : [])]) for (const v of V.slice(0, n)) { await new Promise(r => setTimeout(r)); for (const u of U) { const t = at(u, v, w); if (!t) continue;
      const m = {[t]:1}; for (const [a, b] of [[.008, .04], [-.008, .04], [.008, -.04], [-.008, -.04]]) { const q = at(u + a, v + b, w); if (q) m[q] = (m[q] || 0) + 1; }
      if (m[t] >= 3 && Object.keys(m).length === 1) return t; if (++tries > 5) return ''; } }
    return '';
  }
  /* 讀溫度（TEMPP 36.00 deg C），規則同上。數字被照片邊緣切掉時不讀 */
  async function degrees(g, f) {
    const at = (u, v) => { const a = f(u + .015, v + .5), b = f(u + .195, v + .5); if ([a, b].some(([x, y]) => x < 0 || y < 0 || x > g.w || y > g.h)) return ''; const r = look(warp(g, f, u, u + .21, v, v + 1), tempNet); return r.conf > .5 && /^\d\d\.\d\d$/.test(r.text) && +r.text >= 10 && +r.text <= 42 ? String(+r.text) : ''; };
    let tries = 0; for (const U of [[.23], [.26, .2, .29]]) for (const v of [-1, -.85, -1.15, -.7, -1.3, -.55, -1.45]) { await new Promise(r => setTimeout(r)); for (const u of U) { const t = at(u, v); if (!t) continue;
      const m = {[t]:1}; for (const [a, b] of [[.008, .04], [-.008, .04], [.008, -.04], [-.008, -.04]]) { const q = at(u + a, v + b); if (q) m[q] = (m[q] || 0) + 1; }
      if (m[t] >= 3 && Object.keys(m).length === 1) return t; if (++tries > 5) return ''; } }
    return '';
  }
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('辨識程式下載失敗，請確認網路')); }; document.head.append(s); });
  async function start() {
    if (sched) return;
    if (!window.Tesseract) await script(BASE + 'tesseract.min.js');
    const mk = async p => { const w = await Tesseract.createWorker('eng', 1, {workerPath:BASE + 'worker.min.js', corePath:BASE + 'tesseract-core-simd-lstm.wasm.js', langPath:BASE, workerBlobURL:false, cacheMethod:'none'}); await w.setParameters(p); return w; };
    const digits = {tessedit_pageseg_mode:'7', tessedit_char_whitelist:'0123456789.-'}, s = Tesseract.createScheduler();
    const [m, a, b] = await Promise.all([mk({tessedit_pageseg_mode:'11'}), mk(digits), mk(digits), net || loadNet('digits-3.bin').then(n => { net = n; }), clockNet || loadNet('times-1.bin').then(n => { clockNet = n; }), tempNet || loadNet('temps-1.bin').then(n => { tempNet = n; })]); s.addWorker(a); s.addWorker(b); main = m; sched = s;
  }
  async function stop() { const s = sched, m = main; sched = main = null; if (s) await s.terminate(); if (m) await m.terminate(); }

  /* --- 影像 --- */
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), {width:w, height:h});
  function gray(src, max) {
    const w0 = src.width, h0 = src.height, k = Math.min(max / Math.max(w0, h0), 2), w = Math.round(w0 * k), h = Math.round(h0 * k), c = canvas(w, h), x = c.getContext('2d', {willReadFrequently:true});
    x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); const p = x.getImageData(0, 0, w, h).data, d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = p[i * 4] * .299 + p[i * 4 + 1] * .587 + p[i * 4 + 2] * .114; return {d, w, h};
  }
  function box(d, w, h, r) { // 一次水平、一次垂直的平均
    const t = new Float32Array(d.length), o = new Float32Array(d.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { const b = y * w; let s = d[b] * (r + 1); for (let i = 0; i < r; i++) s += d[b + Math.min(w - 1, i)]; for (let x = 0; x < w; x++) { s += d[b + Math.min(w - 1, x + r)]; t[b + x] = s / n; s -= d[b + Math.max(0, x - r)]; } }
    for (let x = 0; x < w; x++) { let s = t[x] * (r + 1); for (let i = 0; i < r; i++) s += t[Math.min(h - 1, i) * w + x]; for (let y = 0; y < h; y++) { s += t[Math.min(h - 1, y + r) * w + x]; o[y * w + x] = s / n; s -= t[Math.max(0, y - r) * w + x]; } }
    return o;
  }
  const blur = (g, r, n = 3) => { let d = g.d; for (let i = 0; i < n; i++) d = box(d, g.w, g.h, r); return {...g, d}; };
  function norm(g, r, R) { const a = r ? blur(g, r, 2) : g, b = blur(a, R, 2).d, o = new Float32Array(a.d.length); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(1, (a.d[i] / b[i] - .55) / .45)) * 255; return {...g, d:o}; }
  function toCanvas(g, pad = 0, k = 1) { const c = canvas(g.w + pad * 2, g.h + pad * 2), x = c.getContext('2d'), im = x.createImageData(g.w, g.h); for (let i = 0; i < g.d.length; i++) { const v = g.d[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.putImageData(im, pad, pad); if (k === 1) return c; const o = canvas(Math.round(c.width * k), Math.round(c.height * k)), y = o.getContext('2d'); y.imageSmoothingQuality = 'high'; y.drawImage(c, 0, 0, o.width, o.height); return o; }

  /* --- 投影對應：表格座標 (u:0–1, v:列) → 照片座標 --- */
  function solve(A, b) { const n = b.length; for (let i = 0; i < n; i++) { let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; if (Math.abs(A[i][i]) < 1e-12) return null; for (let j = i + 1; j < n; j++) { const f = A[j][i] / A[i][i]; for (let k = i; k < n; k++) A[j][k] -= f * A[i][k]; b[j] -= f * b[i]; } }
    const x = Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k]; x[i] = s / A[i][i]; } return x; }
  function fit(P, S) { // P:[u,v,x,y]；S 為座標縮放
    const n = 8, A = Array.from({length:n}, () => Array(n).fill(0)), b = Array(n).fill(0);
    for (const [u, v0, x0, y0] of P) { const v = v0 / 24, x = x0 / S, y = y0 / S; for (const [r, t] of [[[u, v, 1, 0, 0, 0, -u * x, -v * x], x], [[0, 0, 0, u, v, 1, -u * y, -v * y], y]]) for (let i = 0; i < n; i++) { b[i] += r[i] * t; for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; } }
    for (const i of [6, 7]) A[i][i] += 1e-4; const h = solve(A, b); if (!h) return null;
    return (u, v0) => { const v = v0 / 24, z = h[6] * u + h[7] * v + 1; return [(h[0] * u + h[1] * v + h[2]) / z * S, (h[3] * u + h[4] * v + h[5]) / z * S]; };
  }
  function warp(g, f, u0, u1, v0, v1) {
    const w = Math.round((u1 - u0) * W), h = Math.round((v1 - v0) * RH), d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [px, py] = f(u0 + x / W, v0 + y / RH), X = Math.max(0, Math.min(g.w - 1.001, px)), Y = Math.max(0, Math.min(g.h - 1.001, py)), i = X | 0, j = Y | 0, a = X - i, b = Y - j, q = j * g.w + i; d[y * w + x] = (g.d[q] * (1 - a) + g.d[q + 1] * a) * (1 - b) + (g.d[q + g.w] * (1 - a) + g.d[q + g.w + 1] * a) * b; }
    return {d, w, h};
  }

  /* --- 找表格 --- */
  function label(t) {
    t = t.toUpperCase().replace(/[^A-Z0-9+\-\/%]/g, '');
    for (const [k, r] of [['PF',/^P[O0]2\/F/],['PCO2',/^PC[O0]2/],['PO2',/^P[O0]2/],['SO2',/^S[O0]2/],['HCO3',/^HC[O0]3/],['HCT',/^HCT/],['HB',/^HB$/],['PH',/^PH$/],['CHEM',/^CHEM/],['CALC',/^CALCUL/],['BLOOD',/^BLOOD/],['GLU',/^GLU/],['LAC',/^LAC/],['CA',/^CA\+/],['MG',/^MG\+/],['NA',/^NA\+/],['K',/^K\+/],['CL',/^CL-?$/],['BEECF',/^BE-?E/],['BEB',/^BE-?B/],['SBC',/^SBC/],['TEST',/^TEST$/]]) if (r.test(t)) return k;
    return null;
  }
  const unit = t => /mm?h[gq9]/i.test(t) ? 'hg' : /mmo/i.test(t) ? 'mol' : /^m?g\/d/i.test(t) ? (/^m/i.test(t) ? 'mg' : 'g') : null;
  function curve(P) { const m = P.reduce((s, p) => s + p[0], 0) / P.length, A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; for (const [v, y] of P) { const r = [1, v - m, (v - m) ** 2 / 20]; for (let i = 0; i < 3; i++) { b[i] += r[i] * y; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } } A[2][2] += .02; const c = solve(A, b); return c && (v => c[0] + c[1] * (v - m) + c[2] * (v - m) ** 2 / 20); }
  function locate(words, g) {
    const L = words.map(w => ({...w, k:label(w.text)})).filter(w => w.k && !(w.k === 'CALC' && words.some(q => /^CHEM/i.test(q.text) && Math.abs(q.y - w.y) < w.h && q.x0 > w.x1 && q.x0 - w.x1 < w.h * 3))), right = L.filter(w => !['BLOOD','CHEM','CALC'].includes(w.k)).sort((a, b) => a.x1 - b.x1), groups = [];
    for (const w of right) { const G = groups.at(-1); if (G && w.x1 - G.at(-1).x1 < g.w * .05) G.push(w); else groups.push([w]); }
    const out = [];
    /* 斜拍時相鄰的欄位會混在同一群：找到一欄就先拿掉，再從剩下的名稱找下一欄 */
    for (const G of groups) for (let G0 = G, n = 0; n < 12 && new Set(G0.map(w => w.k)).size >= 4; n++) {
      /* 以中位數斜率配出「列 → 位置」的直線，剔除認錯的名稱 */
      const pts = G0.map(w => ({v:ROWS.indexOf(w.k) + .5, x:w.x1, y:w.y, w})); let best = null;
      for (const a of pts) for (const b of pts) { if (b.v - a.v < 3) continue; const sy = (b.y - a.y) / (b.v - a.v), sx = (b.x - a.x) / (b.v - a.v); if (sy < 6 || Math.abs(sx) > sy * .6) continue; const inl = pts.filter(p => Math.abs(a.y + (p.v - a.v) * sy - p.y) < sy * .4 && Math.abs(a.x + (p.v - a.v) * sx - p.x) < sy * .9); if (!best || inl.length > best.inl.length) best = {inl, sy, sx, a}; }
      if (!best || new Set(best.inl.map(p => p.v)).size < 4) break;
      /* 斜拍時越遠的列越矮：從直線開始，逐步改用曲線把其餘的名稱納進來 */
      const {a} = best; let fy = v => a.y + (v - a.v) * best.sy, fx = v => a.x + (v - a.v) * best.sx, pitch = () => best.sy;
      for (let i = 0; i < 4; i++) { const V = best.inl.map(p => p.v), lo = Math.min(...V), hi = Math.max(...V); if (new Set(V).size < 5 || hi - lo < 6) break;
        const cy = curve(best.inl.map(p => [p.v, p.y])), cx = curve(best.inl.map(p => [p.v, p.x])); if (!cy || !cx) break; const step = v => Math.max(4, cy(v + .5) - cy(v - .5));
        const inl = pts.filter(p => p.v > lo - 6 && p.v < hi + 6 && Math.abs(cy(p.v) - p.y) < step(p.v) * .35 && Math.abs(cx(p.v) - p.x) < step(p.v) * .8); if (inl.length < best.inl.length) break; fy = cy; fx = cx; pitch = step; const more = inl.length > best.inl.length; best.inl = inl; if (!more) break; }
      G0 = pts.filter(p => Math.abs(fy(p.v) - p.y) >= pitch(p.v) * .6 || Math.abs(fx(p.v) - p.x) >= pitch(p.v) * 1.5).map(p => p.w);
      const sy = pitch(9), U = words.map(w => ({...w, u:unit(w.text)})).filter(w => w.u);
      const cand = [];
      for (let s = -.36; s <= .36; s += .01) { let m = []; for (const w of U) { let hit = null; for (let r = 2; r < 24; r++) { if (UNIT[ROWS[r]] !== w.u) continue; const dx = w.x1 - fx(r + .5), h = pitch(r + .5); if (dx < h * 1.5 || dx > h * 11) continue; const e = Math.abs(fy(r + .5) + s * dx - w.y) / h; if (e < .35 && (!hit || e < hit.e)) hit = {v:r + .5, x:w.x1, y:w.y, dx, h, e}; } if (hit) m.push(hit); }
        /* 右邊可能混到下一欄的單位：依距離分群，取最靠近的一群 */
        m.sort((p, q) => p.dx / p.h - q.dx / q.h); const C = []; for (const q of m) { const c = C.at(-1); if (c && q.dx / q.h - c.at(-1).dx / c.at(-1).h < .7) c.push(q); else C.push([q]); } const big = Math.max(0, ...C.map(c => c.length)); m = C.find(c => c.length >= 3 && c.length >= big * .5) || [];
        cand.push({s, m, sc:new Set(m.map(q => q.v)).size - m.reduce((t, q) => t + q.e, 0) / Math.max(1, m.length) * 4 - Math.abs(s)}); }
      cand.sort((p, q) => q.sc - p.sc); const pick = []; for (const c of cand) if (c.m.length >= 3 && pick.length < 5 && pick.every(q => Math.abs(q.s - c.s) > .035)) pick.push(c);
      let top = null;
      for (const bs of pick) {
        const um = bs.m;
        let P = [...best.inl.map(p => [XL, p.v, p.x, p.y]), ...um.map(p => [XU, p.v, p.x, p.y])], f = fit(P, g.w); if (!f) continue;
        for (let i = 0; i < 3; i++) { const Q = P.filter(([u, v, x, y]) => { const [X, Y] = f(u, v), h = pitch(v); return Math.abs(Y - y) < h * .22 && Math.abs(X - x) < h * .5; }); if (Q.length < 6 || Q.length === P.length) break; const f2 = fit(Q, g.w); if (!f2) break; P = Q; f = f2; }
        const h = rows(g, f), n = new Set(P.map(q => q[0] + '/' + q[1])).size, q = h.score + n * .02; if (!top || q > top.q) top = {f:h, sy, x:h(XL, 12)[0], n, q, score:h.score};
      }
      if (!top) continue; const i = out.findIndex(t => Math.abs(t.x - top.x) < Math.min(t.sy, sy) * 3); if (i < 0) out.push(top); else if (top.q > out[i].q) out[i] = top;
    }
    return out.sort((p, q) => p.x - q.x);
  }

  /* 各組表格並排在同一個螢幕上、寬度相同：由已找到的表格推算旁邊字太小、讀不到名稱的表格 */
  function neighbours(found, g) {
    const all = [...found], grid = f => { const P = []; for (const u of [.1, .34, .66, .97]) for (const v of [1, 7, 13, 19, 23]) P.push([u, v, ...f(u, v)]); return P; };
    if (found.length < 2) return all;
    const A = found.reduce((a, b) => b.score + b.n * .05 > a.score + a.n * .05 ? b : a), inv = fit(grid(A.f).map(([u, v, x, y]) => [x / g.w, y / g.w * 24, u, v]), 1); if (!inv) return all;
    const d = found.map(t => { const [x, y] = t.f(XL, 12); return inv(x / g.w, y / g.w * 24)[0] - XL; }), near = d.map(Math.abs).filter(x => x > .8 && x < 1.35).sort((a, b) => a - b); if (!near.length) return all;
    let pitch = near[near.length >> 1]; const k = d.map(x => Math.round(x / pitch)); found.forEach((t, i) => { t.k = k[i]; }); if (new Set(k).size < k.length) return all;
    const far = Math.max(...k.map(Math.abs)); if (far) pitch = d.reduce((s, x, i) => s + x * k[i], 0) / k.reduce((s, q) => s + q * q, 0);
    /* 自己找到但對得不好的表格，改用其他表格推算的位置（格線較吻合才換） */
    for (const t of found) { const R = found.filter(q => q !== t && q.score > A.score * .7); if (t.score > A.score * .7 || !R.length) continue; const G = fit(R.flatMap(q => grid(q.f).map(([u, v, x, y]) => [u + (q.k - t.k) * pitch, v, x, y])), g.w); if (!G) continue; const h = rows(g, G); if (h.score > t.score) { t.f = h; t.score = h.score; t.x = h(XL, 12)[0]; } }
    for (const dir of [-1, 1]) for (let n = 0; n < 10; n++) {
      const K = all.map(t => t.k), q = dir < 0 ? Math.min(...K) - 1 : Math.max(...K) + 1, G = fit(all.flatMap(t => grid(t.f).map(([u, v, x, y]) => [u + (t.k - q) * pitch, v, x, y])), g.w); if (!G) break;
      const C = [[XL - .2, 2], [XL - .2, 22], [.69, 2], [.69, 22]].map(p => G(...p)); if (C.some(([x, y]) => !(x > 0 && x < g.w && y > 0 && y < g.h))) break;
      const h = rows(g, G), row = Math.hypot(...[0, 1].map(i => h(.5, 13)[i] - h(.5, 12)[i])); if (h.score < 2 || row < 12) break; all.push({f:h, sy:row, x:h(XL, 12)[0], n:0, q:0, score:h.score, k:q, guess:true});
    }
    return all;
  }

  /* 沿著實際的橫線微調每一列的位置（螢幕有弧度、鏡頭有變形時，單純投影會越往下越偏）。
     左右兩段各自追蹤：找一條平滑的偏移曲線，讓每一列的分界都落在橫線上。 */
  function rows(g, f, again = true) {
    let total = 0; const N = 25, S = 50, off = [[.375, .64], [.68, .95]].map(([u0, u1]) => {
      const w = 60, V0 = -.6, h = Math.round((N + 1.2) * S), a = new Float32Array(w * h), line = new Float32Array(h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [px, py] = f(u0 + (u1 - u0) * x / w, V0 + y / S), X = Math.max(0, Math.min(g.w - 1.001, px)), Y = Math.max(0, Math.min(g.h - 1.001, py)), i = X | 0, j = Y | 0, p = X - i, q = Y - j, k = j * g.w + i; a[y * w + x] = py < 0 || py > g.h - 1 ? 0 : (g.d[k] * (1 - p) + g.d[k + 1] * p) * (1 - q) + (g.d[k + g.w] * (1 - p) + g.d[k + g.w + 1] * p) * q; }
      const t = new Float32Array(w);
      for (let y = 6; y < h - 6; y++) { for (let x = 0; x < w; x++) { let m = 255; for (let d = -1; d <= 1; d++) m = Math.min(m, a[(y + d) * w + x]); const r = Math.min(a[(y - 6) * w + x], a[(y + 6) * w + x]); t[x] = r > 1 ? (r - m) / r : 0; } line[y] = Math.max(0, Math.min(.35, t.slice().sort()[w * .35 | 0])); }
      const D = 41, M = 20, at = (r, d) => line[Math.round((r + (d - M) * .02 - V0) * S)] || 0; let c = Array.from({length:D}, (_, d) => -Math.abs(d - M) * .004), back = [];
      for (let r = 0; r < N; r++) { const n = [], b = []; for (let d = 0; d < D; d++) { let m = -1e9, k = d; for (let e = Math.max(0, d - 6); e <= Math.min(D - 1, d + 6); e++) { const v = c[e] - (d - e) ** 2 * .004; if (v > m) { m = v; k = e; } } n.push(m + at(r, d)); b.push(k); } c = n; back.push(b); }
      total += Math.max(...c); let d = c.indexOf(Math.max(...c)); const o = []; for (let r = N - 1; r >= 0; r--) { o[r] = (d - M) * .02; d = back[r][d]; } return o;
    });
    const at = (o, v) => { const r = Math.max(0, Math.min(N - 1.001, v)), i = r | 0; return o[i] + (o[i + 1] - o[i]) * (r - i); };
    /* 第一次先用追蹤到的格線重算投影，再追蹤一次，斜拍時更準 */
    if (again) { const P = []; for (let r = 1; r < 24; r++) off.forEach((o, i) => { const u = i ? .815 : .5075; P.push([u, r, ...f(u, r + o[r])]); for (const q of [i ? .95 : .375]) P.push([q, r, ...f(q, r + o[r])]); }); const h = fit(P, g.w); if (h) return rows(g, h, false); }
    return Object.assign((u, v) => { const t = Math.max(-1.6, Math.min(1.6, (u - .5075) / .3075)); return f(u, v + at(off[0], v) * (1 - t) + at(off[1], v) * t); }, {score:total});
  }

  /* 單格的對比拉開：背景取中位數、筆畫取最暗的 1.5% */
  function contrast(g0, r) {
    const g = blur(g0, r, 2), q = Float32Array.from(g.d).sort(), bg = q[q.length >> 1], dk = q[q.length * .015 | 0], hi = bg - (bg - dk) * .3, d = new Float32Array(g.d.length);
    for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(1, (g.d[i] - dk) / (hi - dk))) * 255; return {...g, d};
  }
  /* --- 清掉格線與雜點 --- */
  function clean(g, dots = true) {
    const {w, h} = g, d = g.d.slice(), kill = new Uint8Array(w * h), dark = i => g.d[i] < 190;
    for (let y = 0; y < h; y++) for (let x = 0, s = 0; x <= w; x++) if (x === w || !dark(y * w + x)) { if (x - s >= 90) for (let i = s; i < x; i++) kill[y * w + i] = 1; s = x + 1; }
    for (let x = 0; x < w; x++) for (let y = 0, s = 0; y <= h; y++) if (y === h || !dark(y * w + x)) { if (y - s >= 66) for (let i = s; i < y; i++) kill[i * w + x] = 1; s = y + 1; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (kill[y * w + x]) for (let j = Math.max(0, y - 3); j <= Math.min(h - 1, y + 3); j++) for (let i = Math.max(0, x - 3); i <= Math.min(w - 1, x + 3); i++) d[j * w + i] = 255;
    const seen = new Uint8Array(w * h), keep = new Uint8Array(w * h), C = [];
    for (let s = 0; s < d.length; s++) { if (seen[s] || d[s] >= 175) continue; const q = [s]; seen[s] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let a = 0; a < q.length; a++) { const i = q[a], x = i % w, y = i / w | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, n = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[n] && d[n] < 175) { seen[n] = 1; q.push(n); } } }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (q.length < 25 || (bw < 7 && bh > bw * 3.2) || y1 < h * .22 || y0 > h * .85) continue;
      C.push({q, bh, y1}); }
    /* 最高的是數字；矮的只留貼近底線的小數點，其餘是格線碎片 */
    const H = Math.max(0, ...C.map(c => c.bh)), big = C.filter(c => c.bh >= H * .6), base = Math.max(0, ...big.map(c => c.y1));
    for (const {q} of [...big, ...(dots ? C.filter(c => c.bh < H * .35 && Math.abs(c.y1 - base) < H * .2) : [])]) for (const i of q) { const x = i % w, y = i / w | 0; for (let j = Math.max(0, y - 3); j <= Math.min(h - 1, y + 3); j++) for (let k = Math.max(0, x - 3); k <= Math.min(w - 1, x + 3); k++) keep[j * w + k] = 1; }
    for (let i = 0; i < d.length; i++) if (!keep[i]) d[i] = 255; return {w, h, d, count:big.length};
  }

  async function cell(g, f, r, k) {
    const raw = warp(g, f, .365, .69, r + .02, r + .98), c2 = contrast(raw, 2), a = clean(c2), b = clean(c2, false), e = clean(contrast(raw, 1)), D = DEC[k] ?? 1;
    /* 通用辨識（Tesseract）用三種不同的處理方式各讀一次，用來和專用模型核對 */
    const R = await Promise.all([[a, .45], [b, .7], [e, .55]].map(async ([m, q]) => { const {data} = await sched.addJob('recognize', toCanvas(m, 27, q)), t = data.text.replace(/\s/g, ''), d = t.replace(/\D/g, '');
      return d.length > D && d.length < 6 ? String(+d.slice(0, d.length - D)) + (D ? '.' + d.slice(-D) : '') : ''; }));
    const n = {}; R.forEach(x => { if (x) n[x] = (n[x] || 0) + 1; }); const tv = Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
    const nn = look(warp(g, f, .365, .69, r, r + 1)), okay = (D ? new RegExp(`^\\d{1,3}\\.\\d{${D}}$`) : /^\d{2,3}$/).test(nn.text), v = okay ? nn.text : tv;
    /* 兩套辨識一致就採用；不一致時以專用模型為準，但要上下左右稍微錯開再讀四次，五次完全相同而且都很有把握才算數 */
    let sure = okay && n[nn.text] >= 2 && nn.conf > .9; const more = [];
    if (okay && !sure && nn.conf > .9) { for (const [x, y] of [[.008, .06], [-.008, .06], [.008, -.06], [-.008, -.06]]) { const q = look(warp(g, f, .365 + x, .69 + x, r + y, r + 1 + y)); more.push(q); if (q.text !== nn.text || q.conf < .9) break; } sure = more.length === 4 && more.every(q => q.text === nn.text && q.conf > .9) && (tv && n[tv] >= 2 && tv !== nn.text ? Math.min(nn.conf, ...more.map(q => q.conf)) > .97 : true); }
    return {v, sure, dbg:[nn.text, nn.conf, R.join('/'), more.map(q => q.text + ':' + q.conf.toFixed(2)).join('/')], img:toCanvas(warp(g, f, 0, .97, r - .02, r + 1.02), 0, .34).toDataURL('image/jpeg', .85)};
  }
  /* HCO3 是機器由 pH 與 PCO2 算出來的，和公式相差不到 0.5%。pH、PCO2 都確定時，在附近幾列找出與公式吻合的那個數字 */
  const bicarb = (ph, pc) => .03133 * pc * 10 ** (ph - 6.1), near = (v, e) => Math.abs(v - e) < Math.max(e * .008, .1);
  async function hco3(g, f, o, at) {
    const a = o.PH, b = o.PCO2, c = o.HCO3; if (!a.sure || !b.sure) return; const e = bicarb(+a.v, +b.v), fit = t => /^\d{1,2}\.\d$/.test(t) && near(+t, e), hits = [];
    for (const r of [19, 20, 21, 22, 23]) { const q = look(warp(g, f, .365, .69, r, r + 1)); if (q.conf > .8) { if (fit(q.text)) hits.push([r, q.text]); continue; }
      const n = {}; for (const [x, y] of [[.008, .06], [-.008, .06], [.008, -.06], [-.008, -.06]]) { const t = look(warp(g, f, .365 + x, .69 + x, r + y, r + 1 + y)).text; n[t] = (n[t] || 0) + 1; } const t = Object.keys(n).find(t => n[t] >= 3 && fit(t)); if (t) hits.push([r, t]); }
    const hit = hits.length > 1 ? at.ok && hits.find(h => h[0] === at.r) : hits[0]; // HCO3 與 SBC 剛好很接近時，要靠項目名稱分辨
    if (hit) { if (hit[0] !== at.r) o.HCO3 = await cell(g, f, hit[0], 'HCO3'); Object.assign(o.HCO3, {v:hit[1], sure:true, why:''}); }
    else if (c.sure && !near(+c.v, e)) for (const q of [a, b, c]) { q.sure = false; q.why = 'pH、PCO2、HCO3 對不起來'; }
    else if (!near(+c.v, e)) { c.sure = false; c.why = 'HCO3 看不清楚'; }
  }
  /* 項目間的關係：血比容約為血紅素三倍；pH、PCO2、HCO3 需符合酸鹼公式 */
  function cross(o) {
    const n = k => o[k] && o[k].v ? +o[k].v : null, bad = (ks, why) => ks.forEach(k => { if (o[k]) { o[k].sure = false; o[k].why = why; } });
    const hb = n('HB'), ht = n('HCT'), ph = n('PH'), pc = n('PCO2'), hc = n('HCO3');
    if (hb && ht && (ht / hb < 2.6 || ht / hb > 3.4)) bad(['HB','HCT'], 'Hgb 與 Hct 對不起來');
    const e = ph && pc && hc ? Math.abs(hc / bicarb(ph, pc) - 1) : null; if (e > .015 && !o.HCO3.why) bad(['PH','PCO2','HCO3'], 'pH、PCO2、HCO3 對不起來');
    return !!(hb && ht && ht / hb >= 2.6 && ht / hb <= 3.4 && e !== null && e <= .015);
  }
  async function read(src, say = () => {}) {
    say('準備辨識程式（第一次需要下載，約 7 MB）…'); await start();
    say('尋找表格…'); let found = []; const pool = [], g = gray(src, 2600);
    /* 讀整張找項目名稱；先直接讀，再依找到的傾斜程度扶正後重讀，各次找到的表格合併 */
    const scan = async (r, R, k) => {
      let m = norm(g, r, R); if (k) { const d = new Float32Array(m.d.length).fill(255); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const t = y + k * (x - g.w / 2), j = Math.floor(t), q = t - j; if (j >= 0 && j < g.h - 1) d[y * g.w + x] = m.d[j * g.w + x] * (1 - q) + m.d[(j + 1) * g.w + x] * q; } m = {...m, d}; }
      const {data} = await main.recognize(toCanvas(m), {}, {blocks:true, text:false});
      const words = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words))).map(w => ({text:w.text.replace(/^[|\[\]{}()_—~.,:;'"“‘\\\/]+|[|\[\]{}()_—~.,:;'"”’\\\/]+$/g, ''), x0:w.bbox.x0, x1:w.bbox.x1, y:(w.bbox.y0 + w.bbox.y1) / 2 + k * ((w.bbox.x0 + w.bbox.x1) / 2 - g.w / 2), h:w.bbox.y1 - w.bbox.y0}));
      const had = found.length; pool.push(...words); const now = locate(pool, g);
      for (const t of found) if (!now.some(q => Math.abs(q.x - t.x) < t.sy * 3)) now.push(t); found = now; return found.length > had;
    };
    const tilt = () => { const a = found.map(({f}) => { const [x, y] = f(.34, 12), [X, Y] = f(.97, 12); return (Y - y) / (X - x); }).sort((p, q) => p - q); return a.length ? Math.max(-.36, Math.min(.36, a[a.length >> 1])) : 0; };
    await scan(1, 24, 0); if (!found.length) for (const [r, R, k] of [[2, 40, 0], [0, 24, 0], [2, 40, .12], [2, 40, -.12]]) { await scan(r, R, k); if (found.length) break; }
    if (found.length && (await scan(2, 40, tilt()) || found.length < 3 || found.some(t => t.n < 20))) await scan(0, 24, tilt());
    found = neighbours(found, g); found.sort((p, q) => p.x - q.x);
    const out = [];
    for (const {f, score, guess} of found) {
      say(`讀取第 ${out.length + 1} / ${found.length} 組…`); const o = {};
      /* 用左邊的項目名稱決定每個數字在哪一列；有些表格會少列，讀不出名稱時按正常順序，但 HCO3 一定要對上名稱 */
      await main.setParameters({tessedit_pageseg_mode:'7'}); const seen = {}, where = {};
      const name = async r => { if (!(r in seen)) { seen[r] = null; for (const [m, q] of [[contrast(warp(g, f, .03, .352, r + .04, r + .96), 1), .5], [norm(warp(g, f, .03, .352, r + .04, r + .96), 2, 40), .4]]) { const t = label((await main.recognize(toCanvas(m, 20, q))).data.text.replace(/\s/g, '')); if (t) { seen[r] = t; break; } } } return seen[r]; };
      for (const k of Object.keys(NEED)) { const e = ROWS.indexOf(k), n = await name(e); if (n === k) where[k] = {r:e, ok:true}; else if (!n && k !== 'HCO3' && score > 3) where[k] = {r:e, ok:true}; else { const d = [-1, -2, 1]; let hit = null; for (const q of d) if (await name(e + q) === k) { hit = e + q; break; }
          /* BE-ECF 的下一列一定是 HCO3 */
          if (hit === null && k === 'HCO3') for (const q of [0, -1, -2]) if (await name(e + q - 1) === 'BEECF') { hit = e + q; break; }
          if (hit === null && k === 'HCO3') { const [x, y, z] = [e - 1, e, e + 1].map(r => look(warp(g, f, .365, .69, r, r + 1))); if (x.conf > .9 && y.conf > .9 && z.conf > .95 && /^\d{2,4}\.\d$/.test(z.text) && +z.text > 55 && /^\d{1,2}\.\d$/.test(y.text) && Math.abs(+x.text) < 20) hit = e; }
          where[k] = {r:hit ?? e, ok:hit !== null}; } }
      await Promise.all(Object.keys(NEED).map(async k => { o[k] = await cell(g, f, where[k].r, k); if (!where[k].ok) { o[k].sure = false; o[k].why = '項目名稱對不上'; } }));
      await hco3(g, f, o, where.HCO3); const fits = cross(o);
      /* 推算出來的表格：名稱對上五個以上，或 Hgb/Hct 與酸鹼公式都吻合（代表列沒有對錯），才採用 */
      if (guess && !fits && Object.keys(NEED).filter(k => seen[where[k].r] === k).length < 5) continue;
      const times = {}, temps = {}; const hd = warp(g, f, -.02, 1.02, -2.5, .05); await main.setParameters({tessedit_pageseg_mode:'6'});
      for (const [m, q] of [[norm(hd, 1, 40), .6], [contrast(hd, 1), .5], [norm(hd, 2, 40), .45], [hd, .4], [norm(hd, 3, 30), .35]]) { const t = (await main.recognize(toCanvas(m, 10, q))).data.text;
        const q1 = /20\d\d\D?\d\d\D?\d\d\s*([01]\d|2[0-3])[:.]?([0-5]\d)(?!\d)/.exec(t), v1 = q1 && q1[1] + ':' + q1[2]; if (v1) times[v1] = (times[v1] || 0) + 1;
        const q2 = /(\d{2})[.,]?(\d{2})\s*d/i.exec(t); if (q2) { const v = String(+(q2[1] + '.' + q2[2])); temps[v] = (temps[v] || 0) + 1; } }
      await main.setParameters({tessedit_pageseg_mode:'11'});
      /* 通用辨識：讀到指定次數以上，而且比其他讀法多，才算數 */
      const agree = (c, n) => { const q = Object.entries(c).sort((a, b) => b[1] - a[1]); return q.length && q[0][1] >= n && (!q[1] || q[0][1] >= q[1][1] * 3) ? q[0][0] : ''; };
      /* 時間以專用模型為準；另一套辨識若兩次以上讀成別的時間，就留空 */
      let time = await clock(g, f, agree(times, 3)); if (Object.entries(times).some(([t, n]) => t !== time && n > 1)) time = '';
      /* 溫度同樣以專用模型為準；模型讀不出來時，通用辨識要三次以上一致 */
      let temp = await degrees(g, f); if (!temp) temp = agree(temps, 3); else if (Object.entries(temps).some(([t, n]) => t !== temp && n > 1)) temp = '';
      out.push({time, temp, head:toCanvas(warp(g, f, -.02, 1.02, -2.4, .05), 0, .34).toDataURL('image/jpeg', .85), cells:Object.fromEntries(Object.entries(o).map(([k, c]) => [NEED[k], c]))});
    }
    return out;
  }
  return {read, start, stop};
})();
