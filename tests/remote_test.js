const http = require('http');
const PORT = 9333;
function get(p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej);
  });
}
const BASE = process.env.BASE || 'http://192.168.1.1:8080';   // 与路由器上部署的页面同源，不再依赖本地 8123
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = [];
const ok = (n, c, d) => out.push((c ? 'PASS ' : 'FAIL ') + n + (d ? '  ' + JSON.stringify(d) : ''));

(async () => {
  let list;
  for (let i = 0; i < 40; i++) { try { list = JSON.parse(await get('/json/list')); break; } catch (e) { await sleep(300); } }
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const waiters = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p = {}) => new Promise(r => { const i = ++id; waiters.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const evalJs = async e => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true });
    if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description };
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const key = async (k, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  const state = () => evalJs(`({ open: document.documentElement.classList.contains('list-open'),
     cls: document.documentElement.className, entry: document.querySelector('.tv-entry') ? document.querySelector('.tv-entry').className : null })`);

  await send('Page.enable'); await send('Runtime.enable'); await send('Page.bringToFront');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Page.navigate', { url: BASE + '/index.html?t=' + Date.now() });
  await sleep(4500);
  await evalJs(`window.__fs=0;document.documentElement.requestFullscreen=function(){window.__fs++;return Promise.resolve()};'ok'`);

  const env = await evalJs(`(function(){var q=function(i){return getComputedStyle(document.getElementById(i)).display;};
    return { cls: document.documentElement.className, prev:q('prevBtn'), next:q('nextBtn'), fav:q('favBtn'),
             epg:q('epgBtn'), epgH:getComputedStyle(document.getElementById('epgBtn')).minHeight,
             coarse: matchMedia('(pointer:coarse)').matches };})()`);
  ok('遥控器皮肤生效', /tv-remote/.test(env.cls) && env.prev === 'none' && env.next === 'none' && env.fav === 'none' && env.epg === 'flex' && env.epgH === '48px', env);

  // 1. 方向键呼出列表
  await key('ArrowRight', 'ArrowRight', 39); await sleep(500);
  let s = await state();
  ok('方向键右键呼出列表', s.open, s);

  // 2. 方向键下 + 确认切台
  await key('ArrowDown', 'ArrowDown', 40); await sleep(300);
  const before = await evalJs(`(document.querySelector('.item.active')||{}).getAttribute?document.querySelector('.item.active').getAttribute('data-name'):null`);
  await key('Enter', 'Enter', 13); await sleep(1600);
  const after = await evalJs(`(function(){var a=document.querySelector('.item.active');return {n:a?a.getAttribute('data-name'):null, open:document.documentElement.classList.contains('list-open')};})()`);
  ok('下键 + 确认切台并收起', after.n && after.n !== before && !after.open, { before, after });

  // 3. 鼠标移到画面 → 右上角入口出现；点画面呼出列表
  await mouse('mouseMoved', 900, 500); await sleep(400);
  s = await state();
  ok('鼠标移动浮出入口', s.entry && /\bon\b/.test(s.entry), { entry: s.entry });
  await mouse('mousePressed', 900, 500); await mouse('mouseReleased', 900, 500); await sleep(500);
  s = await state();
  ok('点击画面呼出列表', s.open, s);
  await mouse('mousePressed', 900, 500); await mouse('mouseReleased', 900, 500); await sleep(400);
  s = await state();
  ok('再点画面收起列表', !s.open, s);

  // 4. 键盘 F 全屏打桩计数
  await key('f', 'KeyF', 70); await sleep(300);
  const fs = await evalJs(`window.__fs`);
  ok('键盘 F 触发全屏', fs >= 1, { fs });

  // 5. M 打开完整节目单
  await key('m', 'KeyM', 77); await sleep(700);
  const epgOpen = await evalJs(`(function(){var p=document.getElementById('epgPanel');var c=getComputedStyle(p);return {display:c.display, h:Math.round(p.getBoundingClientRect().height)};})()`);
  ok('M 键打开完整节目单', epgOpen.display !== 'none' && epgOpen.h > 100, epgOpen);

  console.log(out.join('\n'));
  ws.close(); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
