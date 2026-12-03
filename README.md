<p align="center">
  <img src="logo-round.png" alt="Boxless" width="72" height="72">
</p>

<p align="center"><b>Boxless · 丢掉你的IPTV</b></p>

<p align="center">
  <img src="docs/badges/license.png" alt="license: GPL-3.0">
  <img src="docs/badges/platform.png" alt="platform: Web / TV / Mobile">
  <img src="docs/badges/status.png" alt="status: tested">
  <img src="docs/badges/agent.png" alt="AI Agent-ready">
</p>

<p align="center">把家里的 IPTV 从一台机顶盒，变成全家每块屏都能看。</p>

## 🚀 谁适合用

- 家里**已经开通运营商 IPTV 业务**，机顶盒能正常看直播；本仓库只复用你自己的业务，不破解、不绕过鉴权。
- 你想**丢掉机顶盒**，在手机 / 电视 / 电脑上看同一批频道。
- 你有一台**能刷 OpenWrt 的路由器**，WAN 口能收到运营商组播（单线复用即可）。

> 本文档的全部配置、脚本、参数均在「**河南洛阳 · 联通**」的家庭宽带上完整实测通过
> （156 个频道，含 10 个 4K，三端同时在线）。其它运营商、其它地市没有测过；
> 换地区需要替换的差异点见 [docs/01](docs/01-discover.md)。

## 📮 用户：发一个地址就够了

```text
https://github.com/MuskCheng/boxless
```

把上面这行发给能读文件、能执行命令的 AI（WorkBuddy / Claude Code / Codex / Cursor…），不用先 clone，也不用复制提示词。

AI 会自己 clone，并**一次性**问你四件事：

1. 机顶盒现在能正常看直播吗？
2. 路由器型号 / 地址 / 能否 SSH？
3. 有没有候选频道清单（m3u / txt），路径是什么？
4. 光猫有没有独立 ITV 口？机顶盒和路由器各插哪个口？

之后只在必须你动手（插网线、确认危险动作）时找你。收尾你打开网址点两个台，确认能换台。

## 🤖 AI：读到 README 就开工

1. 不是本仓库就执行 `git clone https://github.com/MuskCheng/boxless.git boxless`（已存在则 `git pull --ff-only`）；
   只有联网读文本能力时先读 `https://raw.githubusercontent.com/MuskCheng/boxless/main/README.md`，
   并如实说明不能执行命令，把命令逐条给用户、一次一条。
2. 完整读 [AGENTS.md](AGENTS.md)、[agent/steps.yaml](agent/steps.yaml)、[agent/kickoff.md](agent/kickoff.md)。
3. **一次性问完上面四件事**，不拆轮、不问账号密码、不替用户找源。
4. 先做 `s0-topology`：写 `deploy/session.json.topology`，判定 A/B/C 分支，再 `s0` → `s1`。不要默认任意口都能收组播。
5. 按 `steps.yaml` 的 `id` 顺序执行，一步过门禁再走下一步，不并行。唯一验收标准：**页面 3~8 秒出画且能换台**。
6. 每过一个门禁三行汇报：做了什么 / 判据结果（带数字）/ 下一步。失败也三行：现象 / 根因判断 / 接下来动作。
7. 红线：不动 IPv6；不为「试试看」重启；不改 PPPoE / LAN / 刷固件；改防火墙先备份并给回退命令；不扫公网、不找源、不问密码；真实地址只写 `deploy/`，不入库。
8. 卡住（同一命令跑 3 次、开始怀疑硬件、想动 IPv6 或重启）→ 立刻停手读 [docs/12-no-rabbit-holes.md](docs/12-no-rabbit-holes.md) 第 0 节，换方向再继续。

## 📷 运行效果

真实播放截图，三端共用同一套前端：

<table>
  <tr>
    <td align="center"><b>网页端</b> — 频道列表 + 实时画面<br><img src="docs/screenshots/web-playing.png" width="360"></td>
    <td align="center"><b>电视端</b> — 遥控器选台<br><img src="docs/screenshots/tv-playing.png" width="360"></td>
  </tr>
  <tr>
    <td align="center"><b>手机 PWA</b> — 竖屏全屏<br><img src="docs/screenshots/mobile-playing.png" height="202"></td>
    <td align="center"><b>全屏播放</b> — 直播画面<br><img src="docs/screenshots/fullscreen-playing.png" width="360"></td>
  </tr>
</table>

---

## 📦 仓库里有什么

```text
AGENTS.md          AI 契约：角色 / 红线 / 门禁 / 失败分支 / 汇报格式
agent/steps.yaml   15 步 DAG（含 bootstrap 与 s0-topology）
agent/kickoff.md   AI 自举清单（用户不用复制）
docs/01~11         分阶段做法与 50 条技术坑；docs/12 是 36 条防钻牛角尖
WORKFLOW.md        人读的完整复盘
web/ android-tv/ router/ tools/ tests/   可复用源码与脚本
```

手动做从 [docs/01](docs/01-discover.md) 开始；节目单、台标、TV 端 APK 都是可选项，出画之后再补。

---

## ⚖️ 许可

**代码采用 [GPL-3.0](LICENSE)**，文档（`*.md`）采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh)。

选 GPL-3.0 而不是 MIT 的原因很直接：这类项目最容易被「拿去做成收费的机顶盒固件 / 会员版 App」，
GPL-3.0 要求衍生作品同样开源，能挡住纯套壳转卖；同时它和上游 udpxy 的许可证一致，没有兼容问题。
如果你希望别人能随意把它集成进自己的闭源产品，可以自行改用 MIT / Apache-2.0——
在这个仓库里，需要动的只有 `LICENSE` 一个文件。

第三方组件（mpegts.js / OpenWrt / udpxy / nginx / Android）的许可见
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [docs/open-source.md](docs/open-source.md)。

---

## ⚠️ 免责

- 本项目**不包含任何频道源、台标、节目单数据**。仓库里的地址全部是示例。
- 组播地址属于运营商的网络资源，各地获取方式不同，本项目不提供、不讨论获取方法。
- 请仅在自己有使用权的宽带账号下使用，**不要对外分发地址列表，不要用于商业用途**。
- 台标版权归各电视台所有，`tools/download_logos.py` 只是下载工具，是否使用请自行判断授权。
- 修改路由器防火墙/服务配置有风险，请先备份，出问题后果自负。

## 🙏 致谢

- [udpxy](https://github.com/pcherenkov/udpxy) / [msd_lite](https://github.com/rozhuk-im/msd_lite) / igmpproxy
- [mpegts.js](https://github.com/xqq/mpegts.js) —— 浏览器里播 MPEG-TS 的关键
- [OpenWrt](https://openwrt.org/) / ImmortalWrt 社区
- [nginx](https://nginx.org/)
- [tvlogo](https://github.com/zcyxa/tvlogo) —— 台标资源

## Star History

<a href="https://www.star-history.com/?repos=muskcheng%2Fboxless&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=muskcheng/boxless&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=muskcheng/boxless&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=muskcheng/boxless&type=date&legend=top-left" />
 </picture>
</a>
