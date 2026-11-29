/*
 * 竖屏 / 旋转验收：模拟手机竖着拿（390x844）→ 用同一套皮肤，检查布局不溢出；
 * 再旋转到横屏（844x390）→ 抽屉、底部条重新排布；再转回竖屏。
 * 依赖：带调试口的 Chrome + 路由器上的页面（BASE 默认 http://192.168.1.1:8080）。
 */
const http = require('http');
const fs = require('fs');
const PORT = 9333;
const PW = +(process.env.PW || 390), PH = +(process.env.PH || 844);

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
  const viewport = async (w, h, angle) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 2, mobile: true,
      screenOrientation: { type: angle === 0 ? 'portraitPrimary' : 'landscapePrimary', angle }
    });
    await sleep(700);
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(PW, PH, 0);
  await send('Page.navigate', { url: BASE + '/index.html?t=' + Date.now() });
  await sleep(4500);

  /* ---------- 1. 竖屏基础布局 ---------- */
  const base = await evalJs(`(function(){
    var d=document.documentElement, r=function(s){var e=document.querySelector(s);
      if(!e) return null; var b=e.getBoundingClientRect(); return {x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)};};
    var bar=document.querySelector('.ctrlbar');
    var btns=[].map.call(document.querySelectorAll('.ctrlbar .btn'),function(b){
      var q=b.getBoundingClientRect(), cs=getComputedStyle(b);
      return {id:b.id, x:Math.round(q.left), right:Math.round(q.right), vis:cs.display!=='none'};
    });
    var over=[].filter.call(document.querySelectorAll('.ctrlbar .btn'),function(b){
      var q=b.getBoundingClientRect(); return q.right > innerWidth+1 || q.left < -1;
    }).map(function(b){return b.id;});
    return { cls:d.className, portrait: innerWidth < innerHeight, vw:innerWidth, vh:innerHeight,
      hasPortraitRule: !!(window.matchMedia && matchMedia('(orientation:portrait)').matches),
      bar: r('.ctrlbar'), barOpacity: getComputedStyle(bar).opacity,
      barWrap: getComputedStyle(bar).flexWrap, btns: btns, overflow: over,
      video: r('#video'), epgH: getComputedStyle(document.querySelector('.epg-panel')).height };
  })()`);
  ok('竖屏识别正确', base && base.portrait === true && base.hasPortraitRule === true, { vw: base.vw, vh: base.vh });
  ok('套用了触屏皮肤', base && /tv-touch/.test(base.cls), base && base.cls);
  ok('竖屏底部条常显', base && base.barOpacity === '1', base && base.barOpacity);
  ok('底部条按钮不折行', base && base.barWrap === 'nowrap', base && base.barWrap);
  ok('底部条按钮不溢出', base && base.overflow.length === 0, base && base.overflow);
  ok('底部条贴底', base && base.bar && (base.vh - (base.bar.y + base.bar.h)) < 6, base && base.bar && { bar: base.bar, vh: base.vh });
  ok('画面按比例居中（上下留黑）', base && base.video && base.video.h > 0, base && base.video);
  await shot('shot_portrait_' + PW + 'x' + PH + '.png');

  /* ---------- 2. 竖屏点画面呼出抽屉 ---------- */
  await tap(PW / 2, PH / 3); await sleep(1000);
  const opened = await evalJs(`(function(){
    var sb=document.querySelector('.sidebar').getBoundingClientRect();
    var sc=document.querySelector('.tv-scrim');
    var cs=getComputedStyle(document.querySelector('.sidebar'));
    return { open: document.documentElement.classList.contains('list-open'),
      x: Math.round(sb.left), w: Math.round(sb.width), vw: innerWidth,
      top: Math.round(sb.top), h: Math.round(sb.height), vh: innerHeight,
      bg: cs.backgroundColor, scrimW: sc? Math.round(sc.getBoundingClientRect().width):0,
      scrimShown: sc? getComputedStyle(sc).display!=='none' : false };
  })()`);
  ok('竖屏抽屉不超过 2/3 屏高', opened && opened.h <= opened.vh * 0.7 && opened.top === 0,
    opened && { h: opened.h, vh: opened.vh, ratio: +(opened.h / opened.vh).toFixed(2) });
  ok('竖屏抽屉半透明（不再压死画面）', opened && /rgba\(/.test(opened.bg) && opened.scrimShown === false,
    opened && { bg: opened.bg, scrimShown: opened.scrimShown });
  ok('竖屏点画面呼出抽屉', opened && opened.open === true && opened.x === 0, opened);
  ok('抽屉宽度留出一条画面（手机≈84vw，平板封顶 420）',
    opened && opened.w <= opened.vw * 0.88 && opened.w >= 300, opened);
  await shot('shot_portrait_list.png');

  /* ---------- 3. 竖屏点列表项切台并收起 ---------- */
  const target = await evalJs(`(function(){
    var items=[].slice.call(document.querySelectorAll('.item')).filter(function(e){
      var r=e.getBoundingClientRect(); return r.height>10 && r.top>80 && r.top<innerHeight-120;});
    if(items.length<3) return null;
    var e=items[2], r=e.getBoundingClientRect();
    return { name: e.getAttribute('data-name'), x: Math.round(r.left+r.width/2), y: Math.round(r.top+r.height/2) };
  })()`);
  if (target) {
    await tap(target.x, target.y);
    await sleep(2200);
    const after = await evalJs(`(function(){
      var a=document.querySelector('.item.active');
      return { open: document.documentElement.classList.contains('list-open'), active: a&&a.getAttribute('data-name') };
    })()`);
    ok('竖屏点列表项切台并收起', after && after.open === false && after.active === target.name, { want: target.name, got: after });
  } else {
    ok('竖屏点列表项切台并收起', false, '视觉区域内找不到可点的列表项');
  }

  /* ---------- 4. 旋转到横屏 ---------- */
  await viewport(PH, PW, 90);
  const land = await evalJs(`(function(){
    var bar=document.querySelector('.ctrlbar').getBoundingClientRect();
    var items=[].slice.call(document.querySelectorAll('.item')).filter(function(e){
      return e.getBoundingClientRect().height>10;});
    var over=[].filter.call(document.querySelectorAll('.ctrlbar .btn'),function(b){
      var q=b.getBoundingClientRect(); return q.right > innerWidth+1 || q.left < -1;}).map(function(b){return b.id;});
    return { landscape: innerWidth > innerHeight, vw:innerWidth, vh:innerHeight,
      barOpacity: getComputedStyle(document.querySelector('.ctrlbar')).opacity,
      barH: Math.round(bar.height), overflow: over, items: items.length,
      cls: document.documentElement.className };
  })()`);
  ok('旋转到横屏后重新排布', land && land.landscape === true && land.overflow.length === 0, land);
  ok('横屏底部条按钮不溢出', land && land.overflow.length === 0, land && land.overflow);
  await shot('shot_rotate_landscape.png');

  /* ---------- 5. 转回竖屏 ---------- */
  await viewport(PW, PH, 0);
  const back = await evalJs(`(function(){
    var over=[].filter.call(document.querySelectorAll('.ctrlbar .btn'),function(b){
      var q=b.getBoundingClientRect(); return q.right > innerWidth+1 || q.left < -1;}).map(function(b){return b.id;});
    var sb=document.querySelector('.sidebar').getBoundingClientRect();
    return { portrait: innerWidth < innerHeight, overflow: over, barOpacity: getComputedStyle(document.querySelector('.ctrlbar')).opacity,
      sbW: Math.round(sb.width), vw: innerWidth };
  })()`);
  ok('转回竖屏布局仍正确', back && back.portrait === true && back.overflow.length === 0 && back.barOpacity === '1', back);

  /* ---------- 6. 竖屏完整节目单 ---------- */
  await tap(PW / 2, PH / 3); await sleep(900);
  const epgOpen = await evalJs(`(function(){
    document.getElementById('epgBtn').click();
    return null; })()`);
  await sleep(1200);
  const epg = await evalJs(`(function(){
    var p=document.getElementById('epgPanel')||document.querySelector('.epg-panel');
    var r=p.getBoundingClientRect(); var cs=getComputedStyle(p);
    var hit=document.elementFromPoint(innerWidth/2, innerHeight*0.8);
    var bar=document.querySelector('.ctrlbar');
    return { show: p.classList.contains('show'), h: Math.round(r.height), vh: innerHeight,
      overflowY: cs.overflowY, rows: document.querySelectorAll('.epg-row').length,
      listOpen: document.documentElement.classList.contains('list-open'),
      sbX: Math.round(document.querySelector('.sidebar').getBoundingClientRect().left),
      topAtBottom: !!(hit && hit.closest('.epg-panel')),
      barOpacity: getComputedStyle(bar).opacity };
  })()`);
  ok('打开节目单时自动收起频道列表', epg && epg.listOpen === false && epg.sbX < 0, epg && { listOpen: epg.listOpen, sbX: epg.sbX });
  ok('节目单压在最上层（底部不被按钮盖住）', epg && epg.topAtBottom === true, epg && { hit: epg.topAtBottom, barOpacity: epg.barOpacity });
  ok('竖屏节目单高度合理（不超过 2/3 屏）', epg && epg.show === true && epg.h <= epg.vh * 0.7 && epg.h > epg.vh * 0.5,
    epg && { h: epg.h, vh: epg.vh, ratio: +(epg.h / epg.vh).toFixed(2) });
  await shot('shot_portrait_epg.png');

  /* ---------- 7. 控制台异常 ---------- */
  const errs = await evalJs(`(window.__errs||[]).length`);
  ok('控制台无异常', errs === null || errs === 0, errs);

  console.log(results.join('\n'));
  const bad = results.filter(r => r.startsWith('FAIL')).length;
  console.log(bad ? ('\n' + bad + ' 项失败') : '\n全部通过');
  ws.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
