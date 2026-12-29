// 血氣「拍照填入」的操作流程：多張合併、跨午夜、放大核對、復原。辨識結果是假的（真正的辨識由 ocr.js 檢查）
const {chromium, ok, run, serve, device} = require('./lib');
const FAKE = `const GasOCR=(()=>{const cv=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').fillRect(0,0,w/2,h/2);return c.toDataURL('image/jpeg')},small=cv(300,40),big=cv(630,354);
const card=g=>({time:g.time||'',temp:g.temp||'',head:small,zoom:()=>big,cells:Object.fromEntries(['hgb','hct','pco2','ph','po2','svO2','ca2','k','lac','na','hco3'].map((k,i)=>{const v=g.v[i];return [k,{v:v||'',sure:!!v,r:i,img:small,zoom:()=>big}]}))});
return {read:async(b,say)=>{say('讀取數字…');await new Promise(r=>setTimeout(r,30));const f=window.NEXT.shift();if(f==='err')throw new Error('壞檔');if(f==='old')new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0,1]));return f.map(card)},stop:async()=>{window.STOPS=(window.STOPS||0)+1},start:async()=>{}}})();`;
const V = ['10.1','30','41.5','7.333','301.2','99.1','1.02','4.15','2.4','141.3','21.5'], V2 = ['9.6','29','35.2','7.412','188.7','98.3','1.08','4.47','3.1','140.2','22.1'], V3 = ['11.9','35','47.8','7.251','96.4','97.2','1.31','5.02','0.9','133.6','20.7'], V4 = ['8.2','24','33.0','7.481','402.5','99.6','1.15','3.92','4.6','145.8','24.2'];
const png = i => ({name:i + '.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')});
run(async () => {
  const site = await serve({'/ocr/gas.js':FAKE}), b = await chromium.launch(), form = async phone => { const p = await device(b, site, {phone}); await p.click('text=新記錄'); await p.waitForFunction(() => !!R); return p; };
  const shoot = async (p, L) => { await p.evaluate(L => { window.NEXT = L; }, L); await p.setInputFiles('[aria-label="血氣照片"]', L.map((_, i) => png(i))); await p.waitForFunction(() => /請逐一|找不到|無法辨識：/.test((document.querySelector('dialog') || {}).textContent)); };
  const times = p => p.evaluate(() => R.monitoringData.map(m => m.time).join()), fill = async p => { await p.click('text=已核對，填入'); await p.waitForSelector('dialog', {state:'detached'}); }, cancel = async p => { await p.click('dialog >> text=取消'); await p.waitForSelector('dialog', {state:'detached'}); }, cards = p => p.locator('.gc').count();

  let p = await form(true); ok('可以一次選多張', await p.locator('[aria-label="血氣照片"]').evaluate(e => e.multiple));
  await shoot(p, [[{time:'22:40', v:V}, {time:'00:20', v:V2}, {time:'01:10', v:V3}]]); await fill(p); ok('跨午夜順序', await times(p) === '22:40,00:20,01:10', await times(p));
  await shoot(p, [[{time:'21:30', v:V4}]]); await fill(p); ok('之後再加更早的一組，插到最前面', await times(p) === '21:30,22:40,00:20,01:10', await times(p)); await p.click('#snk button'); ok('復原只拿掉新加的', await times(p) === '22:40,00:20,01:10', await times(p));

  // 多張照片拍到同一組
  p = await form(true); const X = [...V2], Y = [...V2]; X[0] = ''; Y[3] = ''; Y[7] = '4.41';
  await shoot(p, [[{time:'08:05', temp:'36', v:V}, {time:'11:30', v:X}], [{time:'11:30', temp:'30', v:Y}, {time:'14:20', v:V3}]]); ok('重複的一組合併成一張', await cards(p) === 3, await cards(p));
  const val = n => p.locator('.gc').nth(1).locator(`[aria-label="${n}"]`).inputValue(); ok('空白由另一張補上', await val('Hgb') === '9.6' && await val('pH') === '7.412' && await val('Temp') === '30'); ok('兩張讀法不同就留空', await val('K') === '', await val('K')); await fill(p); ok('合併後順序', await times(p) === '08:05,11:30,14:20', await times(p));
  p = await form(true); await shoot(p, [[{time:'09:00', v:V}], [{time:'09:00', v:V2}]]); ok('同一分鐘但數值不同：分成兩組並提醒', await cards(p) === 2 && await p.locator('text=另一組時間相同').count() === 2); await cancel(p);

  // 讀不到的照片
  await shoot(p, [[{time:'08:00', v:V}], [], 'err']); let t = await p.textContent('dialog'); ok('讀不到的張數有說明，其餘照常', /第 2 張找不到/.test(t) && /第 3 張無法辨識/.test(t) && await cards(p) === 1, t.slice(0, 200)); await cancel(p);
  await shoot(p, [[]]); ok('單張找不到', /找不到血氣表格/.test(await p.textContent('dialog'))); await cancel(p); await shoot(p, ['err']); ok('單張壞檔', /無法辨識/.test(await p.textContent('dialog'))); await cancel(p);

  // 放大核對
  p = await form(true); const Z = [...V]; Z[2] = ''; await shoot(p, [[{time:'08:00', temp:'36', v:Z}]]); await p.locator('.gc .zm').nth(3).click(); const d = p.locator('dialog').nth(1), title = () => d.locator('h3').textContent(), back = () => d.locator('text=上一格').click(), next = () => d.locator('text=下一格').click();
  ok('放大視窗標題是那一格', await title() === 'PCO2', await title()); ok('打開時不會跳出鍵盤', await p.evaluate(() => document.activeElement.tagName !== 'INPUT')); ok('不超出手機畫面', await p.evaluate(() => { const e = [...document.querySelectorAll('dialog')].at(-1); return e.getBoundingClientRect().right <= innerWidth && e.scrollWidth <= e.clientWidth; }));
  await d.locator('input').fill('41.5'); ok('放大視窗改的數字會回到原來的格子，橘框消失', await p.locator('.gc [aria-label="PCO2"]').evaluate(e => e.value === '41.5' && !e.classList.contains('q')) && !(await d.locator('input').evaluate(e => e.classList.contains('q'))));
  await d.locator('input').press('Enter'); ok('按 Enter 到下一格並可直接輸入', await title() === 'pH' && await p.evaluate(() => document.activeElement.tagName === 'INPUT' && document.activeElement.value === '7.333')); await back(); await back(); ok('上一格', await title() === 'Hct'); await back(); await back();
  ok('時間與溫度也能放大改', await title() === 'Time／Temp' && await d.locator('input').count() === 2 && await d.locator('text=上一格').isDisabled()); await d.locator('input').first().fill('08:10'); ok('時間同步', await p.locator('.gc [aria-label="Time"]').inputValue() === '08:10');
  for (let i = 0; i < 11; i++) await next(); ok('最後一格', await title() === 'HCO3' && await d.locator('text=下一格').isDisabled()); for (let i = 0; i < 5; i++) await back(); ok('沒選 Venous 時 SvO2 不能填', await title() === 'SvO2' && await d.locator('input').isDisabled());
  await d.locator('text=完成').click(); await p.waitForFunction(() => document.querySelectorAll('dialog').length === 1); await fill(p); t = await p.evaluate(() => R.monitoringData[0]); ok('填入改過的值', t.time === '08:10' && t.pco2 === '41.5', t);

  // 停在 iOS 15 的舊 iPhone 不能執行辨識程式：說明原因，不要只顯示英文錯誤；一次選好幾張也只說一次
  p = await form(true); for (const n of [1, 3]) { await p.evaluate(n => { window.NEXT = Array(n).fill('old'); }, n); await p.setInputFiles('[aria-label="血氣照片"]', Array.from({length:n}, (_, i) => png(i))); await p.waitForFunction(() => /太舊|無法辨識/.test((document.querySelector('dialog .say') || {}).textContent)); const said = await p.textContent('dialog .say'); ok(`系統太舊不能辨識時（選 ${n} 張）：說得清楚`, /iOS 16\.4 以上/.test(said) && !/WebAssembly|第 \d 張/.test(said), said); await cancel(p); }

  // 核對時打成全形：格子和放大的畫面都換成半形，填進表單的也是
  p = await form(false); await shoot(p, [[{time:'08:00', temp:'36', v:V}]]); await p.fill('.gc [aria-label="Hgb"]', '１０．２'); await p.fill('.gc [aria-label="Temp"]', '３４。５'); await p.locator('.gc .zm').nth(3).click(); const w = p.locator('dialog').nth(1); await w.locator('input').fill('４１'); ok('放大的畫面打全形：兩邊都換成半形', await w.locator('input').inputValue() === '41' && await p.locator('.gc [aria-label="PCO2"]').inputValue() === '41'); await w.locator('text=完成').click(); await p.waitForFunction(() => document.querySelectorAll('dialog').length === 1); ok('核對的格子也是', await p.locator('.gc [aria-label="Hgb"]').inputValue() === '10.2' && await p.locator('.gc [aria-label="Temp"]').inputValue() === '34.5'); await fill(p); t = await p.evaluate(() => R.monitoringData[0]); ok('填進表單的是半形', t.hgb === '10.2' && t.temp === '34.5' && t.pco2 === '41', t);

  // 表單已有資料和空白列
  p = await form(false); await p.evaluate(() => { R.monitoringData.splice(0, 9, {...newBG(), time:'10:00', hgb:'9'}, {...newBG(), time:'08:00', hgb:'8'}, {...newBG(), time:'09:30', hgb:'7'}, newBG()); });
  await shoot(p, [[{time:'11:00', v:V}]]); await fill(p); t = await times(p); ok('表單原有的先後不變', t.split(',').filter(x => x !== '11:00').join() === '10:00,08:00,09:30' && t.split(',').length === 4, t); await p.click('#snk button'); ok('復原完全還原', await times(p) === '10:00,08:00,09:30,', await times(p)); ok('讀完後有釋放辨識程式', await p.evaluate(() => window.STOPS > 0));
  await b.close(); await site.close();
});
