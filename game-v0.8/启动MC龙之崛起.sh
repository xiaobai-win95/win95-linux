#!/bin/sh
# MC龙之崛起 Linux 启动脚本：自动切换到脚本所在目录并处理 root 下的 --no-sandbox
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1
[ -x ./mc-dragon-rising ] || { echo "找不到 mc-dragon-rising" >&2; exit 1; }
if [ "$(id -u)" = "0" ]; then
  exec ./mc-dragon-rising --no-sandbox "$@"
else
  exec ./mc-dragon-rising "$@"
fi
