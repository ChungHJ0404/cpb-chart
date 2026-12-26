// 合併規則：兩台裝置改了同一筆記錄時，哪些自動合併、哪些要請使用者選。另外檢查血氣的先後、年齡、時間提醒。不需要瀏覽器
const {ok, run, pure, dice, fs, path, ROOT} = require('./lib');
const M = pure('newRecord,normalize,newBG,newP,newDrug,newBT,byClock,mix,partOf,BP,photoMark,age,timeWarnings,patientWarnings'), copy = x => JSON.parse(JSON.stringify(x));

/* ---------- 一、指定的情境 ---------- */
/* 原本的內容 b，這台改成 f，另一台改成 g；first 表示衝突時先放這台的 */
const go = (b, f, g, first = true) => { const B = M.newRecord(); b(B); const A = copy(B), C = copy(B); f(A); g(C); return M.mix(M.normalize({...copy(B), commentImages:B.commentImages.map(M.photoMark)}), M.normalize(A), M.normalize(C), first); };
const none = () => {}, drug = (d, t, x, u = 'U') => ({...M.newDrug(), drug:d, onTime:t, dosage:x, dosageUnit:u}), blood = (t, more = {}) => ({...M.newBG(), time:t, source:'Arterial', hgb:'10.2', hct:'30', k:'4.4', ph:'7.38', ...more});
const live = L => L.filter(e => Object.entries(e).some(([k, v]) => v && k !== 'id' && k !== 'dosageUnit')), clock = r => r.rec.monitoringData.map(e => e.time).join(' ');
function cases() {
  const H = B => { B.antiDrugEntries = [drug('Heparin','09:00','25000')]; }, HL = B => { B.antiDrugEntries = [drug('Heparin','09:00','25000'), drug('Lasix','09:30','20')]; }; let r, D;
  r = go(none, A => { A.antiDrugEntries = [drug('Heparin','09:00','25000')]; }, C => { C.antiDrugEntries = [drug('Mannitol','09:30','50','g')]; }); D = r.rec.antiDrugEntries; ok('兩台各自填第一列藥物：兩列都在、不混在一起', !r.hit.length && D.length === 2 && D[0].drug === 'Heparin' && D[0].dosage === '25000' && D[1].dosage === '50', r);
  r = go(H, A => { A.antiDrugEntries = [drug('Mannitol','09:20','50','g')]; }, C => { C.antiDrugEntries[0].offTime = '09:05'; }); ok('一台刪掉換新的、另一台改原本那列：時間不會混過去', live(r.rec.antiDrugEntries).every(e => e.drug !== 'Mannitol' || !e.offTime), r);
  r = go(H, A => { A.antiDrugEntries[0].dosage = '30000'; }, C => { C.antiDrugEntries[0].offTime = '09:05'; }); D = r.rec.antiDrugEntries; ok('同一列改不同格：合在一起', !r.hit.length && D.length === 1 && D[0].dosage === '30000' && D[0].offTime === '09:05', r);
  r = go(H, A => { A.antiDrugEntries[0].onTime = '09:10'; }, C => { C.antiDrugEntries[0].dosage = '30000'; }); ok('同一列一台改時間、一台改劑量：分不清，請使用者選', r.hit.includes('Drug'), r);
  r = go(H, A => { A.antiDrugEntries[0].dosage = '30000'; }, C => { C.antiDrugEntries[0].dosage = '20000'; }); ok('同一格不同值：要問', r.hit.includes('Drug') && r.rec.antiDrugEntries[0].dosage === '30000', r);
  r = go(H, A => { A.antiDrugEntries[0].dosageUnit = 'g'; }, C => { C.antiDrugEntries[0].dosage = '20'; }); ok('一台改單位、一台改數值：要問', r.hit.includes('Drug'), r);
  r = go(HL, A => { A.antiDrugEntries.splice(0, 1); }, C => { C.antiDrugEntries[0].dosage = '30000'; }); ok('一台刪掉、一台修改同一列：保留修改', !r.hit.length && r.rec.antiDrugEntries.some(e => e.dosage === '30000') && r.rec.antiDrugEntries.length === 2, r);
  r = go(HL, A => { A.antiDrugEntries.splice(0, 1); }, C => { C.antiDrugEntries.push(drug('NaHCO3','10:00','50')); }); ok('一台刪、一台新增', r.rec.antiDrugEntries.map(e => e.drug).join() === 'Lasix,NaHCO3', r);
  r = go(none, A => { A.antiDrugEntries.push(M.newDrug()); }, C => { C.antiDrugEntries = [drug('Lasix','09:30','20')]; }); ok('這台剛按新增的空白列還在', r.rec.antiDrugEntries.length === 2 && r.rec.antiDrugEntries[0].drug === 'Lasix', r);

  r = go(none, A => { A.monitoringData = [blood('09:00'), blood('11:00')]; }, C => { C.monitoringData = [blood('10:00'), blood('12:00')]; }); ok('血氣依時間排好', !r.hit.length && clock(r) === '09:00 10:00 11:00 12:00', clock(r));
  r = go(none, A => { A.monitoringData = [blood('22:40'), blood('01:10')]; }, C => { C.monitoringData = [blood('00:20'), blood('02:30')]; }); ok('血氣跨午夜', clock(r) === '22:40 00:20 01:10 02:30', clock(r));
  r = go(none, A => { A.monitoringData = [blood('09:00', {source:''})]; }, C => { C.monitoringData = [blood('09:00', {temp:'34'})]; }); D = r.rec.monitoringData; ok('兩台拍同一組血氣：不重複、互相補齊', D.length === 1 && D[0].temp === '34' && D[0].source === 'Arterial', r);
  r = go(none, A => { A.monitoringData = [blood('09:00')]; }, C => { C.monitoringData = [blood('09:00', {source:'Venous', k:'4.8'})]; }); ok('同一時間的動脈與靜脈：兩組都在', r.rec.monitoringData.length === 2, r);
  r = go(B => { B.monitoringData = [blood('09:00'), blood('10:00')]; }, A => { A.monitoringData[0].time = '09:05'; }, C => { C.monitoringData[0].k = '4.7'; }); ok('同一組血氣一台改時間、一台改 K：合在一起', !r.hit.length && r.rec.monitoringData[0].time === '09:05' && r.rec.monitoringData[0].k === '4.7', r);
  r = go(B => { B.monitoringData = [blood('09:00')]; }, A => { A.monitoringData[0].k = '4.7'; }, C => { C.monitoringData[0].k = '4.9'; C.ward = '5'; }); ok('同一格 K 不同：要問，其他仍合併', r.hit.join() === 'Blood Gas Data' && r.rec.monitoringData[0].k === '4.7' && r.rec.ward === '5', r);
  const one = blood('09:00'); r = go(none, A => { A.monitoringData = [{...one, k:'4.6', note:''}]; }, C => { C.monitoringData = [{...one, k:'4.6', po2:'310'}]; }); ok('兩邊都有同一組、但不知道原本的內容：不重複', !r.hit.length && r.rec.monitoringData.length === 1 && r.rec.monitoringData[0].po2 === '310', r);
  r = go(none, A => { A.monitoringData = [{...one, k:'4.6'}]; }, C => { C.monitoringData = [{...one, k:'4.9'}]; }); ok('同上，但數值不同：要問、不重複', r.hit.includes('Blood Gas Data') && r.rec.monitoringData.length === 1, r);

  r = go(none, A => { A.medicalRecordNo = '0012345'; }, C => { C.medicalRecordNo = '12345'; }); ok('病歷號 0012345 和 12345 不能當成一樣', r.hit.length === 1, r);
  r = go(none, A => { A.weightKg = '7.40'; }, C => { C.weightKg = '7.4'; }); ok('7.40 和 7.4 不必問', !r.hit.length, r);
  r = go(B => { B.ward = '5'; }, A => { A.ward = ''; }, C => { C.ward = '6'; }); ok('一台清掉、一台改掉：留修改的', !r.hit.length && r.rec.ward === '6', r); r = go(B => { B.ward = '5'; }, A => { A.ward = ''; }, none); ok('只有一台清掉：清掉', r.rec.ward === '', r);
  const at = '2026-01-02T10:00:00.000', name = B => { B.name = '甲'; }; r = go(name, A => { A.deletedAt = at; }, none); ok('丟垃圾桶、另一台沒動：在垃圾桶', r.rec.deletedAt === at, r); r = go(name, A => { A.deletedAt = at; }, C => { C.ward = '5'; }); ok('丟垃圾桶、另一台在修改：留著', r.rec.deletedAt === null && r.rec.ward === '5', r);
  r = go(B => { B.name = '甲'; B.deletedAt = at; }, A => { A.deletedAt = null; }, none); ok('從垃圾桶復原', r.rec.deletedAt === null, r);
  r = go(none, A => { A.oxygenators = ['甲型']; }, C => { C.oxygenators = ['乙型']; }); ok('Oxygenator 選不同的：要問', r.hit.includes('Surgery Information'), r); r = go(none, A => { A.technologists = ['甲']; }, C => { C.technologists = ['乙']; }); ok('Technologists 兩邊各填一位：都留', r.rec.technologists.join() === '甲,乙', r);
  r = go(B => { B.comment = '原本'; }, A => { A.comment = '改成甲'; }, C => { C.comment = '改成乙'; }); ok('Comments 改同一行：要問', r.hit.includes('Comments'), r);
  r = go(none, A => { A.commentImages = ['x','y']; }, C => { C.commentImages = ['y','z']; }); ok('附圖都留、不重複', r.rec.commentImages.join() === 'x,y,z', r); r = go(B => { B.commentImages = ['x','y']; }, A => { A.commentImages = ['y']; }, C => { C.commentImages = ['x','y','z']; }); ok('附圖一台刪、一台加', r.rec.commentImages.join() === 'y,z', r);
  r = go(none, A => { A.visceralOrgans[0].times = [M.newP({onTime:'10:00'})]; }, C => { C.visceralOrgans[1].times = [M.newP({onTime:'10:20'})]; }); ok('臟器灌流各填不同器官', r.rec.visceralOrgans[0].times[0].onTime === '10:00' && r.rec.visceralOrgans[1].times[0].onTime === '10:20', r);
  r = go(none, A => { A.flowRatePerM2 = '100'; A.ciUnit = 'ml/min/kg'; }, C => { C.flowRatePerM2 = '2.4'; }); ok('CI 的數值與單位不會混搭', r.hit.length === 1 && r.rec.flowRatePerM2 === '100' && r.rec.ciUnit === 'ml/min/kg', r);
  r = go(none, A => { A.primeAlbumin = '100'; A.primeAlbuminType = '20%'; }, C => { C.primeLR = '500'; }); ok('Albumin 的濃度與用量一起帶過去', !r.hit.length && r.rec.primeAlbumin === '100' && r.rec.primeAlbuminType === '20%' && r.rec.primeLR === '500', r);
  r = go(none, A => { A.primeAlbumin = '100'; A.primeAlbuminType = '20%'; }, C => { C.primeAlbumin = '50'; C.primeAlbuminType = '25%'; }); ok('Albumin 不會把一邊的濃度配上另一邊的用量', r.hit.join() === 'Prime' && r.rec.primeAlbumin === '100' && r.rec.primeAlbuminType === '20%', r);
  r = go(none, A => { A.futureField = '1'; }, C => { C.otherField = [1, 2]; }); ok('不認得的欄位也不遺失', r.rec.futureField === '1' && r.rec.otherField.length === 2, r);
  const lost = Object.keys(M.newRecord()).filter(k => M.partOf(k) === '其他'); ok('每個欄位都對得到區塊名稱', lost.join() === 'deletedAt', lost);
}

