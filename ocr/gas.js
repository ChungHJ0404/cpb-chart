/* 從血氣畫面的照片讀出數字。全部在這台裝置上執行，照片不會上傳、也不會保存。
   做法：估出螢幕傾斜並扶正 → 掃描一次找出項目名稱 → 用表格的橫線與直線把每一組對齊 → 小型模型逐格讀數字，
   稍微錯開讀三次都相同才採用，否則多次投票、再請通用辨識核對 → 項目之間交叉核對。看不準的留空。 */
const GasOCR = (() => {
  const BASE = new URL('ocr/', document.baseURI).href;
  /* 表格由上而下的列（含標題列）；小數位數固定，用來補回漏認的小數點 */
  const ROWS = ['TEST','BLOOD','HB','HCT','PCO2','PH','PO2','SO2','CHEM','CA','CL','GLU','K','LAC','MG','NA','CALC','A','AA','BEB','BEECF','HCO3','PF','SBC'];
  const NEED = {HB:'hgb', HCT:'hct', PCO2:'pco2', PH:'ph', PO2:'po2', SO2:'svO2', CA:'ca2', K:'k', LAC:'lac', NA:'na', HCO3:'hco3'}, DEC = {PH:3, CA:2, K:2, HCT:0};
  const UNIT = {HB:'g', PCO2:'hg', PO2:'hg', CA:'mol', CL:'mol', GLU:'mg', K:'mol', LAC:'mol', MG:'mol', NA:'mol', A:'hg', BEB:'mol', BEECF:'mol', HCO3:'mol', PF:'hg', SBC:'mol'};
  const W = 900, RH = 104, XL = 308 / W, XU = 877 / W;
  let net = null, clockNet = null, tempNet = null, wasm = null;
  /* --- 專門看血氣數字的小型模型（卷積網路 + CTC），與 Tesseract 互相核對 --- */
  const NH = 48, NW = 140, CH = '0123456789.-', LAYERS = [[3,3,1,16],[3,3,16,32],[3,3,32,48],[3,3,48,64],[3,3,64,80],[1,5,80,80],[1,3,80,13]], POOL = [[2,2],[2,1],[2,1],[2,1]];
  /* 卷積的核心運算，以 WebAssembly SIMD 執行（原始碼與說明見 LICENSES.txt），比一般寫法快約十倍 */
  const CONV = 'AGFzbQEAAAABEAFgDH9/f39/f39/f39/fwADAgEABQMBAFAHEQIEY29udgAABm1lbW9yeQIACvYEAfMEAgZ7D38gBSAHQX5xaiEYIAQgCkEBdGogBmtBAWohFwNAIAkgHkoEQCACIB5BAnRqKgIA/RMhDiABIAYgHmwgCGwgB2xBAnRqIRZBACEgA0AgFyAgSgRAIAMgFyAebCAgaiAFbEECdGohFSAKICBrIhJBACASQQBOGyESIAYgBCAKaiAgayITIAYgE0gbIRRBACEfA0AgBSAfSgRAIA4iDCEQIAwiDSERIBIhEwNAIBMgFEgEQCAWIAggE2wgB2xBAnRqIRwgACATICBqIAprIBhsIB9qQQJ0aiEbQQAhGgNAIAggGkoEQEEAIR0DQCAdIAdBAnRJBEAgHP0JAgAhDyAcQQRqIRwgDCAPIBsgHWoiGf0ABAD95gH95AEhDCAQIA8gGf0ABBD95gH95AEhECANIA8gGf0ABCD95gH95AEhDSARIA8gGf0ABDD95gH95AEhESAdQQRqIR0MAQsLIBsgBCAYbEECdGohGyAaQQFqIRoMAQsLIBNBAWohEwwBCwsgCwRAIBD9DAAAAAAAAAAAAAAAAAAAAAD96QEhECAR/QwAAAAAAAAAAAAAAAAAAAAA/ekBIREgDP0MAAAAAAAAAAAAAAAAAAAAAP3pASEMIA39DAAAAAAAAAAAAAAAAAAAAAD96QEhDQsgFSAfQQJ0aiETIB9BEGogBUwEQCATIAz9CwQAIBMgEP0LBBAgEyAN/QsEICATIBH9CwQwBUEAIAz9CwQAQRAgEP0LBABBICAN/QsEAEEwIBH9CwQAIBNBACAFIB9rQQJ0/AoAAAsgH0EQaiEfDAELCyAgQQFqISAMAQsLIB5BAWohHgwBCwsL'; let top = 64;
  async function loadNet(file) {
    const r = await fetch(BASE + file); if (!r.ok) throw new Error('辨識程式下載失敗，請確認網路'); const dv = new DataView(await r.arrayBuffer()); let o = 0;
    const take = n => { const k = dv.getFloat32(o, true); o += 4; const a = new Float32Array(n); for (let i = 0; i < n; i++, o += 2) a[i] = dv.getInt16(o, true) * k; return a; };
    return LAYERS.map(s => { const [kh, kw, ci, co] = s, w = take(kh * kw * ci * co), b = take(co), at = top, F = new Float32Array(wasm.memory.buffer, at, w.length + co); let n = 0; top += F.byteLength + 15 & ~15;
      for (let c = 0; c < co; c++) for (let y = 0; y < kh; y++) for (let i = 0; i < ci; i++) for (let x = 0; x < kw; x++) F[n++] = w[((y * kw + x) * ci + i) * co + c]; F.set(b, n); return {s, w:at, b:at + n * 4}; });
  }
  function forward(x, net) { // x: NH×NW，回傳每個橫向位置的機率
    let h = NH, w = NW, d = x; const buf = wasm.memory.buffer;
    net.forEach(({s:[kh, kw, ci, co], w:K, b}, L) => {
      const py = L < 4 ? 1 : 0, px = kw >> 1, H = h + 2 * py - kh + 1, pw = w + 2 * px, e = new Float32Array(buf, top, ci * h * pw), at = top + e.byteLength + 79 & ~15, o = new Float32Array(buf, at, co * H * w); e.fill(0);
      for (let i = 0; i < ci * h; i++) e.set(d.subarray(i * w, (i + 1) * w), i * pw + px); // 左右先補 0，內圈就不用判斷邊界
      wasm.conv(top, K, b, at, h, w, kh, kw, ci, co, py, L < 6 ? 1 : 0); h = H; d = o;
      if (POOL[L]) { const [a, e] = POOL[L], h2 = h / a | 0, w2 = w / e | 0, p = new Float32Array(co * h2 * w2); let n = 0; for (let c = 0; c < co; c++) for (let y = 0; y < h2; y++) { const q = (c * h + y * a) * w; for (let X = 0; X < w2; X++) { const i = q + X * e; let m = o[i] > o[i + w] ? o[i] : o[i + w]; if (e > 1) { if (o[i + 1] > m) m = o[i + 1]; if (o[i + w + 1] > m) m = o[i + w + 1]; } p[n++] = m; } } d = p; h = h2; w = w2; }
      else d = o.slice();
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
  /* 讀標題列的「時:分」與溫度 */
  async function seek(g, f, use, valid, places, hint) {
    for (const [u, v] of places) {
      await pause(); const a = [warp(g, f, u - 36 / W, u + 225 / W, v - 31 / RH, v + 135 / RH, 261, 166)], n = {}, all = {}; let seen = false, low = 1, hits = 0;
      const at = (x, y, b = 0) => { a[b] ||= blur(a[0], b, 2); return look(crop(a[b], 36 + x, 31 + y, 189, 104), use); };
      /* 稍微錯開讀五次，三次以上相同、沒有別的讀法才採用；五次都相同而且把握都高，就不必再請通用辨識核對 */
      for (const [x, y] of [[0, 0], [9, 10], [-9, 10], [9, -10], [-9, -10]]) { const q = at(x, y); if (!valid(q.text, u, v)) { if (!x && !y && !q.text) { const r = at(0, 10); if (!r.text) break; } continue; } seen = true; if (q.conf > .5) { n[q.text] = (n[q.text] || 0) + 1; hits++; low = Math.min(low, q.conf); } }
      const [t, more] = Object.keys(n); if (t && !more && n[t] >= 3) { hint.strong = hits === 5 && low > .7; hint.row = v; return t; }
      if (!seen) continue;
      /* 看得到像樣的讀法但不夠一致：換更多位置與柔化程度再投票 */
      for (const b of [0, 1, 2]) { await pause(); for (const y of [-16, -8, 0, 8, 16]) for (const x of [-18, -9, 0, 9, 18]) { const q = at(x, y, b); if (valid(q.text, u, v) && q.conf > .3) { const c = all[q.text] ??= [0, 0]; c[0]++; if (q.conf > .5) c[1]++; } } }
      const [p, q] = Object.entries(all).sort((p, q) => q[1][1] - p[1][1] || q[1][0] - p[1][0]); if (!p) continue;
      if (p[1][1] >= 3 && (!q || q[1][0] * 4 <= p[1][1])) { hint.row = v; return p[0]; } if (p[1][0] >= 3 && (!q || q[1][0] * 3 <= p[1][0])) { hint.weak ??= p[0]; hint.at ??= v; }
    }
    return '';
  }
  /* 左右對齊之後位置是固定的。少一列計算值的表格，名稱欄較窄、標題整個右移；沒有 TEMPP 的表格，時間會低一列 */
  const clock = async (g, f, hint) => (await seek(g, f, clockNet, t => /^([01]\d|2[0-3])\.[0-5]\d$/.test(t), [[.6, -2], [.68, -2], [.6, -1], [.68, -1]], hint)).replace('.', ':');
  /* 時間那一行的字露出多高（完整時 40–46 點）。網頁往下捲、上緣被瀏覽器的書籤列蓋住時會變矮；一個字都看不到時為 0，量不出來時為 -1。
     一個字一個字量再取中間值，旁邊的框線、斜線和雜點就不會影響。露出六成以上才讀：再少的話 3 和 5、6 和 8 的下半截幾乎一樣，會看錯 */
  const SEEN = 27, WHOLE = 36;
  function shown(g, f, v = -2, u = .46) {
    const m = blur(warp(g, f, u, .8, v - .5, v + 1.1), 1, 2, 0), {w, h} = m, b = blur(m, 20, 2, 0).d, q = Float32Array.from(m.d, (x, i) => x / b[i]), z = q.slice(108 * w, 130 * w).sort(), ink = z[z.length * .03 | 0], paper = z[z.length * .6 | 0]; if (ink > paper * .87) return 0;
    const M = Uint8Array.from(q, x => x < paper - (paper - ink) * .35), many = y => { let n = 0; for (let x = 0; x < w; x++) n += M[y * w + x]; return n; }; let r = 114; for (let y = 115; y < 130; y++) if (many(y) > many(r)) r = y;
    const top = [], end = [], mid = a => a.sort((p, q) => p - q)[a.length >> 1];
    for (let x = 0; x < w; x++) { if (M[r * w + x] !== 1) continue; let a = r, c = r; const todo = [r * w + x]; M[todo[0]] = 2; // 從字的下半部出發，把連在一起的筆畫走完
      while (todo.length) { const p = todo.pop(), y = p / w | 0, k = p % w; a = Math.min(a, y); c = Math.max(c, y); for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, k - 1); i <= Math.min(w - 1, k + 1); i++) if (M[j * w + i] === 1) { M[j * w + i] = 2; todo.push(j * w + i); } }
      if (c - a >= 10 && c - a < 55) { top.push(a); end.push(c); } }
    return top.length ? mid(end) - mid(top) + 1 : -1;
  }
  /* 換了電腦、字型或版面，固定位置讀不到，但通用辨識多次讀到同一個時間：放大範圍、加上較窄的字寬再找 */
  async function clockWide(g, f) {
    const valid = q => q.conf > .5 && /^([01]\d|2[0-3])\.[0-5]\d$/.test(q.text);
    for (const w of [.175, .21]) for (const v of [-2, -1.8, -2.2, -1.6, -1, -2.4, -1.2]) { await pause(); for (let u = .46; u < .75; u += .015) {
      const at = (a, b) => look(warp(g, f, u + a, u + a + w, v + b, v + b + 1, 189, 104), clockNet), q = at(0, 0); if (!valid(q)) continue;
      const n = {[q.text]:1}; for (const [a, b] of [[.008, .04], [-.008, .04], [.008, -.04], [-.008, -.04]]) { const r = at(a, b); if (valid(r)) n[r.text] = (n[r.text] || 0) + 1; }
      if (n[q.text] >= 3 && Object.keys(n).length === 1) return [q.text.replace('.', ':'), v]; } }
    return ['', 0];
  }
  /* 溫度（TEMPP 36.00 deg C）。數字被照片邊緣切掉時不讀 */
  async function degrees(g, f, hint) {
    const whole = (u, v) => [f(u + .015, v + .5), f(u + .195, v + .5)].every(([x, y]) => x >= 0 && y >= 0 && x <= g.w && y <= g.h);
    const t = await seek(g, f, tempNet, (t, u, v) => /^\d\d\.\d\d$/.test(t) && +t >= 10 && +t <= 42 && whole(u, v), [[.24, -.97], [.32, -.97]], hint); return t && String(+t);
  }
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('辨識程式下載失敗，請確認網路')); }; document.head.append(s); });
  let crew = null, starting = null;
  const start = () => crew ? Promise.resolve() : starting ||= (async () => {
    if (!window.Tesseract) await script(BASE + 'tesseract.min.js');
    if (!wasm) wasm = (await WebAssembly.instantiate(Uint8Array.from(atob(CONV), c => c.charCodeAt(0)))).instance.exports;
    const mk = () => Tesseract.createWorker('names-1', 1, {workerPath:BASE + 'worker.min.js', corePath:BASE + 'tesseract-core-simd-lstm.wasm.js', langPath:BASE, workerBlobURL:false, cacheMethod:'none'});
    const nets = async () => { net ||= await loadNet('digits-3.bin'); clockNet ||= await loadNet('times-2.bin'); tempNet ||= await loadNet('temps-1.bin'); };
    const [a, b, c] = await Promise.all([mk(), mk(), mk(), nets()]); crew = {idle:[a, b, c], all:[a, b, c], wait:[]};
  })().finally(() => { starting = null; });
  async function stop() { const c = crew; crew = null; if (!c) return; c.over = true; for (const j of c.wait.splice(0)) j.no(new Error('已取消')); await Promise.all(c.all.map(w => w.terminate())); }
  /* 三個 Tesseract 同時工作：誰有空誰接下一件。mode 是版面模式，chars 是限定的字元 */
  function ocr(c, canvas, mode, chars = '', out = {text:true}) {
    return new Promise((ok, no) => { if (c.over) return no(new Error('已取消')); c.wait.push({canvas, mode, chars, out, ok, no}); next(c); });
  }
  function next(c) {
    if (c.over || !c.wait.length || !c.idle.length) return; const j = c.wait.shift(), w = c.idle.pop(), key = j.mode + j.chars;
    (async () => { if (w.key !== key) { await w.setParameters({tessedit_pageseg_mode:j.mode, tessedit_char_whitelist:j.chars, tessedit_do_invert:'0'}); w.key = key; } return (await w.recognize(j.canvas, {}, j.out)).data; })().then(j.ok, j.no).finally(() => { c.idle.push(w); next(c); });
  }

  const pause = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); }); // 讓畫面更新、把下一件工作分出去

  /* --- 影像 --- */
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), {width:w, height:h});
  function gray(src, max) {
    const w0 = src.width, h0 = src.height, k = Math.min(max / Math.max(w0, h0), 2), w = Math.round(w0 * k), h = Math.round(h0 * k), c = canvas(w, h), x = c.getContext('2d', {willReadFrequently:true});
    x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); const p = x.getImageData(0, 0, w, h).data, d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = p[i * 4] * .299 + p[i * 4 + 1] * .587 + p[i * 4 + 2] * .114; return {d, w, h};
  }
  /* 一次水平、一次垂直的平均。e = 1 時最邊緣的一點會多算一份，影像會有淡淡的直條；讀數字的模型就是用這樣的影像訓練的，不能改。要量尺寸時用 e = 0（正確的平均） */
  function box(d, w, h, r, e = 1) {
    const t = new Float32Array(d.length), o = new Float32Array(d.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { const b = y * w; let s = d[b] * (r + e); for (let i = 0; i < r; i++) s += d[b + Math.min(w - 1, i)]; for (let x = 0; x < w; x++) { s += d[b + Math.min(w - 1, x + r)]; t[b + x] = s / n; s -= d[b + Math.max(0, x - r)]; } }
    const s = new Float64Array(w); for (let x = 0; x < w; x++) s[x] = t[x] * (r + e); for (let i = 0; i < r; i++) { const a = Math.min(h - 1, i) * w; for (let x = 0; x < w; x++) s[x] += t[a + x]; }
    for (let y = 0; y < h; y++) { const a = Math.min(h - 1, y + r) * w, b = Math.max(0, y - r) * w, q = y * w; for (let x = 0; x < w; x++) { s[x] += t[a + x]; o[q + x] = s[x] / n; s[x] -= t[b + x]; } }
    return o;
  }
  const blur = (g, r, n = 3, e = 1) => { let d = g.d; for (let i = 0; i < n; i++) d = box(d, g.w, g.h, r, e); return {...g, d}; };
  function norm(g, r, R) { const a = r ? blur(g, r, 2) : g, b = blur(a, R, 2).d, o = new Float32Array(a.d.length); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(1, (a.d[i] / b[i] - .55) / .45)) * 255; return {...g, d:o}; }
  function toCanvas(g, pad = 0, k = 1) { const c = canvas(g.w + pad * 2, g.h + pad * 2), x = c.getContext('2d'), im = x.createImageData(g.w, g.h), px = new Uint32Array(im.data.buffer); for (let i = 0; i < g.d.length; i++) { const v = g.d[i], q = v <= 0 ? 0 : v >= 255 ? 255 : v + .5 | 0; px[i] = 0xff000000 | q << 16 | q << 8 | q; }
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
  /* 把表格的一塊拉正。edge 只在給人看的圖使用：照片外的地方填這個灰階，不把邊緣拉長 */
  function warp(g, f, u0, u1, v0, v1, w = Math.round((u1 - u0) * W), h = Math.round((v1 - v0) * RH), edge) {
    const d = new Float32Array(w * h), S = 16, su = (u1 - u0) / w, sv = (v1 - v0) / h, mx = g.w - 1.001, my = g.h - 1.001; let n = 0;
    for (let y = 0; y < h; y++) { const v = v0 + y * sv; let [ax, ay] = f(u0, v);
      for (let x = 0; x < w; x += S) { const [bx, by] = f(u0 + (x + S) * su, v), dx = (bx - ax) / S, dy = (by - ay) / S, e = Math.min(S, w - x); // 每 16 點算一次位置，中間用內插
        for (let i = 0; i < e; i++) { const px = ax + dx * i, py = ay + dy * i, X = px < 0 ? 0 : px > mx ? mx : px, Y = py < 0 ? 0 : py > my ? my : py, k = X | 0, j = Y | 0, a = X - k, b = Y - j, q = j * g.w + k; d[n++] = (g.d[q] * (1 - a) + g.d[q + 1] * a) * (1 - b) + (g.d[q + g.w] * (1 - a) + g.d[q + g.w + 1] * a) * b; if (edge && (X !== px || Y !== py)) d[n - 1] = edge; }
        ax = bx; ay = by; } }
    return {d, w, h};
  }
  const show = (g, f, u0, u1, v0, v1, k) => toCanvas(warp(g, f, u0, u1, v0, v1, undefined, undefined, 215), 0, k);
  function crop(a, x, y, w, h) { const d = new Float32Array(w * h); for (let j = 0; j < h; j++) d.set(a.d.subarray((y + j) * a.w + x, (y + j) * a.w + x + w), j * w); return {d, w, h}; }

  /* --- 找表格 --- */
  function label(t) {
    t = t.toUpperCase().replace(/[^A-Z0-9+\-\/%]/g, '');
    for (const [k, r] of [['PF',/^P[O0]2\/F/],['PCO2',/^PC[O0]2/],['PO2',/^P[O0]2/],['SO2',/^S[O0]2/],['HCO3',/^HC[O0]3/],['HCT',/^HCT/],['HB',/^HB$/],['PH',/^PH$/],['CHEM',/^CHEM/],['CALC',/^CALCUL/],['BLOOD',/^BLOOD/],['GLU',/^GLU/],['LAC',/^LAC/],['CA',/^CA\+/],['MG',/^MG\+/],['NA',/^NA\+/],['K',/^K\+/],['CL',/^CL-?$/],['BEECF',/^BE-?E/],['BEB',/^BE-?B/],['SBC',/^SBC/],['TEST',/^TEST$/]]) if (r.test(t)) return k;
    return null;
  }
  const unit = t => /mm?h[gq9]/i.test(t) ? 'hg' : /mmo/i.test(t) ? 'mol' : /^m?g\/d/i.test(t) ? (/^m/i.test(t) ? 'mg' : 'g') : null;
  function curve(P) { const m = P.reduce((s, p) => s + p[0], 0) / P.length, A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; for (const [v, y] of P) { const r = [1, v - m, (v - m) ** 2 / 20]; for (let i = 0; i < 3; i++) { b[i] += r[i] * y; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } } A[2][2] += .02; const c = solve(A, b); return c && (v => c[0] + c[1] * (v - m) + c[2] * (v - m) ** 2 / 20); }
  function locate(words, g, flat) {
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
      /* 每一列往右傾斜多少：已經估出螢幕的傾斜時，只在附近找 */
      const X0 = a.x - g.w / 2, mid = flat ? flat.a + flat.b * (a.y - g.h / 2 - flat.a * X0) / (1 + flat.b * X0) : 0, span = flat ? .07 : .36, cand = [];
      for (let s = mid - span; s <= mid + span; s += .01) { let m = []; for (const w of U) { let hit = null; for (let r = 2; r < 24; r++) { if (UNIT[ROWS[r]] !== w.u) continue; const dx = w.x1 - fx(r + .5), h = pitch(r + .5); if (dx < h * 1.5 || dx > h * 11) continue; const e = Math.abs(fy(r + .5) + s * dx - w.y) / h; if (e < .35 && (!hit || e < hit.e)) hit = {v:r + .5, x:w.x1, y:w.y, dx, h, e}; } if (hit) m.push(hit); }
        /* 右邊可能混到下一欄的單位：依距離分群，取最靠近的一群 */
        m.sort((p, q) => p.dx / p.h - q.dx / q.h); const C = []; for (const q of m) { const c = C.at(-1); if (c && q.dx / q.h - c.at(-1).dx / c.at(-1).h < .7) c.push(q); else C.push([q]); } const big = Math.max(0, ...C.map(c => c.length)); m = C.find(c => c.length >= 3 && c.length >= big * .5) || [];
        cand.push({s, m, sc:new Set(m.map(q => q.v)).size - m.reduce((t, q) => t + q.e, 0) / Math.max(1, m.length) * 4 - Math.abs(s - mid)}); }
      cand.sort((p, q) => q.sc - p.sc); const pick = []; for (const c of cand) if (c.m.length >= 3 && pick.length < 5 && pick.every(q => Math.abs(q.s - c.s) > .035)) pick.push(c);
      let top = null;
      for (const bs of pick) {
        const um = bs.m;
        let P = [...best.inl.map(p => [XL, p.v, p.x, p.y]), ...um.map(p => [XU, p.v, p.x, p.y])], f = fit(P, g.w); if (!f) continue;
        for (let i = 0; i < 3; i++) { const Q = P.filter(([u, v, x, y]) => { const [X, Y] = f(u, v), h = pitch(v); return Math.abs(Y - y) < h * .22 && Math.abs(X - x) < h * .5; }); if (Q.length < 6 || Q.length === P.length) break; const f2 = fit(Q, g.w); if (!f2) break; P = Q; f = f2; }
        const h = rows(g, f), n = new Set(P.map(q => q[0] + '/' + q[1])).size, q = h.score + n * .02; if (!top || q > top.q) top = {f:h, sy, x:h(XL, 12)[0], n, q, score:h.score};
      }
      if (!top) continue; top.f = cols(g, top.f); top.x = top.f(XL, 12)[0]; const i = out.findIndex(t => Math.abs(t.x - top.x) < Math.min(t.sy, sy) * 3); if (i < 0) out.push(top); else if (top.q > out[i].q) out[i] = top;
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
    for (const t of found) { const R = found.filter(q => q !== t && q.score > A.score * .7); if (t.score > A.score * .7 || !R.length) continue; const G = fit(R.flatMap(q => grid(q.f).map(([u, v, x, y]) => [u + (q.k - t.k) * pitch, v, x, y])), g.w); if (!G) continue; const h = cols(g, rows(g, G)); if (h.score > t.score) { t.f = h; t.score = h.score; t.x = h(XL, 12)[0]; } }
    for (const dir of [-1, 1]) for (let n = 0; n < 10; n++) {
      const K = all.map(t => t.k), q = dir < 0 ? Math.min(...K) - 1 : Math.max(...K) + 1, G = fit(all.flatMap(t => grid(t.f).map(([u, v, x, y]) => [u + (t.k - q) * pitch, v, x, y])), g.w); if (!G) break;
      const C = [[.36, 2], [.36, 22], [.69, 2], [.69, 22]].map(p => G(...p)); // 名稱欄被照片邊緣切掉沒關係，數值要看得到
      if (C.some(([x, y]) => !(x > 0 && x < g.w && y > 0 && y < g.h))) break;
      const h = cols(g, rows(g, G)), row = Math.hypot(...[0, 1].map(i => h(.5, 13)[i] - h(.5, 12)[i])); if (h.score < 2 || row < 12) break; all.push({f:h, sy:row, x:h(XL, 12)[0], n:0, q:0, score:h.score, k:q, guess:true});
    }
    return all;
  }

  /* 估計螢幕的傾斜：螢幕上每一條橫線在照片裡都朝同一點收斂，所以高度 y0（以照片中心為原點）的橫線斜率是 a + b·y0。
     把有正負號的上下明暗差沿著這些線累加，方向猜對時同一條線會疊在一起、總和最大；雜訊有正有負會互相抵銷 */
  function vanish(g) {
    const s = Math.max(1, Math.round(g.w / 600)), w = g.w / s | 0, h = g.h / s | 0, m = new Float32Array(w * h); let X = [], Y = [], E = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0; for (let j = 0; j < s; j++) for (let i = 0, k = (y * s + j) * g.w + x * s; i < s; i++) t += g.d[k + i]; m[y * w + x] = t / s / s; }
    for (let y = 3; y < h - 3; y++) for (let x = 0; x < w; x++) { const i = y * w + x, d = m[i + w] - m[i - w]; if (Math.abs(d) < 3 || m[i - 3 * w] < 5 || m[i - w] < 5 || m[i + w] < 5 || m[i + 3 * w] < 5) continue; X.push(x - w / 2); Y.push(y - h / 2); E.push(Math.max(-14, Math.min(14, d))); }
    const step = Math.max(1, X.length / 30000), pickN = A => Float32Array.from({length:Math.floor(A.length / step)}, (_, i) => A[Math.floor(i * step)]); X = pickN(X); Y = pickN(Y); E = pickN(E);
    const H = new Float32Array(2 * h + 2), score = (a, b) => { H.fill(0); for (let i = 0; i < X.length; i++) { const q = 1 + b * X[i]; if (q < .3) continue; const t = (Y[i] - a * X[i]) / q + h, j = t | 0; if (t < 0 || j >= 2 * h) continue; const f = t - j; H[j] += E[i] * (1 - f); H[j + 1] += E[i] * f; } let e = 0; for (const v of H) e += v * v; return e; };
    let top = {e:-1}; const tryAt = (a, b) => { const e = score(a, b); if (e > top.e) top = {e, a, b}; };
    for (let i = -20; i <= 20; i++) for (let j = -6; j <= 6; j++) tryAt(i * .02, j * .1 / h);
    for (const [p, q] of [[.01, .05], [.005, .025]]) { const {a, b} = top; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (i || j) tryAt(a + i * p, b + j * q / h); }
    return {a:top.a, b:top.b / s};
  }

  /* 沿著實際的橫線微調每一列的位置（螢幕有弧度、鏡頭有變形時，單純投影會越往下越偏）。
     左右兩段各自追蹤：找一條平滑的偏移曲線，讓每一列的分界都落在橫線上。 */
  function rows(g, f, again = true) {
    let total = 0; const N = 25, S = 50, off = [[.375, .64], [.68, .95]].map(([u0, u1]) => {
      const w = 60, V0 = -.6, h = Math.round((N + 1.2) * S), a = new Float32Array(w * h), line = new Float32Array(h);
      for (let y = 0; y < h; y++) { const v = V0 + y / S; let [ax, ay] = f(u0, v); for (let x0 = 0; x0 < w; x0 += 20) { const [bx, by] = f(u0 + (u1 - u0) * (x0 + 20) / w, v); for (let i = 0; i < 20; i++) { const px = ax + (bx - ax) * i / 20, py = ay + (by - ay) * i / 20; if (py < 0 || py > g.h - 1) continue; const X = Math.max(0, Math.min(g.w - 1.001, px)), Y = Math.min(g.h - 1.001, py), m = X | 0, j = Y | 0, p = X - m, q = Y - j, k = j * g.w + m; a[y * w + x0 + i] = (g.d[k] * (1 - p) + g.d[k + 1] * p) * (1 - q) + (g.d[k + g.w] * (1 - p) + g.d[k + g.w + 1] * p) * q; } ax = bx; ay = by; } }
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

  /* 用表格的兩條直線（名稱｜結果、結果｜單位）校正左右位置：名稱讀得少或斜拍時，光靠文字位置會歪掉，標題列偏得最多 */
  const LINE = [.366, .661];
  function cols(g, f, again = true) {
    const N = 200, U0 = .165, D = .0035, R = [], V = []; let full = 0;
    for (let r = 0; r < 24; r++) { if (r === 1 || r === 8 || r === 16) continue; // 這三列是分類標題，沒有直線
      const [x, y] = f(.5, r + .5); if (x < 0 || y < 0 || x > g.w || y > g.h) continue;
      const c = warp(g, f, U0, U0 + N * D, r + .15, r + .95, N, 8), a = new Float32Array(N), q = new Float32Array(N); for (let i = 0; i < c.d.length; i++) a[i % N] += c.d[i] / 8;
      for (let i = 4; i < N - 4; i++) { const m = Math.min(a[i - 4], a[i + 4]); if (m > 5) q[i] = Math.max(0, Math.min(.08, 1 - (a[i - 1] + a[i] + a[i + 1]) / 3 / m)); } R.push(q); V.push(r + .5); full += .08; }
    const best = (u, near) => { let top = {s:-1}; for (let i = -30; i <= 30; i++) for (let j = -17; j <= 17; j++) { const a = i * .0035, b = j * .0006; if (near && (Math.abs(a - near.a) > .036 || Math.abs(b - near.b) > .0025)) continue; let s = 0; for (let k = 0; k < V.length; k++) { const n = Math.round((u + a + b * (V[k] - 12) - U0) / D); if (n > 0 && n < N) s += R[k][n]; } if (s > top.s) top = {s, a, b}; } return top; };
    let L = LINE.map(u => best(u)); if (Math.abs(L[0].a - L[1].a) > .036 || Math.abs(L[0].b - L[1].b) > .0025) L = L[0].s > L[1].s ? [L[0], best(LINE[1], L[0])] : [best(LINE[0], L[1]), L[1]];
    if (L.some(l => l.s < full * .4) || V.length < 12) return f;
    const P = []; let big = 0;
    L.forEach((l, i) => V.forEach((v, k) => { const e = LINE[i] + l.a + l.b * (v - 12), c = Math.round((e - U0) / D); let t = -1, m = .012; for (let n = Math.max(1, c - 4); n <= Math.min(N - 2, c + 4); n++) if (R[k][n] > m) { m = R[k][n]; t = n; } if (t < 0) return;
      const [p, q] = [R[k][t - 1], R[k][t + 1]], u = U0 + (t + (q - p) / Math.max(.001, 2 * (2 * m - p - q)) * (m < .079 ? 1 : 0)) * D; P.push([LINE[i], v, ...f(u, v)]); big = Math.max(big, Math.abs(u - LINE[i])); }));
    if (P.length < V.length || big < .006) return f; const h = fit(P, g.w); if (!h) return f; const t = rows(g, h, false); if (t.score < f.score * .9) return f; return again && big > .03 ? cols(g, t, false) : t;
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

  /* 找出彼此相容的項目名稱：由上而下順序要對，少列時只會越往下越往上移，不合的就是讀錯。L 為 [應在第幾列, 實際第幾列] */
  function order(L) {
    const A = L.filter(([r, q]) => r >= 0 && q - r <= 1 && q - r >= -4).sort((a, b) => a[0] - b[0] || a[1] - b[1]), best = [];
    A.forEach(([r, q], i) => { let b = {n:0, from:-1}; for (let j = 0; j < i; j++) { const [R, Q] = A[j]; if (R < r && Q < q && q - r <= Q - R && best[j].n > b.n) b = {n:best[j].n, from:j}; } best.push({n:b.n + 1 + (q === r ? .01 : 0), from:b.from}); });
    const out = []; let i = best.reduce((m, b, k) => m < 0 || b.n > best[m].n ? k : m, -1); while (i >= 0) { out.unshift(A[i]); i = best[i].from; } return out;
  }
  /* 各項目可能出現的範圍（很寬）；超出的一定是讀錯，例如 126.1 的 1 被切掉變成 26.1 */
  const LIM = {HB:[2,25], HCT:[5,80], PCO2:[5,200], PH:[6.3,8.2], PO2:[5,800], SO2:[5,100], CA:[.1,5], K:[.5,15], LAC:[0,40], NA:[80,200], HCO3:[1,70]};
  async function cell(g, f, r, k) {
    await pause(); const D = DEC[k] ?? 1, form = D ? new RegExp(`^\\d{1,3}\\.\\d{${D}}$`) : /^\d{2,3}$/, valid = t => form.test(t) && +t >= LIM[k][0] && +t <= LIM[k][1];
    const area = [warp(g, f, .365 - 7 / W, .69 + 7 / W, r - 6 / RH, r + 1 + 6 / RH, 306, 116)], read = (b, x, y) => { area[b] ||= blur(area[0], b, 2); return look(crop(area[b], 7 + 7 * x, 6 + 6 * y, 292, 104)); }, L = [];
    const one = read(0, 0, 0), okay = valid(one.text); let v = okay ? one.text : '', sure = false, R = [];
    /* 稍微錯開讀三次，完全相同、每次把握都超過 97% 就採用 */
    L.push(one); if (okay && one.conf > .97) { for (const [x, y] of [[1, 1], [-1, -1]]) { const q = read(0, x, y); L.push(q); if (q.text !== one.text || q.conf <= .97) break; } sure = L.length === 3 && L.every(q => q.text === one.text && q.conf > .97); }
    if (!sure) {
      /* 不夠確定：換位置、換柔化程度共讀 15 次投票。過半數一致、沒有其他讀法才採用 */
      await pause(); const n = {}, all = []; for (const b of [0, 1, 2]) for (const [x, y] of [[0, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) { const q = b || x || y ? read(b, x, y) : one; all.push(q); if (valid(q.text) && q.conf > .5) (n[q.text] ??= []).push(q.conf); }
      const [a, b] = Object.entries(n).sort((p, q) => q[1].length - p[1].length); L.push(...all);
      if (a && !b && a[1].length >= 8 && Math.max(...a[1]) > .9) { v = a[0]; sure = true; }
      else {
        /* 還是不行：請通用辨識（Tesseract）用三種處理各讀一次，兩次以上和專用模型相同才算數 */
        const raw = crop(area[0], 7, 8, 292, 100), c2 = contrast(raw, 2);
        R = await Promise.all([[clean(c2), .45], [clean(c2, false), .7], [clean(contrast(raw, 1)), .55]].map(async ([m, q]) => { const t = (await ocr(g.crew, toCanvas(m, 27, q), '7', '0123456789.-')).text.replace(/\s/g, ''), d = t.replace(/\D/g, '');
          return d.length > D && d.length < 6 ? String(+d.slice(0, d.length - D)) + (D ? '.' + d.slice(-D) : '') : ''; }));
        const same = t => R.filter(x => x === t).length; if (a) v = a[0];
        sure = !!a && same(a[0]) >= 2 && Math.max(...a[1]) > .9 && (!b || b[1].length * (same(a[0]) === 3 ? 2 : 3) <= a[1].length);
      }
    }
    return {v, sure, r, dbg:[one.text, one.conf, R.join('/'), L.slice(1).map(q => q.text + ':' + q.conf.toFixed(2)).join('/')], img:show(g, f, 0, .97, r - .02, r + 1.02, .34).toDataURL('image/jpeg', .85)};
  }
  /* HCO3 是機器由 pH 與 PCO2 算出來的，和公式相差不到 0.5%。pH、PCO2 都確定時，在附近幾列找出與公式吻合的那個數字 */
  const bicarb = (ph, pc) => .03133 * pc * 10 ** (ph - 6.1), near = (v, e) => Math.abs(v - e) < Math.max(e * .008, .1);
  async function hco3(g, f, o, at) {
    const a = o.PH, b = o.PCO2, c = o.HCO3; if (!a.sure || !b.sure) return; const e = bicarb(+a.v, +b.v); if (at.ok && c.sure && near(+c.v, e)) return; const fit = t => /^\d{1,2}\.\d$/.test(t) && near(+t, e), hits = [];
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
    say('準備辨識程式（第一次需要下載，約 5 MB）…'); await start();
    say('尋找表格…'); let found = []; const pool = [], g = gray(src, 2600); g.crew = crew;
    /* 扶正後讀整張找項目名稱；不夠清楚時換設定再讀一次，各次找到的表格合併。
       每次把照片切成幾個互相重疊的直條，分給三個辨識程序同時讀，重疊處的字只算一次 */
    const line = ({a, b}, x, y) => { const X = x - g.w / 2, Y = y - g.h / 2; return Y + (a + b * Y) * X + g.h / 2; }; // 扶正後的 (x, y) 在原照片的高度
    const words = async (r, R, k, S = 1, [T, B] = [0, g.h]) => {
      let m = norm(g, r, R); if (k.a || k.b) { const d = new Float32Array(m.d.length).fill(255); for (let y = 0; y < g.h; y++) { const t0 = line(k, 0, y), dt = (line(k, g.w, y) - t0) / g.w; for (let x = 0; x < g.w; x++) { const t = t0 + dt * x, j = Math.floor(t), q = t - j; if (j >= 0 && j < g.h - 1) d[y * g.w + x] = m.d[j * g.w + x] * (1 - q) + m.d[(j + 1) * g.w + x] * q; } } m = {...m, d}; }
      const full = toCanvas(m), N = 5, ov = g.w * .07 | 0;
      return (await Promise.all(Array.from({length:N}, async (_, i) => {
        const a = g.w * i / N | 0, b = g.w * (i + 1) / N | 0, X = Math.max(0, a - ov), cw = Math.min(g.w, b + ov) - X, c = canvas(Math.round(cw * S), Math.round((B - T) * S)), q = c.getContext('2d'); q.imageSmoothingQuality = 'high'; q.drawImage(full, X, T, cw, B - T, 0, 0, c.width, c.height);
        return ((await ocr(g.crew, c, '11', '', {blocks:true, text:false})).blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words))).map(w => ({text:w.text.replace(/^[|\[\]{}()_—~.,:;'"“‘\\\/]+|[|\[\]{}()_—~.,:;'"”’\\\/]+$/g, ''), x0:w.bbox.x0 / S + X, x1:w.bbox.x1 / S + X, y:line(k, (w.bbox.x0 + w.bbox.x1) / 2 / S + X, (w.bbox.y0 + w.bbox.y1) / 2 / S + T), h:(w.bbox.y1 - w.bbox.y0) / S})).filter(w => { const m = (w.x0 + w.x1) / 2; return m >= a && m < b || !i && m < a || i === N - 1 && m >= b; });
      }))).flat();
    };
    const merge = (W, k) => { const had = found.length; pool.push(...W); const now = locate(pool, g, k); for (const t of found) if (!now.some(q => Math.abs(q.x - t.x) < t.sy * 3)) now.push(t); found = now; return found.length > had; };
    const flat = vanish(g);
    /* 每列約 32～40 點高時讀得最準也最快：直拍通常兩三組、字很大，先縮成六成；橫拍通常八組、字小，用原尺寸 */
    const S1 = g.w > g.h ? 1 : .6; merge(await words(0, 24, flat, S1), flat);
    if (!found.length) for (const [r, R, k] of [[2, 40, flat], [1, 24, {a:0, b:0}], [2, 40, {a:.12, b:0}], [2, 40, {a:-.12, b:0}]]) { merge(await words(r, R, k)); if (found.length) break; }
    /* 只找到一組、名稱讀得太少、或字太小：換一種處理、用最合適的大小再讀一次。扶正後各組大致同高，只看這個範圍（上下多留兩成五） */
    else { const row = found.map(({f}) => (f(XL, 20)[1] - f(XL, 4)[1]) / 16).sort((a, b) => a - b)[found.length >> 1];
      if (found.some(t => t.n < 15) || found.length < 2 && found[0].n < 20 || row * S1 < 27) { const Y = found.flatMap(({f}) => [[XL, -4], [.97, -4], [XL, 25], [.97, 25]].map(p => { const [x, y] = f(...p), X = x - g.w / 2; return (y - g.h / 2 - flat.a * X) / (1 + flat.b * X) + g.h / 2; })), a = Math.min(...Y), b = Math.max(...Y), m = (b - a) * .25; merge(await words(2, 40, flat, Math.max(.45, Math.min(1, 36 / row)), [Math.max(0, a - m) | 0, Math.min(g.h, b + m) | 0]), flat); } }
    found = neighbours(found, g); found.sort((p, q) => p.x - q.x);
    /* 核對時放大用：保留一份灰階影像，只在記憶體裡，關掉視窗就沒了 */
    const g8 = {w:g.w, h:g.h, d:Uint8ClampedArray.from(g.d)}, view = (f, u0, u1, v0, v1) => show(g8, f, u0, u1, v0, v1, 1).toDataURL('image/jpeg', .9);
    let done = 0; const told = () => say(`讀取數字…（已完成 ${done} / ${found.length} 組）`); told();
    const table = async ({f, score, guess}) => {
      const o = {}, times = {}, temps = {}, clk = {}, tmp = {}; let time = await clock(g, f, clk), temp = await degrees(g, f, tmp);
      const tall = shown(g, f, clk.row ?? -2); if (tall < SEEN) { time = ''; clk.strong = false; }
      /* 專用模型不夠有把握時，才請通用辨識核對。時間低一列的表格沒有 TEMPP，不必找溫度 */
      const needT = !clk.strong, needC = !tmp.strong && clk.row !== -1;
      const hd = warp(g, f, -.02, 1.02, -2.5, .05), V = [() => [norm(hd, 1, 40), .6], () => [contrast(hd, 1), .5], () => [norm(hd, 2, 40), .45], () => [hd, .4], () => [norm(hd, 3, 30), .35]];
      const header = async V => { for (const t of await Promise.all(V.map(async v => { const [m, q] = v(); return (await ocr(g.crew, toCanvas(m, 10, q), '6')).text; }))) {
        const q1 = /20\d\d\D?\d\d\D?\d\d\s*([01]\d|2[0-3])[:.]?([0-5]\d)(?!\d)/.exec(t), v1 = q1 && q1[1] + ':' + q1[2]; if (v1) times[v1] = (times[v1] || 0) + 1;
        const q2 = /(\d{2})[.,]?(\d{2})\s*d/i.exec(t), v2 = q2 && +(q2[1] + '.' + q2[2]); if (v2 >= 10 && v2 <= 42) temps[v2] = (temps[v2] || 0) + 1; } };
      const first = needT || needC ? header(V.slice(0, 2)) : null; first?.catch(() => {}); // 先送出，後面再用
      /* 用左邊的項目名稱決定每個數字在哪一列；有些表格會少列，讀不出名稱時按正常順序，但 HCO3 一定要對上名稱 */
      const seen = {}, where = {}, all = Object.keys(NEED), usual = k => where[k].r === ROWS.indexOf(k);
      const name = r => seen[r] ??= (async () => { for (const [m, q] of [[contrast(warp(g, f, .03, .352, r + .04, r + .96), 1), .5], [norm(warp(g, f, .03, .352, r + .04, r + .96), 2, 40), .4]]) { const t = label((await ocr(g.crew, toCanvas(m, 20, q), '7')).text.replace(/\s/g, '')); if (t) return t; } return null; })();
      /* 整張辨識時已經讀到、位置也正好在這一列的名稱，不必再讀；其餘的再讀一次 */
      for (const w of pool) { const k = label(w.text), r = ROWS.indexOf(k); if (r < 0) continue; for (const q of [r, r - 1, r - 2, r + 1]) { const [X, Y] = f(XL, q + .5), h = Math.abs(f(XL, q + 1)[1] - f(XL, q)[1]); if (Math.abs(w.x1 - X) < h && Math.abs(w.y - Y) < h * .3) { seen[q] ??= Promise.resolve(k); break; } } }
      const settle = async byName => {
        const chain = order(await Promise.all(Object.entries(seen).map(async ([q, k]) => [ROWS.indexOf(await k), +q])));
        for (const k of all) { const e = ROWS.indexOf(k), own = chain.find(c => c[0] === e), up = chain.filter(c => c[0] < e).at(-1), dn = chain.find(c => c[0] > e);
          if (own) where[k] = {r:own[1], ok:true}; else if (up && dn && up[1] - up[0] === dn[1] - dn[0]) where[k] = {r:e + up[1] - up[0], ok:true}; /* 名稱沒讀出來或讀錯，但上下的名稱都對得上，中間沒有少列 */
          else if (!byName && k !== 'HCO3' && score > 3 && !await seen[e] && !(up && up[1] !== up[0]) && !(dn && dn[1] !== dn[0])) where[k] = {r:e, ok:true}; else { const c = up || dn; where[k] = {r:e + (c ? c[1] - c[0] : 0), ok:false}; } }
        return all.filter(k => !where[k].ok);
      };
      const digits = keys => Promise.all(keys.map(async k => { const {r} = where[k]; o[k] = {...await cell(g, f, r, k), r}; }));
      /* 會少列的只有最下面的計算值，NA 以上不會。CA、K（兩位小數）與 NA（上百）都在正常的列上讀得確定，就證明列沒有對錯，不必再逐列讀名稱 */
      const proof = () => ['CA', 'K', 'NA'].every(k => o[k]?.sure && usual(k) && o[k].r === where[k].r) && +o.NA.v >= 100;
      let strict = true; const check = async () => { const l = await settle(strict); return l.length && proof() ? l.filter(k => k === 'HCO3' || !usual(k) || !(where[k].ok = true)) : l; }, rest = l => l.some(k => k !== 'HCO3');
      let lost = await check(); if (rest(lost)) { await digits(all); lost = await check(); }
      if (rest(lost)) { strict = false; for (const k of all) name(ROWS.indexOf(k)); lost = await check(); }
      if (lost.length) { for (const k of lost) for (const q of [0, -1, -2, 1]) name(ROWS.indexOf(k) + q); lost = await check(); }
      if (lost.includes('HCO3')) { /* BE-ECF 的下一列一定是 HCO3 */
        const e = ROWS.indexOf('HCO3'); let hit = null; for (const q of [0, -1, -2]) if (hit === null && await name(e + q - 1) === 'BEECF') hit = e + q;
        if (hit === null) { const [x, y, z] = [e - 1, e, e + 1].map(r => look(warp(g, f, .365, .69, r, r + 1))); if (x.conf > .9 && y.conf > .9 && z.conf > .95 && /^\d{2,4}\.\d$/.test(z.text) && +z.text > 55 && /^\d{1,2}\.\d$/.test(y.text) && Math.abs(+x.text) < 20) hit = e; }
        if (hit !== null) where.HCO3 = {r:hit, ok:true}; }
      await digits(all.filter(k => o[k]?.r !== where[k].r)); const set = proof(); // 列位有變動或還沒讀的
      for (const k of all) if (!where[k].ok && !(set && k !== 'HCO3' && usual(k))) { o[k].sure = false; o[k].why = '項目名稱對不上'; }
      await hco3(g, f, o, where.HCO3); const fits = cross(o);
      /* 推算出來的表格：名稱對上五個以上，或 Hgb/Hct 與酸鹼公式都吻合（代表列沒有對錯），才採用 */
      if (guess && !fits && !set) { let n = 0; for (const k of Object.keys(NEED)) if (await name(where[k].r) === k) n++; if (n < 5) { done++; told(); return null; } }
      /* 通用辨識讀兩次都吻合，或兩套都看不到東西，就夠了；否則再讀三次 */
      if (first) { await first; const more = (need, c, v) => { const k = Object.keys(c); return need && (v || k.length) && !(k.length === 1 && k[0] === v); }; if (more(needT, times, time) || more(needC, temps, temp)) await header(V.slice(2)); }
      /* agree：通用辨識讀到三次以上，而且比其他讀法多得多。against：通用辨識兩次以上讀成別的，而且沒有兩次以上支持模型的讀法 */
      const agree = c => { const q = Object.entries(c).sort((a, b) => b[1] - a[1]); return q.length && q[0][1] >= 3 && (!q[1] || q[0][1] >= q[1][1] * 3) ? q[0][0] : ''; }, against = (c, v) => (c[v] || 0) < 2 && Object.entries(c).some(([t, n]) => t !== v && n > 1);
      /* 專用模型讀得出來但不夠有把握：通用辨識也讀到同一個時間兩次以上、沒有別的讀法，才採用 */
      const weak = (clk.weak || '').replace('.', ':'); if (!time && weak && times[weak] >= 2 && Object.keys(times).length === 1 && shown(g, f, clk.at) >= SEEN) time = weak;
      if (!time && agree(times)) { const [t, v] = await clockWide(g, f); if (t && shown(g, f, v) >= SEEN) time = t; } if (against(times, time)) time = '';
      if (!temp) temp = agree(temps); else if (against(temps, temp)) temp = '';
      /* veil：時間沒有整行露出來。沒有 TEMPP 的表格，時間在低一列；那一列的右半段有字就是時間，不是溫度 */
      done++; told(); return {time, temp, veil:tall < WHOLE && !(!tall && shown(g, f, -1, .68) >= WHOLE), sure:!!clk.strong && tall >= WHOLE, head:show(g, f, -.02, 1.02, -2.4, .05, .34).toDataURL('image/jpeg', .85), zoom:() => view(f, -.02, 1.02, -2.4, .05), cells:Object.fromEntries(Object.entries(o).map(([k, c]) => [NEED[k], {...c, zoom:() => view(f, .02, .72, c.r - 1.2, c.r + 2.2)}]))};
    };
    const out = [], todo = [...found.keys()], next = async () => { while (todo.length) { const i = todo.shift(); out[i] = await table(found[i]); } }; await Promise.all([next(), next(), next()]); // 同時讀三組
    /* 同一張照片由左到右，時間一定往後走，也不會一次隔超過 12 小時。順序不合理就代表有一個讀錯：不是「整行露出、五次都相同」的那個留空 */
    const T = out.filter(Boolean), min = t => t.time.slice(0, 2) * 60 + +t.time.slice(3); let last = null;
    for (const t of T) { if (!t.time) continue; if (last && (min(t) - min(last) + 1440) % 1440 > 720) for (const q of [last, t]) if (!q.sure) q.time = ''; if (t.time) last = t; else if (!last?.time) last = null; }
    return T;
  }
  return {read, start, stop};
})();
