#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""并发验证组播地址是否可用（主动 IGMP 加组，不要指望被动抓包）。

用法:
    python verify_mcast.py cand.txt 192.168.1.3
    python verify_mcast.py your.m3u 192.168.1.3 --json verified.json

    cand.txt  每行一个 239.x.x.x:端口（# 开头为注释）
              也可以直接传 m3u / m3u8 / 任何含
              http://网关:4022/udp/239.x.x.x:端口 的文本，
              脚本会自动抽出最后一个 IP:端口 并去重
    第二个参数 收组播那块网卡的 IP（必须显式指定，否则 IGMP 可能从错误网卡发出）
               不知道就填 0.0.0.0，脚本会用默认路由的源地址

判断标准: 等待期内收到 >= 10 个包，且首字节是 0x47（裸 TS）或偏移 12 是 0x47（RTP 封装）。
退出码: 0 = 至少一条可用，1 = 一条都没有（Node/CI 里可以直接判断）。

注意: 脚本必须跑在「能收到组播」的机器上——路由器本身，或接在同一组播域的机器。
      不要在电脑上对着公网地址乱扫，只验证你自己清单里的地址。
"""
import argparse
import json
import re
import socket
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor

MIN_PKTS = 10
MAX_PKTS = 200

# 从一行里捞出最后一个 IPv4:端口。
# 同时兼容三种写法：239.1.1.1:1234、udp://@239.1.1.1:1234、
# http://192.168.1.1:4022/udp/239.1.1.1:1234（m3u 常见）
ADDR_RE = re.compile(r'(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})')


def parse_targets(path):
    """读清单，返回去重后的 'IP:端口' 列表。支持 m3u 与纯文本。"""
    seen, out = set(), []
    with open(path, encoding='utf-8-sig') as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith('#'):
                continue
            hits = ADDR_RE.findall(line)
            if not hits:
                continue
            ip, port = hits[-1]           # 取最后一个，避开 http://网关:4022 这种前缀
            target = '%s:%s' % (ip, port)
            if target not in seen:
                seen.add(target)
                out.append(target)
    return out


def check(target, iface_ip, wait):
    """返回 (target, ok, msg, detail)"""
    ip, port = target.rsplit(':', 1)
    port = int(port)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(('', port))                      # 绑定端口，组播才会送到这里
    except OSError as e:
        s.close()
        return target, False, 'bind: %s' % e, {}

    # 关键：mreq = 组播地址 + 本机接口地址，两个都要 inet_aton
    try:
        mreq = struct.pack('4s4s', socket.inet_aton(ip), socket.inet_aton(iface_ip))
        s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
    except OSError as e:
        s.close()
        return target, False, 'join: %s' % e, {}

    s.settimeout(wait)
    got, total, first = 0, 0, b''
    t0 = time.time()
    try:
        while got < MAX_PKTS:
            data = s.recv(65535)
            if not first:
                first = data
            got += 1
            total += len(data)
    except socket.timeout:
        pass
    finally:
        try:
            s.setsockopt(socket.IPPROTO_IP, socket.IP_DROP_MEMBERSHIP, mreq)
        except OSError:
            pass
        s.close()

    if first[:1] == b'\x47':
        kind = 'bare'
    elif len(first) > 12 and first[12:13] == b'\x47':
        kind = 'rtp'
    else:
        kind = 'unknown'

    ok = got >= MIN_PKTS and kind in ('bare', 'rtp')
    detail = {
        'target': target,
        'packets': got,
        'bytes': total,
        'kind': kind,
        'elapsed': round(time.time() - t0, 2),
    }
    msg = '%4d pkt / %8.1f KB / %s' % (got, total / 1024.0, kind)
    return target, ok, msg, detail


def main():
    ap = argparse.ArgumentParser(description='并发验证组播地址')
    ap.add_argument('candidates', help='候选清单，每行 239.x.x.x:端口')
    ap.add_argument('iface_ip', nargs='?', default='0.0.0.0',
                    help='收组播网卡的 IP（默认 0.0.0.0 = 让系统选）')
    ap.add_argument('--json', dest='json_out', help='把可用条目写到 JSON')
    ap.add_argument('--wait', type=float, default=3.0, help='每条等待秒数（默认 3）')
    ap.add_argument('--workers', type=int, default=4,
                    help='并发数（默认 4，开太大容易出现假阴性）')
    a = ap.parse_args()

    targets = parse_targets(a.candidates)
    if not targets:
        print('清单里没解析出任何组播地址: %s' % a.candidates)
        return 1

    good, results = [], []
    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        for target, ok, msg, detail in ex.map(
                lambda t: check(t, a.iface_ip, a.wait), targets):
            print(('OK   ' if ok else 'FAIL ') + target.ljust(24) + msg)
            results.append(dict(detail, ok=ok))
            if ok:
                good.append(target)

    print('\n可用 %d / %d' % (len(good), len(targets)))
    if a.json_out:
        with open(a.json_out, 'w', encoding='utf-8') as f:
            json.dump({
                'source': a.candidates,
                'iface_ip': a.iface_ip,
                'checked_at': time.strftime('%Y-%m-%dT%H:%M:%S'),
                'verified': good,
                'detail': results,
            }, f, ensure_ascii=False, indent=2)
        print('已写入 %s' % a.json_out)
    return 0 if good else 1


if __name__ == '__main__':
    sys.exit(main())
