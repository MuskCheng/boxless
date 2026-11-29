#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
将我方频道名映射到 EPG channel id，并统计覆盖率。
EPG 源：任意 XMLTV 文件，先下载到 tools/../epg_source.xml
输出 web/epg_map.json: {我方频道名: epg_channel_id}
"""
import re, json, os

BASE = os.path.dirname(os.path.abspath(__file__))
XML = os.path.join(BASE, 'epg_source.xml')   # 或 set EPG_XML
CHANNELS = os.path.join(BASE, 'channels.json')
OUT = os.path.join(BASE, 'epg_map.json')

x = open(XML, encoding='utf-8').read()

# 建立 EPG channel id -> 所有 display-name
epg = {}
for m in re.finditer(r'<channel id="([^"]+)">(.*?)</channel>', x, re.S):
    cid = m.group(1)
    names = re.findall(r'<display-name[^>]*>([^<]+)</display-name>', m.group(2))
    epg[cid] = names

# 我方频道
chs = json.load(open(CHANNELS, encoding='utf-8'))

def norm(s):
    s = s.upper()
    s = re.sub(r'[\s\-－—_]', '', s)
    return s

# 手动特例映射（我方频道名 -> epg id）
manual = {
    'CGTN中国国际新闻': 'cgtnyingyu',
    'CGTN英语': 'cgtnyingyu', 'CGTN英文记录': 'cgtnjilu',
    'CGTN俄语': 'cgtneyu', 'CGTN法语': 'cgtnfayu',
    'CGTN西班牙语': 'cgtnxiyu', 'CGTN阿拉伯语': 'cgtnalayu',
    'CCTV9记录': 'CCTV9',
    '湖南金鹰纪实': 'jinyingjishi',
    '新疆兵团卫视': 'bingtuanweishi',
    '凤凰中文': 'fenghuangzhongwen', '凤凰资讯': 'fenghuangzixun',
    'IPTV少儿动画': 'iptvshaoerdonghua',
    'IPTV魅力时尚': 'iptvmeilishishang',
    'IPTV热播剧场': 'iptvrebojuchang',
    '热播剧场': 'iptvrebojuchang',
    '古装剧场': 'guzhuangjuchang',
    '少儿动画': 'iptvshaoerdonghua',
    '魅力时尚': 'iptvmeilishishang',
    # 'XXTV1本地卫视': 'xxweishi',   # 示范：自动匹配失败的本地台，手动补一条最省事
}

result = {}
unmatched = []
for c in chs:
    name = c['name']
    cid = None
    if name in manual:
        cid = manual[name]
    else:
        # CCTV 数字台（含 CCTV5+）
        m = re.match(r'^(CCTV)(\d+\+?)', name, re.I)
        if m:
            key = 'CCTV' + m.group(2)
            if key in epg: cid = key
        # 卫视：提取 xx卫视 / xx 卫星频道
        if not cid and '卫视' in name:
            core = re.sub(r'^[A-Z]{2,6}TV\d*', '', name).strip()
            core = re.sub(r'^\d+', '', core)  # 去 HNTV 数字
            # 取 '卫视' 前的核心词
            base = core.split('卫视')[0]
            base = re.sub(r'^\d+', '', base)
            if base:
                cand = norm(base) + 'weishi'
                if cand in epg: cid = cand
            # 全名匹配 display-name
            if not cid:
                for k, names in epg.items():
                    for nm in names:
                        if norm(base) and norm(base) in norm(nm):
                            cid = k; break
                    if cid: break
        # 4K 频道 -> 对应卫视台（节目单复用标清）
        if not cid and '4K' in name.upper():
            base = name.upper().replace('4K','')
            for k, names in epg.items():
                for nm in names:
                    if norm(base) in norm(nm):
                        cid = k; break
                if cid: break
    if cid and cid in epg:
        result[name] = cid
    else:
        unmatched.append(name)

json.dump(result, open(OUT,'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('匹配成功: %d / %d' % (len(result), len(chs)))
print('\n匹配明细:')
for k,v in result.items():
    print('  %-22s -> %s (%s)' % (k, v, epg[v][0]))
print('\n未匹配 %d 个:' % len(unmatched))
print('  ' + ', '.join(unmatched))
