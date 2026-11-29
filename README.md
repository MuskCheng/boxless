# Boxless · 丢掉你的IPTV

**把家里的 IPTV 从一台机顶盒，变成全家每块屏都能看。**

Boxless（中文名「丢掉你的IPTV」）是一套「工作流 + 可复用代码」：
路由器上把运营商的组播流转成 HTTP 单播，再配一套前端，让手机、电视、电脑都能看直播，
不必再迁就机顶盒和它的遥控器。

> **它主要不是给人一步步照着做的教程，而是给 AI Agent 执行的手册。**
> 用户只需把仓库地址发给 AI，AI 自己 clone、读契约、按步骤图干活：
> 探口 → 批量验证组播 → 写 udpxy 与防火墙 → 生成频道 / 节目单 / 台标 → 部署网页 → 跑回归。
> **用户不需要先克隆仓库，也不需要复制任何提示词。** 人也完全可以照文档手动做，只是慢一些。

---

## 用户：把仓库地址发给 AI 就够了

把下面这一行发给任意**能读文件、能执行命令**的 Agent（WorkBuddy / Claude Code / Codex / Cursor …）：

```text
https://github.com/MuskCheng/boxless
```

也可以只加一句「按这个仓库帮我部署 IPTV」。**不要提前 clone，不要复制提示词，不要先填表**——
这些是 AI 的活。它读完 README 会自己 clone、一次性问你几个事实，
之后只在「必须你动手」或「危险动作要确认」时找你。

## AI：读到 README 就开工（启动协议）

> 这一段是写给 AI 的。用户只给了仓库地址，没给别的上下文。
> 不要等用户复制提示词，不要先反问「你想怎么做」。

1. **取得仓库**：若当前目录不是本仓库，执行
   `git clone https://github.com/MuskCheng/boxless.git boxless`
   （已存在就 `git -C boxless pull`）。**不要让用户自己 clone。**
   若工具只能联网读文本，先取
   `https://raw.githubusercontent.com/MuskCheng/boxless/main/README.md`。
   若你**不能执行命令**，如实说明限制，把命令逐条给用户、一次一条；不要假装已经 clone。
2. **完整读三份文件**：`AGENTS.md`（角色 / 红线 / 门禁 / 失败分支）、
   `agent/steps.yaml`（15 步 DAG）、`agent/kickoff.md`（自举清单与三种变体）。
   不要只读摘要，不要跳过门禁判据。
3. **一次性问用户四个事实**（不要拆成四轮，也不要问账号密码）：
   ① 机顶盒现在能正常看吗？
   ② 路由器型号 / 地址 / 能否 SSH？
   ③ 有没有候选频道清单（m3u / txt，路径）？
   ④ 光猫有几个 LAN 口、有没有独立 ITV 口、机顶盒和路由器各插哪个口？
   第 ④ 项答不上来时，给一张带编号的口位图让他指，**不要自己猜**。
4. **先做 `s0-topology`**：把端口映射写进 `deploy/session.json.topology`，
   判定 A（专用 ITV 口）/ B（任意口泛洪）/ C（完全不泛洪）分支，再进 `s0` / `s1`。
   **不要默认任意口都能收组播。**
5. **按 `steps.yaml` 的 `id` 顺序执行，一步过门禁再走下一步**，不要并行。
   可跳过的可选步骤见 [AGENTS.md](AGENTS.md) 第 6 节；
   唯一验收标准是「页面 3~8 秒出画且能换台」。
6. **汇报**：每过一个门禁三行——做了什么 / 判据结果（带数字）/ 下一步我要做什么。
   失败时三行——现象 / 根因判断 / 接下来动作，然后才动手。
7. **卡住时**：同一命令跑 3 次、开始怀疑硬件、想动 IPv6 或重启，
   立刻停手读 [docs/12-no-rabbit-holes.md](docs/12-no-rabbit-holes.md) 第 0 节，换方向再继续。

**不可让渡的红线**：不动 IPv6；不为「试试看」重启；不改 PPPoE / LAN / 刷固件；
改防火墙先备份并给回退命令；不扫公网、不替用户找源、不问账号密码；真实地址不入库。
用户说「别问我」也仍然保留危险动作确认。用户没给清单就停下说明原因，不要自己找。

## 用户只需要做四件事

