# 路由器侧配置

按顺序落到 OpenWrt 上。每一步的「为什么」和验证命令见 [../docs/02-relay.md](../docs/02-relay.md)。

| 文件 | 放到哪里 | 作用 |
|---|---|---|
| `etc-config-udpxy` | `/etc/config/udpxy` | 组播 → HTTP（:4022） |
| `firewall-rule.uci` | 追加到 `/etc/config/firewall` | 放行 wan 入站组播 UDP |
| `rc.local.snippet` | 追加到 `/etc/rc.local` | 补辅助 IP + 组播路由（开机） |
| `50-iptv-relay` | `/etc/hotplug.d/iface/50-iptv-relay`（`chmod +x`） | PPPoE 重拨后补回配置 |
| `nginx.conf` | `/etc/nginx/nginx.conf` | 网页 + `/udp/` 反代（:8080） |
| `allow-mcast.nft` | 不落地，仅临时调试用 | 手敲 nft 的参考写法 |

## 一次性部署

```sh
R=root@192.168.1.1

scp etc-config-udpxy   $R:/etc/config/udpxy
scp nginx.conf         $R:/etc/nginx/nginx.conf
scp 50-iptv-relay      $R:/etc/hotplug.d/iface/50-iptv-relay

ssh $R 'chmod +x /etc/hotplug.d/iface/50-iptv-relay
        cat >> /etc/config/firewall <<EOF

config rule
	option name '"'"'Allow-IPTV-Multicast'"'"'
	option src '"'"'wan'"'"'
	option proto '"'"'udp'"'"'
	option dest_ip '"'"'224.0.0.0/4'"'"'
	option family '"'"'ipv4'"'"'
	option target '"'"'ACCEPT'"'"'
EOF
        cat /etc/rc.local.snippet >> /etc/rc.local   # 需先把 snippet 传上来
        fw4 reload
        /etc/init.d/udpxy enable
        /etc/init.d/udpxy restart
        /etc/init.d/nginx enable
        /etc/init.d/nginx restart'
```

## 部署前必须改的地方

| 位置 | 改成什么 |
|---|---|
| `etc-config-udpxy` → `bind` | 你的路由器 LAN IP |
| `etc-config-udpxy` → `source` | 收组播的物理口（一般 `eth1`） |
| `rc.local.snippet` / `50-iptv-relay` → `192.168.1.5/24` | 光猫网段里一个没被占用的地址 |
| `rc.local.snippet` / `50-iptv-relay` → `239.0.0.0/16` | 你的运营商组播段 |
| `nginx.conf` → `proxy_pass` | 改成 `http://<路由器IP>:4022` |

## 验证

```sh
# 在路由器上
curl -s --max-time 3 -o /tmp/t.ts "http://127.0.0.1:4022/udp/239.4.77.1106"
head -c 1 /tmp/t.ts | hexdump -C        # 47

# 在 LAN 内的设备上
curl -o /dev/null -w '%{size_download}\n' --max-time 3 \
     "http://192.168.1.1:4022/udp/239.4.77.1106"
```

两处都通，转发层就完成了。
