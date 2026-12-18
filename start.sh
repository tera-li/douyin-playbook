#!/usr/bin/env bash
# 一键抓取抖音创作者中心数据并生成 HTML 诊断报告
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DATA_DIR="$ROOT/creator-data"

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未检测到 Node.js，请先安装 Node.js (>=18)。"
  exit 1
fi

cd "$DATA_DIR"

if [ ! -d node_modules/playwright-core ]; then
  echo "首次运行：安装依赖 playwright-core ..."
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright-core@1.66.1
fi

echo "==> 1/3 抓取内容管理作品数据（首次运行需在弹出的 Chrome 里扫码登录，登录态会保存）"
node fetch.js

echo "==> 2/3 抓取数据中心聚合指标（同类作者对标 / 封面点击率 / 平均播放时长）"
node fetch-insights.js || echo "[提示] 数据中心抓取失败，已跳过该板块，继续生成报告"

echo "==> 3/3 生成 HTML 报告"
node gen-report.js

echo ""
echo "完成！报告路径：$ROOT/douyin-audit-report.html"
echo "查看：open \"$ROOT/douyin-audit-report.html\""
