/* 讓網站開過一次後，沒有網路也能打開。有網路時一律先拿最新版；連線太慢（4 秒）或斷線才用上次存下的版本。
   只存網頁本身，不存任何記錄。 */
const CACHE = 'cpb-chart-page', PAGE = './';
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PAGE, {cache:'no-cache'}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  const net = fetch(PAGE, {cache:'no-cache'}).then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); await (await caches.open(CACHE)).put(PAGE, r.clone()); return r; });
  e.waitUntil(net.catch(() => {}));
  const saved = () => caches.open(CACHE).then(c => c.match(PAGE));
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(saved).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(async err => { const r = await saved(); if (r) return r; throw err; }));
});
