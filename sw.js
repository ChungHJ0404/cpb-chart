/* 讓網站開過一次後，沒有網路也能打開。有網路時一律先拿最新版；連線太慢（4 秒）或斷線才用上次存下的版本。
   只存網頁和辨識程式，不存任何記錄或照片。 */
const CACHE = 'cpb-chart-page', PAGE = './';
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PAGE, {cache:'no-cache'}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  /* 照片辨識的程式：用過一次後存在本機；大檔不會變動，直接用存下的 */
  if (u.origin === location.origin && u.pathname.includes('/ocr/')) {
    const get = () => fetch(e.request).then(async r => { if (r.ok) await (await caches.open(CACHE)).put(u.pathname, r.clone()); return r; }), had = () => caches.open(CACHE).then(c => c.match(u.pathname));
    return e.respondWith(u.pathname.endsWith('/gas.js') ? get().catch(async x => { const r = await had(); if (r) return r; throw x; }) : had().then(r => r || get()));
  }
  if (e.request.mode !== 'navigate') return;
  const net = fetch(PAGE, {cache:'no-cache'}).then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); await (await caches.open(CACHE)).put(PAGE, r.clone()); return r; });
  e.waitUntil(net.catch(() => {}));
  const saved = () => caches.open(CACHE).then(c => c.match(PAGE));
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(saved).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(async err => { const r = await saved(); if (r) return r; throw err; }));
});
