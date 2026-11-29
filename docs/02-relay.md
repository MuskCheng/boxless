# 02 · 转发：OpenWrt 上把组播变成 HTTP

目标：`curl http://192.168.1.1:4022/udp/239.4.77.1106 -o t.ts` 能拿到几 MB 数据，
首字节 `0x47`。做到这一步，手机、电视、浏览器就都能播了。

> **Agent 执行卡**
>
> - **目标**：udpxy 在 4022 上出流，且重拨/重启后依然有效
> - **输入**：`verified.json` 里任意一条 + 路由器 SSH → **产出**：可用的 `/udp/` URL、固化后的 UCI/hotplug 配置
> - **通过判据**：`curl -m 5 -o t.ts -w '%{size_download}'` → ≥500000；`head -c1 t.ts | xxd -p` → `47`
> - **踩坑先看**：**0 字节但抓包有包 → 查 fw4 `input_wan`，别查 VLAN/驱动**；重拨后失效 → 配置没进 hotplug
> - **需用户确认**：是——改防火墙、装软件包、以及为验证短暂重拨 WAN

---

## 一、为什么必须做转发

| 端 | 能不能直接收组播 | 说明 |
|---|---|---|
| 电脑（有线，同网段） | 有时能 | 需要网卡驱动和系统支持 IGMP，跨路由器通常不行 |
| 手机 / 平板（WiFi） | 基本不能 | WiFi 驱动普遍关掉了组播，且省电策略会掐断 |
| 智能电视 / 盒子 | 不能 | 系统播放器不支持 `udp://` |
| 浏览器 | 绝对不能 | 只认 HTTP(S) |

`udpxy` 的作用就是把 `udp://@239.x.x.x:port` 变成一个普通 HTTP 流，
兼容性最好，且不需要客户端有任何组播能力。

> **为什么不用 igmpproxy**：igmpproxy 只是把组播「转发到 LAN」，
> 最终仍然要客户端自己加组、自己处理 RTP，手机和浏览器还是播不了。
> udpxy 直接给 URL，这是决定性的差别。igmpproxy 只在「LAN 里有设备要自己加组」时才有意义。

---

## 二、整体拓扑与前提

```
运营商光猫 ──一根网线──> OpenWrt WAN 口 (eth1)
   │                       ├─ PPPoE 拨号（pppoe-wan 拿 IP）
   │                       └─ 同时收光猫泛洪的组播（eth1 是裸的物理口）
   │
   └── 机顶盒（独立业务网段，与本方案无关）

OpenWrt LAN (br-lan 192.168.1.1)
   ├─ udpxy  :4022   组播 → HTTP
   └─ nginx  :8080   网页 + /udp/ 反代到 udpxy
```

前提三条，缺一不可：

1. **WAN 物理口能收到组播**（[01-discover.md](01-discover.md) 已验证）。
2. 路由器上有 `udpxy` 包（OpenWrt 官方源里叫 `udpxy`）。
3. 你只在 LAN 内使用（不要把这个端口映射到公网）。

> **包管理器注意**：新版 ImmortalWrt 用 `apk` 不是 `opkg`。
> `opkg install` 会直接报错，别以为是源坏了。

---

## 三、四步配置

### 步骤 1：给 WAN 物理口补辅助 IP 和组播路由

`eth1` 上跑的是 PPPoE，物理口自己没有 IPv4。IGMP 加组需要一个源地址，
所以要补一个光猫网段的辅助 IP（挑一个没被占用的）。

```sh
# 辅助 IP：192.168.1.5 换成你光猫网段里没人用的地址
ip addr add 192.168.1.5/24 dev eth1

# 组播路由：让组播段明确从 eth1 出/入
ip route add 239.0.0.0/16 dev eth1
```

验证：

```sh
ip addr show dev eth1 | grep 192.168.1.5
ip route | grep 239.0
```

> 组播段号用你的运营商实际段（抓包或候选清单里能看出来），别照抄 `239.0.0.0/16`。

### 步骤 2：放行防火墙（最容易被忽略的一步）

`eth1` 属于 fw4 的 `wan` 区，`input_wan` 链默认 `drop`。
组播 UDP 从 eth1 进本机时会被 netfilter 丢掉——**而 tcpdump 看不到这个丢弃**。

临时验证（重启即失效）：

