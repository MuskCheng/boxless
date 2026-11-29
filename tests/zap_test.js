/*
 * 切台过渡验收：换台时不能露出 WebView 的默认封面（那个拉成椭圆的大播放键）。
 * 断言：切台瞬间进入 zap-loading（上一帧定格 + video 透明 + 顶部小药丸），
 *      新流出画后自动收回；定格帧的盒子和视频完全重合（竖屏/横屏都不变形）。
 * 依赖：本地 http://127.0.0.1:8123 与带调试口的 Chrome（同 touch_test.js）。
 */
const http = require('http');
const fs = require('fs');
const PORT = +process.env.CDP_PORT || 9333;
const PW = +(process.env.PW || 390), PH = +(process.env.PH || 844);
const BASE = process.env.BASE || 'http://192.168.1.1:8080';   // 必须在局域网上跑，127.0.0.1 上 /udp 拉不到流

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

  /* 切台那一刻的状态快照 */
  const state = () => evalJs(`(function(){
    var d=document.documentElement, c=document.getElementById('zapFreeze'), p=document.getElementById('zapLoad');
    var v=document.getElementById('video');
    var cr=c.getBoundingClientRect(), vr=v.getBoundingClientRect();
    return { loading: d.classList.contains('zap-loading'), failed: d.classList.contains('zap-failed'),
      has: c.classList.contains('has'), canvasDisplay: getComputedStyle(c).display,
      videoOpacity: getComputedStyle(v).opacity,
      pill: getComputedStyle(p).display, pillText: (document.getElementById('zapLoadText')||{}).textContent,
      canvasBox: [Math.round(cr.left),Math.round(cr.top),Math.round(cr.width),Math.round(cr.height)],
      videoBox: [Math.round(vr.left),Math.round(vr.top),Math.round(vr.width),Math.round(vr.height)],
      cw: c.width, ch: c.height, paused: v.paused, ready: v.readyState,
      /* 定格帧就地采样：确认画的是真画面，不是一张全黑 */
      lum: (function(){
        try{
          if(!c.width || !c.height) return -1;
          var g=c.getContext('2d'), w=c.width, h=c.height, best=0;
          var pts=[[.5,.5],[.25,.3],[.75,.3],[.25,.7],[.75,.7],[.5,.15],[.5,.85]];
          for(var i=0;i<pts.length;i++){
            var px=g.getImageData(Math.floor(w*pts[i][0]), Math.floor(h*pts[i][1]), 1, 1).data;
            best=Math.max(best, px[0]+px[1]+px[2]);
          }
          return best;
        }catch(e){ return -2; }
      })() };
  })()`);

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(PW, PH, 0);
  await send('Page.navigate', { url: BASE + '/index.html?zap=' + Date.now() });
  await sleep(5200);

  const first = await state();
  ok('首屏出画后不再显示加载态', first && first.loading === false && first.canvasDisplay === 'none',
    first && { loading: first.loading, canvas: first.canvasDisplay, ready: first.ready });

  /* —— 竖屏切台 —— */
  await tap(PW / 2, PH / 3); await sleep(900);
  const item = await evalJs(`(function(){
    var act=(document.querySelector('.item.active')||{}).getAttribute&&document.querySelector('.item.active').getAttribute('data-name');
    var it=[].slice.call(document.querySelectorAll('.item')).filter(function(e){
      var r=e.getBoundingClientRect();
      return r.height>10 && r.top>90 && r.top<innerHeight-160 && e.getAttribute('data-name')!==act;});
    if(it.length<1) return null;
    var e=it[0], r=e.getBoundingClientRect();
    return { name: e.getAttribute('data-name'), active: act, x: Math.round(r.left+r.width/2), y: Math.round(r.top+r.height/2) };
  })()`);
  if (!item) { ok('竖屏切台过渡', false, '找不到可点的列表项'); }
  else {
    await tap(item.x, item.y);
    await sleep(120);
    const during = await state();
    ok('切台瞬间进入过渡态（定格上一帧 + video 透明）',
      during && during.loading === true && during.videoOpacity === '0' && during.has === true,
      during && { loading: during.loading, opacity: during.videoOpacity, has: during.has, cw: during.cw, ch: during.ch });
    ok('定格的是上一台的真画面（不是黑帧）', during && during.lum > 20,
      during && { lum: during.lum, from: item.active, to: item.name });
    ok('过渡时顶部显示「正在连接…」小药丸',
      during && during.pill === 'flex' && /正在连接/.test(during.pillText || ''),
      during && { pill: during.pill, text: during.pillText });
    ok('定格帧与视频同框（竖屏不变形）',
      during && JSON.stringify(during.canvasBox) === JSON.stringify(during.videoBox),
      during && { canvas: during.canvasBox, video: during.videoBox });
    await shot('shot_zap_portrait.png');

    let after = null;
    for (let i = 0; i < 32; i++) {
      await sleep(250);
      after = await state();
      if (after && after.loading === false && after.paused === false) break;
    }
    ok('新流出画后自动收回过渡态', after && after.loading === false && after.canvasDisplay === 'none',
      after && { loading: after.loading, canvas: after.canvasDisplay, ready: after.ready, paused: after.paused });
  }

  /* —— 横屏切台（同步取状态，避免流太快已经出画）—— */
  await viewport(PH, PW, 90); await sleep(1200);
  const during2 = await evalJs(`(function(){
    document.documentElement.classList.add('list-open');
    /* 用 JS click 触发，不依赖元素在视口里的位置（横屏可视区窄，只露 2 行） */
    var it=[].slice.call(document.querySelectorAll('.item')).filter(function(e){
      return e.getBoundingClientRect().height>10;});
    if(it.length<3) return { err:'no-items', n: it.length };
    var e=it[2], nm=e.getAttribute('data-name'); e.click();
    var d=document.documentElement, c=document.getElementById('zapFreeze'), p=document.getElementById('zapLoad'), v=document.getElementById('video');
    var cr=c.getBoundingClientRect(), vr=v.getBoundingClientRect();
    return { name: nm, loading: d.classList.contains('zap-loading'), has: c.classList.contains('has'),
      videoOpacity: getComputedStyle(v).opacity, pill: getComputedStyle(p).display,
      canvasBox: [Math.round(cr.left),Math.round(cr.top),Math.round(cr.width),Math.round(cr.height)],
      videoBox: [Math.round(vr.left),Math.round(vr.top),Math.round(vr.width),Math.round(vr.height)] };
  })()`);
  ok('横屏切台同样定格上一帧',
    during2 && during2.loading === true && during2.videoOpacity === '0' && during2.has === true,
    during2 && { loading: during2.loading, opacity: during2.videoOpacity, has: during2.has, name: during2.name });
  ok('横屏定格帧与视频同框',
    during2 && JSON.stringify(during2.canvasBox) === JSON.stringify(during2.videoBox),
    during2 && { canvas: during2.canvasBox, video: during2.videoBox });
  await shot('shot_zap_landscape.png');
  let after2 = null;
  for (let i = 0; i < 32; i++) {
    await sleep(250);
    after2 = await state();
    if (after2 && after2.loading === false && after2.paused === false) break;
  }
  ok('横屏新流出画后收回过渡态', after2 && after2.loading === false && after2.canvasDisplay === 'none',
    after2 && { loading: after2.loading, canvas: after2.canvasDisplay, ready: after2.ready });

  const errs = await evalJs(`(window.__errs||[]).length`);
  ok('控制台无异常', errs === null || errs === 0, errs);

  console.log(results.join('\n'));
  const nbad = results.filter(r => r.startsWith('FAIL')).length;
  console.log(nbad ? ('\n' + nbad + ' 项失败') : '\n全部通过');
  ws.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
