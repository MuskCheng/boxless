#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成电视盒子（Android TV / Kodi / TiviMate 等）使用的 M3U 播放列表。

特性：
- tvg-id 用我方频道名，与 epg.xml 的 <channel id> 一一对应，节目单可直接关联
- tvg-logo 指向路由器上的本地台标，盒子端可显示台标
- group-title 按网页的五大分组（央视/卫视/超高清/地方/专题影视）
- 头部声明 x-tvg-url，多数播放器导入后自动关联节目单

用法：python gen_box_m3u.py
输出：output/iptv-box.m3u
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
CH_FILE = os.path.join(HERE, 'channels.json')
LOGO_DIR = os.path.join(HERE, 'logo')
OUT = os.path.join(HERE, '..', 'output', 'iptv-box.m3u')

HOST = os.environ.get('IPTV_HOST', '192.168.1.1')   # 换成你的路由器 LAN IP
STREAM_BASE = 'http://%s:4022' % HOST      # 直连 udpxy，少一层代理
WEB_BASE = 'http://%s:8080' % HOST         # 台标与 EPG 走 nginx

GROUP_ORDER = ['央视', '卫视', '超高清', '地方', '专题影视']


def main():
    channels = json.load(open(CH_FILE, encoding='utf-8'))
    have_logo = {n[:-4] for n in os.listdir(LOGO_DIR) if n.endswith('.png')}

    # 按预设分组顺序输出，未列出的分组追加在末尾
    groups = list(GROUP_ORDER)
    for c in channels:
        if c.get('group') not in groups:
            groups.append(c.get('group'))

    lines = ['#EXTM3U x-tvg-url="%s/epg.xml"' % WEB_BASE]
    n = 0
    for g in groups:
        for c in channels:
            if c.get('group') != g:
                continue
            name = c['name']
            url = STREAM_BASE + c['url']
            attrs = [
                'tvg-id="%s"' % name,
                'tvg-name="%s"' % name,
            ]
            logo = c.get('logo')
            if logo and logo in have_logo:
                attrs.append('tvg-logo="%s/logo/%s.png"' % (WEB_BASE, logo))
            attrs.append('group-title="%s"' % g)
            lines.append('#EXTINF:-1 %s,%s' % (' '.join(attrs), name))
            lines.append(url)
            n += 1

    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + '\n')

    print('生成 %s：%d 个频道，%d 行，%d 字节'
          % (os.path.abspath(OUT), n, len(lines), os.path.getsize(OUT)))
    print('分组顺序：' + ' / '.join(groups))


if __name__ == '__main__':
    main()
