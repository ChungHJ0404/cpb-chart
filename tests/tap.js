// 連點兩下（習慣點兩下打開、手抖、滑鼠老舊）：第二下不可以點到別的東西；要連續按的按鈕、選字、勾選、鍵盤都照常
const {chromium, ok, run, serve, device, add, open, close, gas} = require('./lib.js');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FULL = {comment:'第一行 註解', diagnosis:'aortic stenosis', weightKg:'60', partialBypass:{onTime:'08:00', offTime:'08:10'}, completeBypass:{onTime:'08:10', offTime:'10:00'}, monitoringData:['08:30','09:00','09:30','10:00'].map(t => gas(t)),
  antiDrugEntries:['藥一','藥二','藥三','藥四'].map((drug, i) => ({id:'d' + i, drug, onTime:'08:0' + i, dosage:String(i + 1), dosageUnit:'g'})), commentImages:[PNG, PNG, PNG, PNG],
  cardioplegicEntries:[1, 2, 3].map(i => ({id:'c' + i, onTime:'08:1' + i, offTime:'08:2' + i, flow:String(i), pressure:'', perfusion:''}))};
async function start(site, b, phone) {
  const who = phone ? '手機' : '電腦', p = await device(b, site, {phone});
  await p.evaluate(() => { window.saved = window.printed = 0; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.saved++; else c.call(this); }; window.print = () => { printed++; setTimeout(() => dispatchEvent(new Event('afterprint')), 50); }; });
  for (let i = 0; i < 9; i++) await add(p, 'r' + i, '測試' + i, {...FULL, medicalRecordNo:'T00' + i, date:`2026-01-0${9 - i}T00:00:00.000`});
  const hit = (x, y) => phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y), calm = () => p.waitForTimeout(550), dlgs = () => p.locator('dialog').count();
  const twice = async (x, y, gap = 150) => { await hit(x, y); await p.waitForTimeout(gap); await hit(x, y); await p.waitForTimeout(350); }; // 在同一個位置按兩下，中間隔 gap 毫秒
  const mid = async (l, fx = .5) => { await l.scrollIntoViewIfNeeded(); await p.waitForTimeout(60); const q = await l.boundingBox(); return [q.x + q.width * fx, q.y + q.height / 2]; };
  return {who, p, hit, calm, dlgs, twice, mid, two:async (l, gap) => twice(...await mid(l), gap), undo:async () => { await p.click('#snk button'); await p.waitForTimeout(150); }, rec:() => p.evaluate(() => JSON.stringify(R)), size:k => p.evaluate(k => R[k].length, k),
    off:async () => { for (let i = 0; i < 4 && await dlgs(); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(80); } await calm(); }, back:async () => { await close(p); await p.waitForFunction(() => !$('home').hidden); }};
}

async function list(site, b, phone) {
  const {who, p, calm, dlgs, twice, two, undo, off, back} = await start(site, b, phone), live = () => p.evaluate(() => items.filter(x => !x.rec.deletedAt).length), rows = p.locator('#home tbody tr');
  await two(rows.nth(2).locator('[title="刪除"]')); const left = await live(); await undo(); ok(`${who}：清單的「刪除」連點，只刪一筆，復原就全部回來`, left === 8 && await live() === 9, [left, await live()]); await calm();
  const bad = [], n = await p.evaluate(() => [...document.querySelectorAll('#home tbody tr')].filter(r => { const q = r.getBoundingClientRect(); return q.top > 0 && q.bottom < innerHeight; }).length), db = id => p.evaluate(async id => JSON.stringify((await getRow(id)).rec), id);
  for (let i = 0; i < n; i++) for (const fx of phone ? [.5] : [.52, .74]) {
    const id = await rows.nth(i).getAttribute('data-id'), was = await db(id), q = await rows.nth(i).boundingBox(); await twice(q.x + q.width * fx, q.y + q.height / 2, 200);
    const s = [await p.evaluate(() => $('form').hidden), await dlgs(), await p.evaluate(() => !$('snk').hidden)]; await off(); await back(); const same = await db(id) === was; if (s.some(Boolean) || !same) bad.push([i, fx, ...s, same]); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(80);
  }
  ok(`${who}：清單點兩下打開（${n * (phone ? 1 : 2)} 個位置），記錄內容都沒有變、沒有跳出別的視窗`, n > 3 && !bad.length, bad);
  { const th = p.locator('#home thead th').nth(1), first = () => rows.first().getAttribute('data-id'); await th.click(); await p.waitForTimeout(600); const a = await first(), [x, y] = [(await th.boundingBox()).x + 20, (await th.boundingBox()).y + 10]; if (phone ? await th.isVisible() : true) { await twice(x, y, 150); ok(`${who}：清單標題點兩下，排序換兩次（回到原來的順序）`, await first() === a, [a, await first()]); await th.click(); await p.waitForTimeout(600); ok(`${who}：再點一下就反過來排`, await first() !== a); } }
  await two(p.locator('#home [aria-label="備份"]').first()); ok(`${who}：「備份」連點只開一個視窗`, await dlgs() === 1, await dlgs()); await off();
  await two(p.locator('#home >> text=新記錄')); ok(`${who}：「新記錄」連點，沒有跳出別的視窗`, await dlgs() === 0 && await p.evaluate(() => !$('form').hidden), await dlgs()); await back(); await calm();
  await p.click('#home >> text=多選'); await calm(); await two(rows.nth(1), 120); await calm(); const sel = () => p.locator('#home tbody tr.sel').count(); ok(`${who}：多選時在同一列連點，還是選取的`, await sel() === 1, await sel()); await rows.nth(3).click(); await calm();
  const n0 = await p.evaluate(() => printed); await two(p.locator('#home button').filter({hasText:/PDF/}).first()); await p.waitForTimeout(700); if (phone) { await calm(); await two(p.locator('dialog .btn.fill')); await p.waitForTimeout(500); } // 手機印完一份要按「下一份」
  ok(`${who}：選兩筆「匯出 PDF」連點，每筆只印一次`, await p.evaluate(() => printed) - n0 === 2 && await dlgs() === 0, [await p.evaluate(() => printed) - n0, await dlgs()]); await slow(p, phone, calm); await p.context().close();
}

