#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
EPG 拉取与转换脚本（运行在 OpenWrt 路由器上）
- 从任意公开 XMLTV 源拉取节目单（把下面的 SRC 换成你自己的源）
- 按 epg_map.json 把我方频道名映射到 EPG channel id
- 输出精简 epg.json 到 /www/iptv/，供网页读取（同源，无跨域）

输出结构:
{
  "updated": "2026-11-22 03:20",
  "source": "xmltv",
  "programs": {
    "CCTV1综合": [
      {"s": 1763766000, "e": 1763766900, "t": "新闻联播", "d": "简介..."},
      ...
    ],
    ...
  }
}
时间戳为 Unix 秒（UTC 基准），前端按浏览器本地时区显示（中国 +8）。
"""
import re, json, os, sys, subprocess, datetime

BASE = '/www/iptv'
MAP_FILE = os.path.join(BASE, 'epg_map.json')
OUT_FILE = os.path.join(BASE, 'epg.json')
# EPG 源：换成你能访问的 XMLTV 地址（.xml 或 .xml.gz 都行）
# 国内常见的公开源多为省级/地市级整理，拉取前请自行确认可访问性与使用条款
SRC = os.environ.get('EPG_SRC', 'https://example.com/guide.xml')
XML_TMP = '/tmp/iptv_epg.xml'
KEEP_DAYS = 3   # 保留未来天数（含当天）

def log(msg):
    print('[epg] ' + str(msg))

def fetch_xml():
    # 优先 gzip 版（更小），失败退回明文
    for url in (SRC + '.gz', SRC):
        try:
            r = subprocess.run(['wget', '-q', '-O', XML_TMP, '--timeout=25', url],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=40)
            if r.returncode == 0 and os.path.getsize(XML_TMP) > 10000:
                data = open(XML_TMP, 'rb').read()
                if data[:2] == b'\x1f\x8b':  # gzip magic
                    import gzip
                    data = gzip.decompress(data)
                log('拉取成功 %s (%d B)' % (url, len(data)))
                return data.decode('utf-8', 'replace')
        except Exception as e:
            log('拉取失败 %s : %s' % (url, e))
    return None

def parse_time(s):
    # '20261122040000 +0000' -> unix 秒
    m = re.match(r'(\d{14})\s*([+-]\d{4})', s)
    if not m:
        return None
    try:
        dt = datetime.datetime.strptime(m.group(1), '%Y%m%d%H%M%S')
        off = m.group(2)
        sign = 1 if off[0] == '+' else -1
        oh, om = int(off[1:3]), int(off[3:5])
        tz = datetime.timezone(sign * datetime.timedelta(hours=oh, minutes=om))
        dt = dt.replace(tzinfo=tz)
        return int(dt.timestamp())
    except Exception:
        return None


def write_xmltv(programs, order, out_path):
    """生成标准 XMLTV 节目单，供电视盒子播放器（TiviMate/Kodi 等）读取。
    channel id 直接使用我方频道名，与 M3U 的 tvg-id 一一对应。"""
    from html import escape as xesc
    TZ = datetime.timezone(datetime.timedelta(hours=8))

    def fmt(ts):
        return datetime.datetime.fromtimestamp(ts, TZ).strftime('%Y%m%d%H%M%S') + ' +0800'

    names = [n for n in order if n in programs]
    for n in programs:
        if n not in names:
            names.append(n)

    parts = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<tv generator-info-name="home-iptv" source-info-name="xmltv">']
    for n in names:
        parts.append('  <channel id="%s"><display-name>%s</display-name></channel>'
                     % (xesc(n), xesc(n)))
    cnt = 0
    for n in names:
        for p in programs[n]:
            parts.append('  <programme start="%s" stop="%s" channel="%s">'
                         % (fmt(p['s']), fmt(p['e']), xesc(n)))
            parts.append('    <title lang="zh">%s</title>' % xesc(p['t']))
            if p.get('d'):
                parts.append('    <desc lang="zh">%s</desc>' % xesc(p['d']))
            parts.append('  </programme>')
            cnt += 1
    parts.append('</tv>')

    tmp = out_path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write('\n'.join(parts) + '\n')
    os.replace(tmp, out_path)
    log('XMLTV 完成：%d 频道 / %d 档 -> %s (%d B)'
        % (len(names), cnt, out_path, os.path.getsize(out_path)))

def main():
    xml = fetch_xml()
    if not xml:
        log('错误：无法获取 EPG 数据，保留旧文件')
        sys.exit(1)

    mp = json.load(open(MAP_FILE, encoding='utf-8'))
    # 反向：epg_id -> [我方频道名...]（多个频道可能共用同一 epg id，如 4K 台）
    rev = {}
    for myname, eid in mp.items():
        rev.setdefault(eid, []).append(myname)

    # 时间下限：本地当天 00:00 往前 6 小时（UTC 时间戳）
    now = datetime.datetime.now(datetime.timezone.utc)
    local_zero = (now - datetime.timedelta(hours=8)).replace(hour=0, minute=0, second=0, microsecond=0)
    min_ts = int(local_zero.timestamp()) - 6 * 3600
    # 时间上限：多留一天余量，覆盖跨夜节目（网页用 3 天，盒子播放器也用得上）
    max_ts = int(local_zero.timestamp()) + (KEEP_DAYS + 1) * 86400

    programs = {}
    # 逐条解析 programme
    pat = re.compile(r'<programme\s+start="([^"]+)"\s+stop="([^"]+)"\s+channel="([^"]+)"[^>]*>(.*?)</programme>', re.S)
    count = 0
    for m in pat.finditer(xml):
        eid = m.group(3)
        mynames = rev.get(eid)
        if not mynames:
            continue
        s = parse_time(m.group(1))
        e = parse_time(m.group(2))
        if s is None or e is None or e < min_ts or s > max_ts:
            continue
        body = m.group(4)
        tm = re.search(r'<title[^>]*>([^<]*)</title>', body)
        title = tm.group(1).strip() if tm else ''
        if not title:
            continue
        dm = re.search(r'<desc[^>]*>([^<]*)</desc>', body)
        desc = dm.group(1).strip()[:120] if dm else ''
        item = {'s': s, 'e': e, 't': title}
        if desc:
            item['d'] = desc
        for myname in mynames:
            programs.setdefault(myname, []).append(item)
        count += 1

    # 排序 + 去重（同一频道同一开始时间只留一条）
    for name in programs:
        seen = {}
        for p in programs[name]:
            seen[p['s']] = p
        programs[name] = [seen[k] for k in sorted(seen)]

    out = {
        'updated': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
        'source': 'xmltv',
        'channels': len(programs),
        'programs': programs,
    }
    tmp = OUT_FILE + '.tmp'
    json.dump(out, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, OUT_FILE)
    log('完成：%d 频道 / %d 档节目 -> %s (%d B)' % (
        len(programs), count, OUT_FILE, os.path.getsize(OUT_FILE)))

    # 同步输出 XMLTV，供电视盒子播放器使用
    try:
        write_xmltv(programs, list(mp.keys()), os.path.join(BASE, 'epg.xml'))
    except Exception as e:
        log('XMLTV 生成失败（不影响网页）：%s' % e)

if __name__ == '__main__':
    main()
