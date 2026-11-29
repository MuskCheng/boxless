# 10 · 运维：让它能安静地跑一年

目标：装完之后不需要天天管，但出问题时能快速定位、快速回退。

这一节的东西看起来琐碎，但决定了这套系统是「一个周末的玩具」还是「家里真的在用」。

> **Agent 执行卡**
>
> - **目标**：装完不用天天管，出问题能 5 分钟定位、能回退
> - **输入**：已跑通的系统 → **产出**：cron 任务、节目单看门狗、备份、月度巡检清单
> - **通过判据**：`crontab -l | grep -c iptv` ≥3；第九节 6 条巡检命令全部正常
> - **踩坑先看**：**不要为了 IPTV 动 IPv6**；闪存坏节点会让 cron 静默停摆；改配置前先备份
> - **需用户确认**：是——写 cron 与重启路由器前都要先问

---

## 一、路由器上到底跑了什么

```
/etc/config/udpxy          组播 → HTTP         开机自启 + respawn
/etc/nginx/nginx.conf      网页 + /udp/ 反代    开机自启
/etc/rc.local              辅助 IP + 组播路由   开机执行
/etc/hotplug.d/iface/50-iptv-relay   WAN 重拨时补配置
/etc/config/firewall       放行组播 UDP（UCI 规则）
/etc/crontabs/root         节目单刷新 + 看门狗
/www/iptv/                 网页、频道数据、EPG、台标
```

一眼看全状态：

```sh
ps | grep -E "nginx|udpxy|crond" | grep -v grep
ls -l /www/iptv/epg.json          # 看 mtime 判断节目单是否在更新
ip addr show dev eth1 | grep 192.168.1.5
ip route | grep 239.0
nft list chain inet fw4 input_wan | grep 224.0.0.0
```

这五条命令覆盖了 90% 的故障面。

---

## 二、定时任务

```sh
# /etc/crontabs/root
# 每天凌晨刷节目单
20 4 * * *   /usr/bin/python3 /www/iptv/epg_fetch.py >/dev/null 2>&1

# 每 30 分钟检查节目单是否过期，过期就补跑
*/30 * * * * /bin/sh /www/iptv/epg_watch.sh

# 每周日凌晨重启一次（清理长期运行的内存碎片，可选）
0 4 * * 0    sync; sleep 2; reboot
```

三个原则：

1. **每个任务都要能被独立验证**。不要写「一串命令用 `&&` 连起来」的任务，
   中间一步失败就整条不跑，且不知道失败在哪。
2. **关键任务配一个看门狗**。cron 本身会挂（本项目真的遇到过 crontab 文件被文件系统损坏），
   看门狗用「文件 mtime」判断，不依赖上一个任务是否成功。
3. **重启类任务要 `sync`**。闪存设备上直接 `reboot` 有丢配置的风险。

验证 cron 真的在跑：

```sh
logread | grep -i cron | tail -5
ls -l /www/iptv/epg.json
```

`crontab -l` 只说明「配置在」，不说明「任务执行了」。

---

## 三、备份与回退

**改之前先备份**（三分钟的事，能救命）：

```sh
cd /etc
cp config/firewall config/firewall.bak.$(date +%m%d)
cp config/udpxy     config/udpxy.bak.$(date +%m%d)
cp rc.local         rc.local.bak.$(date +%m%d)
cp crontabs/root    crontabs/root.bak.$(date +%m%d)
```

**整套备份**（换设备、刷机前）：

```sh
sysupgrade -b /tmp/backup-$(date +%Y%m%d).tar.gz   # 配置备份
# 或者打包 /www/iptv（网页 + 数据）
tar czf /tmp/iptv-www-$(date +%Y%m%d).tar.gz -C /www iptv
```

**回退**：

```sh
cp /etc/config/firewall.bak.1122 /etc/config/firewall
fw4 reload
/etc/init.d/udpxy restart
/etc/init.d/nginx restart
```

> 备份要放到路由器之外（电脑 / NAS）。放在同一块 flash 上的备份，
> 在文件系统损坏时一起完蛋。

---

## 四、事故复盘：文件系统坏节点

真实发生过一次，值得记下来，因为现象很有欺骗性。

**现象**：

- 页面能打开，点频道有时不出画；
- `dmesg` 持续刷 `UBIFS error (ubi0:0 pid xxx): ubifs_read_node: bad node`；
- 累计 134 个；
- **cron 静默停摆**，节目单停更了好几天（页面上表现为底部一直「加载中」）；
- 部分文件读不出来（`cat` 报 I/O error）。

**判断**：坏节点集中在「已删除文件留下的陈旧索引引用」上——不是硬件坏，是索引树脏了。
证据：坏节点数量随时间只增不减，但每次指向的 inode 都对不上现有文件。

**处置**：干净重启（不改任何配置）：

```sh
sync; sync; sync
reboot -f
```

**结果**：

| 指标 | 重启前 | 重启后 | 18 分钟后再看 |
|---|---|---|---|
| `bad node` 累计 | 134 | 0 | 0 |
| `UBIFS error` | 持续新增 | 0 | 0 |
| 网络 / 服务 | 正常 | 全部 enabled 且运行 | 正常 |

**教训**：

1. 闪存路由器的 `dmesg` 要偶尔看一眼。这类错误不会让系统立刻崩，但会**悄悄吃掉 cron 和配置写入**。
2. 页面「一直加载中」不一定是代码 bug，可能是上游任务根本没在跑。
3. 重启能解决大部分「索引脏了」的问题，`sync` 三遍再重启可降低丢数据风险。
4. 重启后不要只看「能不能上网」，要逐项核对：IPv6 地址、默认路由、odhcpd、各服务、拉流实测。

