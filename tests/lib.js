// 測試共用工具：本機網頁、假的 Google 登入與雲端硬碟、常用操作。全部是假資料，不會連到真的 Google。
const {chromium} = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), PAGE = process.env.PAGE || path.join(ROOT, 'index.html'); // 用 PAGE 可以改測另一份網頁

/* 記錄結果：ok(說明, 是否正確, 不正確時要看的內容)；最後呼叫 done() */
let bad = 0, good = 0;
const ok = (name, pass, more = '') => { if (pass) good++; else bad++; console.log((pass ? '  通過  ' : '✗ 失敗  ') + name + (pass || more === '' ? '' : '\n          ' + (typeof more === 'string' ? more : JSON.stringify(more)).slice(0, 700))); return pass; };
const done = () => { console.log(bad ? `失敗 ${bad} 項，通過 ${good} 項` : `全部通過（${good} 項）`); process.exit(bad ? 1 : 0); };
const run = main => main().then(done, e => { console.error('✗ 中斷：' + (e.stack || e)); process.exit(1); });

/* 從 index.html 取出不需要瀏覽器的函式（合併規則、時間排序等），直接在 Node 執行 */
function pure(names) {
  const s = fs.readFileSync(PAGE, 'utf8'), cut = (a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error('index.html 裡找不到：' + a); return s.slice(i, j); };
  return new Function(cut('const DEFAULTS', '/* ---------- 報表共用資料') + cut('function byClock', '/* 多張照片拍到同一組時合併') + cut('/* ---------- 合併兩台裝置的修改', '/* ---------- 儲存（IndexedDB）') + cut('const strip =', 'const kvGet') + `;return {${names}}`)();
}
/* 固定的亂數，每次結果都一樣，失敗時可以重現 */
const dice = seed => { const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, int = n => Math.floor(rnd() * n); return {rnd, int, pick:a => a[int(a.length)]}; };

/* 本機網頁：files 可以換掉個別檔案的內容（寫成 {html:內容} 時，像院內網路的登入頁一樣當成網頁送出）；root 可以換成另一個資料夾 */
async function serve(files = {}) {
  const s = {root:ROOT, files, hits:[]}, type = f => /\.js$/.test(f) ? 'text/javascript' : /\.html$/.test(f) ? 'text/html' : 'application/octet-stream';
  const h = http.createServer((q, r) => {
    let u = decodeURIComponent(q.url.split('?')[0]); if (u === '/') u = '/index.html'; s.hits.push(u);
    if (u === '/half') { r.writeHead(200, {'content-length':50000}); r.write(Buffer.alloc(300, 65)); return setTimeout(() => r.socket.destroy(), 100); } // 回應傳到一半就斷線（有的瀏覽器不會說斷線，只給前面那一小段）
    const own = s.files[u], f = u === '/index.html' && s.root === ROOT ? PAGE : path.join(s.root, u); r.setHeader('content-type', type(u));
    if (own && own.html) { r.setHeader('content-type', 'text/html'); return r.end(own.html); } if (own != null) return r.end(own); if (/\.\./.test(u) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); } fs.createReadStream(f).pipe(r);
  });
  await new Promise(go => h.listen(0, go)); s.url = `http://localhost:${h.address().port}/`;
  s.close = async () => { h.closeAllConnections(); await new Promise(go => h.close(go)); }; return s;
}