```sh
# 找到 input_wan 链里的 handle
nft -a list chain inet fw4 input_wan | grep -A2 reject_from_wan

nft insert rule inet fw4 input_wan handle <HANDLE> \
    ip daddr 224.0.0.0/4 counter accept comment "IPTV-MCAST-TEST"
```

插入后立刻用 curl 测；如果通了，说明就是这个问题，接着做持久化：

```sh
uci add firewall rule
uci set firewall.@rule[-1].name='Allow-IPTV-Multicast'
uci set firewall.@rule[-1].src='wan'
uci set firewall.@rule[-1].proto='udp'
uci set firewall.@rule[-1].dest_ip='224.0.0.0/4'
uci set firewall.@rule[-1].family='ipv4'
uci set firewall.@rule[-1].target='ACCEPT'
uci commit firewall
fw4 reload
```

最后把临时的 nft 规则删掉（否则和 UCI 规则重复计数）：

```sh
nft -a list chain inet fw4 input_wan | grep IPTV-MCAST-TEST
nft delete rule inet fw4 input_wan handle <HANDLE>
```

> ImmortalWrt 的 nft 对语法很挑：`position 1`、`before handle N` 都可能报错，
> 「按 handle 定位」是最稳的写法。

### 步骤 3：配置 udpxy

`/etc/config/udpxy`：

```
config udpxy
	option disabled '0'
	option respawn '1'                  # 崩溃自动拉起
	option status '1'
	option port '4022'
	option bind '192.168.1.1'           # 写 IP，不要写 br-lan
	option source 'eth1'                # 收组播的物理口
	option log_file '/var/log/udpxy'    # 有 -v 就必须有它，否则起不来
	option buffer_size '131072'         # 4K 台给小了会花屏
	option max_clients '10'
```

```sh
/etc/init.d/udpxy enable
/etc/init.d/udpxy restart
ps | grep udpxy
logread | tail -20                      # 起不来先看这里
```

> **坑**：init 脚本带 `-v`（verbose）时如果没配 `log_file`，udpxy 会启动失败，
> 而且日志里看不出原因。`-v` 和 `-l` 必须成对出现。

### 步骤 4：验证

```sh
# 在路由器上
curl -s --max-time 3 -o /tmp/t.ts "http://192.168.1.1:4022/udp/239.4.77.1106"
ls -l /tmp/t.ts
python3 -c "d=open('/tmp/t.ts','rb').read(); print(len(d), hex(d[0]))"
# 期望：几 MB，0x47

# 在 LAN 内的其他设备上（这一步才算真正通了）
curl -s --max-time 3 -o /dev/null -w '%{size_download}\n' \
     "http://192.168.1.1:4022/udp/239.4.77.1106"
```

两处都要测：路由器本机通、LAN 内其他设备也通，才算完成。

---

## 四、排障决策树：udpxy 起来但 0 字节

这是本项目耗时最长的问题。按这个顺序排查，**别跳步**：

```
curl 拿到 0 字节
├─ tcpdump -i eth1 -nn 'net 224.0.0.0/4' 能看到包吗？
│   ├─ 看不到
│   │   ├─ 光猫没泛洪 / 该频道未下发 → 换一个已知能用的地址再试
│   │   ├─ eth1 不对 → ip link 确认哪个口接的光猫
│   │   └─ IGMP 没发出去 → 检查辅助 IP 是否生效（ip addr show eth1）
│   └─ 能看到 → 继续
├─ 防火墙 input 链放行了吗？→ 这是 90% 的原因
│   nft list chain inet fw4 input_wan | grep 224.0.0.0
├─ udpxy 的 -source 是 eth1 吗？配错成 br-lan 就收不到
├─ rp_filter 是否为 1？→ sysctl net.ipv4.conf.eth1.rp_filter
└─ udpxy 日志有没有 bind/membership 失败？→ cat /var/log/udpxy
```

**判断依据**：`tcpdump` 在 netfilter **之前**，socket / udpxy 在**之后**。
所以「抓包有、应用收不到」几乎一定是 netfilter（防火墙）丢的。

### 其他容易误判的因素

| 怀疑对象 | 怎么验证 | 结论 |
|---|---|---|
| VLAN 标签 | `tcpdump -i eth1 -e` 看 ethertype 是不是 0x0800 | 多数情况是裸 IPv4，不需要建 VLAN 子接口 |
| 混杂模式 | 开混杂模式再抓 | 与收不到无关，别浪费时间 |
| 网卡不通 | `ping` 光猫 | 能 ping 通不代表能收组播 |

---