| # | 做什么 | 什么时候 | 耗时 |
|---|---|---|---|
| 1 | 把仓库地址发给 AI（一句话，不需要 clone / 复制提示词） | 开始 | 10 秒 |
| 2 | 一次回答四个事实（AI 会一次问完） | 开始前 | 3 分钟 |
| 3 | 允许 AI 操作路由器（给它 SSH，或按它给的一行命令粘贴一次）；以及插拔网线这类物理动作 | 第 1~2 步 | 1~3 分钟 |
| 4 | 打开网址看一眼、点两个台，确认能换台 | 收尾 | 1 分钟 |

其余所有事——探测哪个口在组播域、批量验证几十上百个地址、写防火墙规则、生成数据、部署、回归——都在 Agent 侧完成。

## Agent 不会动的东西

这四条写进契约里，是硬约束（细节见 [AGENTS.md](AGENTS.md) 第 3 节）：

1. **不碰 IPv6**——不关 RA / DHCPv6、不停 odhcpd、不加拒绝 v6 转发的规则。
   家里 NAS 的远程访问、DDNS 往往全依赖它，关掉等于把门锁死；而且**实测证明它和组播转发无关**。
2. **不为「试试看」重启路由器**——重启＝全家断网，必须先说明后果并等你同意。
3. **不改主网络**——不碰 PPPoE、不改 LAN 网段与 DHCP、不刷固件。改防火墙前先备份，并给你回退命令。
4. **不替用户找源、不扫公网、不索取账号密码**——只验证你自己提供的清单，只在你自己的宽带账号下。

---

## 谁适合用

这不是给所有人的方案。三条前提，缺一条就不建议继续：

1. **家里已经开通了运营商 IPTV 业务**，机顶盒能正常看。
   本方案复用你的既有业务，不破解、不绕过鉴权、不额外获取内容。
2. **你想摆脱机顶盒**——嫌它只服务一台电视、嫌遥控器难用、嫌开机广告，
   或者想在卧室/厨房/手机上也看。目标就是「多端看直播」。
3. **你有一台能刷 OpenWrt 的路由器**，且它的 WAN 口能收到运营商组播
   （单线复用，不需要额外硬件）。

还有一条隐含前提：你**愿意把路由器交给一个 Agent 去改**（或者你自己愿意动手）。
第一次装需要动路由器的防火墙和服务配置——这是本方案唯一有风险的地方，
所以 [`AGENTS.md`](AGENTS.md) 把「改之前先备份、改完给回退命令」写成了不可跳过的步骤。

## 测试环境与通用性

> **本文档的全部配置、脚本、参数，均在「河南洛阳 · 联通」的家庭宽带上完整实测通过**
> （156 个频道，含 10 个 4K，三端同时在线）。其它运营商、其它地市没有测过。

但方案本身是通用的，因为链路上只依赖三件标准的东西：**IGMP 组播、MPEG-TS 封装、HTTP**。
换到别的地区，需要替换的只有下面这几项，替换点在各阶段文档里都单独标注了：

| 差异点 | 怎么确定 | 影响 |
|---|---|---|
| 组播段与端口规律 | 从你自己的候选清单里看 | 填 `ip route` 的组播段、udpxy 的源口 |
| 光猫是否有专用 ITV 口 | 直接插口实测（[01](docs/01-discover.md)） | 决定要不要建 VLAN 子接口 |
| 封装是裸 TS 还是 RTP | 看首字节还是偏移 12 是 `0x47` | udpxy 会自动处理，一般不用改 |
| 鉴权 / 是否需要机顶盒在线 | 拔掉机顶盒试试还能不能拉流 | 少数地区要求机顶盒保持在线 |
| EPG 源 | 用你所在地区能访问的 XMLTV 源 | 只影响「正在播什么」，不影响出画 |

如果跑的运营商/地市和上面不同，欢迎在 Issue 里补一份实测记录，尤其是踩坑点。

---

## 这套东西长什么样

```
运营商光猫 ──一根网线──> OpenWrt（WAN 口收组播）
                              │  udpxy  组播 → HTTP 单播  :4022
                              │  nginx  静态页 + /udp/ 反代 :8080
                              ▼
                    ┌─────────┴─────────┐
              浏览器 / 手机 PWA      Android TV / 盒子
              （web/index.html）    （android-tv，WebView 壳 + 原生解码）
```

一台路由器扛住全家：手机在 WiFi 下打开一个网址就能看，电视装一个 APK 用遥控器换台，
电脑用浏览器就行。三端共用同一套 `index.html`，界面和操作保持一致。

---

## 工作流分七个阶段（每阶段有门禁）

Agent 不会「做完一步就往下走」，而是**过门禁才走**。门禁判据都是可执行命令，不是主观判断。

