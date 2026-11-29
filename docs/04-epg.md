# 04 · 节目单：让底部显示「正在播什么」

目标：页面底部和右侧信息区显示当前节目、下一个节目、完整节目单；
同时给电视盒子上的播放器（TiviMate / Kodi 等）一份标准 XMLTV。

节目单不是必需的。没有它也能看，只是不知道现在播的是什么。所以这一步放在「能播」之后做。

> **Agent 执行卡**
>
> - **目标**：页面能显示「正在播什么」，同时给盒子播放器一份标准 XMLTV
> - **输入**：用户可访问的 XMLTV 地址（没有就跳过本步）→ **产出**：`epg_map.json`、`epg.json`、`epg.xml`
> - **通过判据**：覆盖率 ≥90%；当前节目时间区间确实覆盖 `now`（不是整体偏 8 小时）
> - **踩坑先看**：`+0800` 时区未解析；抓取失败覆盖了旧文件；前端一直「加载中」
> - **需用户确认**：否（但 EPG 源必须用户自己提供）

---

## 一、XMLTV 是什么

行业标准格式，长相如下：

```xml
<tv>
  <channel id="CCTV1"><display-name>CCTV1综合</display-name></channel>
  <programme start="20261122190000 +0800" stop="20261122193000 +0800" channel="CCTV1">
    <title lang="zh">新闻联播</title>
    <desc lang="zh">...</desc>
  </programme>
</tv>
```

两个关键点：

1. **`channel id` 是关联键**。`<programme channel="...">` 必须等于某个 `<channel id="...">`。
   我们的频道名（`CCTV1综合`）和源里的 id（`CCTV1`）对不上，所以要做映射表。
2. **时间带时区偏移**（`+0800`），解析时必须显式处理，否则差 8 小时。

---

## 二、找源

公开的 XMLTV 源很多，多为爱好者整理的省级/地市级节目单，形式有两类：

| 形式 | 特点 | 处理 |
|---|---|---|
| `guide.xml` | 明文，体积大（几十 MB） | 直接拉 |
| `guide.xml.gz` | gzip 压缩，体积小一个数量级 | 拉下来先判断魔数 `\x1f\x8b` 再解压 |

**优先拉 gz**：路由器 flash 小、内存小，明文几十 MB 的 XML 在 BusyBox 上解析会很难受。

> 具体用哪个源请自己找、自己确认可访问性和使用条款。仓库里的 `SRC` 是占位地址，
> 运行前必须换成你自己的（`tools/epg_fetch.py` 顶部的 `EPG_SRC` 环境变量或常量）。

---

## 三、匹配：三层策略 + 一张手工表

`<channel id>` 和我方频道名的对应关系，靠自动匹配解决 80%，剩下手工补。

### 第一层：归一化后精确

```python
def norm(s):
    return re.sub(r'[\s\-－—_]', '', s).upper()
```

`CCTV-1` / `cctv1` / `CCTV 1` 归一化后都是 `CCTV1`。

### 第二层：结构特判

- **CCTV 数字台**：`CCTV1综合` → 取 `CCTV1`；`CCTV5+体育赛事` → `CCTV5+`。
- **卫视**：`湖南卫视` → `湖南weishi`（很多源的 id 是拼音）；再退化成「去掉『卫视』后的核心词」做子串匹配。
- **4K 台**：`湖南卫视4K` → 复用 `湖南卫视` 的节目单（内容一样，只是画质不同）。

### 第三层：子串包含

把源里所有 `display-name` 和我方名字互相 `in` 判断，命中即用。这一步容易误匹配
（`CCTV1` 会匹配到 `CCTV10`），所以放在最后，且要求长度接近。

### 手工表

剩下匹配不上的，直接写一张 `{我方频道名: epg_id}` 的表最省事。
实际经验：**一次配好之后基本不用再动**，因为频道集合是稳定的。

```python
manual = {
    'CGTN英语': 'cgtnyingyu',
    '凤凰中文': 'fenghuangzhongwen',
    'XXTV1本地卫视': 'xxweishi',     # 自动匹配失败的本地台
}
```

脚本：[tools/match_epg.py](../tools/match_epg.py)，输出 `epg_map.json` + 覆盖率报告：

```bash
python match_epg.py            # 需要先把 XMLTV 存成 tools/epg_source.xml
# 匹配成功: 148 / 156
# 未匹配 8 个: CCTV4K, ...
```

覆盖率 90% 以上就够用了。剩下 10% 通常是本地小台（源里根本没有），补不了也不用纠结。

---

## 四、输出的两种格式

一次抓取，产出两个文件，给两类客户端：

### 1. `epg.json` —— 给网页

精简结构，去掉 XML 的冗余，直接是前端要的形状：

