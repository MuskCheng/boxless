# 01 · 找源：确认组播在哪、哪些地址真的能用

目标：拿到一份「频道名 + 组播 IP:端口」的清单，且每一条都验证过能拉出 TS 流。

这一步是整个项目的地基。地基错了，后面所有的工作（转发、界面、节目单）都是白做。

> **边界**：只处理自己有使用权的宽带账号下的组播。不要扫描公网、不要对外分发地址列表。
> 运营商组播地址是动态下发的，随时可能失效——所以「怎么验证」比「拿到哪一份列表」重要得多。

> **Agent 执行卡**
>
> - **目标**：先画出光猫 / 机顶盒 / 路由器的拓扑并判定 A/B/C 分支，再实测哪个口在组播域，产出只保留「真能出 TS」的 `verified.json`
> - **拓扑先行**：先问用户「光猫有没有独立 ITV 口、机顶盒和路由器各插哪个口」，写进 `session.json.topology`；**用户描述与实测冲突时以实测为准**（pitfalls A1）
> - **输入**：用户自备的候选清单（m3u/txt）+ 收组播网卡的 IP → **产出**：`cand.txt`、`verified.json`
> - **通过判据**：`python tools/verify_mcast.py cand.txt <iface_ip> --json verified.json` → 至少 1 条 `OK`，且 `kind` 为 `bare`/`rtp`
> - **踩坑先看**：tcpdump 看不到组播（snooping）、多网卡源地址选错、RTP 封装偏移 12
> - **需用户确认**：是——光猫口位只有用户知道；插拔网线是物理动作；清单只能由用户提供

---

## 一、先搞清楚三个概念

| 概念 | 说明 | 对实践的影响 |
|---|---|---|
| **组播（multicast）** | 一份数据发给一组订阅者，地址在 `224.0.0.0/4` | 客户端必须先「加组」（IGMP Join）才能收到 |
| **IGMP snooping** | 交换机/光猫监视 IGMP 报文，只把组播发给加过组的端口 | **被动抓包看不到别人的组播**，必须自己加组 |
| **RTP + MPEG-TS** | 运营商常用 RTP v2 封装 TS；RTP 头 12 字节，TS 同步字节 `0x47` 在偏移 12 | 判断「收到的是不是真视频流」看这个字节 |

判断流是否有效的终极标准，永远是这一个：

```python
data[0] == 0x47           # 裸 TS
data[12] == 0x47          # RTP 封装（udpxy 会自动剥掉 RTP 头，输出裸 TS）
```

---

## 二、确认「哪个口能收到组播」

动手前先问用户三件事：**光猫有几个 LAN 口、有没有标注 ITV / IPTV 的独立口、机顶盒和路由器各插哪个口**。这是整个流程里唯一无法靠命令查到的信息（Agent 尤其要问）。

不要照搬「光猫有专用 IPTV 口」的拓扑。常见三种情况：

1. **有专用 ITV 口**（少数）：只有那个口在组播域，需要在路由器上建 VLAN 子接口。
2. **任意 LAN 口都在广播域**（本次遇到的情况）：光猫没做端口绑定，插哪个口都能收。
3. **完全不泛洪**：只能在机顶盒那一路上收，需要镜像端口或 VLAN 剥离。

**实测方法**（最快的判断）：找一台笔记本，用 USB 网卡（或禁用其他网卡）直插光猫 LAN 口，
配一个光猫网段的地址，然后跑下面的验证脚本，加一个已知的组播地址。
能收到 `0x47` 就说明这个口在组播域里。

> 多网卡的机器要注意：`IP_ADD_MEMBERSHIP` 的 `mreq` 里必须显式指定「哪块网卡的 IP」，
> 否则系统可能从错误的接口发 IGMP，表现为「明明插对了口却收不到」。
> 排查时踩过这个坑：一台机器 4 个网卡、2 条默认路由，判断被干扰了很久。

---

## 三、三条获取地址的路径

### 路径 A：现成列表（最省力，首选）

公开渠道有按地市整理的 m3u 列表。要点：

- **必须用「你自己所在城市」的列表**。IPTV 地域性极强，隔壁市的列表可能一半不通，
  还会漏掉本地市县台和 4K 台。本项目换成本地市列表后，可用频道从 124 涨到 156。
- 列表里通常混着大量过期地址（运营商调整过），所以拿到列表只是开始，**必须全量验证**。
- 列表可能是 `udp://@239.x.x.x:port`、`rtp://239.x.x.x:port`、`igmp://` 等前缀，
  解析时只取 IP 和端口。

### 路径 B：机顶盒抓包（常常无效）

教科书做法：让机顶盒播放，同时在链路上抓 IGMP 和 UDP。

**在开了 IGMP snooping 的光猫上，这个方法基本无效**：组播只发往机顶盒所在的端口，
你的抓包口根本看不到。本次实测连续抓 120 秒 × 2 次，0 个候选。