| # | 阶段 | 这一步要拿到什么 | 门禁（通过判据） | 详细做法 | 对应 steps.yaml |
|---|---|---|---|---|---|
| 1 | **拓扑 + 找源** | 先画出光猫 / 机顶盒 / 路由器的连接关系，再拿到验证过的「频道名 + 组播IP:端口」清单 | 光猫端口映射已记录；`0x47` 首字节，≥10 包 | [01](docs/01-discover.md) | `s0-topology`、`s1`~`s3` |
| 2 | **转发** | `udpxy` 把 `udp://` 变成 `http://` | `curl` ≥500KB 且首字节 `47` | [02](docs/02-relay.md) | `s4`~`s5` |
| 3 | **整理频道** | `channels.json`：去重、分组、排序、二级子分组 | JSON 合法、无重名、`url` 以 `/udp/` 开头 | [03](docs/03-channels.md) | `s6` |
| 4 | **节目单**（可选） | `epg.json`（网页）+ `epg.xml`（盒子播放器） | 覆盖率 ≥90%，时间不偏 8 小时 | [04](docs/04-epg.md) | `s7` |
| 5 | **台标**（可选） | `logo/*.png` + 频道名到台标的映射 | 无 0 字节文件、抽查不串台 | [05](docs/05-logo.md) | `s8` |
| 6 | **出画** | 网页端 / TV 端 / 移动端各一个能用的界面 | 首页 3~8 秒出画、能换台 | [06](docs/06-web.md) · [07](docs/07-tv.md) · [08](docs/08-mobile.md) | `s9`~`s11` |
| 7 | **验收与运维** | 回归脚本 + 定时任务 + 回退方案 | 8 个场景全绿；重拨后仍出画 | [09](docs/09-testing.md) · [10](docs/10-ops.md) | `s12`~`s13` |

**唯一验收标准是第 6 阶段的「能看、能换台」。** 4、5 两个阶段纯属观感，7 是让它能长期跑；
用户说「先能用就行」时，`s7` / `s8` / `s10` / `s13` 都可以跳过（见 [steps.yaml](agent/steps.yaml) 的 `optional`）。

主线叙事（当时的取舍、走过的弯路、时间线）在 **[WORKFLOW.md](WORKFLOW.md)**，
50 个技术坑的现象/根因/正解汇总在 **[docs/11-pitfalls.md](docs/11-pitfalls.md)**；
另有 **[docs/12-no-rabbit-holes.md](docs/12-no-rabbit-holes.md)** —— 36 条「AI 正在钻牛角尖」时的刹车片，
专治重复劳动、验证方法骗人、根因误判和工具链陷阱。Agent 卡住时会强制去读它。

---

## 目录里有什么

```
AGENTS.md                ★ Agent 执行契约：角色、红线、门禁、失败分支、汇报格式
agent/
  kickoff.md             ★ AI 自举清单（clone / 四问 / 三种变体），用户不用复制它
  steps.yaml             ★ 机器可读步骤图：15 步（含独立的 s0-topology），每步 goal / ask / run / verify / on_fail
WORKFLOW.md              主线叙事：从零到三端能看的完整过程（人读的复盘）
docs/                    分阶段详细文档（每篇顶部有「Agent 执行卡」）
  01-discover.md         组播源探测与验证
  02-relay.md            OpenWrt 上 udpxy + nginx 的配置与排障
  03-channels.md         频道数据整理（m3u → json，分组排序）
  04-epg.md              XMLTV 节目单：抓取、匹配、定时、自愈
  05-logo.md             台标匹配与本地化
  06-web.md              网页播放器（mpegts.js / MSE / 三套操作）
  07-tv.md               Android TV 壳（WebView + 原生 MediaPlayer）
  08-mobile.md           移动端 PWA
  09-testing.md          用 Chrome CDP 做界面回归
  10-ops.md              运维：cron、看门狗、备份、事故复盘
  11-pitfalls.md         踩坑总表（50 条）：协议/配置/前端的技术坑
  12-no-rabbit-holes.md  防钻牛角尖（36 条）：AI 行为、验证方法、工具链、排障纪律
  open-source.md         用到/参考的开源项目清单与许可证
web/                     网页端全部源码（可直接部署）
android-tv/              电视端 Android 工程（可直接用 Gradle 构建）
router/                  路由器侧配置样例（udpxy / firewall / rc.local / nginx）
tools/                   数据处理脚本（组播验证、频道、EPG、台标）
tests/                   界面回归测试脚本（Node + CDP）
licenses/                第三方许可证全文
```

---

