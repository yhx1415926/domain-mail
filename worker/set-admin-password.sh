#!/usr/bin/env bash
# 交互式修改线上管理员密码：输入不回显，不写入任何文件，直接上传为 Cloudflare 密钥。
# 参数会传给 wrangler，例如指定 Worker：./set-admin-password.sh --name domain-mail
set -euo pipefail
cd "$(dirname "$0")"

read -rsp "新的管理员密码（至少 8 位）: " pw; echo
read -rsp "再输入一次: " pw2; echo
if [ "$pw" != "$pw2" ]; then echo "两次输入不一致，未修改。"; exit 1; fi
if [ ${#pw} -lt 8 ]; then echo "密码少于 8 位，未修改。"; exit 1; fi

# ADMIN_PASSWORDS 需要 JSON 数组格式，例如 ["密码"]
printf '%s' "$pw" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify([s])))' \
  | ./node_modules/.bin/wrangler secret put ADMIN_PASSWORDS "$@" >/dev/null
unset pw pw2

echo "✅ 管理员密码已更新。请在网页用管理后台的登录名和新密码登录"
