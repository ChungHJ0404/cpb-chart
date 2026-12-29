// 表單開著時：另一台填的內容直接出現在畫面上，不打斷正在做的事；同步狀態與重新登入
const {chromium, ok, run, serve, Drive, device, tab, join, once, sync, add, edit, all, open, close, gas} = require('./lib');
const times = p => p.$$eval('#form .bg:not(.h) [aria-label="Time"]', L => L.map(x => x.value).join()), snk = p => p.evaluate(() => $('snk').hidden ? '' : $('snk').textContent);
const idle = p => p.evaluate(() => { typed = 0; $('snk').hidden = true; }), fill = (p, L) => p.evaluate(L => { R.monitoringData.splice(0, R.monitoringData.length, ...L.map(x => ({...newBG(), ...x}))); dirty(); areas['Blood Gas Data'].draw(); return flush(); }, L);
const more = (p, x) => p.evaluate(x => { const L = R.monitoringData; L.splice(0, L.length, ...byClock([[...L], [{...newBG(), ...x}]])); dirty(); areas['Blood Gas Data'].draw(); return flush(); }, x);
run(async () => {
  const site = await serve(), drive = new Drive(), b = await chromium.launch();
  const A = await device(b, site, {drive}), B = await device(b, site, {drive, phone:true});
  for (const n of ['甲','乙','丙','丁','戊']) await add(A, 'r' + n, '測試' + n); await join(A, 'correct-horse-1', true); await join(B, 'correct-horse-1');
  for (const p of [A, B]) await open(p, '測試甲');

  // 電腦正在填病房，手機填 3 組血氣
  await A.fill('[aria-label="Ward"]', 'W5'); await fill(B, [gas('09:00'), gas('10:00'), gas('11:00')]); await once(B);
  await once(A); ok('正在打字時先不動畫面', await times(A) === '');
  const t0 = Date.now(); await A.waitForFunction(() => R.monitoringData.length === 3, null, {timeout:15000}); ok('停下來約 8 秒後自動出現另一台填的血氣', await times(A) === '09:00,10:00,11:00' && Date.now() - t0 < 12000, [await times(A), Date.now() - t0]);
  ok('自己填的還在，游標也還在原來的格子', await A.inputValue('[aria-label="Ward"]') === 'W5' && await A.evaluate(() => document.activeElement.getAttribute('aria-label')) === 'Ward');
  ok('說明加入了哪個區塊', /Blood Gas Data 已加入/.test(await snk(A)), await snk(A));
  await once(A); await idle(B); await once(B); ok('手機也看得到電腦填的病房', await B.inputValue('[aria-label="Ward"]') === 'W5');

  // 游標就在有變動的區塊裡：插入較早的一組後，仍停在同一組的同一格
  await A.locator('#form .bg:not(.h)').nth(1).locator('[aria-label="K"]').click(); await A.keyboard.press('End'); await A.keyboard.press('ArrowLeft');
  await more(B, gas('08:00')); await once(B); await idle(A); await once(A);
  ok('血氣依時間排好', await times(A) === '08:00,09:00,10:00,11:00', await times(A));
  ok('游標仍在同一組的同一格、同一個位置', await A.evaluate(() => { const L = [...document.querySelectorAll('#form .bg:not(.h) [aria-label="K"]')]; return L.indexOf(document.activeElement) === 2 && document.activeElement.selectionStart === document.activeElement.value.length - 1; }));

  // 捲動位置不跳：看著下方時，上方的區塊多了幾列
  await A.evaluate(() => { document.activeElement.blur(); scrollTo(0, 99999); }); const y = await A.evaluate(() => document.querySelector('canvas.dw').getBoundingClientRect().top);
  for (const t of ['12:00','13:00','14:00']) await more(B, gas(t)); await B.evaluate(() => { R.antiDrugEntries = [{...newDrug(), drug:'A'}, {...newDrug(), drug:'B'}, {...newDrug(), drug:'C'}]; dirty(); return flush(); }); await once(B); await idle(A); await once(A); await A.waitForTimeout(150);
  const y2 = await A.evaluate(() => document.querySelector('canvas.dw').getBoundingClientRect().top); ok('正在看的地方不會跳走', Math.abs(y - y2) < 3, [y, y2]); ok('藥物也加進來了', await A.evaluate(() => R.antiDrugEntries.length) === 3);

  // 正在畫的圖、對話框、可以復原的提示都不受影響
  const cv = await A.locator('canvas.dw').boundingBox(); await A.mouse.move(cv.x + 40, cv.y + 40); await A.mouse.down(); await A.mouse.move(cv.x + 140, cv.y + 90, {steps:5}); await A.mouse.up();
  await more(B, gas('15:00')); await once(B); await idle(A); await A.click('#form button[title="匯出 PDF"]'); await A.waitForSelector('dialog'); await idle(A); await once(A); ok('開著對話框時先不動', !(await times(A)).includes('15:00'));
  await A.click('dialog .btn:text-is("取消")'); await idle(A); await A.locator('#form .dr').last().locator('button[title="刪除"]').click(); await A.evaluate(() => { typed = 0; }); await once(A); ok('還能按「復原」時先不動', !(await times(A)).includes('15:00'));
  await A.click('#snk button'); ok('復原正常', await A.evaluate(() => R.antiDrugEntries.length) === 3); await idle(A); await once(A);
  ok('之後就會加入，還沒存的繪圖也還在', (await times(A)).includes('15:00') && await A.evaluate(() => drawState.unsaved())); await A.locator('#form button[title="清除畫布"]').click();

  // 正在選照片時先不動，不然選好的照片會沒有反應
  await idle(A); await A.evaluate(() => { filing = true; }); await more(B, gas('16:00')); await once(B); await once(A); ok('選照片的畫面開著時先不動', !(await times(A)).includes('16:00')); await A.evaluate(() => { typed = 0; document.querySelector('#form input[type=file]').dispatchEvent(new Event('cancel', {bubbles:true})); }); await once(A); ok('選好或取消之後就加入', (await times(A)).includes('16:00'), await times(A));

  // 剛打的字還沒存進資料庫，另一台的修改剛好進來
  await B.evaluate(() => { R.bed = '12'; dirty(); return flush(); }); await once(B); await idle(A);
  await A.evaluate(() => { document.querySelector('[aria-label="Diagnosis"]').value = '剛打的'; R.diagnosis = '剛打的'; dirty(); return Cloud.run(); });
  ok('還沒存的字不會不見', await A.evaluate(async () => { const x = await getRow('r甲'); return [x.rec.diagnosis, x.rec.bed, R.diagnosis, R.bed].join(); }) === '剛打的,12,剛打的,12', await A.evaluate(async () => (await getRow('r甲')).rec.diagnosis + R.bed));
  await idle(B); await once(B); await close(A); await close(B); await sync(A); await sync(B); let a = await all(A); ok('關閉後兩台一致，沒有變成兩個版本', JSON.stringify(a) === JSON.stringify(await all(B)) && a.length === 5, a);

  // 同一格填了不同內容：先不動，關閉表單後再選
  await open(A, '測試乙'); await A.fill('[aria-label="Ward"]', '甲方'); await A.evaluate(() => flush()); await idle(A); await edit(B, 'r乙', {ward:'乙方', bed:'3'}); await sync(B); await once(A); // 先收起舊訊息，另一台才上傳：每分鐘的自動同步剛好先看到時，訊息也還在
  ok('改到同一格：說明後先不動', await A.inputValue('[aria-label="Ward"]') === '甲方' && /Patient Information 填了不同的內容/.test(await snk(A)), await snk(A)); await idle(A); await once(A); ok('同一件事只說一次', await snk(A) === '');
  drive.log = []; await once(A); ok('等待期間不重複下載', !drive.log.some(x => /下載f/.test(x) && x.includes(drive.file('r乙.cpb').id)), drive.log);
  await close(A); await sync(A); a = (await all(A)).filter(x => x.id.startsWith('r乙')); ok('關閉後變成兩個版本給使用者選，其他修改兩邊都有', a.length === 2 && a.every(x => x.name === '測試乙') && a.map(x => x.ward).sort().join() === '乙方,甲方', a);

  // 另一台把這筆刪掉
  await open(A, '測試丙'); await idle(A); await B.evaluate(() => setTrash('r丙', localNow())); await sync(B); await once(A);
  ok('另一台刪除：說明後表單照常', /被刪除/.test(await snk(A)) && await A.isVisible('#form [aria-label="Ward"]'), await snk(A)); await A.fill('[aria-label="Ward"]', '8'); await close(A); await sync(A); await sync(B);
  ok('繼續填寫就會保留', (await all(B)).find(x => x.id === 'r丙').trash === false && (await all(B)).find(x => x.id === 'r丙').ward === '8');
  await open(A, '測試丁'); await B.evaluate(() => setTrash('r丁', localNow())); await sync(B); await idle(A); await once(A); await close(A); await sync(A); ok('沒有修改就跟著移到垃圾桶', (await all(A)).find(x => x.id === 'r丁').trash);

  // 同一台電腦的另一個分頁也開著同一筆
  await open(A, '測試戊'); const A2 = await tab(A.context(), site); await open(A2, '測試戊'); await idle(A); await edit(B, 'r戊', {ward:'B改'}); await sync(B); await once(A);
  ok('兩個分頁開著同一筆：不自動加入，說明關閉後會合併', await A.inputValue('[aria-label="Ward"]') === '' && /關閉表單後會自動合併/.test(await snk(A)), await snk(A)); await A2.close(); await idle(A); await once(A); ok('只剩一個分頁後就加入', await A.inputValue('[aria-label="Ward"]') === 'B改');

  // 填表中登入過期
  drive.tokens.clear(); await A.fill('[aria-label="Bed"]', '5'); await A.evaluate(() => flush()); await once(A);
  ok('表單上方顯示要登入', /點這裡登入/.test(await A.textContent('#cloudchip')) && /warn/.test(await A.getAttribute('#cloudchip', 'class')), await A.textContent('#cloudchip')); ok('下方另外提示一次', /登入已過期/.test(await snk(A)) && await A.isVisible('#snk button'));
  await A.click('#snk button'); await A.waitForFunction(() => /已同步/.test($('cloudchip').textContent)); ok('點一下重新登入後接著同步', !(await all(A)).find(x => x.id === 'r戊').dirty);
  await b.close(); await site.close();
});
