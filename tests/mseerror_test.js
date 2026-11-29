/*
 * 回归：MSE MediaError 残留导致换台 appendBuffer 失败。
 * 场景：先让 <video> 处于 error 状态（模拟真实播放出错），再换台，
 *       断言 destroyPlayer() 会用 video.load() 把 error 复位成 null，
 *       新 player 能正常 attach，不再出现
 *       "The HTMLMediaElement.error attribute is not null"。
 */
const http = require('http');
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
  const page = list.find(t => t.type === 'page' && t.url.indexOf('192.168.1.1') >= 0) || list.find(t => t.type === 'page');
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

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: BASE + '/?t=' + Date.now() });
  await sleep(3500);

  // 1) 页面起来了，video 存在，加载器是 v16
  const boot = await evalJs(`(function(){
    var v=document.getElementById('video');
    return { hasVideo: !!v, err: v && v.error ? v.error.code : null };
  })()`);
  ok('页面加载+video存在', boot && boot.hasVideo === true, boot);
  // 直接抓页面 HTML 源码判断加载器版本（动态 script 在无头环境可能不注入）
  const htmlVer = await (async () => {
    const r = await evalJs(`(function(){ var x=new XMLHttpRequest(); x.open('GET',location.pathname,false); x.send(); return x.responseText; })()`);
    return r || '';
  })();
  ok('加载器 v16', /tvnav\.js\?v=16/.test(htmlVer), { matched: /tvnav\.js\?v=16/.test(htmlVer) });

  // 2) 制造 MediaError：给 video 塞一个无效 src 并 load，触发 error
  await evalJs(`(function(){
    var v=document.getElementById('video');
    v.src='http://127.0.0.1:9/never.ts';
    v.load();
  })()`);
  await sleep(1200);
  const made = await evalJs(`(function(){ var v=document.getElementById('video'); return v.error ? v.error.code : null; })()`);
  ok('人为制造 MediaError 成功', made !== null && made !== undefined, { errorCode: made });

  // 3) 触发一次换台（走 play -> destroyPlayer -> 应清 error）
  const chans = await evalJs(`(function(){ try{ return JSON.parse(localStorage.getItem('tv_favs')||'[]'); }catch(e){ return []; } })()`);
  await evalJs(`(function(){
    if(typeof window.__tvPlay === 'function'){ window.__tvPlay(); return 'tvPlay'; }
    // 直接点列表第一个频道
    var it=document.querySelector('#list .item, #list li, #list [data-ch], .ch-item');
    if(it){ it.click(); return 'clicked'; }
    return 'no-target';
  })()`);
  await sleep(2500);

  // 4) 关键断言：换台后 video.error 被清成 null
  const after = await evalJs(`(function(){ var v=document.getElementById('video'); return v.error ? v.error.code : null; })()`);
  ok('换台后 MediaError 已复位', after === null, { errorCodeAfterZap: after });

  // 5) 控制台没有 appendBuffer / error attribute 报错
  const msgs = await evalJs(`(function(){ return (window.__errs||[]).slice(-10); })()`);
  ok('无 appendBuffer 报错', !(msgs && JSON.stringify(msgs).indexOf('error attribute is not null') >= 0), msgs);

  console.log(results.join('\n'));
  console.log('\nSUMMARY fail=' + results.filter(r => r.indexOf('FAIL') === 0).length + ' total=' + results.length);
  ws.close();
})().catch(e => { console.error('FATAL', e); process.exit(2); });
