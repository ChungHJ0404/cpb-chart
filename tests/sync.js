// 雲端同步：兩台裝置各自修改、同時修改、斷線、刪除、重新登入
const {chromium, ok, run, serve, Drive, device, join, synced, once, sync, add, edit, all, open, close} = require('./lib');
run(async () => {
  const site = await serve(), drive = new Drive(), b = await chromium.launch(), same = async (x, y) => JSON.stringify(await all(x)) === JSON.stringify(await all(y));
  const A = await device(b, site, {drive}), B = await device(b, site, {drive, phone:true});
  await add(A, 'r1', '測試甲'); await add(A, 'r2', '測試乙'); await join(A, 'correct-horse-1', true);
  ok('第一台上傳 2 筆', drive.recs().length === 2);
  ok('雲端看不到明文', ![...drive.files.values()].some(f => f.body && (f.body.includes('測試') || f.body.includes('medicalRecordNo'))));
  await B.click('#cloudbar'); await B.click('text=用 Google 帳號登入'); await B.fill('[aria-label="同步密碼"]', 'wrong-password'); await B.click('dialog .btn.fill');
  ok('同步密碼錯誤會擋下', await B.waitForFunction(() => /不正確/.test(document.querySelector('dialog .er0').textContent)).then(() => true, () => false));
  ok('輸入同步密碼的畫面沒有多出奇怪的字', !/null|undefined|NaN|\[object/.test(await B.textContent('dialog')), await B.textContent('dialog'));
  await B.fill('[aria-label="同步密碼"]', 'correct-horse-1'); await B.click('dialog .btn.fill'); await B.waitForSelector('dialog', {state:'detached'}); await synced(B);
  ok('第二台下載 2 筆', (await all(B)).length === 2);

  // 兩台改不同的格子：自動合併，不會變成兩個版本
  await edit(A, 'r1', {diagnosis:'DX-A'}); await edit(B, 'r1', {ward:'W5'}); await sync(A); await sync(B); await sync(A);
  let a = await all(A), r = a.find(x => x.id === 'r1'); ok('改不同格：自動合併成一筆', a.length === 2 && r.diagnosis === 'DX-A' && r.ward === 'W5' && await same(A, B), a);
  ok('自動合併有告知', /自動合併/.test(await B.textContent('#snk')));

  // 改同一格：兩個版本都保留，其他修改兩邊都有，由使用者選
  await edit(A, 'r1', {diagnosis:'DX-1', bed:'11'}); await edit(B, 'r1', {diagnosis:'DX-2', ward:'W6'}); await sync(A); await sync(B); await sync(A);
  a = await all(A); ok('改同一格：兩個版本都保留', a.length === 3 && a.filter(x => ['DX-1','DX-2'].includes(x.diagnosis)).every(x => x.ward === 'W6') && a.some(x => x.of === 'r1') && await same(A, B), a);
  ok('提示說明是哪個區塊', /Surgery Information/.test(await B.textContent('#snk')), await B.textContent('#snk'));
  await B.waitForSelector('tr.cf'); await B.evaluate(() => { $('snk').hidden = true; });
  ok('手機上看得到完整的提示', await B.evaluate(() => [...document.querySelectorAll('.cf button')].every(e => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth) && document.documentElement.scrollWidth <= innerWidth));
  await B.click('.cf button'); const diff = await B.$$eval('.vs .df', L => L.map(x => x.innerText));
  ok('只列出填得不同的那一格', diff.length === 2 && diff.every(t => /DX-/.test(t) && !/W6/.test(t)), diff);
  await B.locator('.vs').nth(1).locator('button').click(); await B.waitForSelector('dialog', {state:'detached'}); await sync(B); await sync(A); a = await all(A);
  ok('選好後只剩一份，另一份在垃圾桶', await same(A, B) && a.filter(x => !x.trash && x.id.startsWith('r1')).length === 1 && a.filter(x => x.trash).length === 1, a);

  // 刪除
  await A.evaluate(() => delRec('r1')); await sync(A); await sync(B); ok('永久刪除會同步', !(await all(B)).some(x => x.id === 'r1'));
  await A.evaluate(() => delRec('r2')); await edit(B, 'r2', {diagnosis:'B-edit'}); await sync(A); await sync(B); await sync(A);
  ok('一台永久刪除、另一台有修改：保留修改', (await all(A)).some(x => x.id === 'r2' && x.diagnosis === 'B-edit') && await same(A, B));
  await A.evaluate(() => setTrash('r2', localNow())); await edit(B, 'r2', {bed:'7'}); await sync(A); await sync(B); await sync(A);
  ok('一台丟垃圾桶、另一台有修改：不會丟掉', (await all(A)).find(x => x.id === 'r2').trash === false && await same(A, B));
  await edit(A, 'r2', {ward:'9'}); await edit(B, 'r2', {ward:'9'}); await sync(A); await sync(B); ok('兩台改成一樣的內容不算衝突', !(await all(B)).some(x => x.of === 'r2'));

  // 斷線與同時上傳
  await edit(A, 'r2', {ward:'10'}); drive.lose = 1; await once(A); await edit(A, 'r2', {ward:'11'}); await sync(A); await sync(B);
  ok('上傳成功但沒收到回應：不會變成兩個版本', !(await all(A)).some(x => x.of === 'r2') && (await all(B)).find(x => x.id === 'r2').ward === '11');
  await add(A, 'r3', '丙'); drive.lose = 1; await once(A); await sync(A); ok('新增時沒收到回應：雲端只有一份', drive.recs().filter(f => f.name === 'r3.cpb').length === 1); await sync(B);
  await edit(A, 'r3', {ward:'AA'}); await edit(B, 'r3', {bed:'BB'}); const f3 = drive.file('r3.cpb'), old = f3.body; await sync(A); f3.body = old; await sync(B); await sync(A); await sync(B);
  a = await all(A); ok('同時上傳、後面的蓋掉前面的：兩邊的修改都還在，也不必選', a.find(x => x.id === 'r3').ward === 'AA' && a.filter(x => x.id.startsWith('r3')).length === 1 && await same(A, B), a);

  // 大檔案、兩台匯入同一份舊資料
  await add(A, 'r4', '大圖', {commentImages:['A'.repeat(6e6)]}); await sync(A); await sync(B); ok('大檔案分段上傳', drive.big === 1 && (await all(B)).find(x => x.id === 'r4').pics === 1);
  await add(A, 'impA', '舊資料', {medicalRecordNo:'OLD', monitoringData:[]}); await add(B, 'impB', '舊資料', {medicalRecordNo:'OLD', monitoringData:[]}); await sync(A); await sync(B); await sync(A);
  ok('兩台匯入同一份舊資料只留一筆', (await all(A)).filter(x => x.name === '舊資料').length === 1 && await same(A, B));

  // 登入過期
  drive.tokens.clear(); await edit(A, 'r2', {ward:'12'}); await once(A); ok('登入過期會提示、並說明幾筆未上傳', /登入以繼續同步，1 筆未上傳/.test(await A.textContent('#cloudbar')), await A.textContent('#cloudbar'));
  A.context().email = 'other@example.com'; await A.click('#cloudbar'); ok('登入別的帳號會擋下', await A.waitForFunction(() => /請用原本的帳號/.test($('snk').textContent)).then(() => true, () => false)); A.context().email = 'test@example.com';
  await A.click('#cloudbar'); await synced(A); ok('重新登入後接著上傳', !(await all(A)).some(x => x.dirty)); await once(B); await B.click('#cloudbar'); await synced(B); ok('另一台重新登入後取得更新', (await all(B)).find(x => x.id === 'r2').ward === '12');
  await B.reload(); await B.waitForSelector('#cloudbar'); await synced(B); ok('重新整理後自動同步', true);

  // 離線
  await B.context().setOffline(true); await add(B, 'r5', '離線新增'); await once(B); ok('離線會說明', /離線/.test(await B.textContent('#cloudbar'))); await B.context().setOffline(false); await sync(B); await sync(A); ok('恢復連線後上傳', (await all(A)).some(x => x.id === 'r5'));

  // 回應收到一半斷線（例如走出無線網路的範圍）：說的是離線，不是檔案壞了
  for (const [what, re, skip] of [['讀密碼說明檔', 'alt=media', 0], ['下載記錄', 'alt=media', 1], ['讀檔案清單', 'nextPage', 0]]) { await edit(A, 'r5', {ward:what}); await sync(A);
    await B.evaluate(([re, skip]) => { const f = window.fetch; let n = 0; window.fetch = (u, o) => new RegExp(re).test(u) && n++ === skip ? f('/half') : f(u, o); window.heal = () => { window.fetch = f; }; }, [re, skip]); await once(B); const t = await B.textContent('#cloudbar');
    await B.evaluate(() => heal()); await sync(B); ok(what + '到一半斷線：說明是離線，之後自己接上', /^離線/.test(t) && (await all(B)).find(x => x.id === 'r5').ward === what, t); }

  // 停在 iOS 15 的舊 iPhone：沒有 AbortSignal.timeout，一樣能登入、上傳、下載；太久沒有回應也會停下來
  const D = await device(b, site, {drive, phone:true, init:() => { delete AbortSignal.timeout; }}); await join(D, 'correct-horse-1'); const n0 = (await all(D)).length; await add(D, 'old15', '舊手機新增'); await sync(D); await sync(A); await edit(A, 'old15', {ward:'15'}); await sync(A); await sync(D);
  ok('iOS 15 的舊 iPhone 也能登入、下載、上傳', n0 === (await all(A)).length - 1 && (await all(A)).some(x => x.name === '舊手機新增') && (await all(D)).find(x => x.id === 'old15').ward === '15', [n0, await D.textContent('#cloudbar')]); ok('沒有回應時會停下來，不會一直等', await D.evaluate(async () => { const s = AbortSignal.timeout(60), a = s.aborted; await new Promise(r => setTimeout(r, 200)); return !a && s.aborted; })); await D.context().close(); await sync(B);

  // 網路慢也要傳得完：檔案越大，等越久
  await B.evaluate(() => { const f = AbortSignal.timeout.bind(AbortSignal); window.waits = []; AbortSignal.timeout = ms => { waits.push(ms); return f(ms); }; }); await add(B, 'big', '很多照片', {commentImages:Array.from({length:3}, (_, i) => String(i).repeat(1e6))}); await once(B); const up = await B.evaluate(() => Math.max(...waits.splice(0)));
  await A.evaluate(() => { const f = AbortSignal.timeout.bind(AbortSignal); window.waits = []; AbortSignal.timeout = ms => { waits.push(ms); return f(ms); }; }); await sync(A); const down = await A.evaluate(() => [Math.min(...waits), Math.max(...waits)]); ok('照片多的記錄給足時間傳完（3 MB 至少 4 分鐘），一般的等 2 分鐘', up >= 24e4 && down[1] >= 24e4 && down[0] < 121e3, [up, down]);
  await A.evaluate(() => mutRec('big', o => touch(o, {rec:{...o.rec, deletedAt:localNow()}})).then(renderHome)); await sync(A); await sync(B);

  // 雲端檔案被刪掉或損壞
  drive.files.delete(drive.file('r5.cpb').id); await sync(A); ok('雲端檔案不見會補上', !!drive.file('r5.cpb'));
  const f5 = drive.file('r5.cpb'), good = f5.body; f5.body = Buffer.from('x'.repeat(80)); await once(A); ok('雲端檔案損壞：本機的記錄不受影響', /無法解密/.test(await A.textContent('#cloudbar')) && (await all(A)).some(x => x.name === '離線新增')); f5.body = good; await sync(A);

  // 垃圾桶與復原
  await A.evaluate(() => tx('records', 'readwrite', s => s.put({id:'legacy', rec:{...newRecord(), name:'舊格式'}})).then(() => { cache = null; }).then(renderHome)); await sync(A); await sync(B); ok('最早期格式的記錄也能上傳', (await all(B)).some(x => x.id === 'legacy'));
  await A.click('tr:has-text("舊格式") button[title="刪除"]'); await A.waitForSelector('#snk button'); await sync(A); await sync(B); ok('垃圾桶會同步', (await all(B)).find(x => x.id === 'legacy').trash);
  await A.click('#snk button'); await A.waitForSelector('tr:has-text("舊格式")'); await sync(A); await sync(B); ok('復原會同步', !(await all(B)).find(x => x.id === 'legacy').trash);
  // 剛刪除、畫面上有「復原」時正好同步到：按鈕要留著，合併的說明晚一點再出現
  await edit(A, 'r2', {diagnosis:'同步中'}); await sync(A); await edit(B, 'r2', {ward:'W9'}); await B.click('tr:has-text("舊格式") button[title="刪除"]'); await B.waitForSelector('#snk button'); await once(B); const hold = await B.evaluate(() => !$('snk').hidden && !!$('snk').querySelector('button')); if (hold) await B.click('#snk button');
  ok('同步的訊息不會蓋掉「復原」', hold && await B.waitForFunction(() => /自動合併/.test($('snk').textContent)).then(() => true, () => false) && !(await all(B)).find(x => x.id === 'legacy').trash); await sync(B); await sync(A);
  drive.log = []; await sync(A); ok('沒有變動時不重傳', !drive.log.some(h => /PATCH|POST/.test(h)), drive.log);
  await b.close(); await site.close();
});
