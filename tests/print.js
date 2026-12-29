// 列印與匯出 PDF：電腦、手機、Ctrl+P、瀏覽器選單的「列印」。印出來的是對的那一筆，不可以空白
const {chromium, ok, run, serve, device, add, open, close} = require('./lib.js');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', TITLE = '人工心肺機使用記錄系統';
/* 模擬列印。電腦：列印視窗關掉之前 print() 不會返回。
   iPhone（順序照 WebKit 的原始碼）：print() 馬上返回；畫預覽、換紙張、按儲存時各讀一次網頁，每次前後都有 beforeprint 和 afterprint */
async function start(site, b, phone) {
  const p = await device(b, site, {phone}); for (const [i, x] of ['甲', '乙', '丙'].entries()) await add(p, 'r' + i, '測試' + x, {medicalRecordNo:'T00' + i, date:`2026-12-1${i}T00:00:00.000`, comment:'註解' + x, commentImages:[PNG, PNG]});
  await p.evaluate(phone => {
    window.seen = []; window.read = when => { dispatchEvent(new Event('beforeprint')); const x = $('print'); seen.push([when, document.title, (x.textContent.match(/註解./) || ['（空白）' + x.textContent.slice(0, 30)])[0], [...x.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth).length]); dispatchEvent(new Event('afterprint')); };
    window.print = () => { if (!phone) return read('列印'); for (const [ms, when] of [[200, '預覽'], [1300, '換紙張'], [1700, '儲存']]) setTimeout(read, ms, when); };
  }, !!phone);
  const got = async (ms = 0) => { await p.waitForTimeout(ms); return p.evaluate(() => seen.splice(0)); }, clean = () => p.evaluate(() => [document.title, $('print').innerHTML.length]), want = (L, x, i, n = 2) => L.length > 0 && L.every(r => r[1] === `CPB_測試${x}_2026121${i}` && r[2] === '註解' + x && r[3] === n);
  const pick = async names => { await p.click('#home >> text=多選'); for (const x of names) await p.locator('#home tbody tr', {hasText:'測試' + x}).click(); await p.locator('#home button').filter({hasText:/PDF/}).first().click(); };
  return {p, got, clean, want, pick, pdf:async () => { await p.click('#form [title="匯出 PDF"]'); await p.waitForSelector('dialog'); await p.click('dialog .btn.fill'); }, home:async () => { await close(p); await p.waitForFunction(() => !$('home').hidden); }};
}

async function computer(site, b) {
  const {p, got, clean, want, pick, pdf, home} = await start(site, b); await open(p, '測試甲');
  await pdf(); let L = await got(400); ok('電腦匯出 PDF：印一次，內容、照片、檔名都是這一筆', L.length === 1 && want(L, '甲', 0), L); ok('印完就清掉，網頁標題恢復原狀', String(await clean()) === `${TITLE},0`, await clean());
  await p.keyboard.press('Control+p'); await p.waitForSelector('dialog'); ok('在表單按 Ctrl+P：等於按「匯出 PDF」', /匯出 PDF 確認/.test(await p.textContent('dialog')), await p.textContent('dialog'));
  await p.keyboard.press('Control+p'); await p.waitForTimeout(150); ok('再按一次不會多開一個', await p.locator('dialog').count() === 1); await p.keyboard.press('Escape'); await p.waitForSelector('dialog', {state:'detached'});
  await p.evaluate(() => { window.real = []; addEventListener('beforeprint', () => real.push([document.title, $('print').textContent, printHTML(R || newRecord()).replace(/<[^>]+>/g, '')])); }); await p.pdf(); const [title, text, all] = await p.evaluate(() => real[0]);
  ok('用瀏覽器選單列印：印出整張表，檔名和「匯出 PDF」一樣', /測試甲/.test(text) && text.length >= all.length * .9 && title === 'CPB_測試甲_20261210', [title, text.length, all.length]); await p.waitForTimeout(200); ok('印完也恢復原狀', String(await clean()) === `${TITLE},0`, await clean()); await got();
  await home(); await p.keyboard.press('Control+p'); await p.waitForTimeout(150); ok('在清單按 Ctrl+P：說明要先打開記錄', /請先打開/.test(await p.textContent('#snk')), await p.textContent('#snk'));
  await pick(['乙', '丙']); L = await got(700); ok('多選兩筆：依序各印一份，不必再按', L.length === 2 && want([L[0]], '乙', 1) && want([L[1]], '丙', 2), L); ok('電腦不會跳出「下一份」', await p.locator('dialog').count() === 0 && String(await clean()) === `${TITLE},0`, await clean());
  ok('瀏覽器不會自動翻譯報表和欄位的文字', await p.evaluate(() => document.documentElement.translate === false && !!document.querySelector('meta[name=google][content=notranslate]'))); await p.context().close();
}

async function mobile(site, b) {
  const {p, got, clean, want, pick, pdf, home} = await start(site, b, true), touch = () => p.touchscreen.tap(195, 6); await open(p, '測試甲');
  await pdf(); let L = await got(2000); ok('手機匯出 PDF：預覽、換紙張、儲存時，內容、照片、檔名都還在', L.length === 3 && want(L, '甲', 0), L); await touch(); ok('回到網頁碰一下畫面才清掉，標題恢復原狀', String(await clean()) === `${TITLE},0`, await clean());
  await pdf(); await p.waitForTimeout(120); await touch(); L = await got(2000); ok('列印畫面出現前又多碰一下，內容還在', L.length === 3 && want(L, '甲', 0), L); await touch();
  await p.evaluate(() => { read('預覽'); setTimeout(read, 1300, '儲存'); }); L = await got(1600); ok('從分享選單的「列印」：儲存時內容也還在', L.length === 2 && L.every(r => r[2] === '註解甲') && L[1][3] === 2, L); await touch(); ok('之後一樣會清掉', String(await clean()) === `${TITLE},0`, await clean());
  await home(); await pick(['乙', '丙']); L = await got(2100); ok('手機多選兩筆：先印第一份，存好之前不會換成下一筆', L.length === 3 && want(L, '乙', 1), L);
  ok('問要不要印下一份', /第 1 份（共 2 份）存好之後/.test(await p.textContent('dialog')), await p.textContent('dialog')); await p.click('dialog .btn.fill'); L = await got(2100); ok('按「下一份」：印第二份', L.length === 3 && want(L, '丙', 2), L); ok('印完就結束，不再問', await p.locator('dialog').count() === 0);
  await touch(); await pick(['甲', '乙', '丙']); L = await got(2100); await p.click('dialog >> text=取消'); const more = await got(600); ok('按「取消」：後面的不印', L.length === 3 && !more.length && await p.locator('dialog').count() === 0, [L, more]); await touch(); ok('取消之後也會清掉', String(await clean()) === `${TITLE},0`, await clean()); await p.context().close();
}
run(async () => { const site = await serve(), b = await chromium.launch(); await Promise.all([computer(site, b), mobile(site, b)]); await b.close(); await site.close(); });
