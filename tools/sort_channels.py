#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""频道排序 + 分组 + 二级子分组 + 注入台标。

输入：gen_channels.py 产出的基础 channels.json（只有 name/group/url）+ logo 映射表
输出：带 group/sub/logo 的 channels.json（前端直接吃）

分组策略（可改 ORDER）：
    央视 -> 卫视 -> 超高清 -> 地方(按距本地远近) -> 专题影视

为什么地方台要按距离排：IPTV 里地市县台动辄三四十个，观众 90% 的时间只看
「自己所在市 + 临近几个县」的那几个台。按距离从近到远排，最常看的就在最上面，
不用在长列表里翻。

用法：
    python sort_channels.py channels_base.json logo_map.json channels.json
"""
import json
import re
import sys

ORDER = ['央视', '卫视', '超高清', '地方', '专题影视']

# 地名 -> 距「本地」直线距离(km)。第一项距离填 0，就是用户所在的城市。
# 改这里的时候记得把下面 LOCAL_TAG 里的台名前缀一起改（例：'BTV' 对应北京台）。
DIST = {
    '北京': 0, '廊坊': 55, '天津': 110, '保定': 140, '张家口': 180,
    '唐山': 180, '承德': 200, '石家庄': 265, '沧州': 210, '衡水': 250,
    '秦皇岛': 290, '邢台': 380, '邯郸': 420,
}

# 本地台的台名/呼号前缀：这些前缀的频道一律归到「地方」组
LOCAL_TAG = ('BTV', 'BJTV', '区台', '县台')

# 4K 台名单。不写也行，名字里带 4K 的会自动进「超高清」
UHD_NAMES = {
    '东方卫视4K', '北京卫视4K', '四川卫视4K', '山东卫视4K', '广东卫视4K',
    '江苏卫视4K', '浙江卫视4K', '深圳卫视4K', '湖南卫视4K', 'CCTV4K',
}

LOCAL_KW = tuple(DIST.keys()) + LOCAL_TAG


def classify(name):
    """纯按频道名判定大类，兼容新旧输入。"""
    if '4K' in name.upper() or name in UHD_NAMES:
        return '超高清'
    if re.match(r'^(CCTV|CGTN|CETV|BRTV)', name):
        return '央视'
    if name.endswith('卫视') or '卫视' in name or name.startswith(('HNTV', 'ZJTV')):
        return '卫视'
    if any(k in name for k in LOCAL_KW):
        return '地方'
    return '专题影视'


def subgroup(name, grp):
    """二级子分组：前端可以两级折叠，一屏放得下更多台。"""
    if grp == '央视':
        if name.startswith('CGTN'):
            return 'CGTN 国际'
        if name.startswith('CCTV'):
            return 'CCTV 频道'
        return '其他央视'
    if grp == '卫视':
        if name.endswith('卫视'):
            return '省级卫视'
        return '省级频道'
    if grp == '超高清':
        return '4K 超高清'
    if grp == '地方':
        # 地方组保持「由近到远」的连续序列，不拆子组
        return ''
    if grp == '专题影视':
        if any(k in name for k in ('CHC', '剧场', '电影', '谍战')):
            return '电影剧场'
        if any(k in name for k in ('少儿', '卡通', '动画', '早教')):
            return '少儿卡通'
        if any(k in name for k in ('CETV', '教育', '国学', '军事', '地理')):
            return '教育文化'
        return '生活娱乐'
    return ''


def cctv_key(name):
    """央视数字序：CCTV1,2,...,5,5+,6...；CCTV5+ 紧跟 CCTV5。"""
    m = re.match(r'^CCTV(\d+)(\+?)', name)
    if m:
        return (0, int(m.group(1)), 1 if m.group(2) else 0, name)
    return (1, 0, 0, name)          # CGTN / CETV / BRTV 排最后


def local_distance(name):
    for k, d in DIST.items():
        if k in name:
            return d
    return 500                       # 认不出来的地方台丢到最后


def main():
    if len(sys.argv) < 4:
        print(__doc__)
        sys.exit(1)
    ch_path, logo_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    channels = json.load(open(ch_path, encoding='utf-8'))
    logo_map = json.load(open(logo_path, encoding='utf-8'))

    groups = {g: [] for g in ORDER}
    for ch in channels:
        name = ch['name']
        g = classify(name)
        groups[g].append({
            'name': name,
            'url': ch['url'],
            'logo': logo_map.get(name) or '',
            'group': g,
            'sub': subgroup(name, g),
        })

    groups['央视'].sort(key=lambda x: cctv_key(x['name']))
    groups['地方'].sort(key=lambda x: local_distance(x['name']))

    out = []
    for g in ORDER:
        out.extend(groups[g])

    json.dump(out, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    print('TOTAL', len(out))
    for g in ORDER:
        print('===', g, len(groups[g]))
        subs = {}
        for it in groups[g]:
            subs.setdefault(it['sub'], []).append(it['name'])
        for s, names in subs.items():
            print('  [%s] %d' % (s or '-', len(names)))
            print('     ' + ' | '.join(names))


if __name__ == '__main__':
    main()
