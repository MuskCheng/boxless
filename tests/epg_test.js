/*
 * 节目单自动更新验收：
 *   1) 页面加载后只拉一次 epg.json；
 *   2) 反复开关节目单面板，30 分钟内不重复请求（走内存缓存）；
 *   3) 强制重拉（模拟 TTL 到期）会真的再请求一次，并把面板刷新；
 *   4) 跨天（日期变了）由 epgDayWatch 自动触发重拉；
 *   5) 数据本身可用：频道数 > 0、有「今天」的节目、控制栏有当前/下一档。
 * 依赖同 touch_test.js：CDP + 局域网内可访问 192.168.1.1:8080。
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
  let epgHits = 0;                       // 页面发出的 epg.json 请求数
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
    if (m.method === 'Network.requestWillBeSent' && /\/epg\.json/.test(m.params.request.url)) epgHits++;
  };
  await new Promise(r => ws.onopen = r);
  const send = (method, params = {}) => new Promise(r => { const i = ++id; waiters.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description };
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(name, Buffer.from(r.result.data, 'base64')); };

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await send('Page.navigate', { url: BASE + '/index.html?epg=' + Date.now() });
  await sleep(5200);

  /* —— 1. 首次加载 —— */
  const st0 = await evalJs(`window.__epg && window.__epg.state()`);
  ok('页面加载后拉到节目单', st0 && st0.at > 0 && st0.channels > 0 && !st0.error,
    st0 && { channels: st0.channels, updated: st0.updated, error: st0.error });
  ok('首屏只发一次 epg.json 请求', epgHits === 1, { hits: epgHits });

  /* —— 2. TTL 内不重复请求 —— */
  const before = epgHits;
  await evalJs(`(function(){document.getElementById('epgBtn').click();})()`);
  await sleep(700);
  await evalJs(`(function(){document.getElementById('epgClose').click();})()`);
  await sleep(400);
  await evalJs(`(function(){document.getElementById('epgBtn').click();})()`);
  await sleep(700);
  ok('30 分钟内重复打开不重复拉', epgHits === before, { hits: epgHits, before });

  /* —— 3. 面板内容 —— */
  const panel = await evalJs(`(function(){
    var meta=document.getElementById('epgMeta').textContent;
    var rows=document.querySelectorAll('.epg-row').length;
    var days=[].map.call(document.querySelectorAll('.epg-day'),function(e){return e.textContent.trim()});
    return { meta: meta, rows: rows, days: days, show: document.getElementById('epgPanel').classList.contains('show') };
  })()`);
  ok('节目单面板有内容且标了更新时间', panel && panel.show && panel.rows > 0 && /更新于/.test(panel.meta),
    panel && { rows: panel.rows, meta: panel.meta, days: panel.days });
  await shot('shot_epg_web.png');

  /* —— 4. 强制重拉（TTL 到期 / 用户重开）—— */
  const b4 = epgHits;
  await evalJs(`window.__epg.reload()`);
  await sleep(1500);
  const st4 = await evalJs(`window.__epg.state()`);
  ok('强制重拉会再请求一次', epgHits === b4 + 1, { hits: epgHits, before: b4 });
  ok('重拉后数据仍然可用', st4 && st4.channels > 0 && !st4.error, st4 && { channels: st4.channels, updated: st4.updated });

  /* —— 5. 跨天自动重拉 —— */
  const b5 = epgHits;
  await evalJs(`window.__epg.setDay('2000-1-1')`);
  await evalJs(`window.__epg.watch()`);
  await sleep(1500);
  const st5 = await evalJs(`window.__epg.state()`);
  ok('发现跨天会自动重拉', epgHits === b5 + 1 && st5.day === st5.today, st5 && { hits: epgHits, day: st5.day, today: st5.today });
  ok('跨天后日期标签回到当天', await evalJs(`document.querySelector('.epg-day.active').getAttribute('data-day')`) === '0', {});

  /* —— 6. 控制栏当前/下一档 —— */
  const np = await evalJs(`(function(){
    var e=document.getElementById('nowProg'); if(!e) return null;
    return { text: e.textContent.trim().slice(0,60), hasCur: !!e.querySelector('.np.cur'), hasNext: !!e.querySelector('.np.next') };
  })()`);
  ok('控制栏显示当前/下一档节目', np && np.text && !/加载中/.test(np.text), np);

  await evalJs(`(function(){document.getElementById('epgClose').click();})()`);
  const errs = await evalJs(`(window.__errs||0)`);
  ok('控制台无异常', errs === null || errs === 0, errs);

  results.forEach(r => console.log(r));
  const bad = results.filter(r => r.startsWith('FAIL')).length;
  console.log(bad ? ('\n' + bad + ' 项失败') : '\n全部通过');
  ws.close();
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