/* 假的 Google 雲端硬碟。可以設定延遲（lat）、檔案清單一頁幾個（page，和真的一樣最多 1000）、空間已滿（full）、上傳成功但回應遺失（lose 次）、流量限制（limit 次）、伺服器錯誤（down 次） */
class Drive {
  files = new Map(); tokens = new Set(); sess = new Map(); seq = 0; lat = 0; full = false; lose = 0; limit = 0; down = 0; page = +process.env.DRIVE_PAGE || 1000; log = []; busy = {up:0, down:0}; peak = {up:0, down:0}; big = 0;
  recs() { return [...this.files.values()].filter(f => f.ap.kind === 'rec'); }
  file(name) { return [...this.files.values()].find(f => f.name === name); }
  meta(f) { return {id:f.id, name:f.name, md5Checksum:f.body ? crypto.createHash('md5').update(f.body).digest('hex') : undefined, createdTime:f.ct, appProperties:f.ap, size:f.body ? String(f.body.length) : undefined, trashed:false}; }
  async handle(route) {
    const q = route.request(), u = new URL(q.url()), m = q.method(), open = {'Access-Control-Allow-Origin':'*', 'Access-Control-Expose-Headers':'Location'};
    const send = (o, status = 200, headers = {}) => route.fulfill({status, contentType:'application/json', headers:{...open, ...headers}, body:JSON.stringify(o)});
    const deny = reason => send({error:{code:403, message:reason, errors:[{domain:'usageLimits', reason, message:reason}]}}, 403);
    if (m === 'OPTIONS') return route.fulfill({status:200, headers:{...open, 'Access-Control-Allow-Headers':'*,authorization', 'Access-Control-Allow-Methods':'*'}});
    const id = (u.pathname.match(/files\/(.+)$/) || [])[1], up = u.pathname.startsWith('/upload'), kind = up ? 'up' : u.searchParams.get('alt') ? 'down' : '';
    this.log.push(`${m} ${up ? '上傳' : kind ? '下載' : ''}${id || ''}`);
    if (kind) { this.busy[kind]++; this.peak[kind] = Math.max(this.peak[kind], this.busy[kind]); } if (this.lat) await new Promise(go => setTimeout(go, this.lat)); if (kind) this.busy[kind]--;
    const token = (q.headers().authorization || '').slice(7); if (!this.tokens.has(token)) return send({}, 401);
    if (up && this.limit > 0) { this.limit--; return deny('userRateLimitExceeded'); } if (kind === 'down' && this.down > 0) { this.down--; return send({}, 503); }
    if (u.pathname.endsWith('/about')) return send({user:{emailAddress:token.split('|')[0]}});
    const save = (fid, meta, body) => {
      if (this.full && body) return deny('storageQuotaExceeded');
      let f = fid && this.files.get(fid); if (fid && !f) return send({}, 404);
      if (!f) { f = {id:`f${++this.seq}abcdef`, ct:new Date(1e12 + this.seq * 1000).toISOString()}; this.files.set(f.id, f); }
      if (meta.name) { f.name = meta.name; f.ap = meta.appProperties; } if (body) f.body = body;
      if (up && this.lose > 0) { this.lose--; return route.abort(); } return send(this.meta(f));
    };
    if (up) {
      const b = q.postDataBuffer();
      if (u.searchParams.get('uploadType') === 'multipart') { const cut = '--' + q.headers()['content-type'].split('boundary=')[1], s = b.toString('latin1'), a = s.indexOf('\r\n\r\n') + 4, z = s.indexOf('\r\n' + cut, a), c = s.indexOf('\r\n\r\n', z) + 4; return save(id, JSON.parse(b.subarray(a, z).toString()), Buffer.from(b.subarray(c, s.lastIndexOf('\r\n' + cut + '--')))); }
      if (m === 'PUT') { this.big++; const x = this.sess.get(u.searchParams.get('s')); return save(x.id, x.meta, Buffer.from(b)); }
      const s = 's' + ++this.seq; this.sess.set(s, {id, meta:JSON.parse(b)}); return send({}, 200, {Location:`https://www.googleapis.com/upload/drive/v3/files?s=${s}`});
    }
    if (m === 'POST') return save(null, JSON.parse(q.postData())); if (!id) { const L = [...this.files.values()].map(f => this.meta(f)), at = +u.searchParams.get('pageToken') || 0, to = at + Math.min(this.page, +u.searchParams.get('pageSize') || 100); return send({files:L.slice(at, to), ...(to < L.length ? {nextPageToken:String(to)} : {})}); }
    const f = this.files.get(id); if (!f) return send({}, 404); if (m === 'DELETE') { this.files.delete(id); return send({}); }
    return kind ? route.fulfill({status:200, headers:open, body:f.body}) : send(this.meta(f));
  }
}
const LOGIN = `window.google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:o=>({requestAccessToken:()=>fakeLogin().then(t=>o.callback({access_token:t,expires_in:3600}))})}}}`;

