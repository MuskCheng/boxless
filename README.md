# Boxless · 丢掉你的IPTV

**把家里的 IPTV 从一台机顶盒，变成全家每块屏都能看。**

前提：已开通运营商 IPTV 且机顶盒能看，有一台能刷 OpenWrt 的路由器。本仓库只复用你自己的业务，不提供频道源。
实测环境：河南洛阳 · 联通（156 频道、含 4K、三端同时在线）；换地区差异见 [docs/01](docs/01-discover.md)。

## 用户：发一个地址就够了

```text
https://github.com/MuskCheng/boxless
```

把上面这行发给能读文件、能执行命令的 AI（WorkBuddy / Claude Code / Codex / Cursor…），不用先 clone，也不用复制提示词。
AI 会自己 clone、一次性问你四件事：① 机顶盒现在能看吗 ② 路由器型号 / 地址 / 能否 SSH ③ 候选频道清单路径 ④ 光猫有没有独立 ITV 口、机顶盒和路由器各插哪个口。
之后只在必须你动手（插网线、确认危险动作）时找你。收尾你打开网址点两个台，确认能换台。

## AI：读到 README 就开工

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

## 仓库里有什么

```text
AGENTS.md          AI 契约：角色 / 红线 / 门禁 / 失败分支 / 汇报格式
agent/steps.yaml   15 步 DAG（含 bootstrap 与 s0-topology）
agent/kickoff.md   AI 自举清单（用户不用复制）
docs/01~11         分阶段做法与 50 条技术坑；docs/12 是 36 条防钻牛角尖
WORKFLOW.md        人读的完整复盘
web/ android-tv/ router/ tools/ tests/   可复用源码与脚本
```

手动做从 [docs/01](docs/01-discover.md) 开始；节目单、台标、TV 端 APK 都是可选项，出画之后再补。

## 许可与边界

代码 [GPL-3.0](LICENSE)，文档 CC BY-SA 4.0；第三方组件见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [docs/open-source.md](docs/open-source.md)。
本仓库不含任何频道源、台标或节目单数据，请仅在自己的宽带账号下使用，不要对外分发地址。
