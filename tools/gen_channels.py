#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 udpxy 版 M3U 转成网页用的 channels.json（URL 改为同源相对路径 /udp/...）"""
import json
import re
import sys

def parse_m3u(path):
    channels = []
    name = None
    group = None
    with open(path, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line.startswith('#EXTINF'):
                m_name = re.search(r'tvg-name="([^"]*)"', line)
                m_group = re.search(r'group-title="([^"]*)"', line)
                name = m_name.group(1) if m_name else None
                group = m_group.group(1) if m_group else '未分组'
                if not name and ',' in line:
                    name = line.rsplit(',', 1)[1]
            elif line and not line.startswith('#') and name:
                # http://192.168.1.1:4022/udp/239.0.5.70:1380  ->  /udp/239.0.5.70:1380
                m = re.search(r'(/udp/\d+\.\d+\.\d+\.\d+:\d+)', line)
                url = m.group(1) if m else line
                channels.append({'name': name, 'group': group, 'url': url})
                name = None
                group = None
    return channels

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print('用法: python gen_channels.py <udpxy版.m3u> [输出.json]')
        print('提示: m3u 里必须是 http://网关:4022/udp/组播IP:端口 这种 udpxy 形式，')
        print('      脚本会把前缀切掉，只留 /udp/... 让网页走同源反代。')
        sys.exit(1)
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else 'channels.json'
    chs = parse_m3u(src)
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(chs, f, ensure_ascii=False, indent=1)
    groups = {}
    for c in chs:
        groups[c['group']] = groups.get(c['group'], 0) + 1
    print('channels:', len(chs))
    for g, n in sorted(groups.items(), key=lambda x: -x[1]):
        print('  %s: %d' % (g, n))
