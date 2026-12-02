#!/usr/bin/env bash
# Stop フック: 記録に未反映の作業があれば、画面に1行だけ知らせる。
#
# ブロックはしない。ブロックしてモデルに追記させると、その締めの返答が最後のメッセージになり
# (Orca などは Stop の last_assistant_message で表示を置き換える)、本文の回答が読めなくなる。
# systemMessage はユーザーの画面にだけ出てモデルには渡らず、ターンも続かない。
set -uo pipefail
[ -n "${PREPARE_CONTEXT_FORK:-}" ] && exit 0

. "$(dirname "$0")/../lib.sh"
PC_AGENT=claude

INPUT=$(cat)
# 他のプラグインのブロックで続いたターンでは、同じ通知を2回出さない
ACTIVE=$(printf '%s' "$INPUT" | jq -r '.stop_hook_active // false' 2>/dev/null) || ACTIVE=false
[ "$ACTIVE" = "true" ] && exit 0
TRANSCRIPT=$(printf '%s' "$INPUT" | jq -r '.transcript_path // empty' 2>/dev/null) || TRANSCRIPT=""
CWD=$(printf '%s' "$INPUT" | jq -r '.cwd // empty' 2>/dev/null) || CWD=""
SID=$(printf '%s' "$INPUT" | jq -r '.session_id // empty' 2>/dev/null) || SID=""
[ -f "$TRANSCRIPT" ] || exit 0
[ -n "$CWD" ] && cd "$CWD" 2>/dev/null

pc_resolve || exit 0

# このターンで本体が記録に触れていれば、その API 呼び出しとターン全体のトークン使用量をログに残す。
# 1回の API 応答は content ごとに別の行で書かれ同じ usage を持つため、message.id で束ねる
USAGE=$(pc_reverse "$TRANSCRIPT" | jq -nRc -L "$PC_SCRIPTS/claude" --arg ctx "$PC_CONTEXTS/" '
  include "transcript";
  def tokens: {input: (.input_tokens // 0), cache_creation: (.cache_creation_input_tokens // 0),
               cache_read: (.cache_read_input_tokens // 0), output: (.output_tokens // 0)};
  def total: reduce .[] as $u ({input: 0, cache_creation: 0, cache_read: 0, output: 0};
               .input += $u.input | .cache_creation += $u.cache_creation | .cache_read += $u.cache_read | .output += $u.output);
  [ label $done
    | inputs | fromjson? // empty
    | if is_prompt then break $done
      elif .type == "assistant" and (.isSidechain | not) and .message.usage then
        {id: .message.id, usage: (.message.usage | tokens),
         writes: any(.message.content[]?; .type == "tool_use" and touches_record($ctx))}
      else empty end ]
  | group_by(.id) | map({usage: .[0].usage, writes: any(.[]; .writes)})
  | select(any(.[]; .writes))
  | {calls: length, record_calls: map(select(.writes)) | length,
     record_usage: (map(select(.writes) | .usage) | total), turn_usage: (map(.usage) | total)}
' 2>/dev/null)
[ -n "$USAGE" ] && pc_log record_turn "$USAGE"

# events.sh は pending.sh が読むのをやめると SIGPIPE で止まるため、pending.sh の終了コードだけを見る
PENDING=$("$PC_SCRIPTS/claude/events.sh" "$TRANSCRIPT" | "$PC_SCRIPTS/pending.sh" "$(pc_recorded_at)"; exit "${PIPESTATUS[1]}") \
  || { pc_log pending_error "{\"status\": $?}"; exit 0; }
[ -n "$PENDING" ] || exit 0

pc_log notify "$PENDING"
REASONS=$(printf '%s' "$PENDING" | jq -r '.reasons | join("、")')
pc_notify "記録に未反映の作業があります (${REASONS})。閉じる・放置する前に /prepare-context"
