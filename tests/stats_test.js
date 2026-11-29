/*
 * 统计信息面板验收：
 *   网页端右键画面 → 打开；× 关闭；i / Esc 键盘；触屏长按画面 → 打开、点画面 → 关闭。
 *   同时检查面板里的数据是真实值（Mime/分辨率/码率），不是一堆「—」。
 * 依赖：同 touch_test.js（CDP + 局域网内能拉到流，所以要访问 192.168.1.1:8080）。
 */
const http = require('http');
const fs = require('fs');
const PORT = +process.env.CDP_PORT || 9333;
const BASE = process.env.BASE || 'http://192.168.1.1:8080';

function get(p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function ok(name, cond, detail) { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + JSON.stringify(detail) : '')); }

(async () => {
  let list;
  for (let i = 0; i < 40; i++) { try { list = JSON.parse(await get('/json/list')); break; } catch (e) { await sleep(300); } }
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const waiters = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (method, params = {}) => new Promise(r => { const i = ++id; waiters.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description };
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(name, Buffer.from(r.result.data, 'base64')); };
  const mouse = async (type, x, y, button = 'left', clickCount = 1) =>
    send('Input.dispatchMouseEvent', { type, x, y, button, clickCount, buttons: type === 'mousePressed' ? (button === 'right' ? 2 : 1) : 0 });
  const key = async (k, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  const viewport = async (w, h, angle) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 2, mobile: true,
      screenOrientation: { type: angle === 0 ? 'portraitPrimary' : 'landscapePrimary', angle }
    });
    await sleep(600);
  };
  const stats = () => evalJs(`(function(){
    var p=document.getElementById('tvStats');
    if(!p) return { exists:false };
    var cs=getComputedStyle(p), r=p.getBoundingClientRect();
    var rows=[].map.call(p.querySelectorAll('.tvstats-row'), function(e){
      return [e.querySelector('.k').textContent, e.querySelector('.v').textContent.trim()];
    });
    var m=/rgba?\(([^)]+)\)/.exec(cs.backgroundColor)||[];
    var parts=(m[1]||'').split(',').map(function(x){return parseFloat(x)});
    var alpha = parts.length===4 ? parts[3] : (parts.length===3 ? 1 : null);
    return { exists:true, on:p.classList.contains('on'), opacity:cs.opacity, z:cs.zIndex, alpha:alpha, vh:innerHeight,
      box:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)],
      rows: rows, hasSpark: !!p.querySelector('.spark polyline'),
      foot: (p.querySelector('.tvstats-foot')||{}).textContent };
  })()`);

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await viewport(1280, 800, 90);
  await send('Page.navigate', { url: BASE + '/index.html?stats=' + Date.now() });
  await sleep(5200);
  // 浏览器可能拦自动播放：像用户那样点一下「点击开始播放」，后面才有真实数据
  const started = await evalJs(`(function(){
    var t=document.querySelector('.tapstart');
    if(t && t.classList.contains('on')){ t.click(); return true; }
    return false;
  })()`);
  if (started) await sleep(2200);

  /* —— 1. 右键画面 —— */
  await mouse('mousePressed', 640, 420, 'right');
  await mouse('mouseReleased', 640, 420, 'right');
  await sleep(1800);   // 走势图要攒两个采样点
  const s1 = await stats();
  ok('右键画面打开统计面板', s1 && s1.exists && s1.on === true && s1.opacity === '1', s1 && { on: s1.on, opacity: s1.opacity });
  ok('面板贴着顶部居中', s1 && s1.box && s1.box[1] <= 12 && Math.abs(s1.box[0] + s1.box[2] / 2 - 640) < 2, s1 && { box: s1.box });
  /* 电视/桌面版字大一些，宽度按 60vw 封顶 640；关键是别再长成一整屏 */
  ok('面板是个小卡，不铺满屏幕', s1 && s1.box && s1.box[2] <= 680 && s1.box[3] <= s1.vh * 0.5,
    s1 && { box: s1.box, vh: s1.vh });
  ok('背景半透明（alpha ≤ 0.7）', s1 && s1.alpha != null && s1.alpha <= 0.7, s1 && { alpha: s1.alpha });
  const rows = (s1 && s1.rows) || [];
  const val = k => { const r = rows.find(x => x[0] === k); return r ? r[1] : null; };
  ok('列出了核心指标', rows.length >= 6 && val('画面') && val('码率'),
    { n: rows.length, keys: rows.map(x => x[0]) });
  ok('分辨率/帧率合成一行且是真实值', /^\d+ × \d+( · [\d.]+ fps)?$/.test(val('画面') || ''), { v: val('画面') });
  ok('Mime 抓到了真实 codecs', /codecs=/.test(val('Mime') || '') && /avc1|hvc1|mp4a/.test(val('Mime') || ''),
    { v: val('Mime') });
  ok('码率是数字 + 有走势图', /^[\d,]+ Kbps$/.test(val('码率') || '') && s1.hasSpark === true,
    { v: val('码率'), spark: s1.hasSpark });
  ok('播放器标识为 MSE · mpegts.js', /mpegts/.test(val('播放器') || ''), { v: val('播放器') });
  ok('音视频编码合成一行且是真实值', /H\.26[45]/.test(val('编码') || '') && /\//.test(val('编码') || ''),
    { v: val('编码') });
  ok('源地址带 udpxy 端口', /:4022/.test(val('源地址') || ''), { v: val('源地址') });
  await shot('shot_stats_web.png');

  /* —— 2. × 关闭 —— */
  const xBtn = await evalJs(`(function(){var b=document.getElementById('tvStatsX').getBoundingClientRect();
    return {x:Math.round(b.left+b.width/2), y:Math.round(b.top+b.height/2)};})()`);
  await mouse('mousePressed', xBtn.x, xBtn.y); await mouse('mouseReleased', xBtn.x, xBtn.y);
  await sleep(500);
  const s2 = await stats();
  ok('点右上角 × 关闭', s2 && s2.on === false, s2 && { on: s2.on, opacity: s2.opacity });

  /* —— 3. 键盘 i / Esc —— */
  await key('i', 'KeyI', 73); await sleep(700);
  const s3 = await stats();
  ok('键盘 i 打开面板', s3 && s3.on === true, s3 && { on: s3.on });
  await key('Escape', 'Escape', 27); await sleep(500);
  const s4 = await stats();
  ok('Esc 关闭面板', s4 && s4.on === false, s4 && { on: s4.on });

  /* —— 4. 触屏长按（竖屏）——
     皮肤在页面加载时就按输入能力分叉，所以必须开着触摸模拟重新加载一次 */
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(390, 844, 0);
  await send('Page.navigate', { url: BASE + '/index.html?stats2=' + Date.now() });
  await sleep(5200);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 420, id: 1 }] });
  await sleep(760);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
  const s5 = await stats();
  ok('竖屏长按画面打开面板', s5 && s5.on === true, s5 && { on: s5.on, box: s5.box });
  ok('竖屏面板不超出屏宽', s5 && s5.box && s5.box[2] <= 390, s5 && { box: s5.box });
  ok('竖屏面板不超过半屏高，且半透明', s5 && s5.box && s5.box[3] <= s5.vh * 0.5 && s5.alpha <= 0.7,
    s5 && { box: s5.box, vh: s5.vh, alpha: s5.alpha });
  await shot('shot_stats_portrait.png');

  /* 长按不能顺手把频道列表也打开 */
  const listOpen = await evalJs(`document.documentElement.classList.contains('list-open')`);
  ok('长按不会误开频道列表', listOpen === false, { listOpen: listOpen });

  /* —— 5. 点画面关闭 —— */
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 600, id: 1 }] });
  await sleep(60);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
  const s6 = await stats();
  ok('点画面关闭面板（且不弹列表）', s6 && s6.on === false && (await evalJs(`document.documentElement.classList.contains('list-open')`)) === false,
    s6 && { on: s6.on });

  const errs = await evalJs(`(window.__errs||[]).length`);
  ok('控制台无异常', errs === null || errs === 0, errs);

  console.log(results.join('\n'));
  const bad = results.filter(r => r.startsWith('FAIL')).length;
  console.log(bad ? ('\n' + bad + ' 项失败') : '\n全部通过');
  ws.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
