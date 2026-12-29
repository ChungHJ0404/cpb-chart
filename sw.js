/* 讓網站開過一次後，沒有網路也能打開。有網路時一律先拿最新版；連線太慢（4 秒）或斷線才用上次存下的版本。
   只存網頁和辨識程式，不存任何記錄或照片。
   院內網路的登入頁、阻擋頁也會回應「成功」：存之前先看是不是這個網站的（網頁裡有 id="home"；辨識程式不會是 HTML），不是就用存下的。 */
const CACHE = 'cpb-chart-page', PAGE = './';
const keep = (k, r) => caches.open(CACHE).then(c => c.put(k, r)).catch(() => {}); // 裝置空間滿了存不下時，照樣用剛拿到的
const ours = async r => (await r.clone().text()).includes('id="home"'), real = r => r && r.ok && !/html/i.test(r.headers.get('content-type') || '');
const saved = () => caches.open(CACHE).then(c => c.match(PAGE));
const fresh = () => fetch(PAGE, {cache:'no-cache'}).then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); if (await ours(r)) await keep(PAGE, r.clone()); else if (await saved()) throw new Error('拿到的不是這個網站'); return r; });
self.addEventListener('install', e => e.waitUntil(fresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  /* 照片辨識的程式：用過一次後存在本機；大檔不會變動，直接用存下的 */
  if (u.origin === location.origin && u.pathname.includes('/ocr/')) {
    const had = () => caches.open(CACHE).then(c => c.match(u.pathname)).then(r => real(r) ? r : null), get = () => fetch(e.request).then(async r => { if (real(r)) await keep(u.pathname, r.clone()); return r; });
    return e.respondWith(u.pathname.endsWith('/gas.js') ? get().catch(async x => { const r = await had(); if (r) return r; throw x; }) : had().then(r => r || get()));
  }
  if (e.request.mode !== 'navigate') return;
  const net = fresh(); e.waitUntil(net.catch(() => {}));
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(saved).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(async err => { const r = await saved(); if (r) return r; throw err; }));
});
