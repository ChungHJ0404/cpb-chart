/* 從血氣畫面的照片讀出數字。全部在這台裝置上執行，照片不會上傳、也不會保存。
   做法：整張辨識找出項目名稱 → 推算表格位置並拉正 → 逐格辨識數字三次 → 交叉核對。看不準的留空。 */
const GasOCR = (() => {
  const BASE = new URL('ocr/', document.baseURI).href;
  /* 表格由上而下的列（含標題列）；小數位數固定，用來補回漏認的小數點 */
  const ROWS = ['TEST','BLOOD','HB','HCT','PCO2','PH','PO2','SO2','CHEM','CA','CL','GLU','K','LAC','MG','NA','CALC','A','AA','BEB','BEECF','HCO3','PF','SBC'];
  const NEED = {HB:'hgb', HCT:'hct', PCO2:'pco2', PH:'ph', PO2:'po2', SO2:'svO2', CA:'ca2', K:'k', LAC:'lac', NA:'na', HCO3:'hco3'}, DEC = {PH:3, CA:2, K:2, HCT:0};
  const UNIT = {HB:'g', PCO2:'hg', PO2:'hg', CA:'mol', CL:'mol', GLU:'mg', K:'mol', LAC:'mol', MG:'mol', NA:'mol', A:'hg', BEB:'mol', BEECF:'mol', HCO3:'mol', PF:'hg', SBC:'mol'};
  const W = 900, RH = 104, XL = 308 / W, XU = 877 / W;
  let sched = null, main = null;
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('辨識程式下載失敗，請確認網路')); }; document.head.append(s); });
  async function start() {
    if (sched) return;
    if (!window.Tesseract) await script(BASE + 'tesseract.min.js');
    const mk = async p => { const w = await Tesseract.createWorker('eng', 1, {workerPath:BASE + 'worker.min.js', corePath:BASE + 'tesseract-core-simd-lstm.wasm.js', langPath:BASE, workerBlobURL:false, cacheMethod:'none'}); await w.setParameters(p); return w; };
    const digits = {tessedit_pageseg_mode:'7', tessedit_char_whitelist:'0123456789.-'}, s = Tesseract.createScheduler();
    const [m, a, b] = await Promise.all([mk({tessedit_pageseg_mode:'11'}), mk(digits), mk(digits)]); s.addWorker(a); s.addWorker(b); main = m; sched = s;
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
  function locate(words, g) {
    const L = words.map(w => ({...w, k:label(w.text)})).filter(w => w.k && !(w.k === 'CALC' && words.some(q => /^CHEM/i.test(q.text) && Math.abs(q.y - w.y) < w.h && q.x0 > w.x1 && q.x0 - w.x1 < w.h * 3))), right = L.filter(w => !['BLOOD','CHEM','CALC'].includes(w.k)).sort((a, b) => a.x1 - b.x1), groups = [];
    for (const w of right) { const G = groups.at(-1); if (G && w.x1 - G.at(-1).x1 < g.w * .05) G.push(w); else groups.push([w]); }
    const out = [];
    for (const G0 of groups) {
      if (new Set(G0.map(w => w.k)).size < 4) continue;
      /* 以中位數斜率配出「列 → 位置」的直線，剔除認錯的名稱 */
      const pts = G0.map(w => ({v:ROWS.indexOf(w.k) + .5, x:w.x1, y:w.y, w})); let best = null;
      for (const a of pts) for (const b of pts) { if (b.v - a.v < 3) continue; const sy = (b.y - a.y) / (b.v - a.v), sx = (b.x - a.x) / (b.v - a.v); if (sy < 6 || Math.abs(sx) > sy * .6) continue; const inl = pts.filter(p => Math.abs(a.y + (p.v - a.v) * sy - p.y) < sy * .4 && Math.abs(a.x + (p.v - a.v) * sx - p.x) < sy * .9); if (!best || inl.length > best.inl.length) best = {inl, sy, sx, a}; }
      if (!best || best.inl.length < 4) continue;
      const {sy, sx, a} = best, U = words.map(w => ({...w, u:unit(w.text)})).filter(w => w.u && w.x1 > a.x + sy * 2 && w.x1 < a.x + sy * 11);
      let bs = null;
      for (let s = -.3; s <= .3; s += .01) { const m = [], seen = new Set(); for (const w of U) { const dx = w.x1 - (a.x + (w.y - a.y) / sy * sx), v = a.v + (w.y - s * dx - a.y) / sy, r = Math.floor(v), k = ROWS[r]; if (k && UNIT[k] === w.u && Math.abs(v - r - .5) < .35) { m.push({v:r + .5, x:w.x1, y:w.y, dx, e:Math.abs(v - r - .5)}); seen.add(r); } }
        const sc = seen.size - m.reduce((t, q) => t + q.e, 0) * .5 - Math.abs(s); if (!bs || sc > bs.sc) bs = {sc, m}; }
      if (!bs || bs.m.length < 3) continue;
      const md = bs.m.map(q => q.dx).sort((p, q) => p - q)[bs.m.length >> 1], um = bs.m.filter(q => Math.abs(q.dx - md) < sy * 1.2); if (um.length < 3) continue;
      let P = [...best.inl.map(p => [XL, p.v, p.x, p.y]), ...um.map(p => [XU, p.v, p.x, p.y])], f = fit(P, g.w); if (!f) continue;
      for (let i = 0; i < 3; i++) { const Q = P.filter(([u, v, x, y]) => { const [X, Y] = f(u, v); return Math.abs(Y - y) < sy * .22 && Math.abs(X - x) < sy * .5; }); if (Q.length < 6 || Q.length === P.length) break; P = Q; f = fit(P, g.w); }
      if (f) out.push({f, sy, x:a.x, n:P.length});
    }
    return out.sort((p, q) => p.x - q.x);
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
    const raw = warp(g, f, .365, .69, r + .02, r + .98), c2 = contrast(raw, 2), a = clean(c2), b = clean(c2, false), e = clean(contrast(raw, 1)), D = DEC[k] ?? 1; let odd = false;
    /* 三種不同的處理方式各讀一次，三次相同才算數 */
    const R = await Promise.all([[a, .45], [b, .7], [e, .55]].map(async ([m, q]) => { const {data} = await sched.addJob('recognize', toCanvas(m, 27, q)), t = data.text.replace(/\s/g, ''), d = t.replace(/\D/g, ''), dot = /\.(\d+)$/.exec(t); if (dot && dot[1].length !== D) odd = true;
      return d.length > D && d.length < 6 ? String(+d.slice(0, d.length - D)) + (D ? '.' + d.slice(-D) : '') : ''; }));
    const n = {}; R.forEach(x => { if (x) n[x] = (n[x] || 0) + 1; }); const v = Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
    if (a.count > v.replace('.', '').length) odd = true; // 看得到的字比讀出來的多
    return {v, sure:n[v] === 3 && !odd, img:toCanvas(warp(g, f, 0, .97, r - .02, r + 1.02), 0, .34).toDataURL('image/jpeg', .85)};
  }
  /* 項目間的關係：血比容約為血紅素三倍；pH、PCO2、HCO3 需符合酸鹼公式 */
  function cross(o) {
    const n = k => o[k] && o[k].v ? +o[k].v : null, bad = (ks, why) => ks.forEach(k => { if (o[k]) { o[k].sure = false; o[k].why = why; } });
    const hb = n('HB'), ht = n('HCT'), ph = n('PH'), pc = n('PCO2'), hc = n('HCO3');
    if (hb && ht && (ht / hb < 2.6 || ht / hb > 3.4)) bad(['HB','HCT'], 'Hgb 與 Hct 對不起來');
    if (ph && pc && hc && Math.abs(.0312 * pc * 10 ** (ph - 6.1) / hc - 1) > .04) bad(['PH','PCO2','HCO3'], 'pH、PCO2、HCO3 對不起來');
  }
  async function read(src, say = () => {}) {
    say('準備辨識程式（第一次需要下載，約 7 MB）…'); await start();
    say('尋找表格…'); let found = [], g = gray(src, 2600);
    for (const [r, R] of [[1, 24], [2, 40], [0, 24]]) { const {data} = await main.recognize(toCanvas(norm(g, r, R)), {}, {blocks:true, text:false}); const words = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words))).map(w => ({text:w.text.replace(/^[|\[\]{}()_—~.,:;'"“‘\\\/]+|[|\[\]{}()_—~.,:;'"”’\\\/]+$/g, ''), x0:w.bbox.x0, x1:w.bbox.x1, y:(w.bbox.y0 + w.bbox.y1) / 2, h:w.bbox.y1 - w.bbox.y0}));
      const F = locate(words, g); if (F.length > found.length || (F.length === found.length && F.reduce((s, x) => s + x.n, 0) > found.reduce((s, x) => s + x.n, 0))) found = F; else if (found.length && F.length === found.length) break; }
    const out = [];
    for (const {f} of found) {
      say(`讀取第 ${out.length + 1} / ${found.length} 組…`); const o = {};
      await Promise.all(Object.keys(NEED).map(async k => { o[k] = await cell(g, f, ROWS.indexOf(k), k); }));
      cross(o);
      let tp = null; const times = {}; const hd = warp(g, f, -.02, 1.02, -2.5, .05); await main.setParameters({tessedit_pageseg_mode:'6'});
      for (const [m, q] of [[norm(hd, 1, 40), .6], [contrast(hd, 1), .5], [norm(hd, 2, 40), .45]]) { const t = (await main.recognize(toCanvas(m, 10, q))).data.text;
        const q1 = /20\d\d\D?\d\d\D?\d\d\s*([01]\d|2[0-3])[:.]?([0-5]\d)(?!\d)/.exec(t); if (q1) { const v = q1[1] + ':' + q1[2]; times[v] = (times[v] || 0) + 1; } tp = tp || /(\d{2})[.,]?(\d{2})\s*d/i.exec(t); }
      await main.setParameters({tessedit_pageseg_mode:'11'});
      out.push({time:Object.keys(times).length === 1 && Object.values(times)[0] > 1 ? Object.keys(times)[0] : '', temp:tp ? String(+(tp[1] + '.' + tp[2])) : '', head:toCanvas(warp(g, f, -.02, 1.02, -2.4, .05), 0, .34).toDataURL('image/jpeg', .85), cells:Object.fromEntries(Object.entries(o).map(([k, c]) => [NEED[k], c]))});
    }
    return out;
  }
  return {read, start, stop};
})();
