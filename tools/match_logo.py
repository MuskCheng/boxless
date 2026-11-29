#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 channels.json 的频道名智能匹配到 tvlogo 仓库的台标文件名，输出 logo 映射表。

三级策略：精确 -> 归一化精确 -> 剥离通用词后包含匹配；都失败再查下面的 MANUAL 手工表。
MANUAL 里的 key 是「我方频道名」，value 是台标文件名（不含 .png），None 表示没台标、前端用文字兜底。

用法: python match_logo.py channels.json tv_names.txt logo_map.json
logo_map.json 形如 {"CCTV1综合": "CCTV1", "湖南卫视": "湖南卫视", ...}
value 为 null 表示未匹配到。
"""
import json
import re
import sys

# 手动别名：频道名 -> 台标文件名（处理自动匹配搞不定的情况）
MANUAL = {
    # 央视
    'CCTV1综合': 'CCTV1', 'CCTV2财经': 'CCTV2', 'CCTV3综艺': 'CCTV3',
    'CCTV4中文国际': 'CCTV4', 'CCTV4中文国际欧洲': 'CCTV4欧洲', 'CCTV4中文国际美洲': 'CCTV4美洲',
    'CCTV5体育': 'CCTV5', 'CCTV5+体育赛事': 'CCTV5+',
    'CCTV6电影': 'CCTV6', 'CCTV7国防军事': 'CCTV7', 'CCTV8电视剧': 'CCTV8',
    'CCTV9记录': 'CCTV9', 'CCTV10科教': 'CCTV10', 'CCTV11戏曲': 'CCTV11',
    'CCTV12社会与法': 'CCTV12', 'CCTV13新闻': 'CCTV13', 'CCTV14少儿': 'CCTV14',
    'CCTV15音乐': 'CCTV15', 'CCTV17农业农村': 'CCTV17',
    'BRTV纪实科教': None,
    'CGTN中国国际新闻': 'CGTN', 'CGTN英语': 'CGTN', 'CGTN英文记录': 'CGTN纪录',
    'CGTN俄语': 'CGTN俄语', 'CGTN法语': 'CGTN法语', 'CGTN西班牙语': 'CGTN西语',
    'CGTN阿拉伯语': 'CGTN阿语',
    # 本地台 / 城市台：台标库里通常没有，写 None 让前端用文字兜底；
    # 如果有，按「我方频道名: 台标文件名」补一行即可
    # 'XXTV1新闻综合': 'XX新闻', 'XXTV2公共频道': None,
    # 4K：用对应卫视台标
    '东方卫视4K': '东方卫视', '北京卫视4K': '北京卫视', '四川卫视4K': '四川卫视',
    '山东卫视4K': '山东卫视', '广东卫视4K': '广东卫视', '江苏卫视4K': '江苏卫视',
    '浙江卫视4K': '浙江卫视', '深圳卫视4K': '深圳卫视', '湖南卫视4K': '湖南卫视',
    '爱上4K': '4K电影',
    # 地方台：库里无对应台标，用文字兜底
    '本地文旅': None, '本地新闻综合': None, '本地科教': None,
    # 专题/少儿/电影/其他：尽量靠通用规则，这里列特例
    'CETV1中国教育': 'CETV1', 'CETV2中国教育': 'CETV2', 'CETV4中国教育': 'CETV4',
    '山东教育卫视': '山东教育卫视', '湖南金鹰纪实': None, '湖南金鹰卡通': '湖南金鹰卡通',
    '北京卡酷少儿': '卡酷少儿', '广东嘉佳卡通': '嘉佳卡通',
    'CHC动作电影': 'CHC动作电影', 'CHC家庭影院': 'CHC家庭影院', 'CHC高清电影': 'CHC高清电影',
    'CETV1中国教育': '中国教育1台', 'CETV2中国教育': '中国教育2台', 'CETV4中国教育': '中国教育4台',
    '新疆兵团卫视': None, '热播剧场': 'IPTV热播剧场', '经典电影': 'IPTV经典电影',
    '少儿动画': 'IPTV少儿动画', '地理': '世界地理', '音乐现场': None,
    'SARFT广电国学频道': None, 'IPTV相声小品': None, 'IPTV法治': None, 'IPTV野外': None,
    'IPTV谍战剧场': None, 'IPTV相声': None,
}

# 频道名里这些后缀/前缀在自动匹配时可剥离
STRIP_WORDS = ['综合', '频道', '卫视', '电视', '电视台', '新闻', '高清', '综合频道',
               '新闻综合', '文旅', '科教', '都市', '生活', '公共', '法治', '戏曲', '电影']


def build_index(names):
    idx = {}
    for n in names:
        idx.setdefault(n, n)
    return idx


def normalize(s):
    return re.sub(r'[\s\-－_.]', '', s).upper()


def auto_match(name, names, idx):
    # 1) 精确
    if name in idx:
        return idx[name]
    # 2) 归一化精确
    nk = normalize(name)
    for n in names:
        if normalize(n) == nk:
            return n
    # 3) 剥离关键词后精确
    core = name
    for w in ['综合', '频道', '电视', '电视台', '高清']:
        core = core.replace(w, '')
    if core in idx:
        return idx[core]
    ck = normalize(core)
    for n in names:
        if normalize(n) == ck:
            return n
    # 4) 提取中文地名 + 台标包含关系
    m = re.match(r'^([\u4e00-\u9fa5]{2,4})(.*)$', name)
    if m:
        prefix = m.group(1)
        for n in names:
            if n.startswith(prefix) and len(n) <= len(name) + 2:
                # 台标是 前缀+短后缀，或者完全等于前缀
                if n == prefix or (len(n) < len(name) and name.startswith(n[:len(prefix)+2])):
                    return n
    return None


def main():
    channels_path, names_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    channels = json.load(open(channels_path, encoding='utf-8'))
    names = [l.strip().split('/')[-1][:-4] for l in open(names_path, encoding='utf-8') if l.strip().endswith('.png')]
    idx = build_index(names)

    result = {}
    matched = 0
    for ch in channels:
        name = ch['name']
        if name in MANUAL:
            logo = MANUAL[name]
        else:
            logo = auto_match(name, names, idx)
        result[name] = logo
        if logo:
            matched += 1

    json.dump(result, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('TOTAL', len(channels), 'MATCHED', matched, 'MISSING', len(channels) - matched)
    print('--- MISSING ---')
    for n, v in result.items():
        if not v:
            print(' ', n)


if __name__ == '__main__':
    main()
