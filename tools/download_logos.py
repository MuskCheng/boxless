#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""根据 logo_map.json 下载台标 PNG 到本地 logo/ 目录（本地化，局域网离线可用）。

用法: python download_logos.py logo_map.json logo/
"""
import json
import os
import sys
import urllib.request
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = 'https://gcore.jsdelivr.net/gh/zcyxa/tvlogo@main/tv/'


def download_one(name, outdir):
    """name 为台标文件名（不含扩展名）。返回 (name, ok, size)."""
    enc = urllib.parse.quote(name + '.png')
    url = BASE + enc
    outpath = os.path.join(outdir, name + '.png')
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=25) as r:
            data = r.read()
        if len(data) < 100 or data[:8] != b'\x89PNG\r\n\x1a\n':
            return (name, False, len(data))
        with open(outpath, 'wb') as f:
            f.write(data)
        return (name, True, len(data))
    except Exception as e:
        return (name, False, str(e)[:60])


def main():
    logo_map_path, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    logo_map = json.load(open(logo_map_path, encoding='utf-8'))
    names = sorted({v for v in logo_map.values() if v})  # 去重
    print('DOWNLOAD_COUNT', len(names))

    ok = 0
    fail = []
    total_bytes = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(download_one, n, outdir): n for n in names}
        for fut in as_completed(futs):
            name, success, info = fut.result()
            if success:
                ok += 1
                total_bytes += info
            else:
                fail.append((name, info))

    print('OK', ok, 'FAIL', len(fail), 'TOTAL_KB', total_bytes // 1024)
    if fail:
        print('--- FAILED ---')
        for n, info in fail:
            print(' ', n, info)


if __name__ == '__main__':
    main()
