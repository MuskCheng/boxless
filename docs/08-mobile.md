# 08 · 移动端：不写 App，用 PWA

目标：手机上有一个图标，点开就是全屏画面，不用看地址栏，不用装 APK。

结论先说：**这一步几乎零成本**，只需要一个 `manifest.json` + 三个尺寸的图标，
再加一段竖屏布局适配。收益是所有家人（尤其老人）手机上都能自己打开。

> **Agent 执行卡**
>
> - **目标**：手机「添加到主屏幕」后是真正的全屏，零 App
> - **输入**：`manifest.json` + 三个尺寸图标 + viewport → **产出**：可安装的 PWA
> - **通过判据**：Android 打开无地址栏；iOS 状态栏是半透明覆盖；横竖屏切换播放不中断
> - **踩坑先看**：iOS 的三个特殊 meta；刘海屏缺 `safe-area`；微信内打开需要引导
> - **需用户确认**：是——需要在用户手机上点一次「添加到主屏幕」

---

## 一、PWA 的最小配置

`web/manifest.json`：

```json
{
  "name": "家庭 IPTV 直播",
  "short_name": "IPTV",
  "start_url": "./",
  "scope": "./",
  "display": "fullscreen",
  "display_override": ["fullscreen", "standalone", "minimal-ui"],
  "background_color": "#05070b",
  "theme_color": "#000000",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

几个字段的作用：

| 字段 | 为什么这么写 |
|---|---|
| `display: fullscreen` | 去掉地址栏和状态栏，像原生 App |
| `display_override` | 部分浏览器不认 `fullscreen`，逐级降级成 `standalone` / `minimal-ui` |
| `start_url: "./"` | 相对路径，换 IP / 换域名都不用改 |
| `purpose: maskable` | Android 自适应图标，避免被裁成方块时露出白边 |
| `background_color` | 启动瞬间的底色，用深色避免白闪 |

HTML 里补三行（iOS 专用，它不完全支持 manifest）：

```html
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="apple-touch-icon" href="icon-192.png">
```

再加 viewport（处理刘海屏）：

```html
<meta name="viewport" content="width=device-width, initial-scale=1.0,
      maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
```

`viewport-fit=cover` 很关键，没有它刘海两侧会留黑边，全屏时很丑。
配合 CSS 的 `env(safe-area-inset-*)` 给内容留出安全区。

---

## 二、「添加到主屏幕」在两端不一样

| 平台 | 操作 | 效果 |
|---|---|---|
| Android Chrome | 菜单 → 添加到主屏幕 | 独立窗口，无地址栏，图标在桌面 |
| iOS Safari | 分享 → 添加到主屏幕 | 全屏，无地址栏（靠 `apple-mobile-web-app-capable`） |
| 微信内置浏览器 | 无法添加 | 建议引导用户「用浏览器打开」 |
| 部分国产浏览器 | 支持但表现不一 | 能用，但全屏可能失效 |

微信里打开是最常见的场景（家里群里发个链接）。这时要做个提示：

```js
if (/MicroMessenger/i.test(navigator.userAgent)) {
  showTip('请点右上角「···」→ 在浏览器中打开，可添加到主屏幕');
}
```

这一步不做，老人会一直卡在微信里看那个带工具栏的小窗。

---

## 三、竖屏布局

手机竖屏和电视横屏是两种完全不同的使用姿势：

| 横屏 | 竖屏 |
|---|---|
| 左列表 + 右画面，列表常显 | 画面在上，列表是底部抽屉 |
| 一屏能看到 15+ 个频道 | 一屏看到 6~8 个，靠滑动 |
| 遥控/键盘换台 | 手指滑动换台 |

实现上不重建 DOM，只切 class：

```css
@media (orientation: portrait) {
  .sidebar { position: fixed; bottom: 0; height: 62vh; transform: translateY(100%); }
  html.list-open .sidebar { transform: translateY(0); }
  .stage { height: 100vh; }
}
```

底部抽屉用 `transform` 而不是改 `height`，因为 `transform` 走合成层，滑动不卡。

---

## 四、触摸手势

移动端最自然是滑动：

| 手势 | 动作 |
|---|---|
| 上下滑（画面上） | 换台（上一个 / 下一个） |
| 左右滑 | 切分组 |
| 单击画面 | 切换列表显示 |
| 长按画面 | 播放信息 |
| 双击 | 全屏 |

实现要点：

```js
let sx = 0, sy = 0, t0 = 0;
el.addEventListener('touchstart', e => {
  sx = e.touches[0].clientX; sy = e.touches[0].clientY; t0 = Date.now();
}, { passive: true });

