// 清單：大量記錄、附照片、損壞的記錄、匯入匯出、備份資料夾、第一次同步的速度與進度、空間已滿
const {chromium, fs, ok, run, serve, Drive, device, join, synced, once, sync, add, all, open, close} = require('./lib');
run(async () => {
  const site = await serve(), drive = new Drive(), b = await chromium.launch(), A = await device(b, site, {drive}); drive.page = 25; // 檔案清單分好幾頁才讀得完
  const fake = (p, n, pics = 0) => p.evaluate(async ([n, pics]) => { await tx('records', 'readwrite', s => { for (let i = 0; i < n; i++) s.put({id:'k' + String(i).padStart(5, '0'), rec:{...newRecord(), name:'假名' + i, medicalRecordNo:'T' + String(i).padStart(4, '0'), diagnosis:i % 7 ? 'TEST' : '測試診斷', date:`20${10 + i % 16}-0${1 + i % 9}-1${i % 10}T00:00:00.000`, commentImages:Array.from({length:pics}, (_, k) => 'A'.repeat(3e5) + i + '_' + k)}}); }); cache = null; await renderHome(); }, [n, pics]);
  const count = p => p.evaluate(() => document.querySelectorAll('.lst tbody tr').length), scrollDown = async p => { for (let i = 0; i < 40; i++) { const n = await count(p); await p.evaluate(() => scrollTo(0, 1e7)); if (!await p.waitForFunction(n => document.querySelectorAll('.lst tbody tr').length > n, n, {timeout:6000}).catch(() => 0)) return n; } };

  // 1500 筆：先畫 100 筆，往下捲再加；搜尋、排序涵蓋全部
  await fake(A, 1500); ok('先畫 100 筆，總數正確', await count(A) === 100 && /共 1500 筆/.test(await A.textContent('.cnt')), await count(A)); ok('往下捲會補到全部', await scrollDown(A) === 1500);
  const want = await A.evaluate(() => items.map(x => x).sort((a, b) => day(a.rec.date).localeCompare(day(b.rec.date), 'zh-Hant') * -1).map(x => x.rec.name).join()), got = await A.evaluate(() => [...document.querySelectorAll('.lst tbody td.nm')].map(x => x.textContent).join()); ok('順序和原本的排序方式相同', want === got);
  await A.fill('[aria-label="搜尋"]', '假名1499'); ok('搜尋得到最後面的記錄', await count(A) === 1); await A.fill('[aria-label="搜尋"]', '測試診斷'); ok('搜尋後重新從 100 筆開始', await count(A) === 100); await A.fill('[aria-label="搜尋"]', '');
  const ms = await A.evaluate(() => { const t = performance.now(); for (let i = 0; i < 10; i++) { query = '假名' + i; drawHome(); } query = ''; drawHome(); return (performance.now() - t) / 11; }); ok(`畫一次清單 ${ms.toFixed(0)} 毫秒`, ms < 120);

  // 照片不留在記憶體，但匯出、備份、開啟、同步都有完整的照片
  await A.evaluate(() => tx('records', 'readwrite', s => s.clear())); await fake(A, 60, 2);
  ok('清單不含照片，只記張數', await A.evaluate(async () => [...(await rows()).values()].every(x => !x.rec.commentImages.length && x.pics === 2)));
  const save = async fn => { const [d] = await Promise.all([A.waitForEvent('download'), fn()]); return fs.readFileSync(await d.path(), 'utf8'); };
  const json = await save(async () => { await A.click('#home button[title="備份"]'); await A.click('text=下載全部記錄'); }), full = await A.evaluate(async () => { const L = []; await eachRow(x => L.push(normalize(x.rec))); return JSON.stringify(L, null, 2); }); ok('下載全部記錄：內容、格式都和直接輸出相同，照片齊全', json === full && JSON.parse(json).every(r => r.commentImages.length === 2));
  await A.click('text=多選'); await A.click('tr:has-text("假名7 "), tr:has-text("T0007")'); const html = await save(async () => { await A.evaluate(() => { window.showDirectoryPicker = undefined; }); if (await A.evaluate(() => canDir)) await A.evaluate(() => { const id = [...multiSel][0]; return fullRec(id).then(r => download('x.html', reportHTML(r), 'text/html')); }); else await A.click('text=/匯出 HTML（1）/'); }); ok('匯出的報表有照片', (html.match(/data:image/g) || []).length === 2); if (await A.isVisible('.fab.g')) await A.click('.fab.g');
  await A.click('tr:has-text("T0007")'); await A.waitForSelector('#form .sec'); ok('開啟時照片都在', await A.evaluate(() => R.commentImages.length) === 2); await A.fill('[aria-label="Ward"]', '7'); await close(A); ok('改一個字後照片還在', await A.evaluate(async () => (await getRow(recId)).rec.commentImages.length) === 2);
  await A.click('tr:has-text("T0008") button[title="刪除"]'); await A.waitForSelector('#snk button'); await A.click('#snk button'); ok('丟垃圾桶再復原，照片還在', await A.evaluate(async () => (await getRow('k00008')).rec.commentImages.length) === 2);

  // 重複匯入
  const one = await A.evaluate(async () => JSON.stringify(await fullRec('k00003'))), put = t => A.locator('#home input[type=file]').setInputFiles({name:'a.json', mimeType:'application/json', buffer:Buffer.from(t)}); await put(one); await A.waitForFunction(() => /略過重複 1 筆/.test($('snk').textContent)); ok('匯入已有的記錄會略過（連照片一起比對）', (await all(A)).length === 60);
  await put(one.replace('_1"', '_9"')); await A.waitForFunction(() => /匯入成功：1 筆$/.test($('snk').textContent)); ok('照片不同就不算重複', (await all(A)).length === 61);

  // 第一次同步：同時傳幾筆、顯示還剩幾筆
  drive.lat = 60; let seen = ''; const watch = p => p.evaluate(() => { window.said = []; new MutationObserver(() => said.push($('cloudbar') ? $('cloudbar').textContent : '')).observe($('home'), {childList:true, subtree:true, characterData:true}); });
  await watch(A); await join(A, 'correct-horse-1', true); await A.waitForFunction(() => /已同步/.test($('cloudbar').textContent), null, {timeout:60000}); seen = await A.evaluate(() => said.join('|')); ok('上傳時說明還剩幾筆', /上傳中，還剩 61 筆/.test(seen) && /還剩 5 筆/.test(seen), seen.slice(0, 200)); ok('最多同時上傳 3 筆', drive.peak.up > 1 && drive.peak.up <= 3, drive.peak);
  const B = await device(b, site, {drive, phone:true}); await watch(B); const t0 = Date.now(); await join(B, 'correct-horse-1'); seen = await B.evaluate(() => said.join('|')); ok(`新裝置下載 61 筆（${((Date.now() - t0) / 1000).toFixed(1)} 秒）並說明還剩幾筆`, /下載中，還剩 61 筆/.test(seen) && (await all(B)).length === 61, seen.slice(0, 200)); ok('最多同時下載 6 筆', drive.peak.down > 2 && drive.peak.down <= 6, drive.peak);
  ok('下載的內容和原本相同', await A.evaluate(async () => { let h = ''; await eachRow(x => { h += hash(strip(x.rec)); }); return hash(h); }) === await B.evaluate(async () => { let h = ''; await eachRow(x => { h += hash(strip(x.rec)); }); return hash(h); })); drive.lat = 0;

  // 手機捲到最底：最後一筆在按鈕上方（多選時按鈕有兩排；下方有訊息時按鈕會暫時往上移，先收起訊息再量）
  const room = p => p.evaluate(async () => { $('snk').hidden = true; for (let i = 0; i < 5; i++) { scrollTo(0, 1e7); await new Promise(r => setTimeout(r, 80)); } return Math.round(Math.min(...[...document.querySelectorAll('.fabs button')].map(e => e.getBoundingClientRect().top)) - [...document.querySelectorAll('.lst tbody tr')].pop().getBoundingClientRect().bottom); });
  const r1 = await room(B); await B.click('text=多選'); const r2 = await room(B); await B.click('.fabs button >> nth=0'); ok('手機捲到底，最後一筆不會被按鈕蓋住，多選時也是', r1 > 8 && r2 > 8, [r1, r2]);

  // Google 忙線、伺服器錯誤：自動再試
  drive.limit = 2; await add(A, 'busy', '忙線'); await once(A); ok('傳太快被 Google 擋下會自動再試', !!drive.file('busy.cpb') && /已同步/.test(await A.textContent('#cloudbar')), await A.textContent('#cloudbar')); drive.down = 1; await once(B); ok('Google 暫時沒有回應會自動再試', (await all(B)).some(x => x.id === 'busy') && /已同步/.test(await B.textContent('#cloudbar')), await B.textContent('#cloudbar'));

  // 空間已滿
  await add(B, 'fromB', '另一台新增'); await sync(B); drive.full = true; await add(A, 'full', '滿了'); await once(A); let t = await A.textContent('#cloudbar'); ok('空間已滿會說清楚', /空間已滿/.test(t) && !/403/.test(t), t); ok('空間已滿仍會下載別台的記錄', (await all(A)).some(x => x.id === 'fromB'));
  await open(A, '滿了'); ok('表單上方也會提示', /同步有問題/.test(await A.textContent('#cloudchip'))); await close(A); drive.full = false; await sync(A); ok('清出空間後自動繼續', !!drive.file('full.cpb'));

  // 損壞的記錄：其他記錄照常；可以下載原始內容；同步不受影響
  await A.evaluate(async () => { await tx('records', 'readwrite', s => { s.put({id:'z1', rec:{...newRecord(), name:'壞一', visceralOrgans:[null, 5, {name:'SMA', times:'x'}], monitoringData:[null, 3], procedures:[null, {}], commentImages:[1]}, dirty:true}); s.put({id:'z2', rec:5, dirty:true}); s.put({id:'z3', rec:{get name() { return '壞三'; }, partialBypass:'x', customBypassTimes:[{name:7}], dateOfBirth:9}, dirty:true}); }); cache = null; await renderHome(); });
  ok('內容型別不對的記錄補成空白，清單照常顯示', await count(A) > 60 && await A.isVisible('tr:has-text("壞一")'), await A.textContent('#home')); await A.click('tr:has-text("壞一")'); await A.waitForSelector('#form .sec'); await close(A);
  await sync(A); for (const [id, f] of drive.files) if (f.name === 'z1.cpb') drive.files.delete(id);
  await A.evaluate(async () => { const n = normalize; window.keep = n; normalize = r => { if (r && r.name === '壞一') throw new Error('壞掉'); return n(r); }; await tx('records', 'readwrite', s => { s.put({id:'z1', rec:{...newRecord(), name:'壞一'}, dirty:true}); }); cache = null; return renderHome(); }); ok('真的讀不出來的只略過那一筆，並可下載原始內容', await A.isVisible('text=/有 1 筆記錄的內容損壞/') && await count(A) > 60);
  ok('下載到的是原始內容', /壞一/.test(await save(() => A.click('text=/內容損壞/')))); await once(A); ok('同步略過損壞的，其他照常', !drive.file('z1.cpb') && !!drive.file('z3.cpb'), await A.textContent('#cloudbar'));

  // 匯入時空間不夠：說清楚匯入了幾筆，再匯入一次就補齊；不是檔案的問題就不說格式錯誤
  const C = await device(b, site), six = Array.from({length:6}, (_, i) => ({name:'匯入' + i, medicalRecordNo:'T' + i, date:`2026-01-0${i + 1}T00:00:00.000`})), load = async t => { await C.evaluate(() => { $('snk').hidden = true; $('snk').textContent = ''; }); await C.locator('#home input[type=file]').setInputFiles({name:'a.json', mimeType:'application/json', buffer:Buffer.from(t)}); await C.waitForFunction(() => !$('snk').hidden && $('snk').textContent); return C.textContent('#snk'); };
  await C.evaluate(() => { const put = IDBObjectStore.prototype.put; let n = 0; window.tight = true; IDBObjectStore.prototype.put = function (...a) { if (window.tight && this.name === 'records' && ++n > 3) throw new DOMException('quota', 'QuotaExceededError'); return put.apply(this, a); }; });
  let say = await load(JSON.stringify(six)); ok('匯入時空間不夠：說明匯入了幾筆', /只匯入了 3 筆/.test(say) && /空間不夠/.test(say) && !/格式/.test(say) && await count(C) === 3, say); await C.evaluate(() => { window.tight = false; }); say = await load(JSON.stringify(six)); ok('再匯入同一個檔案：補齊，不重複', /匯入成功：3 筆，略過重複 3 筆/.test(say) && (await all(C)).length === 6, say);
  say = await load('{"a":1}'); ok('檔案真的不對時說格式錯誤', /檔案格式錯誤（a\.json）/.test(say), say);

  // 備份資料夾（Safari、Firefox 沒有這個功能，不測）：寫入的時候（例如很慢的網路磁碟）又填了東西，備份檔也要是最後的內容
  if (await C.evaluate(() => !!(window.showDirectoryPicker && navigator.storage && navigator.storage.getDirectory))) {
  await C.evaluate(async () => { await kvSet('backupDir', await (await navigator.storage.getDirectory()).getDirectoryHandle('bk', {create:true})); const w = FileSystemWritableFileStream.prototype.write; FileSystemWritableFileStream.prototype.write = async function (d) { window.writing = true; await new Promise(r => setTimeout(r, 400)); window.writing = false; return w.call(this, d); }; });
  const filed = () => C.evaluate(async () => { const L = []; for await (const h of (await kvGet('backupDir')).values()) L.push(JSON.parse(await (await h.getFile()).text())); return L.map(r => r.ward + r.bed).join(); }), late = v => C.evaluate(v => { const i = document.querySelector('#form [aria-label="Bed"]'); i.value = v; i.dispatchEvent(new InputEvent('input', {bubbles:true})); }, v), back = async () => { await C.click('#form .bar [aria-label="返回"]'); await C.waitForSelector('#home:not([hidden])'); };
  await open(C, '匯入0'); await C.fill('[aria-label="Ward"]', 'W1-'); await C.click('#form .bar [aria-label="返回"]'); await C.waitForFunction(() => window.writing); await late('B1'); await C.waitForSelector('#home:not([hidden])'); let bak = await filed(); ok('返回時正在寫備份又填的：備份檔也有', bak === 'W1-B1', bak);
  await open(C, '匯入0'); await C.fill('[aria-label="Ward"]', 'W2-'); await C.click('#form .bar [aria-label="儲存"]'); await C.waitForFunction(() => window.writing); await late('B2'); await C.waitForFunction(() => !window.writing); await back(); bak = await filed(); ok('按「儲存」後又填的：返回時備份檔也會更新', bak === 'W2-B2', bak); }

  // 設定頁：把一個項目改成清單裡已經有的名字
  await C.click('#home [aria-label="設定"]'); const names = () => C.locator('#settings .card >> nth=3').locator('.it > span:first-child').allTextContents(), was = await names(); await C.locator('#settings .card >> nth=3').locator('[aria-label="編輯"]').first().click(); await C.fill('dialog input', was[1]); await C.click('dialog .btn.fill'); await C.waitForTimeout(100);
  ok('編輯成已有的名字：提醒，不會變成兩個', (await names()).join() === was.join() && /已有此項目/.test(await C.textContent('#snk')), [was, await names()]);
  await b.close(); await site.close();
});