```json
{
  "updated": "2026-11-22 03:20",
  "source": "xmltv",
  "channels": 148,
  "programs": {
    "CCTV1综合": [
      {"s": 1763766000, "e": 1763766900, "t": "新闻联播", "d": "简介…"}
    ]
  }
}
```

- `s` / `e` 是 **Unix 秒**，前端按浏览器本地时区显示，不用传时区；
- `d` 截断到 120 字，否则文件会从几百 KB 涨到几 MB；
- 用 `separators=(',', ':')` 压缩，体积能再小 15%。

### 2. `epg.xml` —— 给盒子播放器

标准 XMLTV，`channel id` 直接用我方频道名，和 M3U 里的 `tvg-id` 一一对应。
这样播放器导入 M3U 后能自动关联节目单。

```xml
<tv>
  <channel id="CCTV1综合"><display-name>CCTV1综合</display-name></channel>
  <programme start="20261122190000 +0800" stop="20261122193000 +0800" channel="CCTV1综合">
```

在 `tools/gen_box_m3u.py` 生成的 M3U 头部声明 `x-tvg-url`，播放器会自动去拉。
（并非所有播放器都支持这个声明，TiviMate 支持，Kodi 需要手动加 PVR IPTV Simple Client。）

---

## 五、时区：这个坑一定要提前避开

XMLTV 的时间是 `20261122190000 +0800`，直接这样写会错 8 小时：

```python
# 错误：naive datetime，会被当成 UTC
dt = datetime.strptime(s[:14], '%Y%m%d%H%M%S')
ts = int(dt.timestamp())
```

正确做法：显式构造带偏移的 `timezone`：

```python
m = re.match(r'(\d{14})\s*([+-]\d{4})', s)
dt = datetime.datetime.strptime(m.group(1), '%Y%m%d%H%M%S')
off = m.group(2)
sign = 1 if off[0] == '+' else -1
tz = datetime.timezone(sign * datetime.timedelta(hours=int(off[1:3]), minutes=int(off[3:5])))
ts = int(dt.replace(tzinfo=tz).timestamp())
```

症状很隐蔽：节目单整体偏移 8 小时，看起来「数据是对的，只是时间不对」，
很容易怀疑是前端时区问题而查错方向。

---

## 六、体积与保留天数

节目单越全文件越大。控制手段：

| 手段 | 效果 |
|---|---|
| 只保留「今天 -6 小时」到「未来 3 天」 | 从 7 天全量降到 1/2 |
| `desc` 截断 120 字 | 再降 40% |
| JSON 无空格 | 再降 15% |
| 不保留 `<icon>`、`<credits>` 等字段 | 再降 10% |

本案例最终 `epg.json` 约 200~400 KB，路由器上读写毫无压力。

---

## 七、定时与自愈

两个 cron：

```sh
# 每天 04:20 全量刷新
20 4 * * * /usr/bin/python3 /www/iptv/epg_fetch.py >/dev/null 2>&1

# 每 30 分钟检查一次，超过 3 小时没更新就补跑
*/30 * * * * /bin/sh /www/iptv/epg_watch.sh
```

看门狗的核心就三行（[tools/epg_watch.sh](../tools/epg_watch.sh)）：

```sh
if [ ! -f "$F" ] || [ -n "$(find "$F" -mmin +180 2>/dev/null)" ]; then
  "$PY" "$SCRIPT" >/dev/null 2>&1
fi
```

**为什么需要两个任务**：本项目真实踩过一次——路由器文件系统（UBIFS）出问题，
`/etc/crontabs/root` 被损坏，主任务静默停摆了好几天，页面上表现为底部一直「加载中」。
加看门狗之后，主任务挂了也能在 3 小时内自动补上，且它不依赖 cron 的其它任务。

```sh
# 验证 cron 是否真的在跑（别只看 crontab -l）
logread | grep -i cron | tail
ls -l /www/iptv/epg.json      # 看 mtime
```

---

## 八、前端怎么用

页面启动时 `fetch('/epg.json?t=' + Date.now())`（带时间戳绕开缓存），拿到后：

1. 按当前频道名取节目数组；
2. 二分查找「当前时间落在哪个 `[s, e)` 区间」→ 显示「正在播」；
3. 取下一个区间 → 显示「接下来」；
4. 用户按 `M` 打开完整节目单，按时间轴渲染。

如果 `epg.json` 拿不到或频道不在里面，底部显示「暂无节目单」而不是一直转圈
——这一点很重要，否则用户会以为整个页面卡死了（这也是本项目修过的一个 bug）。

---

## 九、这一片的产出

- `epg_map.json` —— 频道名 → EPG id 映射（配好后不用再动）
- `epg.json` —— 网页用，约 300KB，每天刷新
- `epg.xml` —— 盒子播放器用
- 覆盖率报告 —— 低于 90% 时回来看匹配逻辑

下一步可以做 [05-logo.md](05-logo.md)（台标），或者直接进 [06-web.md](06-web.md)。
