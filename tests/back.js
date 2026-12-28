// 手機操作：上一頁、重新載入後回到原處、跳到某一段、繪圖區不擋捲動
const {chromium, fs, ok, run, serve, Drive, device, tab, join, add, all, open} = require('./lib');
const FAKE = `const GasOCR={read:async()=>{const i='data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';return [{time:'08:30',temp:'36',head:i,zoom:()=>i,cells:Object.fromEntries(['hgb','hct','pco2','ph','po2','svO2','ca2','k','lac','na','hco3'].map((k,n)=>[k,{v:['9','28','40','7.4','200','99','1.1','4','2','140','24'][n],sure:true,r:n,img:i,zoom:()=>i}]))}]},stop:async()=>{}};`;
const png = {name:'a.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')};
run(async () => {
  const site = await serve({'/ocr/gas.js':FAKE, '/other.html':'<title>other</title>'}), b = await chromium.launch(), p0 = await device(b, site, {phone:true}); await add(p0, 'r1', '測試一'); await add(p0, 'r2', '測試二', {ward:'2'});
  const p = await p0.context().newPage(); p.setDefaultTimeout(15000); p.on('pageerror', e => ok('網頁程式沒有錯誤', false, e.message)); await p.goto(site.url + 'other.html'); await p.goto(site.url); await p.waitForSelector('tr:has-text("測試一")'); await p0.close();
  /* 現在在哪一頁、開著幾個對話框；瀏覽記錄的層數要和畫面一致 */
  const at = () => p.evaluate(async () => { for (let i = 0; i < 40 && (moving || deep !== layers()); i++) await new Promise(r => setTimeout(r, 50)); return ['home','form','settings'].find(x => !$(x).hidden) + document.querySelectorAll('dialog[open]').length + (deep === layers() ? '' : '（層數不對）'); });
  const back = async () => { await p.waitForTimeout(80); await p.goBack(); await p.waitForTimeout(200); return at(); }, there = async n => { const x = await at(); return x === n; };

  // 上一頁只關掉最上面那一層
  await open(p, '測試一'); await p.fill('[aria-label="Diagnosis"]', '還沒按儲存'); ok('在表單按上一頁：回到清單，填的內容有存到', await back() === 'home0' && await p.evaluate(async () => (await fullRec('r1')).diagnosis) === '還沒按儲存', await at());
  await open(p, '測試一'); await p.locator('.bt [aria-label="ON"]').first().click(); await p.waitForSelector('.tm'); ok('時間視窗開著時按上一頁：只關掉視窗', await there('form1') && await back() === 'form0', await at());
  for (let i = 0; i < 12; i++) { await p.locator('.bt [aria-label="ON"]').first().click(); await p.locator('dialog[open] >> text=Cancel').click(); } ok('開開關關很多次，層數不會累積', await there('form0') && await p.evaluate(() => history.state.d) === 1, await at());
  await p.click('#form button[title="返回"]'); ok('用「返回」鈕關閉後也不會多出來', await there('home0') && await p.evaluate(() => !(history.state || {}).d)); await p.goForward().catch(() => {}); await p.waitForTimeout(300); ok('按下一頁不會壞掉', await there('home0'), await at());
  await p.click('#home button[title="設定"]'); await p.locator('#settings .ad input').first().fill('新項目'); await p.locator('#settings .ad .btn').first().click(); ok('設定頁有沒存的修改：按上一頁會先問', await back() === 'settings1'); await p.click('dialog >> text=取消'); ok('按取消就留在設定頁', await there('settings0')); await back(); await p.click('text=放棄修改'); ok('放棄就回到清單', await there('home0'), await at());

  // 還沒存的圖
  const draw = async () => { await p.locator('canvas.dw').scrollIntoViewIfNeeded(); await p.click('.dgo'); const c = await p.locator('canvas.dw').boundingBox(); await p.touchscreen.tap(c.x + 90, c.y + 90); };
  await open(p, '測試一'); await draw(); ok('有還沒存的圖：按上一頁會先問', await back() === 'form1' && /繪圖尚未儲存/.test(await p.textContent('dialog'))); await p.click('dialog >> text=取消'); ok('按取消就留在表單，圖還在', await there('form0') && await p.evaluate(() => drawState.unsaved())); await back(); ok('再按上一頁還是會問，不會離開網站', await there('form1')); ok('詢問時再按上一頁：等於取消', await back() === 'form0' && await p.evaluate(() => drawState.unsaved())); await back(); await p.click('text=放棄繪圖'); ok('放棄後回到清單', await there('home0'), await at());

  // 核對中的拍照結果
  await open(p, '測試一'); await p.setInputFiles('[aria-label="血氣照片"]', png); await p.waitForSelector('.gc'); ok('核對時按上一頁：先問，不會直接不見', await back() === 'form2' && /還沒有填進表單/.test(await p.locator('dialog').last().textContent()));
  await p.locator('dialog').last().locator('text=取消').click(); ok('按取消就回到核對', await there('form1') && await p.inputValue('.gc [aria-label="Hgb"]') === '9'); await p.keyboard.press('Escape'); ok('按 Esc（Android 的返回鍵）也會先問', await there('form2'), await at()); await p.locator('dialog').last().locator('text=取消').click();
  await p.locator('.gc .zm').nth(2).click(); ok('放大核對時按上一頁：只關掉放大的畫面', await there('form2') && await back() === 'form1' && await p.isVisible('.gc')); await p.click('text=已核對，填入'); ok('之後照常填入', await there('form0') && await p.evaluate(() => R.monitoringData[0].time) === '08:30');
  await p.setInputFiles('[aria-label="血氣照片"]', png); await p.waitForSelector('.gc'); await back(); await p.click('text="放棄"'); ok('選放棄才會關掉', await there('form0'), await at());

  // 重新載入：手機常把背景的網頁關掉
  const top = n => p.evaluate(n => Math.round([...document.querySelectorAll('.sh')].find(x => x.textContent.includes(n)).getBoundingClientRect().top), n), reload = async () => { await p.waitForTimeout(400); await p.reload(); await p.waitForFunction(() => typeof R !== 'undefined' && db && (R || document.querySelector('#home h1'))); await p.waitForTimeout(250); };
  await p.evaluate(() => { const x = [...document.querySelectorAll('.sh')].find(x => x.textContent.includes('Drug')); scrollBy(0, x.getBoundingClientRect().top - 200); }); await p.locator('.dr [aria-label="Drug"]').first().fill('Heparin'); const y = await top('Drug'); await reload();
  ok('重新載入後回到同一筆、同一個位置', await there('form0') && await p.evaluate(() => recId) === 'r1' && Math.abs(await top('Drug') - y) < 8 && await p.locator('.dr [aria-label="Drug"]').first().inputValue() === 'Heparin', [await at(), y, await top('Drug')]);
  await p.locator('.bt [aria-label="ON"]').first().click(); await reload(); ok('視窗開著時重新載入：回到表單，層數正確', await there('form0') && await p.evaluate(() => history.state.d) === 1, await at()); ok('之後按上一頁回到清單', await back() === 'home0'); await reload(); ok('在清單重新載入：還是清單', await there('home0'));
  await open(p, '測試二'); const q = await tab(p.context(), site); ok('另外開一次網站是從清單開始', await q.isVisible('#home')); await q.click('tr:has-text("測試二") button[title="刪除"]'); await q.waitForSelector('#snk button'); await q.close(); await reload(); ok('那筆已經刪除時，回到清單', await there('home0') && await p.isVisible('tr:has-text("測試一")'), await at());
  await p.click('#home button[title="設定"]'); await reload(); ok('在設定頁重新載入：回到清單', await there('home0'), await at()); ok('在清單按上一頁：照常離開網站', (await p.goBack(), p.url().endsWith('other.html'))); await p.goto(site.url); await p.waitForSelector('tr:has-text("測試一")');

  // 跳到某一段
  await open(p, '測試一'); await p.click('.jump'); const names = await p.locator('.jl button').allTextContents(); ok('列出每一段', names.length === 14 && names[0] === 'Patient Information' && names.includes('Blood Gas Data') && names.at(-1) === 'Signature', names); await p.click('.jl >> text=Blood Gas Data'); await there('form0'); let t = await top('Blood Gas'); ok('跳到那一段，標題在最上面', t >= 56 && t < 80, t);
  await p.evaluate(() => { [...document.querySelectorAll('.sh')].find(x => x.textContent.includes('Drug')).click(); scrollTo(0, 0); }); await p.click('.jump'); await p.click('.jl >> text=Drug'); await there('form0'); ok('收合的那一段會打開', await p.isVisible('.dr [aria-label="Drug"]') && await p.evaluate(() => [...document.querySelectorAll('.sh')].find(x => x.textContent.includes('Drug')).getAttribute('aria-expanded')) === 'true');
  await p.evaluate(() => scrollTo(0, 0)); await p.locator('[aria-label="Name"]').focus(); ok('打字時收起來', await p.isHidden('.jump')); await p.evaluate(() => document.activeElement.blur()); ok('打完又出現', await p.isVisible('.jump'));
  await p.evaluate(() => scrollTo(0, 1e6)); ok('捲到底時不會蓋住簽名和下面的按鈕', await p.evaluate(() => { const j = document.querySelector('.jump').getBoundingClientRect(); return [...document.querySelectorAll('.sg .tf,.old0 .link')].every(e => e.getBoundingClientRect().bottom <= j.top); })); ok('手機畫面沒有變寬', await p.evaluate(() => document.documentElement.scrollWidth) === 390);

  // 繪圖區
  const cdp = await p.context().newCDPSession(p), sw = async (x, y0, y1) => { const send = (type, y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints:y == null ? [] : [{x, y}]}); await send('touchStart', y0); for (let i = 1; i <= 10; i++) { await send('touchMove', y0 + (y1 - y0) * i / 10); await p.waitForTimeout(16); } await send('touchEnd'); await p.waitForTimeout(500); }, Y = () => p.evaluate(() => scrollY), lines = () => p.evaluate(() => drawState.unsaved());
  await p.evaluate(() => { document.querySelector('canvas.dw').scrollIntoView({block:'center'}); }); let y0 = await Y(); await sw(200, 300, 600); ok('手指滑過繪圖區：畫面會捲動，不會畫出線', Math.abs(await Y() - y0) > 100 && !await lines(), [y0, await Y(), await lines()]);
  await p.evaluate(() => { document.querySelector('canvas.dw').scrollIntoView({block:'center'}); }); await p.click('.dgo'); ok('點一下才開始畫，右下角變成「畫完了」', await p.textContent('.jump') === '畫完了' && await p.isHidden('.dgo')); y0 = await Y(); await sw(200, 300, 500); ok('畫的時候畫面不會跟著動', await Y() === y0 && await lines(), [y0, await Y()]);
  await p.click('.jump'); ok('按「畫完了」就結束，並提醒圖還沒存', await p.textContent('.jump') === '跳到' && /還沒有存進 Comments/.test(await p.textContent('#snk')) && await p.isVisible('.dgo')); await p.click('#snk button'); ok('可以直接存進 Comments', await p.evaluate(() => R.commentImages.length) === 1 && !await lines());
  await p.click('.dgo'); await p.evaluate(() => scrollTo(0, 0)); await p.waitForFunction(() => !drawState.live()); ok('捲到別的地方，自動結束畫圖', await p.textContent('.jump') === '跳到');
  await p.evaluate(() => { document.querySelector('canvas.dw').scrollIntoView({block:'center'}); }); await p.click('.dgo'); await sw(200, 300, 400); await p.click('.jump'); await p.waitForSelector('#snk button'); await p.click('#form button[title="返回"]'); await p.click('text=放棄繪圖'); await there('home0'); ok('關閉表單後，「存進去」的提示一起收掉（不會存到別筆）', await p.isHidden('#snk'));

  // 有同步時重新載入：表單上方仍有同步狀態；電腦維持原樣
  const drive = new Drive(), A = await device(b, site, {drive}); await add(A, 'r1', '測試一'); await join(A, 'correct-horse-1', true); await open(A, '測試一'); await A.reload(); await A.waitForSelector('#cloudchip'); ok('重新載入後，表單上方有同步狀態', await A.waitForFunction(() => /已同步/.test($('cloudchip').textContent)).then(() => true, () => false), await A.textContent('#cloudchip'));
  ok('電腦上不出現「跳到」和「點一下開始畫圖」', await A.isHidden('.jump') && await A.isHidden('.dgo')); await A.locator('canvas.dw').scrollIntoViewIfNeeded(); const c = await A.locator('canvas.dw').boundingBox(); await A.mouse.move(c.x + 50, c.y + 50); await A.mouse.down(); await A.mouse.move(c.x + 150, c.y + 90, {steps:4}); await A.mouse.up(); ok('電腦用滑鼠可以直接畫', await A.evaluate(() => drawState.unsaved())); await A.click('#form button[title="清除畫布"]'); await A.goBack(); ok('電腦按上一頁也是回到清單', await A.waitForSelector('#home:not([hidden])').then(() => true, () => false));
  await b.close(); await site.close();
});