### 干净重启操作单（可直接复用）

```sh
# 1) 体检
df -h; free -m
ls /etc/config/ | wc -l
for s in nginx udpxy crond dnsmasq network firewall; do
  [ -x /etc/rc.d/S*$s ] && echo "$s enabled" || echo "$s MISSING"
done
nft list ruleset > /tmp/nft.before
ip -6 addr show dev br-lan | grep inet6 > /tmp/ipv6.before
ip -6 route | grep default >> /tmp/ipv6.before

# 2) 重启
sync; sync; sync; reboot -f

# 3) 复核（3 分钟后）
uptime
dmesg | grep -c "bad node"
cat /tmp/ipv6.before
ip -6 addr show dev br-lan | grep inet6
ip -6 route | grep default
ps | grep -E "nginx|udpxy|crond"
curl -s --max-time 3 -o /tmp/t.ts "http://127.0.0.1:4022/udp/239.4.77.1106"
head -c 1 /tmp/t.ts | hexdump    # 应该是 47
ls -l /www/iptv/epg.json
```

---

## 五、别为了 IPTV 动 IPv6

这条单独拿出来说，因为它是最容易「顺手」造成的自伤。

**背景**：很多家庭网络里，IPv6 承担着别的事——NAS 的公网访问、DDNS、远程桌面。
IPTV 转发**完全不需要 IPv6**：组播是 IPv4，udpxy 是 IPv4，nginx 监听在 LAN。

**所以**，排障时千万不要为了「排除变量」去：

- 关 `dhcp.lan.ra` / `dhcp.lan.dhcpv6`；
- 加「拒绝 LAN → WAN IPv6 转发」的规则；
- 拦 ICMPv6（RA/RS）；
- 停 `odhcpd`；
- 关 WAN6 / 取消 PD 前缀。

这些改动**对 IPTV 问题没有任何帮助**，但会让家里的 IPv6 立刻塌掉，
而且很容易忘了改回来（本项目真的发生过：为排查一个和 IPv6 无关的问题关掉了 LAN RA，
结果几天后全家 IPv6 失联，NAS 的公网访问一起挂）。

排障时先问自己：**这个改动，和「组播进不来」有因果关系吗？** 没有就别动。

---

## 六、变更纪律

| 规则 | 原因 |
|---|---|
| 改之前先备份 | 三分钟换三小时 |
| 临时改动当场记下来，并当场恢复 | 「一会再改回来」= 永远不会 |
| 生产网络上不要 `ifdown wan` 做实验 | 一次中断命令被打断，全家断网 |
| 先在运行态验证，再写持久化配置 | 出问题时重启即恢复，不留坏配置 |
| 一次只改一个变量 | 否则出问题不知道是哪个改的 |
| 改完立刻端到端验证，而不是看进程在不在 | `ps` 有进程 ≠ 能出画 |

---

## 七、容量：什么时候该考虑搬家

三个指标，正常值参考：

| 指标 | 正常 | 说明 |
|---|---|---|
| load average | < 0.5 | 转发是内存拷贝，几乎不吃 CPU |
| 内存 | < 50% | udpxy 按需起进程，没人看不占资源 |
| 并发客户端 | ≤ `max_clients` | 每个客户端一份转发 |

本案例实测（2~3 台同时看，含 1 台 4K）：load 0.01、内存 150MB/488MB。
**路由器完全没压力，不需要为性能搬家。**

如果确实想搬到 NAS 上的 Docker（为了统一维护 / 备份），先验证一个决定性问题：

```sh
# 在 NAS 上主动加组，看能不能收到
python3 verify_mcast.py cand.txt <NAS的IP>
```

- 能收到 → 可以搬，把 udpxy 和 nginx 都放 NAS；
- 收不到（很常见，因为 NAS 不在组播域） → **udpxy 必须留在路由器**，
  只能把网页和 EPG 搬走，并用 nginx 反代回路由器。

这个判断必须在动手前做完，否则会白折腾一轮。

---

## 八、日志与闪存寿命

路由器用的是 flash（UBIFS / JFFS2），写入寿命有限。三条措施：

1. **nginx `access_log off`**：直播流量大，访问日志能写到每天几十 MB。
2. **udpxy 日志放 `/tmp`**（内存盘），`log_file '/var/log/udpxy'`——`/var` 通常也是 tmpfs。
3. **程序日志写 `/tmp` 不放 `/www`**。

需要长期保留的日志，定期 `logread` 导到外部。

---

## 九、日常巡检（每月一次，5 分钟）

```sh
uptime                                   # 有没有意外重启
dmesg | grep -ic "error\|bad node"       # 闪存/驱动错误
df -h /overlay                           # 空间够不够
ls -l /www/iptv/epg.json                 # 节目单更新时间
ps | grep -c udpxy                       # 转发还在
curl -s -o /dev/null -w '%{size_download}\n' --max-time 3 \
     http://127.0.0.1:4022/udp/239.4.77.1106   # 拉流是否正常
```

频道失效的处理流程见 [03-channels.md](03-channels.md) 第六节。
出现「某个台一直转圈」：先用 curl 确认是不是源没了（`size_download = 0`），
再决定是换地址还是删掉——不要一上来就怀疑播放器。
