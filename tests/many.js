// 多台裝置同時使用：隨機修改、同時上傳互相覆蓋、斷線、上傳成功但沒收到回應、上傳途中又修改。不需要瀏覽器
// 檢查：最後各台內容一致；填過的內容不會不見（除非後來看著它改掉或刪掉）；沒有改到同一格就不會出現兩個版本；沒有多出重複的列
const {ok, run, pure, dice} = require('./lib');
const M = pure('newRecord,normalize,newBG,newDrug,merge,snap,known,covers,strip'), copy = x => x === undefined ? x : structuredClone(x);
const CELLS = ['ward','bed','diagnosis','medicalRecordNo','venousLine','primeLR','fiHES','ultraFiltration'], GAS = ['hgb','k','ph','po2','na'];
/* same：大家都改同一批格子（一定會遇到衝突）；否則每台只改自己負責的格子 */
function play(seed, runs, devices, same) {
  const {rnd, int, pick} = dice(seed); let bad = 0, first = '', both = 0, mixed = 0, most = 0; const fail = (n, x) => { if (!bad++) first = n + ' ' + JSON.stringify(x).slice(0, 600); };
  for (let k = 0; k < runs; k++) {
    let ver = 0, tick = 0, tok = 0; const cloud = new Map(), dead = new Set(), wrote = new Set(), D = Array.from({length:devices}, (_, i) => ({dev:'d' + i, name:'裝置' + i, i, rows:new Map()}));
    const put = (d, x) => d.rows.set(x.id, copy(x)), touch = (d, o, patch) => ({...o, ...patch, dirty:true, n:(o.n || 0) + 1, at:++tick, dev:d.name, past:M.known(o)}), tokens = x => JSON.stringify(x || '').match(/T\d+T/g) || [], kill = v => tokens(v).forEach(x => dead.add(x));
    const edit = d => { // 每次填入一個獨一無二的字，最後檢查還在不在
      const L = [...d.rows.values()].filter(x => !x.gone); if (!L.length) return; const o = copy(pick(L)), r = copy(o.rec), what = int(9), t = 'T' + (++tok) + 'T', mine = L => same ? L : L.filter((_, i) => i % devices === d.i);
      if (what < 4) { const c = pick(mine(CELLS)); kill(r[c]); r[c] = t; }
      else if (what === 4) { r.monitoringData = r.monitoringData.filter(e => GAS.some(g => e[g]) || e.note); r.monitoringData.push({...M.newBG(), id:'g' + (++tick), time:String(int(24)).padStart(2, '0') + ':' + String(int(60)).padStart(2, '0'), note:t}); }
      else if (what === 5) { const E = r.monitoringData.filter(e => e.note); if (!E.length) return; const e = pick(E), c = pick(mine(GAS)); kill(e[c]); e[c] = t; }
      else if (what === 6) { const E = r.monitoringData.filter(e => e.note); if (E.length < 2 || rnd() < .6) return; const e = pick(E); kill(e); r.monitoringData.splice(r.monitoringData.indexOf(e), 1); }
      else if (what === 7) r.comment += (r.comment ? '\n' : '') + t; else { r.antiDrugEntries = r.antiDrugEntries.filter(e => e.drug); r.antiDrugEntries.push({...M.newDrug(), drug:t, onTime:'10:00'}); }
      if (JSON.stringify(r).includes(t)) wrote.add(t); put(d, touch(d, o, {rec:r}));
    };
    const pull = d => { for (const [id, f] of [...cloud]) { const row = d.rows.get(id); if (row && row.md5 === f.md5) continue; const m = M.merge(copy(row), copy(f.r), {md5Checksum:f.md5}, 'k', d.dev, d.name); m.rows.forEach(x => put(d, x)); if (m.how === 'both') both++; if (m.how === 'mixed') mixed++; } };
    /* 上傳分成三步：確認雲端沒有更新 → 送出 → 收到回應；中間可以穿插別台 */
    const ready = d => [...d.rows.values()].filter(x => (x.dirty !== false || !cloud.has(x.id)) && !(x.gone && !cloud.has(x.id)) && (!cloud.has(x.id) || cloud.get(x.id).md5 === x.md5)).map(x => { const o = copy(x), c = Math.max(o.c || 0, (o.vv || {})[d.dev] || 0) + 1, row = {...o, c, pend:c, pendN:o.n || 0, n:o.n || 0, past:o.rec ? [M.snap({...o.vv, [d.dev]:c}, o), ...(o.past || []).filter(p => M.covers(o.vv, p.vv))].slice(0, 4) : []}; put(d, row); return row; });
    const send = (d, row, how) => { if (how === 'fail') return; const vv = {...row.vv, [d.dev]:row.pend}, md5 = 'm' + (++ver); cloud.set(row.id, {md5, r:copy({id:row.id, rec:row.gone ? null : row.rec, gone:!!row.gone, conflictOf:row.conflictOf || '', at:row.at, dev:row.dev, vv})}); if (how === 'noreply') return;
      return () => { const o = copy(d.rows.get(row.id)); if (o) put(d, {...o, vv, md5, pend:0, dirty:o.n !== row.n, past:o.n !== row.n ? o.past : (o.past || []).filter(p => !M.covers(p.vv, vv))}); }; };
    const sync = d => { pull(d); for (const row of ready(d)) { const done = send(d, row); done && done(); } }, tidy = d => { for (const x of [...d.rows.values()]) if ((x.past || []).length && x.dirty === false && cloud.get(x.id) && cloud.get(x.id).md5 === x.md5 && rnd() < .3) put(d, {...x, past:[]}); };

    for (let i = 0; i < 2; i++) put(D[0], touch(D[0], {id:'r' + i}, {rec:M.normalize({name:'記錄' + i, date:'2026-01-01T00:00:00.000'}), gone:false})); for (let i = 0; i < 2; i++) D.forEach(sync);
    for (let step = 0; step < 14; step++) {
      for (const d of D) for (let n = int(4); n--;) edit(d);
      const mode = int(5), d = pick(D); // 4：這一輪沒有網路
      if (mode === 0) D.forEach(sync); else if (mode === 3) { sync(d); tidy(d); }
      else if (mode === 1) { D.forEach(pull); const jobs = D.flatMap(d => ready(d).map(row => [d, row])).sort(() => rnd() - .5), done = jobs.map(([d, row]) => send(d, row)); if (rnd() < .5) D.forEach(d => rnd() < .5 && edit(d)); done.forEach(f => f && f()); } // 同時上傳，後面的蓋掉前面的
      else if (mode === 2) { pull(d); for (const row of ready(d)) { const f = send(d, row, pick(['ok','fail','noreply'])); if (rnd() < .4) edit(d); f && f(); } }
    }
    let n = 0; for (; n < 12; n++) { const a = ver; D.forEach(sync); if (ver === a && n > 1) break; } most = Math.max(most, n); if (n >= 12) fail('一直互相更新，沒有穩定下來', {k});
    const alive = d => [...d.rows.values()].filter(x => !x.gone), view = d => JSON.stringify(alive(d).sort((a, b) => a.id < b.id ? -1 : 1).map(x => [x.id, x.conflictOf || '', M.strip(x.rec)])), all = JSON.stringify(alive(D[0]).map(x => x.rec));
    for (const d of D) if (view(d) !== view(D[0])) fail('各台內容不同', {k}); const lost = [...wrote].filter(t => !dead.has(t) && !all.includes(t)); if (lost.length) fail('填過的內容不見了', {k, lost});
    if (!same && alive(D[0]).some(x => x.conflictOf)) fail('沒有改到同一格卻出現兩個版本', {k});
    for (const x of alive(D[0])) for (const L of [x.rec.monitoringData.map(e => e.note), x.rec.antiDrugEntries.map(e => e.drug), x.rec.comment.split('\n')].map(L => L.filter(Boolean))) if (new Set(L).size !== L.length) fail('出現重複的列', {k, L});
  }
  ok(`${devices} 台、${runs} 組${same ? '，大家改同一批格子' : ''}：自動合併 ${mixed} 次、兩個版本 ${both} 次、最多 ${most} 輪穩定、錯誤 ${bad}`, !bad && (same || !both), first);
}
const [seed = 1, size = 1] = process.argv.slice(2).map(Number); // node many.js 種子 倍數
run(async () => { play(seed, 200 * size, 2); play(seed + 1, 120 * size, 3); play(seed + 2, 150 * size, 2, true); play(seed + 3, 80 * size, 3, true); });
