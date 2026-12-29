// 名單同步與更換同步密碼
const {chromium, ok, run, serve, Drive, device, join, synced, once, sync, add, edit, all} = require('./lib');
run(async () => {
  const site = await serve(), drive = new Drive(), b = await chromium.launch(), A = await device(b, site, {drive}), B = await device(b, site, {drive, phone:true});
  await add(A, 'r1', '甲'); await join(A, 'password-one', true); await join(B, 'password-one');
  const lists = p => p.evaluate(async () => { const x = await kvGet('presets') || DEFAULTS; return {s:x.surgeons, o:x.oxygenators}; }), setList = (p, k, v) => p.evaluate(async ([k, v]) => { presets = {...presets, [k]:v}; await kvSet('presets', presets); Cloud.kick(); }, [k, v]);
  const first = p => p.locator('#settings .card:has(.ad)').first(), type = async (p, name) => { await first(p).locator('.ad input').fill(name); await first(p).locator('.ad .btn').click(); await p.locator('#settings .bar button[title="儲存"]').click(); await p.waitForSelector('#home:not([hidden])'); }, gear = p => p.click('#home button[title="設定"]');
  const two = async () => { await sync(A); await sync(B); await sync(A); await sync(B); return [await lists(A), await lists(B)]; };

  await gear(A); await type(A, '醫師甲'); await gear(B); await type(B, '醫師乙'); let [x, y] = await two();
  ok('兩台各加一位：合併', ['醫師甲','醫師乙'].every(n => x.s.includes(n) && y.s.includes(n)), [x.s, y.s]); ok('名單在雲端也是加密的', ![...drive.files.values()].some(f => f.body && f.body.includes('醫師')));
  await setList(A, 'surgeons', ['醫師乙']); await setList(B, 'oxygenators', y.o.slice(1)); [x, y] = await two(); ok('刪除會同步，不影響另一份名單', JSON.stringify(x) === JSON.stringify(y) && x.s.join() === '醫師乙' && x.o.length === 4, [x, y]);
  await gear(B); await setList(A, 'surgeons', ['醫師乙','醫師丙']); await sync(A); await sync(B); await type(B, '醫師丁'); [x] = await two(); ok('設定頁開著時同步，不會互相蓋掉', ['醫師乙','醫師丙','醫師丁'].every(n => x.s.includes(n)), x.s);
  drive.log = []; await sync(A); await sync(B); ok('沒有變動時不重傳', !drive.log.some(h => /PATCH|POST/.test(h)), drive.log);
  await gear(A); ok('設定頁最下方有版本號和製作者', /^版本 \d+\.\d+\.\d+ · Created by ChungHJ$/.test(await A.textContent('#settings .ver')), await A.textContent('#settings .ver')); await A.click('#settings button[title="返回"]');

  // 更換密碼：另一台還有沒上傳的修改
  for (let i = 0; i < 6; i++) await add(A, 'm' + i, '多' + i); await sync(A); await sync(B); await edit(B, 'm0', {ward:'B離線改'}); const before = new Map(drive.recs().map(f => [f.id, f.body]));
  const fill = async (o, n, n2) => { await A.fill('[aria-label="目前的同步密碼"]', o); await A.fill('[aria-label="新的同步密碼"]', n); await A.fill('[aria-label="再輸入一次新密碼"]', n2); await A.click('dialog .btn.fill'); }, start = async () => { await A.click('#cloudbar'); await A.click('text=更換密碼'); await A.waitForSelector('[aria-label="目前的同步密碼"]'); };
  await start(); await fill('wrong-password', 'password-two', 'password-two'); ok('目前的密碼輸錯不能換', await A.waitForFunction(() => /目前的同步密碼不正確/.test(document.querySelector('.er0').textContent)).then(() => true, () => false));
  await fill('password-one', 'password-two', 'password-two'); await A.waitForSelector('dialog', {state:'detached'}); await A.waitForFunction(() => /已更換/.test($('snk').textContent)); ok('全部檔案都用新密碼重新加密', drive.recs().every(f => !before.has(f.id) || !before.get(f.id).equals(f.body)));
  const old = await B.evaluate(async () => { const c = await kvGet('cloud'), h = {headers:{Authorization:'Bearer ' + (await kvGet('cloudTok')).token}}, url = 'https://www.googleapis.com/drive/v3/files', L = (await (await fetch(url + '?q=x', h)).json()).files.filter(f => ['rec','presets'].includes(f.appProperties.kind)); let n = 0;
    for (const f of L) { const u = new Uint8Array(await (await fetch(`${url}/${f.id}?alt=media`, h)).arrayBuffer()), aad = f.appProperties.kind === 'rec' ? f.name.replace('.cpb', '') : 'presets'; try { await crypto.subtle.decrypt({name:'AES-GCM', iv:u.slice(0, 12), additionalData:new TextEncoder().encode(aad)}, c.key, u.slice(12)); n++; } catch {} } return [L.length, n]; });
  ok('舊密碼解不開任何檔案', old[0] >= 8 && old[1] === 0, old);
  const enter = async (p, pw) => { await p.fill('[aria-label="新的同步密碼"]', pw); await p.click('dialog .btn.fill'); };
  await once(B); ok('另一台會要求輸入新密碼', /點這裡輸入新密碼/.test(await B.textContent('#cloudbar'))); await B.click('#cloudbar'); await B.waitForSelector('[aria-label="新的同步密碼"]'); await enter(B, 'password-one'); ok('輸入舊密碼會擋下', await B.waitForFunction(() => /不正確/.test(document.querySelector('.er0').textContent)).then(() => true, () => false));
  await enter(B, 'password-two'); await B.waitForSelector('dialog', {state:'detached'}); await synced(B); await sync(A); let a = await all(A); ok('換密碼期間的修改還在，也沒有變成兩個版本', JSON.stringify(a) === JSON.stringify(await all(B)) && a.find(r => r.id === 'm0').ward === 'B離線改' && !a.some(r => r.of), a);

  // 換到一半斷線
  drive.lose = 1; await start(); await fill('password-two', 'password-three', 'password-three'); await A.waitForFunction(() => /連不到雲端/.test(document.querySelector('.er0').textContent)); await A.click('dialog .btn.text'); await sync(A);
  const C = await device(b, site, {drive}); await join(C, 'password-three'); ok('換到一半斷線會接著完成，新裝置可以用新密碼', (await all(C)).length === a.length && (await lists(C)).s.includes('醫師丁'));
  await once(B); await B.click('#cloudbar'); await B.waitForSelector('[aria-label="新的同步密碼"]'); await enter(B, 'password-three'); await B.waitForSelector('dialog', {state:'detached'}); await synced(B);
  const m1 = drive.file('m1.cpb'); m1.body = before.get(m1.id); await once(C); ok('遇到還沒換密碼的檔案會略過並說明', /更換密碼的那台/.test(await C.textContent('#cloudbar'))); await sync(A); await sync(C); ok('之後會自動補換', true);

  // 忘記密碼：在還能同步的裝置上重設
  await sync(A); await A.click('#cloudbar'); await A.click('text=更換密碼'); await A.waitForSelector('[aria-label="目前的同步密碼"]'); await A.click('text=忘記目前的密碼？'); await A.waitForSelector('text=重設同步密碼'); ok('要先重新登入 Google 才能重設', /重新登入 Google/.test(await A.textContent('dialog')) && /test@example.com/.test(await A.textContent('dialog')) && !(await A.$('[aria-label="新的同步密碼"]')));
  A.context().email = 'other@example.com'; const er = () => A.evaluate(() => document.querySelector('.er0').textContent), wait = re => A.waitForFunction(re => new RegExp(re).test(document.querySelector('.er0').textContent), re).then(() => true, () => false); await A.click('dialog .btn.fill'); ok('登入別的帳號不能重設', await wait('請用原本的帳號') && !(await A.$('[aria-label="新的同步密碼"]')), await er()); A.context().email = 'test@example.com';
  await A.click('dialog .btn.fill'); await A.waitForSelector('[aria-label="新的同步密碼"]'); ok('登入後直接輸入新密碼，不必輸入舊密碼', !(await A.$('[aria-label="目前的同步密碼"]'))); const set = async (n, n2) => { await A.fill('[aria-label="新的同步密碼"]', n); await A.fill('[aria-label="再輸入一次新密碼"]', n2); await A.click('dialog .btn.fill'); };
  await set('short', 'short'); ok('太短會擋下', await wait('至少要 10 個字')); await set('password-four', 'password-fort'); ok('兩次不同會擋下', await wait('兩次輸入的新密碼不同')); await set('password-three', 'password-three'); ok('剛好輸入目前的密碼：告訴使用者那就是目前的密碼', await wait('這組就是目前的密碼'), await er());
  await A.evaluate(() => { $('snk').textContent = ''; }); const was = new Map(drive.recs().map(f => [f.id, f.body])); await set('password-four', 'password-four'); await A.waitForFunction(() => /已更換/.test($('snk').textContent)); ok('重設後全部檔案換成新密碼，記錄都還在', drive.recs().every(f => !was.has(f.id) || !was.get(f.id).equals(f.body)) && (await all(A)).length === a.length);
  await once(B); await B.click('#cloudbar'); await B.waitForSelector('[aria-label="新的同步密碼"]'); await enter(B, 'password-three'); ok('其他裝置輸入舊密碼：說明怎麼重設', await B.waitForFunction(() => /不正確.*忘記目前的密碼/.test(document.querySelector('.er0').textContent)).then(() => true, () => false)); await enter(B, 'password-four'); await B.waitForSelector('dialog', {state:'detached'}); await synced(B); ok('輸入新密碼後繼續同步', JSON.stringify(await all(B)) === JSON.stringify(await all(A)));
  const E = await device(b, site, {drive, phone:true}); await E.click('#cloudbar'); await E.click('text=用 Google 帳號登入'); await E.fill('[aria-label="同步密碼"]', 'password-three'); await E.click('dialog .btn.fill'); ok('新裝置輸入錯的密碼：說明怎麼重設', await E.waitForFunction(() => /不正確.*忘記目前的密碼/.test(document.querySelector('.er0').textContent)).then(() => true, () => false)); await E.fill('[aria-label="同步密碼"]', 'password-four'); await E.click('dialog .btn.fill'); await E.waitForSelector('dialog', {state:'detached'}); await synced(E); ok('輸入新密碼就能加入', (await all(E)).length === a.length);

  // 不知道新密碼：可以不再同步，記錄留著
  await sync(A); await start(); await fill('password-four', 'password-five', 'password-five'); await A.waitForSelector('dialog', {state:'detached'}); await once(E); await E.click('#cloudbar'); await E.waitForSelector('[aria-label="新的同步密碼"]'); await E.click('dialog >> text=這台裝置不再同步'); await E.waitForSelector('text=/要留著還是清除/'); await E.click('dialog >> text="留著"'); ok('不知道新密碼時可以停止同步，記錄還在', await E.waitForFunction(() => /尚未設定雲端同步/.test($('cloudbar').textContent)).then(() => true, () => false) && (await all(E)).length === a.length);
  await b.close(); await site.close();
});