el.addEventListener('touchend', e => {
  const dx = e.changedTouches[0].clientX - sx;
  const dy = e.changedTouches[0].clientY - sy;
  const dt = Date.now() - t0;
  if (Math.abs(dx) < 30 && Math.abs(dy) < 30 && dt < 500) return onTap();   // 算点击
  if (Math.abs(dy) > Math.abs(dx)) return dy < 0 ? nextCh() : prevCh();    // 竖滑
  return dx < 0 ? nextGroup() : prevGroup();                                // 横滑
}, { passive: true });
```

注意都要加 `{ passive: true }`，否则滚动会被阻塞，手感变差。

---

## 五、iOS 的三个特殊坑

### 1. 全屏 API 不同

iOS 上 `element.requestFullscreen()` 在很长一段时间里不可用，
但视频有自己的全屏：`video.webkitEnterFullscreen()`。

```js
if (mobile && video.webkitEnterFullscreen) video.webkitEnterFullscreen();
else if (video.requestFullscreen) video.requestFullscreen().catch(fullDoc);
```

代价是：`webkitEnterFullscreen` 会弹出 iOS 原生播放器控件，界面层的自定义控件就看不见了。
所以**首页尽量用 PWA 模式打开**（已经是全屏），别依赖全屏 API。

### 2. 自动播放要求静音

iOS 上非静音的自动播放一律被拒。策略同 [06-web.md](06-web.md)：静音起播，首次交互恢复音量。

### 3. PWA 模式下 `localStorage` 是隔离的

从 Safari 打开的页面和从主屏幕图标打开的页面，存储是**两套**。
表现是「在 Safari 里收藏的频道，从图标进去看不到」。

这不是 bug，是设计。要么接受，要么把收藏存到服务端（对家庭场景过度设计）。
文档里提一句，避免用户以为是程序坏了。

---

## 六、竖屏画面比例

16:9 的节目放在 9:19 的竖屏里，只有两种合理处理：

1. **上下留黑，画面居中**（保持比例）——推荐，不会变形。
2. 裁切填满——会切掉两侧内容，新闻字幕都看不全。

`<video>` 默认 `object-fit: contain`，配合容器 `width:100%` 就是方案 1。
原生解码那条路（TV 壳）要显式调 `setVideoScalingMode(VIDEO_SCALING_MODE_SCALE_TO_FIT)`，
否则某些设备会拉满导致变形。

---

## 七、性能与流量

| 项 | 数值 | 说明 |
|---|---|---|
| 1080p 台 | 4~8 Mbps | 一小时约 2~3 GB |
| 4K 台 | 30~40 Mbps | 手机流量千万别开 |
| 页面本身 | < 500 KB | 含 mpegts.js 和台标（懒加载） |

移动端建议在 4G 下给个提示（`navigator.connection.type === 'cellular'`），
避免不小心跑掉几个 G。

---

## 八、验收

- [ ] Android Chrome 添加到主屏幕，打开后无地址栏
- [ ] iOS Safari 添加后全屏，状态栏是半透明覆盖（不是白条）
- [ ] 竖屏：画面在上、底部抽屉可滑出
- [ ] 横屏：自动切布局，**播放不中断**
- [ ] 上下滑换台、左右滑切组、单击切换列表
- [ ] 微信内打开有「用浏览器打开」的提示
- [ ] 刘海屏两侧没有黑边（`viewport-fit=cover` + safe-area）
- [ ] 锁屏后再解锁，画面能继续（或给出「点击继续」）

移动端做完，其实三端就齐了——因为手机和电脑浏览器用的是同一份代码，
电视端复用的也是同一份界面。