/* 第二下按得比較久、電腦很慢：滑鼠事件照真人的時間送出，不等網頁處理完 */
async function slow(p, phone, calm) {
  if (phone) return; const row = p.locator('#home tbody tr'), c = await p.context().newCDPSession(p), wait = ms => new Promise(go => setTimeout(go, ms)), ev = (type, at, k) => { c.send('Input.dispatchMouseEvent', {type, x:at[0], y:at[1], button:'left', buttons:type === 'mousePressed' ? 1 : 0, clickCount:k}).catch(() => {}); }, db = id => p.evaluate(async id => JSON.stringify((await getRow(id)).rec), id);
  const go = async (name, gap, hold) => { const bad = [], n = await row.count(); for (let i = 2; i < n; i += 2) for (const fx of [.3, .52]) { await calm(); await p.evaluate(() => scrollTo(0, 0)); const id = await row.nth(i).getAttribute('data-id'), was = await db(id), q = await row.nth(i).boundingBox(), at = [q.x + q.width * fx, q.y + q.height / 2]; if (at[1] > 780) continue;
      ev('mousePressed', at, 1); await wait(50); ev('mouseReleased', at, 1); await wait(gap); ev('mousePressed', at, 2); await wait(hold); ev('mouseReleased', at, 2); await p.waitForFunction(() => !$('form').hidden); await p.waitForTimeout(500);
      const d = await p.locator('dialog').count(); for (let k = 0; k < 3 && await p.locator('dialog').count(); k++) { await p.keyboard.press('Escape'); await p.waitForTimeout(100); } await close(p); await p.waitForFunction(() => !$('home').hidden); if (d || await db(id) !== was) bad.push([i, fx, d]); }
    ok(name, n > 4 && !bad.length, bad); };
  await go('電腦：第二下按得比較久，放開時已經超過半秒，也不算', 430, 120);
  await p.evaluate(() => { const f = $('form'), put = f.replaceChildren; f.replaceChildren = function (...a) { put.apply(this, a); const t = performance.now(); while (performance.now() - t < 700); }; }); await go('電腦：很慢的電腦，表單畫了 0.7 秒才出來，這段時間按的第二下也不算', 200, 60); await c.detach();
}