/* ---------- 二、血氣的先後順序 ---------- */
function order() {
  const T = (name, want, ...L) => { const o = M.byClock(L.map(x => x.map(t => ({time:t.replace(/[a-z]/g, ''), n:t})))), got = o ? o.map(e => e.n).join(' ') : '不排'; ok('排序：' + name, got === want, `得到 ${got}，應為 ${want}`); };
  T('一般', '08:05 11:30 14:20', ['08:05','11:30','14:20']); T('跨午夜', '22:40 00:20 01:10', ['22:40','00:20','01:10']); T('先拍後半', '08:10 09:40 12:00 13:00', ['12:00','13:00'], ['08:10','09:40']);
  T('跨午夜分兩張', '21:30 22:40 00:20 01:10', ['21:30','22:40'], ['00:20','01:10']); T('跨午夜先拍後半', '21:30 22:40 00:20 01:10', ['00:20','01:10'], ['21:30','22:40']); T('兩張交錯', '08:00 09:00 10:00 11:00', ['08:00','10:00'], ['09:00','11:00']);
  T('螢幕順序優先（空檔超過 12 小時）', '08:05 21:00', ['08:05','21:00']); T('表單已有、之後再加', '08:05 21:00', ['08:05'], ['21:00']); T('沒時間的留在原位', '08:00 a 10:00 11:00', ['08:00','a','10:00'], ['11:00']); T('第一組沒時間', 'a 08:00 09:00', ['a','08:00'], ['09:00']);
  T('全都沒時間', 'a b', ['a','b']); T('同一分鐘兩管', '09:00a 09:00v 10:00', ['09:00a','09:00v'], ['10:00']); T('原本的順序是亂的', '不排', ['10:00','09:00','08:00'], ['11:00']); T('空表單', '08:00', [], ['08:00']); T('整天跨到隔天', '08:00 12:00 18:00 23:30 00:30', ['08:00','12:00','18:00'], ['23:30','00:30']);

  /* 辨識程式：同一張照片上時間倒退，表示有讀錯，寧可留空 */
  const s = fs.readFileSync(path.join(ROOT, 'ocr/gas.js'), 'utf8'), a = s.indexOf('const T = out.filter(Boolean)'), z = s.indexOf('return T;', a), fix = new Function('out', s.slice(a, z) + 'return T;');
  const F = (name, want, ...L) => { const got = fix(L.map(x => ({time:x.replace('*', ''), sure:x.endsWith('*')}))).map(t => t.time || '空').join(' '); ok('辨識的時間：' + name, got === want, `得到 ${got}，應為 ${want}`); }; // * 表示讀得很確定
  F('順序正確不動', '08:00 10:35 11:20', '08:00*', '10:35', '11:20'); F('跨午夜不動', '22:40 00:20 01:10', '22:40', '00:20', '01:10'); F('同一時間（動靜脈）不動', '10:00 10:00', '10:00', '10:00'); F('中間讀錯只清中間', '08:00 空 11:20', '08:00*', '07:15', '11:20*'); F('第一個讀錯只清第一個', '空 08:00 09:00', '11:25', '08:00*', '09:00*'); F('分不出誰錯就都留空', '空 空', '08:00', '07:15');
}

