// 同一個病歷號、同一天已經有記錄時的提醒：什麼時候出現、直接打開那一筆、清單上的標示、兩台同步
const {chromium, ok, run, serve, Drive, device, tab, join, once, sync, add, edit, all, open, close} = require('./lib');
run(async () => {
  const site = await serve(), b = await chromium.launch(), D = new Drive(), p = await device(b, site, {drive:D, phone:true}), day = '2026-01-01T00:00:00.000';
  const says = q => q.locator('.dup b').allTextContents(), MRN = '[aria-label="Medical Record No."]', blank = async q => { await q.click('text=新記錄'); await q.waitForSelector('#form .sec'); };
  const wait = (q, n) => q.waitForFunction(n => document.querySelectorAll('.dup').length === n, n, {timeout:4000}).then(() => true, () => false), quiet = async q => { await q.waitForTimeout(900); return q.locator('.dup').count(); };
  const setDay = (q, d) => q.evaluate(d => { R.date = d; dirty(); recalc(); }, d), marks = q => q.evaluate(() => [...document.querySelectorAll('#home tbody tr:not(.cf)')].map(r => r.querySelector('.nm').textContent + (r.querySelector('.du') ? '：' + r.querySelector('.du').textContent : '')));
  await add(p, 'a1', '測試甲', {medicalRecordNo:'T-0101'}); await add(p, 'a2', '測試乙', {medicalRecordNo:'T0202'}); await add(p, 'a3', '測試甲', {medicalRecordNo:'T0101', date:'2026-01-02T00:00:00.000'});
  ok('病歷號相同但不同天：清單沒有標示', (await marks(p)).every(t => !t.includes('筆')), await marks(p)); await open(p, '測試乙'); ok('沒有重複時不出現提醒', await quiet(p) === 0); await close(p);

  // 什麼時候出現
  await blank(p); await p.fill(MRN, 'T0101'); ok('只有病歷號相同、日期不同：不提醒', await quiet(p) === 0); await setDay(p, day); ok('日期也相同就提醒', await wait(p, 1)); ok('還沒填姓名：當作同一位病人', (await says(p))[0] === '這位病人這一天已經有記錄', await says(p));
  ok('看得到是哪一筆、什麼時候改的，按鈕夠大', /測試甲.*今天 \d\d:\d\d 修改/.test(await p.locator('.dup small').textContent()) && (await p.locator('.dup .link').boundingBox()).height >= 36, await p.locator('.dup').textContent());
  await p.fill('[aria-label="Name"]', '測試丙'); await p.waitForFunction(() => /別人/.test(document.querySelector('.dup').textContent)); ok('姓名不同：說明是別人的記錄（多半是病歷號打錯）', (await says(p))[0] === '這個病歷號這一天已有別人的記錄'); await p.fill('[aria-label="Name"]', ' 測試甲 '); await p.waitForFunction(() => /這位病人/.test(document.querySelector('.dup').textContent)); ok('姓名改成一樣就換回來', true);
  await p.fill(MRN, 'T0109'); ok('病歷號改掉，提醒就消失', await wait(p, 0)); for (const s of ['t0101', ' T 0101 ', 'Ｔ０１０１', 't-01-01']) { await p.fill(MRN, s); ok(`寫法不同也算同一個：「${s}」`, await wait(p, 1)); await p.fill(MRN, ''); ok('　清空後消失', await wait(p, 0)); }

  // 直接打開那一筆
  await p.fill(MRN, 'T0101'); await wait(p, 1); await p.click('.dup .link'); await p.waitForFunction(() => R && recId === 'a1'); ok('打開的是原本那一筆，剛才新增的有存好', (await all(p)).length === 4 && await p.inputValue(MRN) === 'T-0101');
  ok('問要不要把剛才新增的移走', /剛才新增的那一筆還在清單裡.*移到垃圾桶/.test(await p.textContent('#snk'))); await p.click('#snk button'); ok('移走後提醒消失', await wait(p, 0) && (await all(p)).filter(x => x.trash).length === 1); await p.click('#snk button'); ok('按復原就回來，提醒又出現', await wait(p, 1) && !(await all(p)).some(x => x.trash));
  const id = (await all(p)).find(x => !/^a\d/.test(x.id)).id; await p.click('.dup .link'); await p.waitForFunction(id => R && recId === id, id); await p.waitForTimeout(300); ok('兩筆都是以前的：直接切換，不再問', await p.evaluate(() => $('snk').hidden || !/剛才新增/.test($('snk').textContent)));
  await p.waitForTimeout(400); await p.goBack(); await p.waitForSelector('#home tbody tr'); await p.waitForTimeout(300); ok('切換之後按上一頁：回到清單', await p.evaluate(() => !$('home').hidden && !R && deep === layers()));
  ok('清單標出同一天有幾筆，其他天的不標', (await marks(p)).map(t => t.replace(/ (?=測|：)/g, '')).sort().join() === ['測試乙', '測試甲', '測試甲：同一天有 2 筆', '測試甲：同一天有 2 筆'].sort().join(), await marks(p));

  // 有還沒存的圖：先問
  await p.evaluate(id => openForm({id}), id); await p.waitForSelector('.dup'); await p.locator('canvas.dw').scrollIntoViewIfNeeded(); await p.click('.dgo'); const c = await p.locator('canvas.dw').boundingBox(); await p.touchscreen.tap(c.x + 60, c.y + 60); await p.evaluate(() => scrollTo(0, 0)); await p.click('.dup .link'); await p.waitForSelector('dialog');
  ok('有還沒存的圖：先問，按取消就留在這一筆', /繪圖尚未儲存/.test(await p.textContent('dialog')) && (await p.click('dialog >> text=取消'), await p.waitForTimeout(300), await p.evaluate(id => recId === id && drawState.unsaved(), id)));
  await p.click('.dup .link'); await p.click('text=放棄繪圖'); await p.waitForFunction(() => R && recId === 'a1'); await p.waitForTimeout(700); await p.reload(); await p.waitForFunction(() => typeof R !== 'undefined' && db && (R || document.querySelector('#home h1'))); ok('放棄後打開原本那一筆，之後重新載入也還是這一筆', await p.evaluate(() => R && recId) === 'a1', await p.evaluate(() => [R && recId, history.state])); await close(p); await p.evaluate(id => mutRec(id, () => null).then(renderHome), id);

  // 不算重複的：垃圾桶、同一筆的兩個版本
  await add(p, 'b1', '測試甲', {medicalRecordNo:'T0101', deletedAt:'2026-01-03T00:00:00.000'}); await open(p, '測試甲'); await close(p); await p.evaluate(() => openForm({id:'a1'})); ok('垃圾桶裡的不算', await quiet(p) === 0); await close(p); await p.evaluate(() => mutRec('b1', () => null));
  await add(p, 'c1', '測試甲', {medicalRecordNo:'T0101'}); await p.evaluate(() => mutRec('c1', o => ({...o, conflictOf:'a1'})).then(renderHome)); await p.evaluate(() => openForm({id:'a1'})); ok('同一筆的兩個版本不算（清單已經會問要留哪一個）', await quiet(p) === 0); await close(p); ok('清單也不標', (await marks(p)).every(t => !t.includes('同一天')), await marks(p)); await p.evaluate(() => mutRec('c1', () => null).then(renderHome));

  // 兩台各建一筆，同步之後才知道
  await join(p, 'correct-horse-1', true); const q = await device(b, site, {drive:D}); await join(q, 'correct-horse-1'); await sync(q); await add(p, 'p1', '測試丁', {medicalRecordNo:'T0404'}); await add(q, 'q1', '測試丁', {medicalRecordNo:'T0404', diagnosis:'電腦建的'}); await open(p, '測試丁'); await p.evaluate(() => scrollTo(0, 2600)); const y0 = await p.evaluate(() => [...document.querySelectorAll('.sec')].map(e => e.getBoundingClientRect().top).find(t => t > 80));
  ok('同步之前：這台還不知道', await quiet(p) === 0); await sync(q); await once(p); ok('表單開著時，另一台的記錄同步進來就提醒', await wait(p, 1), await all(p)); const y1 = await p.evaluate(() => [...document.querySelectorAll('.sec')].map(e => e.getBoundingClientRect().top).find(t => t > 80)); ok('提醒出現時，正在看的地方沒有跳動', Math.abs(y0 - y1) < 1, [y0, y1]);
  await p.evaluate(() => scrollTo(0, 0)); await p.click('.dup .link'); await p.waitForFunction(() => R && recId === 'q1'); ok('打開的是另一台建的那一筆', await p.inputValue('[aria-label="Diagnosis"]') === '電腦建的'); await close(p); await sync(p); await sync(q); ok('兩台的清單都標出來', [await marks(p), await marks(q)].every(L => L.filter(t => t.includes('同一天有 2 筆')).length === 2), [await marks(p), await marks(q)]);
  await add(p, 'p2', '測試丁', {medicalRecordNo:'T0404'}); await p.evaluate(() => openForm({id:'p1'})); ok('有三筆時，另外兩筆各一行', await wait(p, 2)); await close(p); ok('清單改成 3 筆', (await marks(p)).filter(t => t.includes('同一天有 3 筆')).length === 3, await marks(p));

  // 兩個分頁；重新載入；報表不受影響
  const p2 = await tab(p.context(), site); await p2.evaluate(() => openForm({id:'a2'})); ok('第二個分頁：原本沒有重複', await quiet(p2) === 0); await edit(p, 'a3', {medicalRecordNo:'T0202', date:day}); ok('在另一個分頁改成一樣，這裡也會提醒', await wait(p2, 1)); await p2.reload(); await p2.waitForSelector('#form .sec'); ok('重新載入後提醒還在', await wait(p2, 1));
  ok('報表、PDF、純文字都不含提醒', await p2.evaluate(() => ![reportHTML(R), printHTML(R), plainText(R)].some(s => /已經有記錄|同一天/.test(s)))); await b.close(); await site.close();
});