只有在「光猫泛洪」或「有镜像口」的情况下才有效。

### 路径 C：机顶盒里的播放列表 / 运营商 App

部分机顶盒可以导出直播列表（U 盘、工程模式、或者根目录的配置文件），
或者运营商的手机 App 里有频道接口。这条路合法且准确，但有设备门槛。

---

## 四、验证脚本（核心工具）

下面这个脚本做一件事：对一批「IP:端口」主动加组，看能不能收到有效 TS 数据。
它同时支持**裸 TS** 和 **RTP 封装**两种。

> 同一脚本已放进 [`tools/verify_mcast.py`](../tools/verify_mcast.py)，可直接跑。
> 比下面这版多了 `--json`（把可用条目写成 `verified.json`）、`--wait`、`--workers` 三个参数，
> 退出码 0/1 方便 Agent 或 CI 直接判断。下面的代码留着是为了理解实现。

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""并发验证组播地址是否可用。

用法:
    python verify_mcast.py cand.txt 192.168.1.3
    # cand.txt 每行一个 239.x.x.x:端口
    # 第二个参数是「收组播的那块网卡的 IP」，必须显式指定

判断标准: 3 秒内收到 >= 10 个包，且首字节是 0x47（裸 TS）或偏移 12 是 0x47（RTP）。
"""
import socket
import struct
import sys
from concurrent.futures import ThreadPoolExecutor

IFACE_IP = sys.argv[2] if len(sys.argv) > 2 else '0.0.0.0'
WAIT = 3.0
MIN_PKTS = 10


def check(target):
    ip, port = target.rsplit(':', 1)
    port = int(port)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(('', port))                     # 绑定端口，组播会送到这里
    except OSError as e:
        s.close()
        return target, False, 'bind: %s' % e

    # 关键：mreq = 组播地址 + 本机接口地址，两个都用 inet_aton
    mreq = struct.pack('4s4s', socket.inet_aton(ip), socket.inet_aton(IFACE_IP))
    try:
        s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
    except OSError as e:
        s.close()
        return target, False, 'join: %s' % e

    s.settimeout(WAIT)
    got, total = 0, 0
    first = b''
    try:
        while True:
            data = s.recv(65535)
            if not first:
                first = data
            got += 1
            total += len(data)
            if got >= 200:                     # 拿到足够样本就提前结束
                break
    except socket.timeout:
        pass
    finally:
        s.setsockopt(socket.IPPROTO_IP, socket.IP_DROP_MEMBERSHIP, mreq)
        s.close()

    ok = got >= MIN_PKTS and len(first) > 13 and (first[0] == 0x47 or first[12] == 0x47)
    kind = 'bare' if first[:1] == b'\x47' else ('rtp' if first[12:13] == b'\x47' else '?')
    return target, ok, '%d pkt / %.1f KB / %s' % (got, total / 1024.0, kind)


if __name__ == '__main__':
    targets = [l.strip() for l in open(sys.argv[1], encoding='utf-8')
               if l.strip() and not l.startswith('#')]
    good = []
    with ThreadPoolExecutor(max_workers=4) as ex:      # 并发别开太大，运营商侧可能限速
        for target, ok, msg in ex.map(check, targets):
            print(('OK   ' if ok else 'FAIL ') + target.ljust(22) + msg)
            if ok:
                good.append(target)
    print('\n可用 %d / %d' % (len(good), len(targets)))
```

跑完把 `OK` 的行留下来，就是你的候选清单。

> **并发数**：4 左右。开太大容易出现「本来能用的地址，验证时超时」的假阴性。

---

## 五、踩过的坑

| 现象 | 根因 | 正解 |
|---|---|---|
| 抓包 0 候选 | IGMP snooping，别人加组的流不会送到你的口 | 改主动加组 |
| 固定端口扫整段只有 1 个台 | 地址与端口一一绑定，每个台端口不同 | 不要扫端口，要拿完整「地址+端口」对 |
| 内置参考库 166 条全不通 | 库里的段位/端口早就过时 | 任何「参考库」都要打问号，全部重新验证 |
| 工具 verify 全红但实际能播 | 工具的判断逻辑或网络路径问题 | 用上面的脚本交叉验证，别迷信单一工具 |
| 明明插对口却收不到 | 多网卡，IGMP 从错误接口发出 | `mreq` 显式指定接口 IP |
| 别的城市能收、我这里 0 包 | 该线路没下发这个台 | 承认没有，别硬凑；以机顶盒里能看的为准 |

---

## 六、这一步的产出

- `candidates.txt`：候选地址（每行 `IP:端口`）
- `verified.json`：验证通过的清单，含频道名、地址、分组
- **一个已知可用的地址**，用来做下一阶段（转发）的冒烟测试

拿到「一个已知可用地址」就可以进 [02-relay.md](02-relay.md) 了，
不需要等全部频道验证完——转发链路能通，剩下的都是体力活。
