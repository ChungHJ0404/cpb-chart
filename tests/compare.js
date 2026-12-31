// 和舊版逐項比對：表單每個元件的位置、整頁畫面、報表、列印出來的 PDF、清單、存檔、匯出。表單下方的「以前的內容」、手機的「跳到」和「點一下開始畫圖」是後來加的，比對時先藏起來。
// 用法：node compare.js [要比對的版本，預設為上一次提交] [data]。只改外觀時加上 data，略過位置和畫面，只比報表、PDF、存下的記錄和匯出
const {chromium, fs, ok, run, serve, device, PAGE, ROOT} = require('./lib'), {execFileSync} = require('child_process'), DATA = process.argv.includes('data'), REV = process.argv.slice(2).find(x => x !== 'data') || 'HEAD';
run(async () => {
  const b = await chromium.launch(), out = [];
  for (const html of [execFileSync('git', ['-C', ROOT, 'show', REV + ':index.html'], {maxBuffer:1e8}).toString(), fs.readFileSync(PAGE, 'utf8')]) {
    const site = await serve({'/index.html':html}), o = {}; out.push(o);
    for (const phone of [false, true]) {
      const p = await device(b, site, {phone}), n = phone ? '手機' : '電腦', plain = () => p.addStyleTag({content:'.jump,.dgo,.old0{display:none!important}#body{padding-bottom:30px!important}'}); await plain(); await p.click('text=新記錄'); await p.waitForSelector('#form .sec'); await p.waitForTimeout(300);
      const fill = () => p.evaluate(() => { Object.assign(R, {name:'測試', medicalRecordNo:'T1', date:'2026-01-01T00:00:00.000', dateOfBirth:'1950-06-01T00:00:00.000', ward:'5', diagnosis:'TEST', procedures:['CABG'], comment:'第一行\n第二行', partialBypass:{onTime:'08:00', offTime:'09:10'}, primeAlbumin:'100', primeAlbuminType:'20%'}); R.monitoringData.splice(0, 9, {...newBG(), id:'a', time:'08:30', source:'Venous', hgb:'9', svO2:'70'}, {...newBG(), id:'b', time:'09:00', k:'4.5'}); R.antiDrugEntries.splice(0, 9, {...newDrug(), drug:'Heparin', onTime:'08:00', dosage:'25000'}); dirty(); renderForm(); }), place = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll('#form *')].filter(e => e.offsetWidth && !e.matches('.dwb')).map(e => { const r = e.getBoundingClientRect(); return [e.tagName, r.x, r.y, r.width, r.height, e.value]; })));
      o[n + '空白表單的位置'] = await place(); o[n + '空白表單的畫面'] = (await p.screenshot({fullPage:true})).toString('base64'); await fill(); await p.waitForTimeout(300); o[n + '填好的表單位置'] = await place(); await p.evaluate(() => { statusEl.textContent = ''; }); o[n + '填好的表單畫面'] = (await p.screenshot({fullPage:true})).toString('base64');
      o[n + '報表、列印、純文字'] = await p.evaluate(() => reportHTML(R) + printHTML(R) + plainText(R));
      if (!phone) { await p.evaluate(() => { $('print').innerHTML = printHTML(R); }); o['列印出來的 PDF'] = (await p.pdf({preferCSSPageSize:true, printBackground:true})).toString('latin1').replace(/\/(CreationDate|ModDate) \([^)]*\)/g, ''); }
      await p.evaluate(() => closeForm()); await p.waitForTimeout(500); await p.reload(); await p.waitForSelector('tbody tr'); o[n + '清單'] = await p.evaluate(() => $('home').innerHTML.replace(/ data-id="[^"]*"/g, '')); /* 記錄的編號是隨機的 */ o[n + '清單的畫面'] = (await p.screenshot()).toString('base64');
      o[n + '存下的記錄'] = await p.evaluate(async () => JSON.stringify((await tx('records', 'readonly', s => s.getAll())).map(x => x.rec)).replace(/"(createdAt|updatedAt)":"[^"]*"/g, '')); await p.click('#home button[title="備份"]'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('text=下載全部記錄')]); o[n + '下載全部記錄'] = fs.readFileSync(await d.path(), 'utf8');
      await p.context().close();
    }
    await site.close();
  }
  /* 畫面：算出顏色不同的像素數；文字邊緣偶爾會有幾個像素的雜訊 */
  const eye = await b.newPage(), dots = (x, y) => eye.evaluate(async L => { const [p, q] = await Promise.all(L.map(async s => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(im.width, im.height).getContext('2d'); c.drawImage(im, 0, 0); return c.getImageData(0, 0, im.width, im.height); })); if (p.width !== q.width || p.height !== q.height) return Infinity; let n = 0; for (let i = 0; i < p.data.length; i += 4) if ([0, 1, 2].some(j => Math.abs(p.data[i + j] - q.data[i + j]) > 2)) n++; return n; }, [x, y]);
  for (const k in out[0]) {
    if (DATA && /位置|畫面|清單/.test(k)) continue; const [x, y] = out.map(o => o[k]); if (/畫面/.test(k)) { const n = x === y ? 0 : await dots(x, y); if (n > 20) for (const j of [0, 1]) fs.writeFileSync(require('os').tmpdir() + `/${k}_${j ? '新' : '舊'}.png`, Buffer.from(out[j][k], 'base64')); ok(`${k}和 ${REV} 相同`, n <= 20, `有 ${n} 個像素不同，兩張圖存在 ${require('os').tmpdir()}`); continue; }
    let i = 0; while (i < x.length && x[i] === y[i]) i++; ok(`${k}和 ${REV} 相同`, x === y, `第 ${i} 字起不同\n          舊：${x.slice(Math.max(0, i - 60), i + 120)}\n          新：${y.slice(Math.max(0, i - 60), i + 120)}`);
  }
  await b.close();
});
