// 註解的「拍照」：先開後鏡頭、切換相機、照片清楚、取消或連點之後鏡頭都有關掉。相機是程式模擬的，照瀏覽器規定的方式回應
const {chromium, ok, run, serve, device, add, open} = require('./lib');
/* 各種裝置的鏡頭：[名稱, 前後（電腦的不分）, 最大寬, 最大高]。第一個是沒有指定時會開的那一顆 */
const KINDS = {
  iPhone:[['Front Camera', 'user', 1920, 1080], ['Back Camera', 'environment', 1920, 1080], ['Back Ultra Wide Camera', 'environment', 1920, 1080], ['Back Telephoto Camera', 'environment', 1920, 1080]],
  Android:[['camera2 1, facing front', 'user', 1920, 1080], ['camera2 0, facing back', 'environment', 1920, 1080], ['camera2 2, facing back', 'environment', 1920, 1080]],
  電腦兩台:[['USB Camera A', '', 1920, 1080], ['USB Camera B', '', 1920, 1080]], 電腦一台:[['HD Webcam', '', 1280, 720]], Mac:[['FaceTime HD', 'user', 1920, 1080], ['USB Camera', '', 1920, 1080]],
};
const FAKE = ([list, wait]) => {
  const M = window.CAM = {on:[], wait, deny:false, broken:[]}, D = list.map(([label, facing, w, h], i) => ({deviceId:'dev' + i, label, facing, w, h, kind:'videoinput'})), want = x => x == null ? {} : typeof x === 'string' ? {ideal:x} : x;
  navigator.mediaDevices.enumerateDevices = async () => D.map(({deviceId, label, kind}) => ({deviceId, label, kind, groupId:''}));
  navigator.mediaDevices.getUserMedia = async ({video:v}) => {
    await new Promise(r => setTimeout(r, M.wait)); if (M.deny) throw new DOMException('', 'NotAllowedError');
    const id = want(v.deviceId), side = want(v.facingMode), L = D.filter(d => (!id.exact || d.deviceId === id.exact) && (!side.exact || d.facing === side.exact)); if (!L.length) throw new DOMException('', 'OverconstrainedError');
    const d = L.find(x => side.ideal && x.facing === side.ideal) || L[0]; if (M.broken.includes(d.deviceId)) throw new DOMException('', 'NotReadableError');
    const big = v.width && v.width.ideal >= 1280, c = Object.assign(document.createElement('canvas'), {width:big ? d.w : 640, height:big ? d.h : 480}), x = c.getContext('2d'); let n = 0; // 沒說要多大就是 640×480
    const T = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},60%,50%)`; x.fillRect(0, 0, c.width, c.height); }, 60), s = c.captureStream(15), t = s.getVideoTracks()[0], stop = t.stop.bind(t), me = {name:d.label, facing:d.facing}; M.on.push(me);
    t.stop = () => { clearInterval(T); M.on = M.on.filter(y => y !== me); stop(); }; t.getSettings = () => ({deviceId:d.deviceId, width:c.width, height:c.height, ...(d.facing ? {facingMode:d.facing} : {})}); return s;
  };
};
run(async () => {
  const site = await serve(), b = await chromium.launch(), phone = kind => !/電腦|Mac/.test(kind);
  const start = async (kind, wait = 60) => { const p = await device(b, site, {phone:phone(kind)}); await p.evaluate(FAKE, [KINDS[kind], wait]); await add(p, 'r1', '測試一'); await open(p, '測試一'); return p; };
  const on = p => p.evaluate(() => CAM.on.map(x => x.name)), shoot = p => p.click('#form [title="拍照"]'), video = p => p.waitForSelector('dialog video'), dlgs = p => p.locator('dialog').count(), rest = (p, ms) => p.waitForTimeout(ms), btn = (p, t) => p.locator('dialog .ac button', {hasText:t});

  await Promise.all(Object.keys(KINDS).map(async kind => {
    const p = await start(kind), seen = [], sw = btn(p, '切換相機'); await shoot(p); await video(p); await rest(p, 250); seen.push((await on(p)).join('＋')); const many = await sw.count();
    if (many) for (let i = 0; i < 2; i++) { await sw.click(); await rest(p, 350); seen.push((await on(p)).join('＋')); }
    await p.waitForFunction(() => document.querySelector('dialog video').videoWidth > 0); await btn(p, '拍照').click(); await p.waitForSelector('dialog', {state:'detached'}); const wide = await p.evaluate(async () => { const i = new Image(); i.src = imgSrc(R.commentImages.at(-1)); await i.decode(); return i.naturalWidth; });
    if (phone(kind)) ok(`${kind}：先開後鏡頭`, /back/i.test(seen[0]), seen); else ok(`${kind}：照常打開`, !!seen[0], seen);
    if (many) ok(`${kind}：按「切換相機」換到另一邊，再按換回來`, seen[1] !== seen[0] && seen[2] === seen[0] && (!phone(kind) || /front/i.test(seen[1])), seen); else ok(`${kind}：只有一台，不顯示「切換相機」`, kind === '電腦一台');
    ok(`${kind}：切換之後照片一樣清楚，拍完鏡頭關掉`, wide >= 1280 && !(await on(p)).length, [wide, await on(p)]); await p.context().close();
  }));

  await Promise.all([
    async () => { const p = await start('iPhone', 1200); await shoot(p); await rest(p, 600); await shoot(p); await rest(p, 2600); ok('相機開得很慢，又按了一次：只開一個視窗、一顆鏡頭', await dlgs(p) === 1 && (await on(p)).length === 1, [await dlgs(p), await on(p)]); await btn(p, '取消').click(); await rest(p, 200); ok('按取消：視窗和鏡頭都關掉', !await dlgs(p) && !(await on(p)).length, [await dlgs(p), await on(p)]); await p.context().close(); },
    async () => { const p = await start('iPhone', 400); await shoot(p); await video(p); await btn(p, '切換相機').click(); await rest(p, 80); await btn(p, '取消').click(); await rest(p, 900); ok('切換到一半就按取消：鏡頭有關掉', !(await on(p)).length, await on(p)); await p.context().close(); },
    async () => { const p = await start('iPhone', 2200); await shoot(p); await video(p); await btn(p, '切換相機').click(); await rest(p, 600); await btn(p, '切換相機').click(); await rest(p, 3000); ok('切換得很慢，又按了一次：只有一顆鏡頭開著', (await on(p)).join() === 'Front Camera', await on(p)); await p.context().close(); },
    async () => { const p = await start('iPhone'); await p.evaluate(() => { CAM.broken = ['dev0']; }); await shoot(p); await video(p); await rest(p, 150); await btn(p, '切換相機').click(); await rest(p, 600); ok('另一邊的鏡頭打不開：說明，並回到原本的鏡頭', /無法開啟另一個相機/.test(await p.textContent('#snk')) && (await on(p)).join() === 'Back Camera', [await p.textContent('#snk'), await on(p)]); await p.context().close(); },
    async () => { const p = await start('Android'); await p.evaluate(() => { CAM.deny = true; }); await shoot(p); await p.waitForFunction(() => /允許使用相機/.test($('snk').textContent)); ok('沒有允許使用相機：有說明', !await dlgs(p)); await p.evaluate(() => { CAM.deny = false; }); await shoot(p); ok('允許之後再按就能拍', await video(p).then(() => true, () => false)); await p.context().close(); },
    async () => { const p = await start('iPhone', 300); await shoot(p); await video(p); await p.goBack(); await rest(p, 500); ok('按上一頁：只關掉拍照視窗，鏡頭也關掉', !await dlgs(p) && !(await on(p)).length && await p.evaluate(() => !$('form').hidden), [await dlgs(p), await on(p)]); await p.context().close(); },
  ].map(f => f())); await b.close(); await site.close();
});