## 手动路径：不借助 Agent 时，30 分钟跑起来

> 这是「已经有了一份能用的清单、只想把数据跑通」的捷径。
> 如果路由器上还没配 udpxy，先看 [02-relay](docs/02-relay.md)——那是绕不过去的一步。

假设你已经有了一份能用的 `xxx.m3u`（里面是 `http://192.168.1.1:4022/udp/239.x.x.x:端口`）。

```bash
# 0) 先验证清单里哪些地址真能用（在你自己的宽带下跑，别对着公网扫）
python tools/verify_mcast.py your.m3u 0.0.0.0 --json verified.json

# 1) 频道数据
cd tools
python gen_channels.py your.m3u channels_base.json                    # m3u -> 基础 json
python match_logo.py channels_base.json tv_names.txt logo_map.json    # 台标映射（没有就跳过）
python sort_channels.py channels_base.json logo_map.json channels.json # 分组排序

# 2) 部署到路由器（或用任意静态服务器）
scp channels.json root@192.168.1.1:/www/iptv/
scp -r web/* root@192.168.1.1:/www/iptv/

# 3) 浏览器打开
#    http://192.168.1.1:8080/
```

节目单是可选项，跳过也能正常看，只是底部不显示「正在播什么」。

## 三端怎么用

**网页端**：任意现代浏览器打开 `http://<路由器IP>:8080/`。键盘 `↑↓` 换台、`←→` 收起展开列表、
`F` 全屏、`M` 节目单、`I` 统计信息。

**移动端**：同一个网址，在手机浏览器里「添加到主屏幕」，会以全屏无地址栏的方式打开（PWA）。
竖屏是列表优先、横屏是全屏画面，点画面切换。

**电视端**：`android-tv/` 用 Gradle 构建出 APK，侧载到盒子/电视。遥控器 `上下` 选台、
`OK` 播放、`左右` 切台、`返回` 退出列表。4K/H.265 频道由原生解码器出画，不受 WebView 软解性能限制。

## 需要准备的环境

| 环节 | 需要什么 |
|---|---|
| 执行（推荐） | 任一能读文件、能执行命令的 Agent（WorkBuddy / Claude Code / Codex / Cursor …）；用户只需发仓库地址，clone 与读文件都由 Agent 完成 |
| 转发 | 一台能刷 OpenWrt 的路由器（WAN 口能收到运营商组播）、`udpxy`、`nginx` |
| 数据处理 | Python 3.8+（纯标准库，无需 pip 安装） |
| 网页端 | 无构建步骤，改完刷新即可 |
| 电视端 | JDK 17 + Android SDK（compileSdk 34）+ Gradle 8.5 |
| 回归测试 | Node 18+（内置 fetch/WebSocket）、一个带调试端口的 Chrome |

---

## 许可

**代码采用 [GPL-3.0](LICENSE)**，文档（`*.md`）采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh)。

选 GPL-3.0 而不是 MIT 的原因很直接：这类项目最容易被「拿去做成收费的机顶盒固件 / 会员版 App」，
GPL-3.0 要求衍生作品同样开源，能挡住纯套壳转卖；同时它和上游 udpxy 的许可证一致，没有兼容问题。
如果你希望别人能随意把它集成进自己的闭源产品，可以自行改用 MIT / Apache-2.0——
在这个仓库里，需要动的只有 `LICENSE` 一个文件。

第三方组件（mpegts.js / OpenWrt / udpxy / nginx / Android）的许可见
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [docs/open-source.md](docs/open-source.md)。

---

## 免责

- 本项目**不包含任何频道源、台标、节目单数据**。仓库里的地址全部是示例。
- 组播地址属于运营商的网络资源，各地获取方式不同，本项目不提供、不讨论获取方法。
- 请仅在自己有使用权的宽带账号下使用，**不要对外分发地址列表，不要用于商业用途**。
- 台标版权归各电视台所有，`tools/download_logos.py` 只是下载工具，是否使用请自行判断授权。
- 修改路由器防火墙/服务配置有风险，请先备份，出问题后果自负。

## 致谢

- [udpxy](https://github.com/pcherenkov/udpxy) / [msd_lite](https://github.com/rozhuk-im/msd_lite) / igmpproxy
- [mpegts.js](https://github.com/xqq/mpegts.js) —— 浏览器里播 MPEG-TS 的关键
- [OpenWrt](https://openwrt.org/) / ImmortalWrt 社区
- [nginx](https://nginx.org/)
- [tvlogo](https://github.com/zcyxa/tvlogo) —— 台标资源
