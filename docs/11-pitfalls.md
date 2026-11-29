# 11 · 踩坑总表

按链路顺序排列，每条都是真实遇到过的。**现象 → 根因 → 正解**，赶时间可以只看这张表。

> **Agent 执行卡**
>
> - **定位**：这不是一个阶段，是**查表**——50 条「现象 → 根因 → 正解」
> - **用法**：任何一步 `verify` 失败，先按现象关键词在本文搜索，再回到对应 docs 看细节
> - **判据**：找到的条目必须和你的现象**完全对上**；相似条目不要硬套，否则会往错误方向排障
> - **需用户确认**：否

---

## A. 找源阶段

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| A1 | 按「光猫有专用 ITV 口」的拓扑推理，找不到那个口 | 这台光猫没做端口绑定，任意 LAN 口都在组播域 | 直接插口实测，别照搬拓扑图 |
| A2 | 机顶盒换台时抓包，120 秒 0 个候选 | 光猫开了 IGMP snooping，组播只发往已加组的端口 | 被动抓包不可行，改主动 `IP_ADD_MEMBERSHIP` |
| A3 | 工具内置参考库 166 条全部失效 | 库里的段位/端口早已过时（源是运营商动态下发的） | 任何「参考库」都要全量重新验证 |
| A4 | `--range x.x.4.0/24 --port 1106` 只扫到 1 个台 | 地址与端口**一一绑定**，每个台端口都不同 | 扫端口没意义，要拿完整的「IP:端口」对 |
| A5 | 隔壁城市的列表能用一半，还漏了本地台和 4K | IPTV 有极强地域性 | 必须用「本地市」的列表 |
| A6 | 网上说某 4K 台在某地址，实测 0 包 | 该线路没下发这个台 | 以机顶盒里能看的为准，找不到就是没有 |
| A7 | 明明插对口，脚本收不到 | 多网卡，IGMP 从错误接口发出 | `mreq` 里显式指定接口 IP |
| A8 | 判定「能收」但拉下来的是垃圾 | 收到的可能是别的流或空包 | 必须校验首字节 `0x47`（RTP 要看偏移 12） |

---

## B. 转发阶段

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| B1 | `opkg install udpxy` 直接失败 | 新版 ImmortalWrt 用 `apk` 不是 `opkg` | 先确认包管理器，`apk add udpxy` |
| B2 | udpxy 起不来，日志里看不出原因 | init 脚本带 `-v` 但没配 `log_file` | `-v` 和 `-l /var/log/udpxy` 必须成对出现 |
| B3 | `bind` 写接口名时行为不一致 | 不同版本对接口名/IP 的处理不同 | 一律写 IP（`192.168.1.1`） |
| B4 | **tcpdump 能看到包，udpxy 一个字节收不到** | eth1 属于 wan 区，`input_wan` 默认 drop，netfilter 在 socket 之前 | 加 UCI 规则放行 `ip daddr 224.0.0.0/4`（本项目最耗时的坑） |
| B5 | `nft insert rule ... position 1` 报语法错 | ImmortalWrt 的 nft 对位置语法挑剔 | 用 handle 定位：`insert rule ... handle N` |
| B6 | 重启后能看，某天突然不出画 | PPPoE 重拨后辅助 IP 和组播路由丢了 | 加 hotplug hook，别只写 rc.local |
| B7 | 配了 igmpproxy 但进程起不来 | upstream 指向一个不存在的接口 | 本方案不需要 igmpproxy，用 udpxy 就够 |
| B8 | 直播延迟几十秒 | nginx `proxy_buffering` 开着 | `proxy_buffering off` + `proxy_cache off` |
| B9 | 4K 台花屏/卡顿 | udpxy `buffer_size` 太小 | 调到 `131072` |
| B10 | 换台要 5 秒以上 | IGMP 重新加组 + 等 I 帧，方案固有开销 | 播放器端做 OSD 提示，别让用户看见黑屏 |

---

## C. 数据阶段（频道 / EPG / 台标）

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| C1 | 频道名解析出一堆空值 | `group-title` 里带逗号，用了 `split(',')[1]` | 从右往左取最后一个逗号 |
| C2 | 收藏/EPG 串台 | 两个频道同名 | `name` 必须唯一，去重时先归一化 |
| C3 | 换个网关 IP 页面全废 | 数据里写的是完整的 `http://旧IP:4022/...` | `url` 一律用同源相对路径 `/udp/...` |
| C4 | 节目单整体偏移 8 小时 | XMLTV 的 `+0800` 没解析，naive datetime 被当 UTC | 显式构造 `timezone` 再 `timestamp()` |
| C5 | 节目单文件几百 MB，路由器扛不住 | 拉了 7 天全量、保留了长 desc | 只留 3 天、desc 截 120 字、JSON 去空格 |
| C6 | 页面上「节目信息加载中」永不消失 | `epg.json` 拉不到，前端没有失败态 | 前端加超时 + 「暂无节目单」兜底 |
| C7 | 台标全是破图 | CDN 挂了返回 HTML，被当图片存了下来 | 下载时校验 PNG 魔数 + 体积下限 |
| C8 | `CCTV1` 的台标显示成了 `CCTV10` 的 | 子串匹配的经典误伤 | 匹配顺序：精确 → 归一化 → 剥离词包含；短名额外校验长度 |

