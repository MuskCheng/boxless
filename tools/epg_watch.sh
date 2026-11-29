#!/bin/sh
# EPG 自愈守卫：每 30 分钟检查一次，若 epg.json 超过 3 小时未更新则补跑抓取。
# 背景：04:20 的 cron 曾因 crontab 文件被 UBIFS 损坏而停摆，导致节目单停更多日。
# 用 find -mmin 判断 mtime，即使主任务漏跑也能自动补上。不改动任何网络/IPv6 配置。
F=/www/iptv/epg.json
PY=/usr/bin/python3
SCRIPT=/www/iptv/epg_fetch.py
LOG=/tmp/epg_watch.log

[ -x "$PY" ] && [ -f "$SCRIPT" ] || exit 0

# 文件不存在，或 mtime 超过 180 分钟 → 补跑
if [ ! -f "$F" ] || [ -n "$(find "$F" -mmin +180 2>/dev/null)" ]; then
  echo "$(date '+%F %T') epg.json stale/missing, refetch" >> "$LOG"
  "$PY" "$SCRIPT" >/dev/null 2>&1
fi
exit 0
