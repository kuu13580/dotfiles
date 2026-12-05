#!/usr/bin/env bash
# Antigravity PreInvocation フック用アダプタ: prepare-context の記録を注入する
set -uo pipefail

INPUT=$(cat)

# 初回インボケーション (invocationNum == 0 または 1) のみ実行する
INVOCATION_NUM=$(printf '%s' "$INPUT" | jq -r '.invocationNum // 0' 2>/dev/null)
if [ "$INVOCATION_NUM" != "0" ] && [ "$INVOCATION_NUM" != "1" ]; then
  echo "{}"
  exit 0
fi

# 対象のワークスペースパスを取得
WORKSPACE=$(printf '%s' "$INPUT" | jq -r '(.workspacePaths[0] // empty)' 2>/dev/null)
if [ -n "$WORKSPACE" ] && [ -d "$WORKSPACE" ]; then
  cd "$WORKSPACE" 2>/dev/null || true
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOTFILES_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
PLUGIN_ROOT="$DOTFILES_DIR/plugins/prepare-context"
if [ ! -d "$PLUGIN_ROOT" ]; then
  echo "{}"
  exit 0
fi

. "$PLUGIN_ROOT/scripts/lib.sh"
pc_resolve 2>/dev/null || {
  echo "{}"
  exit 0
}
WHEN=$(pc_when)

if [ ! -f "$RECORD" ]; then
  MSG=$(printf 'prepare-context: `%s` の引き継ぎ記録はまだありません。\n%s' "$KEY" "$WHEN")
  jq -n --arg msg "$MSG" '{"injectSteps": [{"ephemeralMessage": $msg}]}'
  exit 0
fi

# 記録を読み込み
CONTENT=$(cat "$RECORD")
HEADER="$(pc_header)"$'\n\n'
FULL_MSG="${HEADER}${CONTENT}"

CHECKS=$(pc_checks)
[ -z "$CHECKS" ] || FULL_MSG="${FULL_MSG}"$'\n\n---\n'"${CHECKS}"
FULL_MSG="${FULL_MSG}"$'\n\n---\n'"${WHEN}"

jq -n --arg msg "$FULL_MSG" '{"injectSteps": [{"ephemeralMessage": $msg}]}'
