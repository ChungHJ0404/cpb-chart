// 網站更新、斷網、從舊版升級、新舊版本同時使用。舊版網頁直接從 git 記錄取出
const {chromium, fs, ok, run, serve, Drive, device, tab, join, synced, once, sync, add, edit, all, open, close, PAGE, ROOT} = require('./lib');
const {execFileSync} = require('child_process'), OLD = execFileSync('git', ['-C', ROOT, 'show', '973f2ad:index.html'], {maxBuffer:1e8}).toString(), NOW = fs.readFileSync(PAGE, 'utf8'), NEXT = NOW.replace('<script id="app">', '<script id="app">/* 下一版 */');
run(async () => {
  const b = await chromium.launch(), site = await serve({'/index.html':NOW}), notice = p => p.locator('text=有新版本，點這裡更新').count(), later = p => p.evaluate(async () => { asked = 0; await checkNew(); });

  // 新版提示
  const A = await device(b, site, {sw:true}), cached = () => A.evaluate(async () => { const r = await (await caches.open('cpb-chart-page')).match('./'); return r ? r.text() : ''; }), v1 = await A.evaluate(() => VERSION); await A.evaluate(() => navigator.serviceWorker.ready); await add(A, 'r1', '測試一');
  await later(A); ok('沒有更新時不提示', !(await notice(A))); site.files['/index.html'] = '<!DOCTYPE html><title>無線網路登入</title><form id="login"></form>'; await later(A); ok('拿到的不是這個網站（例如無線網路的登入頁）：不提示', !(await notice(A)) && !/無線網路登入/.test(await cached()));
  await open(A, '測試一'); await A.fill('[aria-label="Ward"]', '5'); site.files['/index.html'] = NEXT; await later(A); ok('填表時不打斷', !(await notice(A)) && await A.inputValue('[aria-label="Ward"]') === '5'); await A.click('#form button[title="返回"]'); await A.waitForSelector('text=有新版本，點這裡更新'); ok('回到清單就看到提示', true);
  ok('提示時已存好新版，斷網也能更新', (await cached()).includes('/* 下一版 */')); await A.click('text=有新版本，點這裡更新'); await A.waitForFunction(v => typeof VERSION === 'string' && VERSION !== v, v1); await A.waitForSelector('tr:has-text("測試一")'); ok('按下就換成新版，填過的內容都在', !(await notice(A)) && (await all(A))[0].ward === '5');
  const C = await device(b, site, {init:() => { const f = window.setTimeout; window.setTimeout = (fn, ms, ...a) => f(fn, ms === 8000 ? 1500 : ms, ...a); }}); site.files['/index.html'] = NOW; ok('不必按任何東西，自己會檢查', await C.waitForSelector('text=有新版本，點這裡更新', {timeout:5000}).then(() => true, () => false)); await C.close();

  // 裝置空間滿了，存不下新的網頁和辨識程式：照樣用剛拿到的
  { const full = "\nlet FULL = false; self.addEventListener('message', e => { FULL = e.data === 'full'; }); { const put = Cache.prototype.put; Cache.prototype.put = function (...a) { return FULL ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : put.apply(this, a); }; }", s2 = await serve({'/index.html':NOW, '/sw.js':fs.readFileSync(ROOT + '/sw.js', 'utf8') + full}), F = await device(b, s2, {sw:true, init:() => { window.FULL = false; const put = Cache.prototype.put; Cache.prototype.put = function (...a) { return window.FULL ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : put.apply(this, a); }; }});
    await F.evaluate(() => navigator.serviceWorker.ready); await F.reload(); await F.waitForSelector('#home h1'); await F.evaluate(() => { window.FULL = true; navigator.serviceWorker.controller.postMessage('full'); }); await F.waitForTimeout(200); s2.files['/index.html'] = NEXT;
    ok('空間滿時，拍照辨識的程式照樣載得進來', await F.evaluate(() => fetch('ocr/gas.js').then(r => r.ok, () => false))); await later(F); ok('空間滿時，照樣提示有新版', await F.waitForSelector('text=有新版本，點這裡更新', {timeout:5000}).then(() => true, () => false)); await F.click('text=有新版本，點這裡更新'); await F.waitForFunction(v => typeof VERSION === 'string' && VERSION !== v, v1).catch(() => {}); ok('按下就換成新版', await F.evaluate(() => VERSION) !== v1); await F.context().close(); await s2.close(); }

  // 院內網路把網頁和辨識程式換成登入頁（一樣回應「成功」）：存下的不能被蓋掉
  { const WEB = '<!DOCTYPE html><title>無線網路登入</title><form id="login"></form>', s3 = await serve({'/index.html':NOW}), H = await device(b, s3, {sw:true}), kept = () => H.evaluate(async () => { const c = await caches.open('cpb-chart-page'), L = {}; for (const k of await c.keys()) L[new URL(k.url).pathname.split('/').pop() || '網頁'] = (await (await c.match(k)).clone().text()).includes('無線網路登入'); return L; }), here = () => H.waitForSelector('tr:has-text("測試一")', {timeout:9000}).then(() => true, () => false);
    await H.evaluate(() => navigator.serviceWorker.ready); await add(H, 'r1', '測試一'); await H.reload(); await here(); s3.files['/index.html'] = WEB; await H.reload(); ok('連到要先登入的無線網路：照樣打得開，記錄都在', await here()); ok('存下的網頁沒有被登入頁蓋掉', (await kept())['網頁'] === false, await kept());
    s3.files['/ocr/digits-3.bin'] = s3.files['/ocr/gas.js'] = {html:WEB}; await H.evaluate(async () => { const c = await caches.open('cpb-chart-page'); await c.delete(new URL('ocr/digits-3.bin', document.baseURI).pathname); await c.put(new URL('ocr/times-2.bin', document.baseURI).pathname, new Response('<title>無線網路登入</title>', {headers:{'content-type':'text/html'}})); await preOCR(); }); let k = await kept(); ok('辨識程式也不會存成登入頁，以前存錯的會換掉', !Object.values(k).includes(true) && 'times-2.bin' in k && !('digits-3.bin' in k), k);
    delete s3.files['/ocr/digits-3.bin']; delete s3.files['/ocr/gas.js']; await H.evaluate(() => preOCR()); k = await kept(); ok('網路好了就補齊', Object.keys(k).length === 9 && !Object.values(k).includes(true), k); s3.files['/ocr/gas.js'] = {html:WEB}; ok('存齊之後，辨識程式照樣載得進來', await H.evaluate(() => fetch('ocr/digits-3.bin').then(async r => r.ok && !/html/.test(r.headers.get('content-type')))));
    s3.files['/index.html'] = NOW; await s3.close(); await H.reload(); ok('之後斷網也打得開', await here()); await H.context().close(); }

  // 斷網
  site.files['/index.html'] = NOW; await A.reload(); await A.waitForSelector('tr:has-text("測試一")'); await site.close(); await A.reload(); ok('斷網重新整理可以開，看得到記錄', await A.waitForSelector('tr:has-text("測試一")').then(() => true, () => false)); const A2 = await tab(A.context(), site); ok('斷網時開新分頁也可以', !!await A2.waitForSelector('tr:has-text("測試一")')); await A.context().close();

  // 從舊版升級：記錄、登入、同步狀態都保留
  const old = await serve({'/index.html':OLD}), now = await serve({'/index.html':NOW}), drive = new Drive(), P = await device(b, old, {drive}), Q = await device(b, old, {drive, phone:true});
  await P.evaluate(() => putRec({id:'r1', rec:{...newRecord(), name:'測試甲', medicalRecordNo:'T001', date:'2026-01-01T00:00:00.000', commentImages:['x'.repeat(500)]}}).then(renderHome)); await P.evaluate(() => putRec({id:'r2', rec:{...newRecord(), name:'測試乙', medicalRecordNo:'T002', date:'2026-01-01T00:00:00.000'}}).then(renderHome)); await join(P, 'correct-horse-1', true); await join(Q, 'correct-horse-1');
  const oldEdit = (p, id, more) => p.evaluate(([id, more]) => mutRec(id, o => touch({...o, rec:{...o.rec, ...more}})).then(renderHome), [id, more]); await oldEdit(P, 'r1', {ward:'升級前改'}); old.files['/index.html'] = NOW; await P.reload(); await P.waitForSelector('#cloudbar'); await synced(P); await sync(P);
  let a = await all(P); ok('升級後記錄、照片、登入都保留，沒上傳的修改也會上傳', a.length === 2 && a[0].ward === '升級前改' && a[0].pics === 1 && !a.some(x => x.dirty), a);

  // 一台新版、一台舊版
  await sync(Q); ok('舊版裝置讀得到新版上傳的記錄', await Q.evaluate(async () => (await tx('records', 'readonly', s => s.get('r1'))).rec.ward) === '升級前改'); await oldEdit(Q, 'r1', {bed:'舊版改'}); await sync(Q); await sync(P); a = await all(P); ok('新版裝置讀得到舊版上傳的記錄', await P.evaluate(async () => (await getRow('r1')).rec.bed) === '舊版改' && a.length === 2, a);
  await edit(P, 'r1', {diagnosis:'新版改'}); await oldEdit(Q, 'r1', {ward:'舊版又改'}); await sync(Q); await sync(P); await sync(Q); a = await all(P); ok('兩台都改過：由新版那台自動合併', a.length === 2 && a[0].diagnosis === '新版改' && a[0].ward === '舊版又改', a); ok('舊版裝置得到合併後的內容，沒有變成兩個版本', await Q.evaluate(async () => { const L = await tx('records', 'readonly', s => s.getAll()); return L.length === 2 && L.find(x => x.id === 'r1').rec.diagnosis === '新版改'; }));
  await b.close(); await old.close(); await now.close();
});