async function form(site, b, phone) {
  const {who, p, hit, calm, dlgs, two, mid, undo, off, rec, size} = await start(site, b, phone); await open(p, '測試4'); await calm(); const was = await rec(), wrong = [], minus = p.locator('#form [title="刪除"], #form [title="刪除圖片"]');
  const kinds = await p.evaluate(() => [...document.querySelectorAll('#form [title="刪除"], #form [title="刪除圖片"]')].map((e, i) => [i, e.title === '刪除圖片' ? '照片' : e.closest('.sec').querySelector('.sh').textContent]).filter((x, i, a) => a.findIndex(y => y[1] === x[1]) === i));
  const count = s => { const r = JSON.parse(s); return [r.antiDrugEntries, r.monitoringData, r.cardioplegicEntries, r.commentImages].reduce((n, x) => n + x.length, 0); };
  for (const [i, name] of kinds) { await two(minus.nth(i)); const gone = count(was) - count(await rec()); if (gone > 1) wrong.push([name, '少了 ' + gone]); if (await p.locator('#snk button').isVisible()) await undo(); if (await rec() !== was) wrong.push([name, '復原後不一樣']); await calm(); }
  ok(`${who}：表單的「刪除」連點，只刪一個，復原就和原來一樣（${kinds.map(x => x[1]).join('、')}）`, kinds.length >= 4 && !wrong.length, wrong);
  await two(p.locator('#form [title="清除時間"]').first()); const cleared = await rec() !== was; ok(`${who}：時間的 × 連點，只清掉時間，不會接著打開時間視窗`, cleared && await dlgs() === 0, [cleared, await dlgs()]); await undo(); ok(`${who}：復原後和原來一樣`, await rec() === was); await calm();
  await two(p.locator('#form >> text=以前的內容')); ok(`${who}：「以前的內容」連點只開一個視窗`, await dlgs() <= 1, await dlgs()); await off();
  await two(p.locator('#form [title="匯出 JSON"]')); ok(`${who}：「匯出 JSON」連點只下載一次`, await p.evaluate(() => saved) === 1, await p.evaluate(() => saved)); await calm();

  /* 不可以擋到的 */
  { await p.locator('#form [aria-label="Date"]').click(); await p.waitForSelector('.wh'); await p.waitForTimeout(600); const day = () => p.evaluate(() => +document.querySelectorAll('.wh ul')[2].querySelector('.on').textContent), d0 = await day(), at = await p.evaluate(() => { const li = document.querySelectorAll('.wh ul')[2].querySelector('.on').nextElementSibling, q = li.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }); for (let i = 0; i < 3; i++) { await hit(...at); await p.waitForTimeout(400); } await p.waitForTimeout(400); ok(`${who}：日期滾輪可以連續點，一下一格`, await day() === d0 + 3, [d0, await day()]); await off(); }
  const more = p.locator('#form >> text=Add Drug'); await more.click(); await p.waitForTimeout(600); await more.click(); ok(`${who}：隔半秒以上再按一次，照常新增第二列`, await size('antiDrugEntries') === 6, await size('antiDrugEntries')); await calm();
  { const c = p.locator('#form label.ck').first(), k = c.locator('input'), v = await k.isChecked(), at = await mid(c, .8); await hit(...at); await p.waitForTimeout(150); const one = await k.isChecked(); await hit(...at); await p.waitForTimeout(150); ok(`${who}：點勾選框旁邊的字，照常勾選；馬上再點一次，照常取消`, one !== v && await k.isChecked() === v, [v, one, await k.isChecked()]); }
  { const C = c => p.locator(`#form .dt [title="${c}"]`), red = await mid(C('紅')), black = await mid(C('黑')); await hit(...red); await p.waitForTimeout(60); await hit(...black); await p.waitForTimeout(100); ok(`${who}：很快地按兩個不同的按鈕，兩個都算`, /on/.test(await C('黑').getAttribute('class')), await C('黑').getAttribute('class')); await calm(); }
  { if (await p.isVisible('.dgo')) await p.click('.dgo'); await calm(); const cv = p.locator('canvas.dw'); await cv.scrollIntoViewIfNeeded(); const q = await cv.boundingBox(), ink = () => p.evaluate(() => { const c = document.querySelector('canvas.dw'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] + d[i + 1] + d[i + 2] < 600) n++; return n; });
    for (let i = 0; i < 4; i++) { const x = q.x + 40 + i * 50; if (phone) await p.touchscreen.tap(x, q.y + 70); else { await p.mouse.move(x, q.y + 50); await p.mouse.down(); await p.mouse.move(x + 20, q.y + 100); await p.mouse.up(); } await p.waitForTimeout(60); }
    const full = await ink(), at = await mid(p.locator('.dt [title="復原"]')); for (let i = 0; i < 3; i++) { await hit(...at); await p.waitForTimeout(110); } const one = await ink(); await hit(...at); await p.waitForTimeout(110); ok(`${who}：畫圖的「復原」可以連續快按，按幾下退幾筆`, one > 0 && one < full / 2 && await ink() === 0, [full, one, await ink()]); }
  if (!phone) {
    const f = p.locator('#form [aria-label="Diagnosis"]'); await f.scrollIntoViewIfNeeded(); const q = await f.boundingBox(); await p.mouse.dblclick(q.x + 30, q.y + q.height - 14); ok('電腦：文字框點兩下，照常選取一個字', (await p.evaluate(() => getSelection().toString())).trim() === 'aortic', await p.evaluate(() => getSelection().toString()));
    await calm(); const n = await size('antiDrugEntries'); for (let i = 0; i < 2; i++) { await more.focus(); await p.keyboard.press('Enter'); } ok('電腦：用鍵盤按的不受影響', await size('antiDrugEntries') === n + 2, await size('antiDrugEntries') - n);
  }
  await p.context().close();
}
run(async () => { const site = await serve(), b = await chromium.launch(); await Promise.all([list(site, b, false), list(site, b, true), form(site, b, false), form(site, b, true)]); await b.close(); await site.close(); });