/* ---------- 三、年齡與時間提醒 ---------- */
function ages() {
  const a = (dob, date) => M.age({dateOfBirth:dob && dob + 'T00:00:00.000', date:date + 'T00:00:00.000'}), T = (name, ...L) => { const bad = L.filter(([dob, date, want]) => a(dob, date) !== want); ok(name, !bad.length, bad.map(x => [...x, a(x[0], x[1])])); };
  T('滿 1 歲用整數', ['1950-06-01','2016-01-01','65'], ['1950-06-01','2016-06-01','66'], ['1950-06-01','2016-05-31','65'], ['2025-12-26','2026-12-26','1'], ['2024-12-27','2026-12-26','1'], ['2024-02-29','2025-02-28','11 個月'], ['2024-02-29','2025-03-01','1'], ['1900-01-01','2026-01-01','126']);
  T('滿 1 個月、未滿 1 歲用月數', ['2026-01-15','2026-02-15','1 個月'], ['2026-01-26','2026-12-26','11 個月'], ['2025-12-27','2026-12-26','11 個月'], ['2025-11-30','2026-03-01','3 個月'], ['2026-01-31','2026-04-30','2 個月']);
  T('未滿 1 個月用天數', ['2026-12-26','2026-12-26','0 天'], ['2026-12-23','2026-12-26','3 天'], ['2026-11-27','2026-12-26','29 天'], ['2026-01-31','2026-02-28','28 天'], ['2024-02-28','2024-03-01','2 天'], ['2026-01-15','2026-02-14','30 天']);
  T('沒填、或出生晚於手術：空白', ['','2026-01-01',''], ['2026-12-27','2026-12-26',''], ['2027-06-01','2026-12-26','']); ok('用月數、天數時，年齡過大的提醒不會誤報', !M.patientWarnings(M.normalize({dateOfBirth:'2026-01-26T00:00:00.000', date:'2026-12-26T00:00:00.000'})).dateOfBirth && /126 歲/.test(M.patientWarnings(M.normalize({dateOfBirth:'1900-01-01T00:00:00.000', date:'2026-01-01T00:00:00.000'})).dateOfBirth));
  const w = f => { const r = M.newRecord(); f(r); return M.timeWarnings(M.normalize(r)).join('／'); }, e = (onTime, offTime) => ({onTime, offTime}), W = (name, f, want) => { const g = w(f); ok(name, g === want, g || '（沒有提醒）'); };
  W('時間都沒填：不提醒', () => {}, ''); W('都填齊：不提醒', r => { r.partialBypass = e('08:00', '09:00'); r.cardioplegicEntries = [{...M.newP(), onTime:'08:10', offTime:'08:12'}]; }, ''); W('只填 ON', r => { r.completeBypass = e('08:00', ''); }, 'Complete Bypass：只填了 ON，沒有 OFF'); W('只填 OFF', r => { r.totalArrest = e('', '08:00'); }, 'Total Arrest：只填了 OFF，沒有 ON'); W('OFF 早於 ON', r => { r.partialBypass = e('10:00', '09:00'); }, 'Partial Bypass：OFF 早於 ON');
  W('自訂列、灌流各區都檢查，同樣的只列一次', r => { r.customBypassTimes = [{name:'', ...e('08:00', '')}, {name:'LVAD', ...e('08:00', '')}]; r.cardioplegicEntries = [{...M.newP(), onTime:'08:00'}, {...M.newP(), onTime:'09:00'}]; r.cerebralPerfusionEntries = [{...M.newP(), offTime:'08:00'}]; r.visceralOrgans = [{name:'SMA', times:[{...M.newP(), onTime:'08:00'}]}]; }, 'Bypass Times：只填了 ON，沒有 OFF／LVAD：只填了 ON，沒有 OFF／Cardioplegic Solution：只填了 ON，沒有 OFF／Cerebral Perfusion：只填了 OFF，沒有 ON／SMA：只填了 ON，沒有 OFF');
  W('Drug 只有一個時間，不提醒', r => { r.antiDrugEntries = [{...M.newDrug(), drug:'Heparin', onTime:'08:00'}]; }, ''); W('只填流量、沒填時間：不提醒', r => { r.cardioplegicEntries = [{...M.newP(), flow:'300'}]; }, '');
}
/* ---------- 四、隨機情境：兩台各改不同地方，全部留下、不問；改到同一格一定問；兩台合併的結果相同 ---------- */
function random(seed, N) {
  const {rnd, int, pick} = dice(seed), tm = () => String(int(24)).padStart(2, '0') + ':' + String(int(12) * 5).padStart(2, '0');
  const SC = ['name','medicalRecordNo','ward','bed','heightCm','weightKg','bloodType','rh','diagnosis','venousLine','rcpLine','cardioplegicHTK','primeLR','primeNS','fiLR','fiHES','urinePreCpbMl','ultraFiltration','signature'], BO = ['ao','fa','svc','ivc','ra','iabpPreOp','ecmoPostOp'];
  const val = k => k === 'bloodType' ? pick(['A','B','O','AB']) : k === 'rh' ? pick(['+','-']) : String(int(900) + 10);
  const LIST = {monitoringData:() => ({...M.newBG(), time:tm(), source:pick(['Arterial','Venous','']), hgb:val(), k:val(), ph:val()}), antiDrugEntries:() => ({...M.newDrug(), drug:pick(['Heparin','Mannitol','Lasix','NaHCO3']), onTime:tm(), dosage:val()}), cardioplegicEntries:() => M.newP({perfusion:pick(['Antegrade','Retrograde','']), onTime:tm(), flow:val()}), cerebralPerfusionEntries:() => M.newP({type:pick(['SACP','RCP']), onTime:tm()}), customBypassTimes:() => ({name:'項目' + val(), onTime:tm(), offTime:''})};
  const blank = e => Object.entries(e).every(([k, v]) => !v || k === 'id' || k === 'dosageUnit'), full = L => L.filter(e => !blank(e)), bag = L => L.map(({id, ...e}) => JSON.stringify(Object.keys(e).sort().map(k => [k, e[k]]))).sort().join('\n');
  const base = () => { const r = M.newRecord(); for (const k of SC) if (rnd() < .4) r[k] = val(k); for (const k of BO) if (rnd() < .2) r[k] = true; for (const k in LIST) { const n = int(4); if (n) r[k] = Array.from({length:n}, LIST[k]); } r.monitoringData.sort((a, b) => a.time < b.time ? -1 : 1); for (const o of r.visceralOrgans) if (rnd() < .3) o.times = [M.newP({onTime:tm()})]; if (rnd() < .5) r.comment = '第一行\n第二行'; if (rnd() < .5) r.procedures = ['CABG','AVR']; if (rnd() < .3) r.commentImages = ['imgA' + val(), 'imgB' + val()]; return r; };
  const content = r => { const q = copy(r); for (const k in LIST) q[k] = full(q[k]).map(({id, ...e}) => e); q.visceralOrgans = q.visceralOrgans.map(o => ({...o, times:full(o.times)})); return Object.fromEntries(Object.keys(q).sort().map(k => [k, q[k]])); }, text = r => JSON.stringify(content(r));
  let bad = 0, asked = 0, first = ''; const fail = (n, x) => { if (!bad++) first = n + ' ' + JSON.stringify(x).slice(0, 600); };
  for (let t = 0; t < N; t++) {
    const B = base(), A = copy(B), C = copy(B), check = [], adds = [], dels = [], edits = [];
    for (const k of SC) { const r = rnd(); if (r < .12) check.push([k, A[k] = val(k) + 'a']); else if (r < .24) check.push([k, C[k] = val(k) + 'c']); }
    for (const k of BO) { const r = rnd(); if (r < .1) check.push([k, A[k] = !A[k]]); else if (r < .2) check.push([k, C[k] = !C[k]]); }
    for (const [k] of M.BP) if (rnd() < .15) { A[k].onTime = tm(); C[k].offTime = tm(); check.push([k, {onTime:A[k].onTime, offTime:C[k].offTime}]); }
    for (const k in LIST) {
      for (const X of [A, C]) if (rnd() < .35) for (let n = Math.ceil(rnd() * 2); n--;) { const e = LIST[k](); if (X[k].length === 1 && blank(X[k][0]) && rnd() < .7) X[k] = []; X[k].push(e); adds.push([k, e]); }
      if (rnd() < .4 && B[k].length && !blank(B[k][0])) { const i = int(B[k].length), X = pick([A, C]), Y = X === A ? C : A; X[k][i][k === 'monitoringData' ? 'k' : k === 'antiDrugEntries' ? 'dosage' : 'offTime'] = '改' + val(); if (k === 'monitoringData' && rnd() < .5) { Y[k][i].po2 = '另' + val(); edits.push([k, {...X[k][i], po2:Y[k][i].po2}]); } else edits.push([k, X[k][i]]); }
      if (rnd() < .25 && B[k].length > 1) { const i = int(B[k].length), e = B[k][i], X = pick([A, C]), S = JSON.stringify(e); if (JSON.stringify(A[k][i]) === S && JSON.stringify(C[k][i]) === S && B[k].filter(z => bag([z]) === bag([e])).length === 1) { X[k].splice(i, 1); dels.push([k, e]); } }
    }
    for (const [X, who] of [[A, '甲'], [C, '丙']]) { if (rnd() < .3) { X.comment += (X.comment ? '\n' : '') + who + '加的'; check.push(['comment', null, who + '加的']); } if (rnd() < .3) { X.procedures = [...X.procedures, who + '術式']; check.push(['procedures', null, who + '術式']); } if (rnd() < .3) { X.commentImages = [...X.commentImages, who + '圖']; check.push(['commentImages', null, who + '圖']); } }
    const slim = {...B, commentImages:B.commentImages.map(M.photoMark)}, mix = (m, o, f = true) => M.mix(M.normalize(copy(slim)), M.normalize(copy(m)), M.normalize(copy(o)), f), x = mix(A, C), y = mix(A, C, false), z = mix(C, A);
    if (x.hit.length) { asked++; fail('各改不同地方卻要問', x.hit); continue; }
    for (const [k, v, part] of check) if (part ? !(typeof x.rec[k] === 'string' ? x.rec[k].split('\n') : x.rec[k]).includes(part) : JSON.stringify(x.rec[k]) !== JSON.stringify(v)) fail('遺失修改 ' + k, [v, part, x.rec[k]]);
    for (const [k, e] of [...adds, ...edits]) if (!x.rec[k].some(q => Object.keys(e).every(f => f === 'id' || !e[f] || q[f] === e[f]))) fail('遺失一列 ' + k, [e, x.rec[k]]);
    for (const [k, e] of dels) if (x.rec[k].some(q => bag([q]) === bag([e])) && !adds.some(([kk, q]) => kk === k && bag([q]) === bag([e]))) fail('刪掉的又出現 ' + k, e);
    for (const k in LIST) { const mine = adds.filter(d => d[0] === k), n = full(B[k]).length - dels.filter(d => d[0] === k).length + mine.length, g = full(x.rec[k]).length, dup = mine.length - new Set(mine.map(d => bag([d[1]]))).size; if (g !== n && g !== n - dup) fail('列數不對 ' + k, [n, g]); if (bag(full(x.rec[k])) !== bag(full(z.rec[k]))) fail('兩台合併的結果不同 ' + k, [x.rec[k], z.rec[k]]); }
    if (text(x.rec) !== text(y.rec)) fail('沒有衝突時兩個版本應相同', t);
    let o = mix(A, B); if (o.hit.length || text(o.rec) !== text(M.normalize(A))) fail('只有這台改', t); o = mix(B, C); if (o.hit.length || text(o.rec) !== text(M.normalize(C))) fail('只有另一台改', t);
    const same = SC.filter(k => A[k] === B[k] && C[k] === B[k] && k !== 'bloodType' && k !== 'rh'); if (!same.length) continue;
    const k = pick(same), A2 = {...copy(A), [k]:'甲值'}, C2 = {...copy(C), [k]:'丙值'}, m = mix(A2, C2), h = mix(A2, C2, false), rest = r => { const q = content(r); delete q[k]; return JSON.stringify(q); };
    if (!m.hit.length || m.rec[k] !== '甲值' || h.rec[k] !== '丙值') fail('改到同一格卻沒問 ' + k, [m.hit, m.rec[k], h.rec[k]]); if (rest(m.rec) !== rest(h.rec) || rest(m.rec) !== rest(x.rec)) fail('要問的時候，其他修改沒有兩個版本都留 ' + k, t);
  }
  ok(`隨機 ${N} 組（種子 ${seed}）：不該問卻問 ${asked} 次、其他錯誤 ${bad - asked} 次`, !bad, first);
}
run(async () => { cases(); order(); ages(); for (const s of [1, 2, 3]) random(s, 1500); });
