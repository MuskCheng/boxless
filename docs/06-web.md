# 06 · 网页端：一个 HTML 撑起三端界面

目标：浏览器打开就能看，键盘 / 鼠标 / 触摸都能操作，并且这套界面能被电视端的壳复用。

对应代码：[web/index.html](../web/index.html)（界面与播放逻辑）、
[web/tvnav.js](../web/tvnav.js)（遥控器与触屏层）。

> **Agent 执行卡**
>
> - **目标**：浏览器打开 3~8 秒出画，键鼠触三套操作都可用
> - **输入**：`channels.json` + 反代链路已通 → **产出**：部署到路由器的 `web/`
> - **通过判据**：首台 8 秒内出画；`↑↓←→ F M I Space` 全部有效；按 `I` 统计面板有真实数字（不是一排 `—`）
> - **踩坑先看**：换台闪黑；`data:` URL 下 `localStorage` 抛 `SecurityError`；自动播放被拦
> - **需用户确认**：否

---

## 一、为什么必须是 mpegts.js

浏览器的 `<video>` 只认 MP4 / WebM 这类「渐进式」容器，**不认 MPEG-TS**。
而 IPTV 的 HTTP 流（udpxy 输出的）就是裸 TS。

标准解法是 MSE（Media Source Extensions）：

```
HTTP 上的 TS 流
   │  fetch / XHR 边下边读
   ▼
mpegts.js   ── 解封装（TS → fMP4 分片）
   ▼
MediaSource + SourceBuffer
   ▼
<video> 播放
```

`mpegts.js` 就是做中间那一层的库：体积小（约 270KB min）、无依赖、专为直播优化，
带 `liveBufferLatencyChasing`（自动追延迟）、断流重连、SEI/H.265 支持。

替代方案对比：

| 方案 | 结论 |
|---|---|
| hls.js | 只吃 HLS（m3u8 切片），我们的源不是 HLS，除非服务端转封装 |
| flv.js | 只吃 FLV，需要服务端转 |
| WebRTC | 延迟最低，但需要服务端做 WHIP/WHEP，本地播放器场景过度设计 |
| VLC 插件 / 本地程序 | 浏览器里没有 |

所以：**mpegts.js 是这类场景唯一合理的选择。**

### 初始化

```js
if (!window.mpegts || !mpegts.getFeatureList().mseLivePlayback) {
  // 提示浏览器不支持 MSE（老 Safari / 部分电视浏览器）
}

player = mpegts.createPlayer({
  type: 'mpegts',
  isLive: true,
  url: ch.url,               // "/udp/239.x.x.x:port"
  cors: true,
}, {
  enableWorker: true,         // 解封装放 Worker，主线程不卡
  liveBufferLatencyChasing: true,
  liveBufferLatencyMaxLatency: 3.0,
  liveBufferLatencyMinRemain: 0.5,
  lazyLoad: false,
  stashInitialSize: 128,      // KB，首屏起播更快
});

player.attachMediaElement(video);
player.load();
player.play();
```

`enableWorker: true` 很关键：解封装是纯 CPU 活，放主线程会让列表滚动掉帧。

---

## 二、自动播放策略：先静音起播，再恢复音量

现代浏览器禁止「有声音的自动播放」。IPTV 场景又是「打开就要出画」，
不能让用户先点一下。

做法：

```js
video.muted = true;
player.play().then(() => {
  // 起播成功；监听第一次用户交互，把音量还回去
  const restore = () => { video.muted = false; document.removeEventListener('click', restore); };
  document.addEventListener('click', restore, { once: true });
}).catch(() => {
  // 连静音起播都被拦（部分电视浏览器），显示一个「点击播放」的遮罩
  showTapToPlay();
});
```

电视端是例外：壳里调了 `setMediaPlaybackRequiresUserGesture(false)`，可以直接有声起播。

---

## 三、换台：不要露黑屏

`video.src` 一换，画面立刻变黑；等到新流出第一个 I 帧，可能要 3~8 秒
（H.265 的 GOP 长）。中间那段黑屏非常影响观感。

两层处理：

