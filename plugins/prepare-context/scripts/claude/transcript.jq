# Claude Code の transcript 1行を読む定義。events.sh と stop.sh から include する

def is_prompt:
  .type == "user" and (.isMeta | not) and (.isSidechain | not) and (.isCompactSummary | not)
  and ((.message.content | type) == "string"
    or ((.message.content | type) == "array" and all(.message.content[]; .type != "tool_result")));

def is_compact_boundary:
  (.type == "system" and .subtype == "compact_boundary") or .isCompactSummary == true;

# fromdateiso8601 は小数秒を読めないため外して足し戻す (記録の mtime と小数秒まで比べるため)
def epoch: (. // "1970-01-01T00:00:00Z") as $t
  | ($t | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) + ((($t | capture("(?<f>\\.[0-9]+)Z$").f) | "0" + . | tonumber) // 0);

# tool_use が記録 ($ctx = ~/.claude/contexts/ の絶対パス) かキー解決に触れるか。
# Bash は対象をコマンド文字列からしか判別できないため、記録とキー解決に触れる呼び出しはまとめて該当とする
def touches_record($ctx):
  ((.input.file_path // .input.notebook_path // "") | startswith($ctx))
  or (.name == "Bash" and ((.input.command // "") | test("\\.claude/contexts/|prepare-context/scripts/")));
