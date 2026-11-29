# 09 · 验收：用 Chrome CDP 做界面回归

目标：改完页面之后，能在几分钟内确认「八个关键场景都还正常」，而不是靠人眼点一遍。

为什么值得：这套界面的操作分支特别多（鼠标 / 触摸 / 键盘 / 遥控器 × 横屏 / 竖屏 ×
列表开 / 关），人眼点一遍要十分钟，还容易漏。脚本一遍 90 秒，且能留下截图基线。

代码：[tests/](../tests/)

> **Agent 执行卡**
>
> - **目标**：改完页面后几分钟内确认八个关键场景没坏，不靠人眼
> - **输入**：带调试端口的 Chrome + Node 18 → **产出**：测试输出、截图基线
> - **通过判据**：8 个脚本全绿、退出码 0；断言的 `PORT` 与 Chrome 启动参数一致
> - **踩坑先看**：连不上调试口（端口不一致）；用像素断言导致误报（要断言状态）
> - **需用户确认**：否

---

## 一、原理：直接驱动浏览器

Chrome 的远程调试协议（CDP）把浏览器变成了一个可以被脚本控制的「设备」：

```
Node 脚本  ──HTTP──>  http://127.0.0.1:9333/json/list      拿到页面列表
           ──WS────>  ws://127.0.0.1:9333/devtools/page/xx
                      ├─ Runtime.evaluate      执行 JS、读 DOM
                      ├─ Input.dispatchKeyEvent 模拟按键
                      ├─ Input.dispatchMouseEvent / dispatchTouchEvent
                      ├─ Emulation.setDeviceMetricsOverride  改视口尺寸/DPR
                      ├─ Page.navigate / Page.captureScreenshot
                      └─ Emulation.setUserAgentOverride
```

好处是**在真实浏览器里跑**，不是 jsdom 那种模拟环境——CSS、视频、MSE 都是真的。

---

## 二、准备

### 1. Chrome 开调试端口

```bash
# Windows
"C:\Program Files\Google\Chrome\Application\chrome.exe" \
  --remote-debugging-port=9333 \
  --user-data-dir=%TEMP%\iptv-test-profile \
  --autoplay-policy=no-user-gesture-required \
  --window-size=1920,1080
```

两个参数很关键：

- `--user-data-dir` 指定一个独立 profile：避免和日常浏览器抢单实例锁（否则调试端口不生效）。
- `--autoplay-policy=no-user-gesture-required`：免掉自动播放限制，否则测试里视频永远不起播。

### 2. Node 版本

脚本用全局 `fetch` 和 `WebSocket`，需要 **Node 22+**。
Node 20 可以加 `--experimental-websocket` 运行。

### 3. 页面地址

```bash
export BASE=http://192.168.1.1:8080
```

**必须在局域网上跑**，不要用 `127.0.0.1`：`/udp/` 的流只有真实设备拉得到，
本地静态服务器起不来流，测出来全是假的失败。

---

## 三、最小骨架

```js
const http = require('http');

async function connect(port) {
  const list = JSON.parse(await new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: '/json/list' }, r => {
      let b = ''; r.on('data', d => b += d); r.on('end', () => res(b));
    }).on('error', rej);
  }));
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);

  let id = 0; const waiters = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise(r => {
    const i = ++id; waiters.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { send, ws };
}
```

在这个基础上加三个小工具就够用了：

```js
const ev = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  return r.result && r.result.result ? r.result.result.value : null;
};

const key = async (k, code, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};

const shot = async file => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  require('fs').writeFileSync(file, Buffer.from(r.result.data, 'base64'));
};
```

---

## 四、八个测试分别验证什么

| 脚本 | 场景 | 关键断言 |
|---|---|---|
| `zap_test.js` | 换台 | 按 `↓` 后 `document.title`/当前频道名变化；OSD 出现后消失；`<video>` 仍在播放 |
| `epg_test.js` | 节目单 | 底部不是「加载中」；`M` 打开节目单有时间轴；点击某档节目能定位 |
| `portrait_test.js` | 竖屏 | `390×844` 视口下 `.sidebar` 是 `translateY`；点画面能开合抽屉；列表项可见 |
| `touch_test.js` | 触摸 | `dispatchTouchEvent` 滑动后频道变化；单击切换列表 |
| `remote_test.js` | 遥控/键盘 | `↑↓←→ Enter Esc` 全部有响应；焦点移动正确 |
| `stats_test.js` | 统计面板 | `I` 打开后分辨率/码率不是 `—`；数值在合理区间 |
| `mseerror_test.js` | 错误处理 | 故意让流 404 时，页面显示错误提示而不是白屏；恢复后能重连 |
| `app_test.js` | App 内 UA | 覆盖 UA 为 `IPTVApp/1.0`，验证走原生桥分支（`TVNative` 存在时） |