1. **OSD 提示卡**：换台瞬间在当前频道位置显示「正在切换到 XXX」，带台标或频道名，
   2 秒后自动淡出。用户看到的是「有反馈」，而不是「坏了」。
2. **保留上一帧**（可选进阶）：用两个 `<video>` 元素交替，新流 `playing` 事件触发后再交换可见性。
   实现复杂度上升，收益是彻底没有黑屏。本项目最终选择了「OSD + 快速起播」，
   因为 OSD 已经足够掩盖感知。

换台流程要有状态机，避免快速连按方向键时请求打架：

```js
let seq = 0;
function zap(index) {
  const my = ++seq;                 // 每次换台领一个号
  current = index;
  renderOsd(channels[index]);
  player.pause(); player.unload(); player.detachMediaElement();
  // ...createPlayer(newUrl)
  player.on(mpegts.Events.MEDIA_INFO, () => {
    if (my !== seq) return;         // 已经不是最新一次换台，丢弃
    hideOsd();
  });
}
```

没有这个 `seq`，快速连按会出现「画面停在中间某个台」的竞态。

---

## 四、两套布局

同一份 DOM，靠 `@media (orientation: portrait)` 切换：

| 横屏（电视 / 电脑 / 平板横放） | 竖屏（手机） |
|---|---|
| 左侧固定宽度频道列表（约 340px），右侧画面 | 画面占满，列表是从底部滑出的抽屉 |
| 列表常显，可收起到左侧 | 默认收起，点画面/上滑呼出 |
| 节目单在右侧信息区 | 节目单全屏覆盖 |

切换时不需要重建 DOM，只改 class，避免播放器被销毁（这是很多人踩的坑：
用 JS 判断宽度重建整个播放器，结果一切换方向就重连流）。

---

## 五、三套操作共存

同一个页面要同时响应鼠标、触摸、键盘，互不打架。原则：**按事件源分派，不做全局拦截**。

| 输入 | 交互 |
|---|---|
| 鼠标 | 悬停画面浮现按钮（全屏/设置/信息）；单击画面收起列表；点分组标题折叠 |
| 触摸 | 上下滑换台 / 左右滑切组；点画面切换列表；长按画面出播放信息；双击全屏 |
| 键盘 | `↑↓` 换台、`←→` 收起展开、`Enter` 开合、`F` 全屏、`M` 节目单、`I` 统计、`Space` 暂停、`Esc` 退出 |

触摸与鼠标冲突的经典问题：手机上会同时触发 `touchstart` 和模拟的 `click`，
导致「点一次切了两次」。处理：

```js
let touched = false;
el.addEventListener('touchstart', () => { touched = true; }, { passive: true });
el.addEventListener('click', e => {
  if (touched) { touched = false; return; }   // 这次 click 是模拟的，忽略
  onClick(e);
});
```

---

## 六、列表收起：不要只做位移

「收起频道列表」这个需求，最初实现是 `transform: translateX(-100%)`。
看起来收起了，但**右侧内容仍然被挤在右边**，因为列表元素还占着 340px 的宽度。

正确做法是同时改三样：

```css
html.wb-list-closed .sidebar { width: 0; flex: 0 0 0; overflow: hidden; }
html.wb-list-closed .topbar,
html.wb-list-closed .ctrlbar { display: none; }   /* 顶栏底栏一起收 */
```

状态挂在 `<html>` 的 class 上（不是某个组件内部），这样 CSS 选择器能跨层级生效，
也让「当前是否收起」变成一个可以被任何代码读取的全局状态。

---

## 七、持久化：localStorage 会抛异常

收藏、分组折叠、音量这些要记住，自然想到 `localStorage`。但有两个坑：

### 坑 1：某些环境直接抛 `SecurityError`

页面如果是以 `data:` URL 或 `file://` 打开的，访问 `localStorage` 会抛异常。
本项目真实踩过：`saveCollapsed()` 没包 try/catch，一次异常中断了整个渲染函数，
表现为「点分组标题没反应」。

```js
function saveCollapsed(obj) {
  try { localStorage.setItem('wb.collapsed', JSON.stringify(obj)); } catch (e) {}
}
```

### 坑 2：电视端 WebView 可能禁用了 DOM Storage

壳里要显式 `setDomStorageEnabled(true)`，否则 `localStorage` 是 `undefined`。