---

## D. 网页端

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| D1 | 收起列表后右侧仍被挤占 | 只做了 `translateX`，元素仍占 340px | 同时改 `width/flex/overflow`，并隐藏顶栏底栏 |
| D2 | 点分组标题不折叠，整页也不渲染了 | `localStorage` 在 `data:`/`file:` 下抛 `SecurityError`，异常中断了渲染函数 | 所有存储读写包 try/catch + 内存垫片 |
| D3 | 手机点一次切了两次台 | `touchstart` 后浏览器补发 `click` | 用 `touched` 标记吞掉补发的 click |
| D4 | 换台时中间一闪黑 | `video.src` 一换立刻黑，等 I 帧要 3~8 秒 | OSD 提示卡 / 双 video 保留旧帧 |
| D5 | 快速连按方向键，画面停在中间某个台 | 多个换台请求竞态 | 每次换台领 `seq` 号，回调时校验 |
| D6 | 统计面板全是 `—` | 画面由原生解码器输出，`<video>` 是空的 | 优先读原生推来的 `window.__wbVlcStats` |
| D7 | 列表滚动卡顿 | 156 个频道 + 全部台标一次性加载 | 台标 `loading="lazy"`、折叠时隐藏子树 |
| D8 | 内存一直涨 | 旧 player 没销毁 | `unload()` + `detachMediaElement()` + `destroy()` |
| D9 | 自动播放被拦 | 浏览器策略 | 静音起播，首次交互恢复音量 |

---

## E. 电视端 / Android

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| E1 | 4K/H.265 频道黑屏或极度卡顿 | WebView 的 MSE 不支持 HEVC | 用 `SurfaceView` + 原生 `MediaPlayer` 出画 |
| E2 | 切横竖屏后黑屏但有声音 | `SurfaceView` 重建，`MediaPlayer` 输出还绑在旧 surface | `surfaceCreated/Changed` 里重新 `setDisplay` |
| E3 | 遥控器 `OK` 长按无效 | 按下即执行确认，抬手已无意义 | 改成「抬手判定」，长按用 `postDelayed` |
| E4 | 方向键被浏览器吃掉 | 没在 Activity 层拦 | `dispatchKeyEvent` 里接管并 `return true` |
| E5 | Android 9+ 拉不到 http 流 | 明文 HTTP 默认被禁 | `usesCleartextTraffic="true"` |
| E6 | 竖屏左边缘一条灰线 | WebView 自己的覆盖式滚动条在页面外画 | `setVerticalScrollBarEnabled(false)` |
| E7 | 开机要按一下才出画 | 自动播放需手势 | `setMediaPlaybackRequiresUserGesture(false)` |
| E8 | 竖屏画面变形 | 16:9 被拉满 | `VIDEO_SCALING_MODE_SCALE_TO_FIT` |
| E9 | 老人按一下返回就退出 | 返回键直接 finish | 双击返回（2 秒窗口）才退出 |

---

## F. 运维

| # | 现象 | 根因 | 正解 |
|---|---|---|---|
| F1 | `dmesg` 持续刷 `bad node`，cron 静默停摆 | 文件系统索引脏了（已删除文件的陈旧引用） | `sync`×3 后干净重启，坏节点归零 |
| F2 | 页面一直「加载中」，代码看着没问题 | 上游 cron 根本没跑 | 查 `epg.json` 的 mtime，加看门狗 |
| F3 | 为排查 IPTV 关掉 IPv6，几天后 NAS 失联 | 临时改动没恢复，且与问题无因果关系 | 排障前先问「有因果关系吗」，没有就别动 |
| F4 | `ifdown wan` 后恢复命令被打断，全家断网 | 在生产网络上做实验 | 别在生产网络做实验；必须做就写好一行恢复命令 |
| F5 | 路由器 flash 越来越小 | nginx access log 写满 | `access_log off`，日志放 `/tmp` |
| F6 | 备份在文件系统损坏时一起没了 | 备份和源数据在同一块 flash | 备份导到电脑 / NAS |

---

## 一句话记住三个

1. **抓包有、应用收不到 → 查防火墙 input 链**（tcpdump 在 netfilter 前，socket 在后）。
2. **`localStorage` 会抛异常 → 所有存储读写都要 try/catch**，否则一个异常能白掉整页。
3. **黑屏但有声音 → 视频层的问题，不是页面问题**（原生解码、Surface、全屏抢占）。
