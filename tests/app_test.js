const http = require('http');
const PORT = 9333;
function get(p) {
  return new Promise((res, rej) => { http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej); });
}
const BASE = process.env.BASE || 'http://192.168.1.1:8080';   // 与路由器上部署的页面同源，不再依赖本地 8123
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let list;
  for (let i = 0; i < 40; i++) { try { list = JSON.parse(await get('/json/list')); break; } catch (e) { await sleep(300); } }
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
  let id = 0; const w = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && w.has(m.id)) { w.get(m.id)(m); w.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p = {}) => new Promise(r => { const i = ++id; w.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true }); if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description }; return r.result && r.result.result ? r.result.result.value : null; };
  const tap = async (x, y) => { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await sleep(50); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 890, height: 400, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 IPTVApp/1.0' });
  await send('Page.navigate', { url: BASE + '/index.html?t=' + Date.now() });
  await sleep(4500);
  const env = await ev(`(function(){var q=function(i){return getComputedStyle(document.getElementById(i)).display;};
    return { cls: document.documentElement.className, full:q('fullBtn'), prev:q('prevBtn'), next:q('nextBtn'), epg:q('epgBtn'),
             entry: !!document.querySelector('.tv-entry') };})()`);
  await tap(560, 200); await sleep(1000);
  const s = await ev(`({ open: document.documentElement.classList.contains('list-open'), x: Math.round(document.querySelector('.sidebar').getBoundingClientRect().left) })`);
  console.log(JSON.stringify({ env, tapOpened: s }, null, 1));
  console.log((/tv-app/.test(env.cls) && env.full === 'none' && env.prev === 'flex' && !env.entry && s.open && s.x === 0) ? 'PASS App 触屏模式' : 'FAIL App 触屏模式');
  ws.close(); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
