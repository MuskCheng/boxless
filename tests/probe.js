const http = require('http');
const PORT = 9444;
function get(p) {
  return new Promise((res, rej) => { http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(b)); }).on('error', rej); });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const list = JSON.parse(await get('/json/list'));
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const w = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && w.has(m.id)) { w.get(m.id)(m); w.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p = {}) => new Promise(r => { const i = ++id; w.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true }); if (r.result && r.result.exceptionDetails) return { err: (r.result.exceptionDetails.exception || {}).description }; return r.result && r.result.result ? r.result.result.value : null; };

  console.log('size', JSON.stringify(await ev(`({css:'innerWidth='+innerWidth+'x'+innerHeight, dpr:devicePixelRatio, cls:document.documentElement.className})`)));
  console.log('at(167,233)', JSON.stringify(await ev(`(function(){var e=document.elementFromPoint(167,233);var c=[];var n=e;while(n&&n!==document.documentElement){c.push(n.tagName+(n.id?'#'+n.id:'')+(typeof n.className==='string'&&n.className?'.'+n.className.trim().split(/\\s+/).join('.'):''));n=n.parentNode;}return c;})()`)));

  await ev(`(function(){
    window.__log=[];
    ['touchstart','touchend','click'].forEach(function(tp){
      document.addEventListener(tp,function(e){
        var el=e.target||{}; var cls=(typeof el.className==='string')?el.className:'';
        window.__log.push(tp+':'+(el.tagName||'')+(el.id?'#'+el.id:'')+(cls?'.'+cls.trim().split(/\\s+/)[0]:''));
      },true);
    });
    return 'ok';
  })()`);

  // 打开列表，等待外部 adb 点击
  await ev(`window.tvNav && window.tvNav('ok')`);
  await sleep(600);
  console.log('listOpen', await ev(`document.documentElement.classList.contains('list-open')`));
  console.log('READY_FOR_TAP');
  await sleep(9000);
  console.log('log', JSON.stringify(await ev(`window.__log`)));
  console.log('state', JSON.stringify(await ev(`(function(){var a=document.querySelector('.item.active');return {open:document.documentElement.classList.contains('list-open'),active:a?a.getAttribute('data-name'):null};})()`)));
  ws.close(); process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
