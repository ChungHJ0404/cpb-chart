// 填表：數字鍵盤、數值提醒、手機排版、自動儲存；不設定同步時一切都在本機
const {chromium, fs, ok, run, serve, Drive, device, tab, open, close, PAGE} = require('./lib');
run(async () => {
  const site = await serve(), b = await chromium.launch(), D = await device(b, site, {phone:true}), out = []; D.on('request', r => { if (!r.url().startsWith(site.url)) out.push(r.url()); });
  ok('首頁沒有多餘的文字', await D.evaluate(() => [...document.querySelector('#home').childNodes].every(n => n.nodeType === 1 || !n.data)), await D.evaluate(() => [...document.querySelector('#home').childNodes].filter(n => n.nodeType !== 1 && n.data).map(n => n.data)));
  await D.click('text=新記錄'); await D.waitForSelector('#form .sec'); ok('沒有設定同步時，表單上方不出現同步狀態', !(await D.$('#cloudchip')));

  // 手機鍵盤：數值欄跳出數字鍵盤，可能打「/」或「>」的不變
  const kb = await D.evaluate(() => Object.fromEntries([...document.querySelectorAll('#form .bg:not(.h) input')].map(i => [i.getAttribute('aria-label'), [i.inputMode, i.type]])));
  ok('血氣的數值欄跳出數字鍵盤', ['Hgb','Hct','PCO2','pH','PO2','SvO2','Ca2+','K','Lac','Na','HCO3','Temp'].every(k => kb[k] && kb[k][0] === 'decimal' && kb[k][1] === 'text'), kb); ok('BP、ACT、Heparin、Note 仍是文字鍵盤', ['BP','ACT','Heparin','Note'].every(k => kb[k] && kb[k][0] !== 'decimal'), kb);
  await D.fill('.bg:not(.h) [aria-label="PO2"]', '>500'); await D.fill('.bg:not(.h) [aria-label="BP"]', '80/50'); ok('數值欄仍可貼上或輸入符號', await D.evaluate(() => R.monitoringData[0].po2 + ' ' + R.monitoringData[0].bp) === '>500 80/50');

  // 排版與數值提醒
  await D.evaluate(() => { Object.assign(R, {dateOfBirth:'1950-06-01T00:00:00.000', date:'2016-01-01T00:00:00.000', cardioplegicType:'Plegisol', partialBypass:{onTime:'08:00', offTime:'09:10'}}); R.customBypassTimes.push(newBT()); renderForm(); });
  await D.fill('[aria-label="Height (cm)"]', '1700'); await D.fill('[aria-label="Weight (kg)"]', '70'); await D.fill('.bg:not(.h) [aria-label="pH"]', '74'); await D.waitForTimeout(100);
  const m = await D.evaluate(() => { const v = [...document.querySelectorAll('#form button,#form input,#form select')].filter(e => e.offsetWidth && e.type !== 'file'), name = e => (e.getAttribute('aria-label') || e.textContent || e.className) + ' ' + e.offsetWidth + 'x' + e.offsetHeight;
    const hit = [...document.querySelectorAll('#form .tr,#form .bg:not(.h),#form .r')].flatMap(r => { const k = [...r.children].map(c => c.getBoundingClientRect()); return k.flatMap((p, i) => k.slice(i + 1).filter(q => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1).map(() => r.className)); });
    return {wide:document.documentElement.scrollWidth, out:v.filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(name), small:v.filter(e => e.tagName === 'BUTTON' && Math.min(e.offsetWidth, e.offsetHeight) < 36).map(name), hit, cut:[...document.querySelectorAll('#form .tr input,#form .bg input')].filter(e => e.value && e.scrollWidth > e.clientWidth + 1).map(name), age:document.querySelector('[aria-label=Age]').value, warn:[...document.querySelectorAll('.vw:not([hidden])')].map(e => e.innerText)}; });
  ok('手機不必左右滑、按鈕夠大、不重疊', m.wide === 390 && ![m.out, m.small, m.hit, m.cut].some(L => L.length), m); ok('年齡依手術日計算', m.age === '65', m.age); ok('明顯打錯的數值會提醒', m.warn.length === 2 && /1700/.test(m.warn[0]) && /pH 74/.test(m.warn[1]), m.warn);
  ok('正常值與新生兒不誤報', await D.evaluate(() => [{heightCm:'170', weightKg:'70'}, {heightCm:'48', weightKg:'2.8', flowRatePerM2:'100-150', ciUnit:'ml/min/kg'}, {}].every(o => !valueWarnings(normalize({...newRecord(), ...o})).length) && !limitWarn('ph', '7.4') && !limitWarn('svO2', '75') && valueWarnings(normalize({...newRecord(), heightCm:'70', weightKg:'170'})).length === 1));

  // 自動儲存、關閉後再開
  await D.fill('[aria-label="Name"]', '測試一'); await D.fill('[aria-label="Ward"]', '8'); await D.click('#form button[title="返回"]'); await D.waitForSelector('tr:has-text("測試一")'); await D.reload(); await D.waitForSelector('tr:has-text("測試一")'); await open(D, '測試一'); ok('關閉、重新整理後內容都在', await D.inputValue('[aria-label="Ward"]') === '8' && await D.evaluate(() => R.monitoringData[0].bp) === '80/50');
  await D.fill('[aria-label="Bed"]', '3'); await D.waitForFunction(() => /已自動儲存/.test(statusEl.textContent)); await D.reload(); await D.waitForSelector('tr:has-text("測試一")'); await open(D, '測試一'); ok('沒有按返回就重新整理，內容也在', await D.inputValue('[aria-label="Bed"]') === '3');
  const two = await tab(D.context(), site); await open(two, '測試一'); ok('同一筆在兩個分頁開啟會提醒', await two.waitForFunction(() => /已在另一個分頁開啟/.test($('snk').textContent)).then(() => true, () => false));

  // 兩個分頁：清單和再次開啟都要拿到最新的內容
  await close(D); await two.evaluate(() => { $('snk').hidden = true; }); await two.fill('[aria-label="Name"]', '測試二'); await two.fill('[aria-label="Ward"]', '9'); await close(two); ok('另一個分頁改完，這個分頁的清單會跟著更新', await D.waitForSelector('tr:has-text("測試二")').then(() => true, () => false)); await open(D, '測試二'); ok('接著開啟也是最新的內容', await D.inputValue('[aria-label="Ward"]') === '9'); await close(D);
  await D.fill('[aria-label="搜尋"]', '測試二'); ok('搜尋得到新的內容', await D.locator('#home tbody tr').count() === 1); await D.fill('[aria-label="搜尋"]', '測試一'); ok('搜尋不到舊的內容', await D.locator('#home tbody tr').count() === 0); await D.fill('[aria-label="搜尋"]', ''); await D.evaluate(() => document.activeElement.blur());
  await two.click('tr:has-text("測試二") button[title="刪除"]'); ok('另一個分頁刪除，這個分頁也會消失', await D.waitForFunction(() => !document.querySelector('#home tbody tr')).then(() => true, () => false)); await two.click('#snk button'); await D.waitForSelector('tr:has-text("測試二")'); await two.close();

  // 資料庫存不進去時要說清楚，不能當成已儲存
  await open(D, '測試二'); await D.evaluate(() => { const f = IDBObjectStore.prototype.put; window.undo = () => { IDBObjectStore.prototype.put = f; }; IDBObjectStore.prototype.put = function () { throw new DOMException('空間不足', 'QuotaExceededError'); }; }); await D.fill('[aria-label="Diagnosis"]', '存不進去'); ok('存不進去時會提醒', await D.waitForFunction(() => /失敗/.test(statusEl.textContent + $('snk').textContent)).then(() => true, () => false), await D.evaluate(() => statusEl.textContent + '|' + $('snk').textContent));
  await D.evaluate(() => { undo(); $('snk').hidden = true; }); await D.fill('[aria-label="Diagnosis"]', '又可以存了'); await D.waitForFunction(() => /已自動儲存/.test(statusEl.textContent)); ok('恢復後接著儲存', await D.evaluate(async () => (await getRow(recId)).rec.diagnosis) === '又可以存了'); await close(D);
  ok('沒有設定同步時不連外部網站', !out.length, out);

  // 公開網站上不能有姓名：預設名單必須是空的
  ok('網站上沒有任何預設姓名', await D.evaluate(() => !DEFAULTS.surgeons.length && !DEFAULTS.technologists.length), await D.evaluate(() => [DEFAULTS.surgeons, DEFAULTS.technologists]));
  await b.close(); await site.close();
});
