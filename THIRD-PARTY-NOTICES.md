# 第三方组件声明

本项目以 **GPL-3.0** 发布（全文见 [LICENSE](LICENSE)，第三方许可证全文在 [licenses/](licenses/)），
使用下列第三方组件。
再分发本项目的代码或构建产物时，请一并保留本文件。

## 运行时组件

| 组件 | 许可 | 说明 |
|---|---|---|
| **mpegts.js** | **Apache-2.0** | 网页端播放：用 MSE 解封装 MPEG-TS。以独立文件 `web/mpegts.min.js` 引入，未修改，许可证随文件提供（[web/mpegts.js.LICENSE.txt](web/mpegts.js.LICENSE.txt)） |
| **udpxy** | **GPL-3.0** | 路由器侧组播转 HTTP。本项目**只提供配置文件**，不分发其二进制；由使用者通过发行版包管理器安装 |
| **nginx** | **BSD-2-Clause** | 静态页托管与视频反代。同样只提供配置 |
| **OpenWrt / ImmortalWrt** | **GPL-2.0** | 路由器操作系统。本项目只写 UCI / hotplug / nft 配置，不分发其镜像 |
| **Android SDK / AndroidX** | **Apache-2.0** | 电视端壳的编译目标 |
| **Gradle / AGP** | **Apache-2.0** | 电视端构建工具（构建期） |

### 合规说明

- `mpegts.js` 作为**独立未修改文件**引入，保留其 LICENSE 与文件头注释，符合 Apache-2.0 要求。
  Apache-2.0 与本项目的 GPL-3.0 单向兼容（Apache-2.0 代码可被 GPL-3.0 项目使用）。
- `udpxy` / `nginx` / `OpenWrt` **不随本仓库分发二进制**，仓库中只有配置文件与脚本，
  因此不产生额外的源码提供义务；使用者的安装行为由各自发行版的许可约束。
- 本项目未静态链接任何 GPL/LGPL 库。

## 可选依赖（使用者自行安装）

| 组件 | 许可 | 说明 |
|---|---|---|
| msd_lite | 见其仓库 | udpxy 的轻量替代 |
| igmpproxy | GPL-2.0 | 让 LAN 设备直接收组播（本方案不需要） |
| Kodi / TiviMate 等 | GPL-2.0 / 专有 | 直接用 M3U + XMLTV 的现成客户端 |

## 数据与素材

| 项目 | 说明 |
|---|---|
| 频道列表 | **不随仓库提供**。示例文件（`web/channels.example.json`）中的地址为文档保留段占位，不可播放 |
| 台标图片 | **不随仓库提供**。`tools/download_logos.py` 只是下载工具；台标版权归各电视台所有，是否使用、如何授权请自行判断 |
| 节目单数据 | **不随仓库提供**。由使用者自行配置的 XMLTV 源提供 |
| 应用图标 | 本项目自行绘制（`web/icon-*.png`、`web/app.ico`） |

## 字体

界面只使用系统自带字体（`-apple-system` / `PingFang SC` / `Microsoft YaHei` 等），未打包任何字体文件。

## 免责

本项目只提供「把已有 IPTV 业务转成 HTTP 并在多端播放」的技术方案，
**不提供、不托管、不分发任何音视频内容**，也不提供任何组播地址的获取方法。
使用者需自行确保使用方式符合当地法律法规与运营商服务条款，并仅在自己有使用权的宽带账号下使用。
