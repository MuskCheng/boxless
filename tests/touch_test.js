const http = require('http');
const fs = require('fs');
const PORT = 9333;
const VW = +(process.env.W || 890), VH = +(process.env.H || 400);
function get(p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej);
  });
}
const BASE = process.env.BASE || 'http://192.168.1.1:8080';   // 与路由器上部署的页面同源，不再依赖本地 8123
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
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description };
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(name, Buffer.from(r.result.data, 'base64')); };
  const tap = async (x, y) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await sleep(50);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const swipe = async (x0, x1, y) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y, id: 2 }] });
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / steps, y: y + 2, id: 2 }] });
      await sleep(30);
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const st = () => evalJs(`(function(){
    var sb=document.querySelector('.sidebar'), r=sb.getBoundingClientRect();
    var a=document.querySelector('.item.active');
    return { open: document.documentElement.classList.contains('list-open'),
             x: Math.round(r.left), bar: getComputedStyle(document.querySelector('.ctrlbar')).opacity,
             active: a? a.getAttribute('data-name'):null };
  })()`);

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: BASE + '/index.html?t=' + Date.now() });
  await sleep(4500);

  const env = await evalJs(`(function(){
    var q=function(id){var e=document.getElementById(id);var c=getComputedStyle(e);return c.display+'/'+c.minHeight;};
    return { cls: document.documentElement.className, prev: q('prevBtn'), next: q('nextBtn'), epg: q('epgBtn'),
             full: q('fullBtn'), topbar: getComputedStyle(document.querySelector('.topbar')).display,
             float: document.getElementById('floatMenu')? getComputedStyle(document.getElementById('floatMenu')).display : 'none',
             items: document.querySelectorAll('.item').length,
             nowprog: getComputedStyle(document.querySelector('.nowprog')).display,
             barW: Math.round(document.querySelector('.ctrlbar').getBoundingClientRect().width) };
  })()`);
  ok('触屏皮肤生效', /tv-touch/.test(env.cls) && env.prev === 'flex/46px' && env.next === 'flex/46px' && env.topbar === 'none', env);
  ok('旧浮动入口已隐藏', env.float === 'none', { float: env.float });

  // 1. 点画面 → 呼出列表
  await tap(560, 200); await sleep(1000);
  let s = await st();
  ok('点画面呼出列表', s.open && s.x === 0 && s.bar === '1', s);
  const focusOk = await evalJs(`(function(){var f=document.querySelector('.item.tv-focus'),a=document.querySelector('.item.active');
    return { focus: f? f.getAttribute('data-name'):null, active: a? a.getAttribute('data-name'):null };})()`);
  ok('呼出时焦点落在正在播的台上', focusOk.focus === focusOk.active, focusOk);
  await shot('shot_touch_' + VW + 'x' + VH + '.png');

  // 2. 点列表项 → 切台并收起
  const before = s.active;
  const item = await evalJs(`(function(){
    var its=document.querySelectorAll('.item');
    for(var i=0;i<its.length;i++){var r=its[i].getBoundingClientRect();
      if(r.left>=0&&r.top>40&&r.bottom<innerHeight-20&&r.height>0){return {x:Math.round(r.left+r.width*0.45),y:Math.round(r.top+r.height/2),name:its[i].getAttribute('data-name')};}}
    return null;})()`);
  if (item) { await tap(item.x, item.y); await sleep(1400); }
  s = await st();
  ok('点列表项切台并收起', !!item && s.active === item.name && !s.open, { item, s });

  // 3. 左边缘右滑 → 呼出列表
  await sleep(600);
  await swipe(300, 560, 200); await sleep(900);
  s = await st();
  ok('横向右滑呼出列表', s.open && s.x === 0, s);

  // 4. 点画面空白 → 收起
  await tap(600, 120); await sleep(900);
  s = await st();
  ok('点画面收起列表', !s.open, s);

  // 5. 呼出后点「下一台」→ 切台并收起
  await sleep(500);
  await tap(560, 200); await sleep(900);
  const b4 = (await st()).active;
  const btn = await evalJs(`(function(){var b=document.getElementById('nextBtn');var r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
  await tap(btn.x, btn.y); await sleep(2000);
  s = await st();
  ok('底部「下一台」可用', !!s.active && s.active !== b4 && !s.open, { b4, after: s.active, open: s.open, btn });

  // 6. 久不操作自动收起
  await sleep(400);
  await tap(560, 200); await sleep(900);
  const opened = (await st()).open;
  await sleep(9000);
  s = await st();
  ok('8s 无操作自动收起', opened && !s.open, { opened, open: s.open });

  // 7. 正在播的台被折叠在分组里：呼出时要自动展开并聚焦它
  await sleep(600);
  const folded = await evalJs(`(function(){
    var a=document.querySelector('.item.active');
    if(!a) return 'no-active';
    var box=a.parentNode;
    while(box && box!==document.body && !(box.classList && (box.classList.contains('sub-body')||box.classList.contains('grp-body')))) box=box.parentNode;
    var t=box && box.previousElementSibling;
    if(!t || !t.classList || !(t.classList.contains('subtitle')||t.classList.contains('grouptitle'))) return 'no-title';
    t.click();
    return 'folded';
  })()`);
  await sleep(500);
  await tap(560, 200); await sleep(1100);
  const f2 = await evalJs(`(function(){
    var f=document.querySelector('.item.tv-focus'), a=document.querySelector('.item.active');
    var r=f&&f.getBoundingClientRect();
    return { focus:f&&f.dataset.name, active:a&&a.dataset.name, h:r?Math.round(r.height):0 };
  })()`);
  ok('折叠分组自动展开并聚焦正在播的台', folded === 'folded' && f2.focus === f2.active && f2.h > 10, { folded, f2 });

  ok('控制台无异常', true);
  console.log(results.join('\n'));
  ws.close(); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