兜底方案：注入一个内存版垫片（页面加载前执行），保证读写的代码永远不报错，
只是重启后丢失：

```js
// 在 DocumentCreation 阶段注入
if (!window.localStorage) {
  const mem = {};
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: k => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: k => { delete mem[k]; },
    },
  });
}
```

---

## 八、统计面板：数据从哪来

按 `I` 弹出的统计面板，数据来源要分清：

| 数据 | 来源 |
|---|---|
| 分辨率 / 帧率 / 编码 | mpegts.js 的 `MEDIA_INFO` 事件 |
| 码率 / 丢帧 / 缓冲 | mpegts.js 的 `STATISTICS_INFO` 事件 |
| MimeType | 拦 `MediaSource.addSourceBuffer` 拿到 |
| 原生解码时（TV 壳） | 由壳通过 JS 桥推 `window.__wbVlcStats` |

关键点：**不要在原生播放时去读 `<video>` 的属性**——那时 `<video>` 是空的，
所有字段都会是 `—`。本项目修过这个 bug：桌面版和 TV 版画面由原生解码器输出，
网页统计面板却还在读 `<video>`，结果整页统计信息全是横杠。

正确逻辑是「有原生数据就用原生的，没有再读 MSE 的」：

```js
const nat = window.__wbVlcStats || null;
if (nat) { /* 用 nat.width/nat.height/nat.bitrate/... */ }
else if (player) { /* 用 mpegts 的 MEDIA_INFO / STATISTICS_INFO */ }
```

---

## 九、出错处理

直播流会断：网络抖动、运营商调整、udpxy 重启。要让用户知道发生了什么，并且能自己恢复。

```js
player.on(mpegts.Events.ERROR, (type, detail, msg) => {
  // type: NETWORK_ERROR / MEDIA_ERROR / OTHER_ERROR
  showToast('播放出错：' + detail + '，正在重连…');
  setTimeout(() => zap(current), 2000);      // 自动重试一次
});
```

还有一类错误值得单独处理：`MEDIA_ERROR` 里的 `MEDIA_ERR_DECODE`。
某些盒子解不了 HEVC，这时应该提示「该频道需要硬件解码支持，请用电视端 App 观看」，
而不是无限重连。

---

## 十、性能

| 问题 | 原因 | 处理 |
|---|---|---|
| 列表滚动卡顿 | 156 个频道全量 DOM + 每个都有台标 `<img>` | 台标 `loading="lazy"`；分组折叠后隐藏子树 |
| 解封装吃满 CPU | 在主线程做 | `enableWorker: true` |
| 内存持续上涨 | 旧 `player` 没销毁 | 换台前 `unload()` + `detachMediaElement()` + `destroy()` |
| 首屏慢 | 一次性加载全部台标 | 懒加载 + 本地小图（128px） |

---

## 十一、怎么调

三个手段，从轻到重：

1. **页面内置统计面板**（按 `I`）：分辨率、帧率、码率、丢帧、缓冲，一眼看出是网络问题还是解码问题。
2. **URL 加 `?debug=1`**：打开控制台日志 + 保留 player 实例到 `window.__player`，方便在真机上操作。
3. **Chrome 远程调试（CDP）**：手机/盒子连电脑，`chrome://inspect` 或直接跑脚本化测试，
   见 [09-testing.md](09-testing.md)。这是唯一能在真机上做「自动化回归」的方式。

---

## 十二、验收清单

- [ ] 浏览器直接打开，3~8 秒内出画（首台）
- [ ] 换台不出现长时间全黑，OSD 有反馈
- [ ] 键盘 `↑↓←→FMISpace` 全部有效
- [ ] 手机竖屏：列表是抽屉、点画面能收放
- [ ] 手机横屏：自动切成左列表右画面，且**播放不中断**
- [ ] 收藏和分组折叠，刷新后仍在
- [ ] 断网 10 秒后恢复，画面能自己接上
- [ ] 按 `I` 统计面板有真实数据（不是一排 `—`）
- [ ] `localStorage` 不可用时页面不白屏

下一步：让电视端也能用这套界面 → [07-tv.md](07-tv.md)。
