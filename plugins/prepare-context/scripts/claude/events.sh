#!/usr/bin/env bash
# Claude Code の transcript を pending.sh の入力 (新しい順のイベント) に直す。
# usage: events.sh <transcript.jsonl>
#
# transcript は数百MBになるため末尾から読む。pending.sh が読むのをやめると SIGPIPE で止まる。
set -uo pipefail

. "$(dirname "$0")/../lib.sh"

TRANSCRIPT=${1:?usage: events.sh <transcript>}
[ -f "$TRANSCRIPT" ] || exit 0

pc_reverse "$TRANSCRIPT" | jq -cR -L "$PC_SCRIPTS/claude" --arg ctx "$PC_CONTEXTS/" '
  include "transcript";
  fromjson? // empty
  | if is_compact_boundary then {k: "boundary"}
    elif is_prompt then {k: "prompt", ts: (.timestamp | epoch)}
    elif .type == "assistant" and (.isSidechain | not) then
      (.timestamp | epoch) as $ts
      | .message.content[]? | select(.type == "tool_use")
      # 記録そのものの読み書きと、成果の残らない管理用ツールは数えない
      | select(touches_record($ctx) | not)
      | select(.name | test("^(ToolSearch|TodoWrite|Task(Create|Update|List|Get|Stop))$") | not)
      | {k: "tool", id, name: (.name | sub("^mcp__.*"; "MCP")), ts: $ts,
         cls: (if (.name | test("^(Edit|MultiEdit|Write|NotebookEdit)$"))
                  or (.name == "Bash" and ((.input.command // "") | test("(^|[;&|(\\n]\\s*)git(\\s+-[^ ]+(\\s+[^ -][^ ]*)?)*\\s+commit\\b"))) then "edit"
               elif .name | test("^(WebSearch|WebFetch|Agent|Task|mcp__.*)$") then "research"
               else "other" end)}
    else empty end
'