`probe.js` 不是测试，是「探针」：连上去打印当前视口、DOM 结构、点某个坐标命中的元素链。
写新断言之前先用它摸清页面结构，效率最高。

> 各脚本顶部的 `PORT` 常量要和你启动 Chrome 时用的 `--remote-debugging-port` 一致
> （工程里默认 9333，`probe.js` 是 9444，按需统一）。

---

## 五、断言风格：看状态，不看像素

**不要做像素对比**。原因：台标、节目单、时钟、视频画面每秒都在变，像素对比永远红。

正确做法是断言**结构状态**：

```js
const state = () => ev(`({
  open: document.documentElement.classList.contains('list-open'),
  cls: document.documentElement.className,
  cur: document.querySelector('.ch.on') ? document.querySelector('.ch.on').textContent.trim() : null,
  osd: !!document.querySelector('.osd.show'),
  epg: document.querySelector('.epg-status') ? document.querySelector('.epg-status').textContent : null,
})`);
```

截图仍然要存，但只作为**人工回看的基线**（出问题时看「当时长什么样」），不参与判定。

---

## 六、模拟不同设备

### 改视口 + DPR

```js
await send('Emulation.setDeviceMetricsOverride', {
  width: 390, height: 844, deviceScaleFactor: 3, mobile: true,
});
```

这是验证竖屏布局最省事的办法——不用真的拿手机。

### 开触摸模拟

```js
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Input.dispatchTouchEvent', {
  type: 'touchStart', touchPoints: [{ x: 200, y: 400 }],
});
await send('Input.dispatchTouchEvent', {
  type: 'touchMove', touchPoints: [{ x: 200, y: 200 }],
});
await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
```

### 覆盖 UA（模拟 App 内 WebView）

```js
await send('Emulation.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (Linux; Android 14) ... IPTVApp/1.0',
});
```

页面里用 `/IPTVApp/i.test(navigator.userAgent)` 判断是否在壳里，靠这个开关就能测两条分支。

---

## 七、在真机上跑

模拟器验不了的（解码、性能、系统全屏行为）必须上真机。两种方式：

### 1. Android + adb

```bash
adb devices
adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>
# 然后脚本照常连 127.0.0.1:9333
```

`<pid>` 用 `adb shell ps | grep com.example.iptv` 查。
前提是壳里开了 `WebView.setWebContentsDebuggingEnabled(true)`（工程里已经开了）。

### 2. 电视盒子

同上。盒子上装 APK，`adb connect 盒子IP:5555`，其余一致。
这是**唯一能在真实硬解路径上做自动化验证**的方式。

---

## 八、常见坑

| 现象 | 原因 | 解决 |
|---|---|---|
| 连不上 `/json/list` | Chrome 已经有一个实例在跑，调试端口没生效 | 用独立 `--user-data-dir` |
| 页面白屏、断言全 null | 没等页面加载完就断言 | `Page.navigate` 后等 `Page.loadEventFired` 或固定 sleep 4~5 秒 |
| 按键没反应 | `Page.bringToFront` 没调，窗口在后台 | 先 `Page.bringToFront` |
| 换台后断言立刻失败 | 起流要 3~8 秒 | 断言前 `sleep(6000)`，或轮询直到条件成立（更好） |
| 触摸事件不触发 click | 只发了 touch 没发对应的 mouse 事件 | 多数情况页面自己处理了；必要时补 `Input.dispatchMouseEvent` |
| 测试跑在 127.0.0.1 全绿，真机失败 | 本地没有 `/udp/` 流 | `BASE` 指向路由器 |
| 同时连了两个脚本 | CDP 的 page 是共享的，互相干扰 | 串行跑，或用不同 `--user-data-dir` |

---

## 九、一句话

> 界面越复杂，越不能靠眼睛验收。CDP 的价值不是「自动化测试」这四个字，
> 而是让「横屏竖屏、鼠标触摸键盘、列表开关」这十几个组合能在 90 秒内全部过一遍，
> 且每次改完都能重复。

---

## 十、跑一遍

```bash
cd tests
export BASE=http://192.168.1.1:8080
node zap_test.js
node epg_test.js
node portrait_test.js
node touch_test.js
node remote_test.js
node stats_test.js
node mseerror_test.js
```

全部输出 `PASS` 才算过。有 FAIL 就看同目录下新生成的 `shot_*.png`，
那是失败瞬间的截图——比日志直观得多。
