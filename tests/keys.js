// 用鍵盤填表：按 Enter 跳到下一格；時間直接打數字；Ctrl+S 儲存；Shift+Tab 往回走；打 Heparin 時單位自動換成 U
const {chromium, ok, run, serve, device, add, open, close, until} = require('./lib');
run(async () => {
  const site = await serve(), b = await chromium.launch(), p = await device(b, site), m = await device(b, site, {phone:true}), W = {medicalRecordNo:'T0001'};
  await Promise.all([p, m].map(async q => { await q.evaluate(() => { presets = {...presets, surgeons:['範例醫師甲', '範例醫師乙']}; }); await add(q, 'r1', '測試一', W); await open(q, '測試一'); }));
  const at = q => q.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.tagName), F = n => `#form [aria-label="${n}"]`, enter = async q => { await q.keyboard.press('Enter'); return at(q); };
  const walk = async (q, from, n) => { await q.focus(F(from)); const L = []; for (let i = 0; i < n; i++) L.push(await enter(q)); return L; }, same = async q => { await q.waitForTimeout(500); return q.evaluate(async () => !document.querySelector('dialog') && eqJ(normalize((await getRow(recId)).rec), R)); };
  // 送出特別的 Enter（輸入法、組合鍵），回傳有沒有被攔下來
  const send = (q, o) => q.evaluate(o => { const e = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, ...o}); if (o.code) Object.defineProperty(e, 'keyCode', {value:o.code}); document.activeElement.dispatchEvent(e); return e.defaultPrevented; }, o);

  // 電腦：每一格都停
  const pc = await walk(p, 'Name', 24); ok('電腦：Patient Information 照順序，計算出來的 Age、BSA 跳過', pc.slice(0, 13).join('｜') === 'Medical Record No.｜Date｜Date of Birth｜Gender｜Ward｜Bed｜Weight (kg)｜Height (cm)｜Blood Type｜RH｜CI｜CI 單位｜Perfusion Flow (ml/min)', pc);
  ok('電腦：接著是手術資料和管路，勾選框跳過', pc.slice(13).join('｜') === 'Diagnosis｜Procedure｜Surgeons｜Technologists｜Oxygenator｜Arterial Line size｜Arterial Line 單位｜Venous Line size｜SACP size｜SACP 單位｜RCP size', pc.slice(13)); ok('一路按下去，沒有打開視窗，內容也沒有改變', await same(p));
  const all = await p.evaluate(async () => { const L = [...$('form').querySelectorAll('input,select,textarea')].filter(x => x.tabIndex >= 0 && x.offsetParent && !/^(checkbox|range|file)$/.test(x.type)); L[0].focus(); let n = 1; for (; n < 400; n++) { const a = document.activeElement; if (a.tagName === 'TEXTAREA') break; if (a !== L[n - 1]) return `第 ${n} 格應該是 ${L[n - 1].getAttribute('aria-label')}，實際是 ${a.getAttribute('aria-label')}`; a.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true})); } return document.activeElement === L[n - 1] ? n : '停在不對的地方'; }); ok(`從第一格到 Comments，一格都沒有漏掉（${all} 格）`, all > 60, all);
  await p.fill(F('Height (cm)'), '165'); await p.focus(F('Weight (kg)')); await enter(p); await p.keyboard.type('170'); ok('跳過去時會選取原本的內容，直接打字就取代', await p.evaluate(() => R.heightCm) === '170');
  await p.focus(F('Weight (kg)')); for (let i = 0; i < 6; i++) await p.keyboard.down('Enter'); await p.keyboard.up('Enter'); ok('按住不放只跳一格', await at(p) === 'Height (cm)', await at(p));
  await p.locator('.sh', {hasText:'Surgery Information'}).click(); ok('收起來的段落會跳過', (await walk(p, 'Perfusion Flow (ml/min)', 1))[0] === 'Arterial Line size', await at(p)); await p.locator('.sh', {hasText:'Surgery Information'}).click();

  // 不該跳的時候
  await p.focus(F('Ward')); ok('中文輸入法選字時不跳', !await send(p, {isComposing:true}) && !await send(p, {code:229}) && await at(p) === 'Ward'); const word = q => q.evaluate(() => { const a = document.activeElement; for (const t of ['compositionstart', 'compositionend']) a.dispatchEvent(new CompositionEvent(t, {bubbles:true, data:'病'})); }); await word(p); await p.waitForTimeout(150); ok('選完字之後，按一次就跳', await send(p, {}) && await at(p) === 'Bed', await at(p)); await p.focus(F('Ward'));
  ok('和 Shift、Ctrl、Alt、⌘ 一起按時不跳', !(await Promise.all(['shiftKey', 'ctrlKey', 'altKey', 'metaKey'].map(k => send(p, {[k]:true})))).some(Boolean) && await at(p) === 'Ward');
  await p.focus('textarea'); await p.keyboard.type('一'); await p.keyboard.press('Enter'); await p.keyboard.type('二'); ok('Comments 裡的 Enter 是換行', await p.inputValue('textarea') === '一\n二');
  await p.focus('#form input[type=checkbox]'); await p.keyboard.press('Enter'); ok('在勾選框上按 Enter，不會跳走也不會改到', await p.evaluate(() => document.activeElement.type === 'checkbox' && !document.activeElement.checked));
  await p.focus(F('Surgeons')); await p.keyboard.press('ArrowDown'); ok('正在選姓名提示：這一下交給瀏覽器', !await send(p, {}) && await at(p) === 'Surgeons'); await p.keyboard.press('ArrowDown'); await p.fill(F('Surgeons'), '範例醫師甲'); ok('選好之後按一次就跳', await enter(p) === 'Technologists', await at(p));
  await p.focus(F('Gender')); await p.keyboard.press('Space'); await p.waitForTimeout(200); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(200); ok('下拉選單打開時，Enter 是選定', await at(p) === 'Gender' && !!await p.evaluate(() => R.gender)); ok('選好再按就跳到下一格', await enter(p) === 'Ward', await at(p));

  // 日期、時間、Procedure：空白鍵打開，關掉後回到原來那一格
  for (const [n, sel, next] of [['Date', '.wh', 'Date of Birth'], ['Procedure', '.pl', 'Surgeons']]) { await p.focus(F(n)); await p.keyboard.press('Space'); await p.waitForSelector(sel); await p.keyboard.press('Escape'); await p.waitForSelector('dialog', {state:'detached'}); ok(`${n}：空白鍵打開，關掉後 Enter 到下一格`, await at(p) === n && await enter(p) === next, await at(p)); }
  await p.locator('.bt').first().locator('[aria-label="ON"]').focus(); await p.keyboard.press('Space'); await p.waitForSelector('.tm'); await p.keyboard.type('0905'); await p.keyboard.press('Enter'); await p.waitForSelector('dialog', {state:'detached'}); ok('時間只用鍵盤就能填：空白鍵、0905、Enter、Enter 到 OFF', await p.evaluate(() => R.partialBypass.onTime) === '09:05' && await enter(p) === 'OFF', await at(p));

  // 時間：停在那一格直接打數字，第一個數字也算
  const typeIn = async (f, t) => { await f.focus(); await p.keyboard.type(t); if (await p.locator('dialog .tm').count()) await p.keyboard.press('Enter'); await p.waitForSelector('dialog', {state:'detached'}); return f.inputValue(); }, onF = p.locator('.bt').first().locator('[aria-label="ON"]'), offF = p.locator('.bt').first().locator('[aria-label="OFF"]'), gasT = p.locator('.bg [aria-label="Time"]').first();
  ok('停在 ON 直接打 0930、Enter 就填好（原本的時間換掉）', await typeIn(onF, '0930') === '09:30' && await p.evaluate(() => R.partialBypass.onTime) === '09:30', await onF.inputValue()); ok('空白的 OFF、血氣的 Time 也可以', await typeIn(offF, '1105') === '11:05' && await typeIn(gasT, '1405') === '14:05', [await offF.inputValue(), await gasT.inputValue()]);
  await onF.focus(); ok('和 Ctrl、⌘ 一起按的數字不算（那是瀏覽器的快速鍵）', !await send(p, {key:'1', ctrlKey:true}) && !await send(p, {key:'1', metaKey:true}) && !await p.locator('dialog').count());

  // Ctrl+S：儲存記錄，不是瀏覽器的「另存網頁」
  await p.focus(F('Ward')); await p.evaluate(() => { $('snk').hidden = true; }); await p.keyboard.type('W9'); await p.keyboard.press('Control+s'); ok('Ctrl+S：馬上存好，並說「已儲存」', await until(p, async () => !$('snk').hidden && /^已儲存/.test($('snk').textContent) && /W9$/.test((await getRow(recId)).rec.ward), null, 3000)); ok('Ctrl+S 之後還停在原本那一格', await at(p) === 'Ward');
  ok('Ctrl+S、⌘+S、大寫鎖定時都不會跳出「另存網頁」，按住不放也一樣', (await Promise.all([{ctrlKey:true}, {metaKey:true}, {key:'S', ctrlKey:true}, {ctrlKey:true, repeat:true}].map(o => send(p, {key:'s', ...o})))).every(Boolean)); ok('單獨的 s、Ctrl+Shift+S 照舊', !await send(p, {key:'s'}) && !await send(p, {key:'s', ctrlKey:true, shiftKey:true}));

  // Shift+Tab：往回走時，停住的那一格不會被上方列蓋住（隔一下才會捲過去，等捲好再量）
  await p.focus(F('Signature')); const hid = [], see = () => p.evaluate(() => { const a = document.activeElement; return $('body').contains(a) ? [a.getAttribute('aria-label') || a.textContent.trim(), Math.round(topOf(a) - barH())] : null; }); let back = 0; for (; back < 400; back++) { await p.keyboard.press('Shift+Tab'); const r = await see(); if (!r) break; if (r[1] < 0 && !await until(p, () => topOf(document.activeElement) >= barH(), null, 1500)) hid.push(r.join(' ')); }
  ok(`按 Shift+Tab 從最後一格走到第一格，沒有一格被上方列蓋住（${back} 格）`, back > 60 && !hid.length, `${hid.length} 格被蓋住：${hid.slice(0, 8).join('、')}`);

  // 手機：只停在要打字的格子，鍵盤才不會收起來
  const ph = await walk(m, 'Name', 14); ok('手機：只停在要打字的格子', ph.join('｜') === 'Medical Record No.｜Ward｜Bed｜Weight (kg)｜Height (cm)｜CI｜Perfusion Flow (ml/min)｜Diagnosis｜Surgeons｜Technologists｜Arterial Line size｜Venous Line size｜SACP size｜RCP size', ph); ok('手機：沒有打開視窗，內容也沒有改變', await same(m));
  ok('手機鍵盤上的 Enter 顯示成「下一個」，用選的和計算的格子不用', await m.evaluate(() => [...document.querySelectorAll('#form .tf>input')].every(i => (i.enterKeyHint === 'next') === !i.readOnly)));

  // iPhone 和 Mac 的 Safari：先說「選好字了」，才送出那一下 Enter
  await m.context().addInitScript(() => Object.defineProperty(Navigator.prototype, 'vendor', {get:() => 'Apple Computer, Inc.'})); await m.reload(); await m.waitForSelector('#form:not([hidden]) .sec'); await m.focus(F('Ward'));
  ok('Safari：用來選字的那一下 Enter 不跳', await m.evaluate(() => { const a = document.activeElement; for (const t of ['compositionstart', 'compositionend']) a.dispatchEvent(new CompositionEvent(t, {bubbles:true, data:'病'})); const e = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}); a.dispatchEvent(e); return !e.defaultPrevented && document.activeElement === a; })); await m.waitForTimeout(150); ok('Safari：再按一次就跳', await enter(m) === 'Bed', await at(m));

  // Heparin
  const drug = i => p.locator('.dr').nth(i), unit = i => p.evaluate(i => R.antiDrugEntries[i].dosageUnit + document.querySelectorAll('.dr select')[i].value, i), name = (i, t) => drug(i).locator('[aria-label="Drug"]').fill(t);
  ok('藥物單位預設是 g', await unit(0) === 'gg'); await drug(0).locator('[aria-label="Drug"]').pressSequentially('Heparin'); ok('打 Heparin：自動換成 U', await unit(0) === 'UU', await unit(0)); await name(0, 'Protamine'); ok('改成別的藥：換回 g', await unit(0) === 'gg'); await name(0, 'heparin 5000 U/ml'); ok('大小寫、後面有別的字都算', await unit(0) === 'UU');
  await drug(0).locator('select').selectOption('g'); await name(0, 'Heparin'); await name(0, ''); await name(0, 'Heparin'); ok('自己選過單位之後，不再自動換', await unit(0) === 'gg', await unit(0)); await drug(0).locator('select').selectOption('U');
  await p.locator('.sec:has(.dr) .sb0>.link').click(); ok('新增的一列還是 g，互不影響', await unit(1) === 'gg' && await unit(0) === 'UU'); await name(1, 'Tranexamic acid'); ok('其他藥不會換', await unit(1) === 'gg');
  await name(0, 'Heparin'); await drug(0).locator('[aria-label="Dosage"]').fill('20000'); ok('報表、PDF、純文字都印 20000 U', await p.evaluate(() => [reportHTML(R), printHTML(R), plainText(R)].every(s => /20000 U/.test(s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')) && !/20000 g/.test(s))));
  await close(p); ok('沒有打開記錄時，Ctrl+S 照舊交給瀏覽器', !await send(p, {key:'s', ctrlKey:true})); await add(p, 'r2', '測試二', {...W, antiDrugEntries:[{id:'x', drug:'Heparin', onTime:'08:00', dosage:'20000', dosageUnit:'g'}]}); await open(p, '測試二'); await p.waitForTimeout(500); ok('打開以前的記錄不會自動改（以前存成 g 的還是 g）', await unit(0) === 'gg' && await p.evaluate(async () => (await fullRec('r2')).antiDrugEntries[0].dosageUnit) === 'g');
  await name(0, 'Heparin 5000'); ok('只補幾個字也不會動到原本的單位', await unit(0) === 'gg'); await b.close(); await site.close();
});
