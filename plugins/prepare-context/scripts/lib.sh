# エージェントによらない共通処理。各入口から source する。

PC_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PC_CONTEXTS="$HOME/.claude/contexts"
PC_LOG="${PREPARE_CONTEXT_LOG:-$PC_CONTEXTS/prepare-context.log.jsonl}"
PC_SKILL="$PC_SCRIPTS/../skills/prepare-context/SKILL.md"

# カレントディレクトリからキーを解決し KEY / DIR / RECORD / ARCHIVE / CHECKED を設定する。未解決なら 1
pc_resolve() {
  KEY=$("$PC_SCRIPTS/resolve-key.sh") || return 1
  DIR="$PC_CONTEXTS/$KEY"
  RECORD="$DIR/CONTEXT.md"
  ARCHIVE="$DIR/CONTEXT.archive.md"
  # 「残す事実なし」と判断した時刻の印。記録を書かずに未反映の通知を消すために使う
  CHECKED="$DIR/.checked"
}

# 記録を書く時期を伝える1行。書く時期は本体に任せ、どのエージェントにも記録の注入と一緒に渡す。pc_resolve の後に呼ぶ
pc_when() {
  printf '%s' "prepare-context: 区切り (設計が固まった・決定が変わった・調査が決着した・コミットした) ごとに ${RECORD} を更新する。基準は prepare-context スキルで、文脈にスキル本文が無いとき (初回・compact の後) だけスキルを読み、以後は同じ基準で直接更新する。記録は回答を書く前に済ませ、回答の末尾に記録の報告を付けない (最後のメッセージが本文でなくなるため)。"
}

pc_mtime() {
  if [ -f "$1" ]; then date -r "$1" +%s; else echo 0; fi
}

# 記録か「残す事実なし」の印の新しいほう。これより新しい作業が未反映
pc_recorded_at() {
  local r c
  r=$(pc_mtime "$RECORD"); c=$(pc_mtime "$CHECKED")
  if [ "$r" -ge "$c" ]; then echo "$r"; else echo "$c"; fi
}

# BSD date は %N を持たないため、bash 5 の EPOCHREALTIME が無ければ秒精度にする
pc_now_ms() {
  if [ -n "${EPOCHREALTIME:-}" ]; then
    local t=${EPOCHREALTIME//[!0-9]/}
    echo $((${t:0:${#t}-3}))
  else
    echo $(($(date +%s) * 1000))
  fi
}

if command -v tac >/dev/null 2>&1; then pc_reverse() { tac "$1"; }; else pc_reverse() { tail -r "$1"; }; fi

# usage: pc_timeout <秒> <command...>。timeout が無い環境 (macOS 標準) では打ち切らずに実行する
pc_timeout() {
  local secs=$1; shift
  if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
  elif command -v gtimeout >/dev/null 2>&1; then gtimeout "$secs" "$@"
  else "$@"; fi
}

# usage: pc_log <event> [追加の JSON オブジェクト]。PC_AGENT / SID / KEY を共通項目として付ける。ログの失敗でフックを止めない
pc_log() {
  local extra=${2:-}
  [ -n "$extra" ] || extra='{}'
  mkdir -p "$(dirname "$PC_LOG")" 2>/dev/null
  jq -nc --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg event "$1" --arg agent "${PC_AGENT:-}" \
    --arg sid "${SID:-}" --arg key "${KEY:-}" --argjson extra "$extra" \
    '{ts: $ts, event: $event, agent: $agent, session_id: $sid, key: $key} + $extra' >>"$PC_LOG" 2>/dev/null || true
}

pc_notify() { jq -nc --arg m "prepare-context: $1" '{systemMessage: $m}'; }
