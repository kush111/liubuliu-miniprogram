#!/usr/bin/env bash
# 溜不溜小程序 · 一键同步到 GitHub（Git Bash 运行）
cd "$(dirname "$0")" || exit 1

git add -A
if git diff --cached --quiet; then
  echo "没有需要同步的改动。"
  exit 0
fi

MSG="sync $(date '+%Y-%m-%d %H:%M')"
git commit -m "$MSG" || exit 1
git push https://github.com/kush111/liubuliu-miniprogram.git HEAD:main

if [ $? -eq 0 ]; then
  echo "同步完成。"
else
  echo "同步失败，请检查网络或 GitHub 登录状态。"
  exit 1
fi
