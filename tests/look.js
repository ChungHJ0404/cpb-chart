// 深色模式：跟隨裝置、自己選、記住、打開時不閃白；只換顏色（位置大小不變）；看得清楚；列印和匯出永遠是淺色
const {chromium, ok, run, serve, Drive, device, tab, join, add, open, close} = require('./lib');
run(async () => {
  const site = await serve(), b = await chromium.launch(), p = await device(b, site, {phone:true, drive:new Drive(), reducedMotion:'reduce'}), W = {medicalRecordNo:'T0001', diagnosis:'範例診斷', weightKg:'70', comment:'範例註解', procedures:['CABG'], antiDrugEntries:[{drug:'Heparin', onTime:'08:52', dosage:'20000', dosageUnit:'U'}], partialBypass:{onTime:'10:00', offTime:'09:00'}};
  const dark = q => q.evaluate(() => document.documentElement.classList.contains('dark')), bar = q => q.getAttribute('meta[name=theme-color]', 'content'), device0 = async (q, s) => { await q.emulateMedia({colorScheme:s}); await q.waitForTimeout(100); }, pick = async (q, t) => { await q.click('#home button[title="設定"]'); await q.click(`.lk button:has-text("${t}")`); };
  await add(p, 'r1', '測試一', W); await add(p, 'r2', '測試二', {...W, name:'測試二'}); await add(p, 'r3', '測試三', {medicalRecordNo:'T0003'}); await join(p, 'correct-horse-1', true);

  // 跟隨裝置
  ok('裝置是淺色：淺色', !await dark(p) && await bar(p) === '#cfe1fb'); await device0(p, 'dark'); ok('裝置換成深色：馬上跟著換，瀏覽器上緣也換', await dark(p) && await bar(p) !== '#cfe1fb'); await device0(p, 'light'); ok('換回淺色也跟著換', !await dark(p) && await bar(p) === '#cfe1fb');
  // 在設定頁自己選
  await pick(p, '深色'); ok('選「深色」：馬上變，不必按儲存', await dark(p) && await p.evaluate(() => document.querySelector('.lk .on').textContent + document.querySelectorAll('.lk [aria-pressed=true]').length) === '深色1'); await p.click('#settings button[title="返回"]'); ok('不會被當成清單有沒存的修改', await p.waitForSelector('#home:not([hidden])').then(() => true, () => false) && !await p.$('dialog'));
  await p.reload(); await p.waitForSelector('#home tbody tr'); ok('重新載入後還是深色', await dark(p)); const q = await tab(p.context(), site); ok('另一個分頁打開也是深色', await dark(q)); await pick(q, '淺色'); await p.waitForFunction(() => !document.documentElement.classList.contains('dark')); ok('在另一個分頁換，這裡跟著換', true); await device0(p, 'dark'); ok('選了「淺色」就不跟裝置', !await dark(p)); await q.close();
  await pick(p, '跟隨裝置'); ok('選回「跟隨裝置」', await dark(p)); await p.click('#settings button[title="返回"]'); await device0(p, 'light');
  // 打開的第一個畫面就是深色：第一次畫出來之前就決定好
  const c = await b.newContext({colorScheme:'dark'}), f = await c.newPage(); await f.addInitScript(() => { new MutationObserver((m, o) => { if (document.body) { window.first = document.documentElement.classList.contains('dark'); o.disconnect(); } }).observe(document, {childList:true, subtree:true}); }); await f.goto(site.url); await f.waitForSelector('#home h1'); ok('打開時不會先閃一下白色', await f.evaluate(() => first)); await c.close();
  const n = await b.newContext({colorScheme:'dark'}), g = await n.newPage(); g.on('pageerror', e => ok('網頁程式沒有錯誤', false, e.message)); await g.addInitScript(() => { Object.defineProperty(window, 'localStorage', {get() { throw new Error('不能用'); }}); }); await g.goto(site.url); await g.waitForSelector('#home h1'); await pick(g, '淺色'); ok('瀏覽器不讓網頁存設定時，還是可以換', !await dark(g)); await n.close();

  // 只換顏色；每個畫面的文字都看得清楚（和底色的對比）
  const set = v => p.evaluate(v => Look.set(v), v), box = () => p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => !e.closest('#print')).map(e => { const r = e.getBoundingClientRect(); return [e.tagName, r.x, r.y, r.width, r.height].map(x => +x ? Math.round(x * 10) : x).join(); }).join('|'));
  /* 把文字變透明拍一張，量每個字後面真正的顏色（玻璃會透出後面的東西，用算的不準）。被按鈕或上方列蓋住的地方不算 */
  const read = async () => {
    const drawn = () => p.evaluate(() => new Promise(r => { let n = 4; const f = () => n-- ? requestAnimationFrame(f) : r(); f(); })); await drawn(); const L = await p.evaluate(() => { const out = [], num = s => { const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
      for (const e of document.querySelectorAll('body *')) { const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName), n = [...e.childNodes].find(n => n.nodeType === 3 && n.data.trim()), t = field ? !/checkbox|range|file|date/.test(e.type) && e.value : n && n.data.trim(); if (!t || e.closest('#print,script,style,option,:disabled,.wh,.stb')) continue;
        const g = document.createRange(); if (!field) g.selectNodeContents(n); const r = (field ? e : g).getBoundingClientRect(), s = getComputedStyle(e), size = parseFloat(s.fontSize), at = []; if (r.width < 2 || r.height < 2 || s.visibility !== 'visible' || (!e.closest('.bar,dialog') && r.top < 92 && document.querySelector('#form .bar,#settings .bar')?.offsetHeight)) continue;
        for (let i = 1; i < 8; i++) for (const j of [.3, .5, .7]) { const x = r.left + r.width * i / 8, y = r.top + r.height * j, o = document.elementFromPoint(x, y); if (o && (o === e || o.contains(e) || e.contains(o))) at.push([x, y]); }
        if (at.length) out.push({name:`${e.tagName}.${e.className}「${String(t).slice(0, 14)}」`, c:num(s.color), need:size >= 24 || (size >= 18.6 && +s.fontWeight >= 600) ? 3 : 4.5, at}); }
      return out; });
    const st = await p.addStyleTag({content:'*,*::placeholder,*::selection{color:transparent!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important;transition:none!important}'}); await drawn(); const png = (await p.screenshot()).toString('base64'); await st.evaluate(e => e.remove());
    return p.evaluate(async ([L, png]) => { const i = new Image(); i.src = 'data:image/png;base64,' + png; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const k = i.width / innerWidth, g = c.getContext('2d'); g.drawImage(i, 0, 0); const D = g.getImageData(0, 0, c.width, c.height).data, lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = c => .2126 * lin(c[0]) + .7152 * lin(c[1]) + .0722 * lin(c[2]), out = [];
      for (const t of L) { const v = Math.min(...t.at.map(([x, y]) => { const o = (Math.min(c.height - 1, y * k | 0) * c.width + Math.min(c.width - 1, x * k | 0)) * 4, bg = [D[o], D[o + 1], D[o + 2]], a = lum(bg.map((b, n) => t.c[n] * t.c[3] + b * (1 - t.c[3]))), z = lum(bg); return (Math.max(a, z) + .05) / (Math.min(a, z) + .05); })); if (v < t.need) out.push(t.name + v.toFixed(2)); }
      return out; }, [L, png]);
  };
  const look = async (name, all) => {
    let a, z; for (let i = 0; i < 3 && (!a || a !== z); i++) { await set('light'); await p.waitForTimeout(60); a = await box(); await set('dark'); await p.waitForTimeout(60); z = await box(); } const low = new Set();
    for (const v of ['dark', 'light']) { await set(v); for (let y = 0; ; y += 600) { await p.evaluate(y => scrollTo(0, y), y); for (const t of await read()) low.add(v + ' ' + t); if (!all || y >= await p.evaluate(() => document.documentElement.scrollHeight - innerHeight)) break; } await p.evaluate(() => scrollTo(0, 0)); }
    ok(`${name}：位置大小和淺色一樣，淺色和深色的文字都看得清楚`, a === z && !low.size, a === z ? [...low] : '位置不同');
  }, shut = () => p.evaluate(() => { for (const d of [...document.querySelectorAll('dialog[open]')].reverse()) { d.keep = null; d.close(); } });
  for (const w of [390, 820, 1280]) { await p.setViewportSize({width:w, height:844}); await look(`${w} 清單`); await open(p, '測試一'); await p.waitForSelector('.dup'); await look(`${w} 表單（有重複提醒、OFF 早於 ON）`, true); if (w === 390) { for (const [t, f] of [['選時間', () => pickTime('09:05')], ['選日期', () => pickDate('2026-01-01', '2026-01-01')], ['Procedure', () => pickMulti('Procedure', 'procedures', ['CABG'], true)], ['跳到', () => jumpTo()], ['匯出確認', () => exportOne('HTML')]]) { await p.evaluate(`(${f})(),0`); await p.waitForSelector('dialog[open]'); await p.waitForTimeout(150); await look('視窗：' + t); await shut(); await p.waitForSelector('dialog', {state:'detached'}); } } await close(p); await p.waitForSelector('#home tbody tr'); await p.evaluate(() => { $('snk').hidden = true; }); }
  await p.click('#home button[title="設定"]'); await look('設定頁', true); await p.click('#settings button[title="返回"]');

  // 列印、匯出和存下的內容不受影響
  await p.evaluate(() => { $('print').innerHTML = printHTML(normalize(items[0].rec)); });
  const paper = async v => { await set(v); await p.emulateMedia({media:'print', colorScheme:v}); const t = await p.evaluate(() => [document.documentElement, document.body, ...document.querySelectorAll('#print,#print *')].map(e => { const c = getComputedStyle(e); return [c.color, c.backgroundColor, c.borderTopColor, c.colorScheme].join(); }).join('|')); await p.emulateMedia({media:null, colorScheme:v}); return [t, (await p.pdf({preferCSSPageSize:true, printBackground:true})).toString('latin1').replace(/\/(Creation|Mod)Date \([^)]*\)/g, '')]; };
  const [pd, fd] = await paper('dark'), [pl, fl] = await paper('light'); ok(`列印和 PDF：深色時和淺色一模一樣（PDF ${fl.length} 位元組），白底`, pd === pl && fd === fl && fl.length > 9000 && pd.split('|').slice(0, 2).every(t => t.includes('rgb(255, 255, 255)')), [pd === pl, fd === fl, fl.length, pd.slice(0, 160)]);
  const rep = () => p.evaluate(() => { const r = normalize(items[0].rec); return reportHTML(r) + plainText(r) + JSON.stringify(r); }); await set('dark'); const rd = await rep(); await set('light'); ok('匯出的 HTML、純文字和存下的內容相同', rd === await rep());
  await b.close(); await site.close();
});