const PC = {width:1200, height:800}, PHONE = {width:390, height:844};
/* 開一台新的「裝置」（各自獨立的瀏覽器資料）。page.errors 收集程式錯誤 */
async function device(b, site, {drive, phone, sw, init, ...ctx} = {}) {
  const c = await b.newContext({viewport:phone ? PHONE : PC, isMobile:!!phone, hasTouch:!!phone, serviceWorkers:sw ? 'allow' : 'block', ...ctx});
  c.email = 'test@example.com';
  if (drive) { await c.exposeFunction('fakeLogin', () => { const t = c.email + '|' + Math.random(); drive.tokens.add(t); return t; }); await c.route('https://www.googleapis.com/**', r => drive.handle(r)); }
  await c.route('https://accounts.google.com/**', r => c.gis ? c.gis(r, LOGIN) : drive ? r.fulfill({contentType:'text/javascript', body:LOGIN}) : r.abort()); if (init) await c.addInitScript(init); // c.gis 可以換掉登入程式的回應
  return tab(c, site);
}
/* 機器人按得比人快很多：每次按之前，當作離上一下已經超過半秒，才不會被當成連點（見 index.html 的 lastTap）。要測連點時用 p.mouse、p.touchscreen 或 dblclick */
const calm = p => p.evaluate(() => { if (typeof lastTap === 'object') lastTap = {at:-1e4}; }).catch(() => {}), KEYS = ['click', 'tap', 'check', 'uncheck'];
function steady(p) {
  for (const k of KEYS) { const go = p[k].bind(p); p[k] = async (...a) => { await calm(p); return go(...a); }; }
  const L = Object.getPrototypeOf(p.locator('html')); if (L.steady) return p; L.steady = true;
  for (const k of KEYS) { const go = L[k]; L[k] = async function (...a) { await calm(this.page()); return go.apply(this, a); }; } return p;
}
async function tab(c, site) { const p = steady(await c.newPage()); p.setDefaultTimeout(15000); p.on('pageerror', e => ok('網頁程式沒有錯誤', false, e.message)); await p.goto(site.url); await p.waitForSelector('#home h1'); return p; }

/* 設定雲端同步；first 為第一台（要建立密碼） */
async function join(p, pw, first) { await p.click('#cloudbar'); await p.click('text=用 Google 帳號登入'); await p.waitForSelector('[aria-label="同步密碼"]'); await p.fill('[aria-label="同步密碼"]', pw); if (first) await p.fill('[aria-label="再輸入一次"]', pw); await p.click('dialog .btn.fill'); await p.waitForSelector('dialog', {state:'detached'}); await synced(p); }
const synced = (p, timeout = 20000) => p.waitForFunction(() => document.querySelector('#cloudbar').className === 'cb0 ok', null, {timeout}).catch(async () => ok('同步完成', false, await p.textContent('#cloudbar')));
const once = p => p.evaluate(() => Cloud.run()), sync = async p => { await once(p); await once(p); await synced(p); };
const add = (p, id, name, more = {}) => p.evaluate(([id, name, more]) => putRec({id, rec:{...newRecord(), name, medicalRecordNo:'T001', date:'2026-01-01T00:00:00.000', ...more}}).then(renderHome), [id, name, more]);
const edit = (p, id, more) => p.evaluate(([id, more]) => mutRec(id, o => touch(o, {rec:{...o.rec, ...more}})).then(renderHome), [id, more]);
/* 等到條件成立（可以讀資料庫），傳回有沒有等到。waitForFunction 的條件不能是非同步的，寫了也不會等 */
const until = async (p, fn, arg, ms = 9000) => { for (const end = Date.now() + ms;;) { if (await p.evaluate(fn, arg).catch(() => false)) return true; if (Date.now() > end) return false; await p.waitForTimeout(100); } };
/* 這台裝置的全部記錄（直接讀資料庫） */
const all = p => p.evaluate(async () => { const L = []; await eachRow(x => { if (!x.gone) L.push({id:x.id, name:x.rec.name, diagnosis:x.rec.diagnosis, ward:x.rec.ward, trash:!!x.rec.deletedAt, of:x.conflictOf || '', dirty:x.dirty, pics:x.rec.commentImages.length, gas:x.rec.monitoringData.map(e => e.time).filter(Boolean).join()}); }); return L; });
const open = async (p, name) => { await p.click(`#home tbody tr:has-text("${name}")`); await p.waitForSelector('#form .sec'); }, close = p => p.evaluate(() => closeForm());
const gas = (time, more = {}) => ({time, source:'Arterial', hgb:'10.2', hct:'30', k:'4.4', ph:'7.38', ...more});
module.exports = {steady, chromium, fs, path, ROOT, PAGE, pure, dice, PC, PHONE, ok, done, run, serve, Drive, device, tab, join, synced, once, sync, until, add, edit, all, open, close, gas};