## 五、固化：让它在重启和重拨后依然有效

三处都要写，缺一处就会出现「今天好、明天坏」：

**1. `/etc/rc.local`**（开机执行）

```sh
ip addr show dev eth1 2>/dev/null | grep -q '192.168.1.5/24' \
	|| ip addr add 192.168.1.5/24 dev eth1 2>/dev/null
ip route show 239.0.0.0/16 dev eth1 2>/dev/null | grep -q . \
	|| ip route add 239.0.0.0/16 dev eth1 2>/dev/null
```

**2. `/etc/hotplug.d/iface/50-iptv-relay`**（PPPoE 重拨时执行）

内容与上面完全一致，但要加事件过滤：

```sh
[ "$ACTION" = "ifup" ] || exit 0
[ "$INTERFACE" = "wan" ] || exit 0
# 下面同上
```

> 没有这个 hook 的典型症状：路由器重启后能看，某天运营商踢了一次线，
> 网页打得开、点频道不出画——因为辅助 IP 和路由随接口重拨丢了。

**3. UCI 防火墙规则**（`fw4 reload` 后自动重建，见步骤 2）

三处的共同要求：**幂等**（先查再加）。重复执行不能报错、不能重复添加。

---

## 六、把网页也放到路由器上（nginx）

只做转发的话，网页可以放在任何机器上（甚至本地文件）。
但把网页也放路由器有个明显好处：**同源**，`/udp/...` 是相对路径，不用管跨域和 IP 变化。

```sh
# 装 nginx（新版是 apk）
apk add nginx
mkdir -p /www/iptv
# 把 web/ 下的文件 scp 上来
```

`/etc/nginx/nginx.conf` 关键配置（全文见 [router/nginx.conf](../router/nginx.conf)）：

```nginx
server {
    listen 8080;
    root /www/iptv;

    location /udp/ {
        proxy_pass http://192.168.1.1:4022;
        proxy_buffering off;        # 直播的命门，必须关
        proxy_cache off;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_read_timeout 3600s;
    }
}
```

三个要点：

- `proxy_buffering off`：开着的话 nginx 会攒一段再吐，直播变成「延迟几十秒的录像」。
- 超时要长：4K 台换台要 4~8 秒才出 I 帧，超时短了直接 504。
- `access_log off`：直播流量大，日志写 flash 会加速闪存磨损（UBIFS 设备尤其注意）。

---

## 七、容量与安全

**带宽**：一个 1080p 台约 4~8 Mbps，4K 台 30~40 Mbps。
路由器转发是纯内存拷贝，家里 2~3 台同时看（含 1 台 4K）对现代软路由毫无压力
（实测 load average 0.01，内存占用 150MB/488MB）。

**并发**：`max_clients` 按同时观看设备数设。udpxy 是按需起进程的，没人看就不占资源。

**安全**：

- `bind` 写 LAN IP，不要写 `0.0.0.0`；不要做端口映射到公网。
- 这个服务没有任何认证，暴露到公网等于把电视信号公开。
- 如果需要外出看，走 VPN 回家，不要直接开端口。

---

## 八、换台慢是正常的

从点频道到出画 3~8 秒，属于方案固有开销，不是配置问题：

```
IGMP 重新加组 → 等下一个 I 帧（H.265 的 GOP 可能 4~8 秒）
→ 剥 RTP 头 → 客户端解码起播
```

机顶盒之所以「秒开」，是因为它常驻组播 + 预缓冲 + 硬解。
软件方案能做的优化：

- 播放器端减少缓冲（mpegts.js 的 `liveBufferLatencyChasing`）；
- 换台时保留上一帧画面 / 显示提示卡，不要露黑屏（见 [06-web.md](06-web.md)）；
- 常用频道做「预连接」（进阶，收益有限，不建议一开始就做）。

---

## 九、回退

改动前先备份，出问题三分钟回滚：

```sh
cp /etc/config/firewall /etc/config/firewall.bak.iptv
cp /etc/config/udpxy     /etc/config/udpxy.bak.iptv
cp /etc/rc.local         /etc/rc.local.bak.iptv

# 回退
cp /etc/config/firewall.bak.iptv /etc/config/firewall
fw4 reload
/etc/init.d/udpxy restart
```

> 生产网络上做任何临时改动（`ifdown wan`、改防火墙），都要**当场**确认恢复。
> 本项目有一次 `ifdown wan` 后恢复命令被打断，导致一度全家断网。
