// 依序執行全部測試；也可以只跑幾個：node all.js sync live
const {spawnSync} = require('child_process'), path = require('path');
const ALL = ['rules','many','form','draft','keep','undo','fields','keys','typing','tap','twin','look','back','home','past','camera','photo','ocr','print','list','sync','live','password','clear','update'], pick = process.argv.slice(2), bad = [];
for (const t of pick.length ? pick : ALL) { const t0 = Date.now(); console.log(`\n== ${t}`); if (spawnSync(process.execPath, [path.join(__dirname, t + '.js')], {stdio:'inherit', timeout:300000}).status !== 0) bad.push(t); console.log(`   ${((Date.now() - t0) / 1000).toFixed(0)} 秒`); }
console.log(bad.length ? `\n沒有通過：${bad.join('、')}` : '\n全部測試都通過'); process.exit(bad.length ? 1 : 0);
