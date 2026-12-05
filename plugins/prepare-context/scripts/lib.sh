# エージェントによらない共通処理。各入口から source する。

PC_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PC_CONTEXTS="$HOME/.claude/contexts"
PC_LOG="${PREPARE_CONTEXT_LOG:-$PC_CONTEXTS/prepare-context.log.jsonl}"
PC_SKILL="$PC_SCRIPTS/../skills/prepare-context/SKILL.md"
# 索引 (CONTEXT.md) から詳細を切り出す目安。分量の上限ではない
PC_MAX_BYTES=16384

# カレントディレクトリからキーを解決し KEY / DIR / RECORD / TOPICS / ARCHIVE / CHECKED を設定する。未解決なら 1
pc_resolve() {
  KEY=$("$PC_SCRIPTS/resolve-key.sh") || return 1
  DIR="$PC_CONTEXTS/$KEY"
  RECORD="$DIR/CONTEXT.md"
  TOPICS="$DIR/topics"
  ARCHIVE="$DIR/CONTEXT.archive.md"
  # 「残す事実なし」と判断した時刻の印。記録を書かずに未反映の通知を消すために使う
  CHECKED="$DIR/.checked"
}

# 記録を書く時期を伝える1行。書く時期は本体に任せ、どのエージェントにも記録の注入と一緒に渡す。pc_resolve の後に呼ぶ
pc_when() {
  printf '%s' "prepare-context: 区切り (設計が固まった・決定が変わった・調査が決着した・コミットした) ごとに ${RECORD} (索引) と同じ場所の topics/ (論点ごとの詳細) を更新する。基準は prepare-context スキルで、文脈にスキル本文が無いとき (初回・compact の後) だけスキルを読み、以後は同じ基準で直接更新する。記録は回答を書く前に済ませ、回答の末尾に記録の報告を付けない (最後のメッセージが本文でなくなるため)。"
}

pc_mtime() {
  if [ -f "$1" ]; then date -r "$1" +%s; else echo 0; fi
}

# 索引・詳細・archive・「残す事実なし」の印のうち最も新しいもの。これより新しい作業が未反映
pc_recorded_at() {
  local newest="$RECORD" f
  for f in "$CHECKED" "$ARCHIVE" "$TOPICS"/*.md; do
    [ -f "$f" ] && { [ ! -f "$newest" ] || [ "$f" -nt "$newest" ]; } && newest=$f
  done
  pc_mtime "$newest"
}

# 注入する索引の前に置く1行。pc_resolve の後に呼ぶ
pc_header() {
  printf '<!-- prepare-context: %s を自動読み込み。このタスクで確定済みの事実と決定の索引です。各行が指す詳細 (同じ場所の topics/) は注入していないため、その論点に触れる前に読んでください -->' "$RECORD"
}

# usage: pc_files <dir>。記録を構成するファイルを dir からの相対パスで1行ずつ出す
pc_files() {
  (cd "$1" 2>/dev/null || exit 0
   for f in CONTEXT.md CONTEXT.archive.md topics/*.md; do [ -f "$f" ] && printf '%s\n' "$f"; done)
}

# 注入の後ろに付ける点検の文面。索引の超過・リンク切れ・索引から辿れない詳細のどれも無ければ無出力。pc_resolve の後に呼ぶ
pc_checks() {
  local bytes refs f missing="" orphan=""
  bytes=$(wc -c <"$RECORD" | tr -d ' ')
  # リンクは markdown の ](topics/<名前>.md) の形だけを数える (本文中の topics/ への言及を拾わないため)
  refs=$(grep -o '](topics/[^)/]*\.md)' "$RECORD" 2>/dev/null | sed 's/^](//; s/)$//' | sort -u)
  while IFS= read -r f; do
    [ -n "$f" ] && [ ! -f "$DIR/$f" ] && missing="$missing $f"
  done <<<"$refs"
  for f in "$TOPICS"/*.md; do
    [ -f "$f" ] || continue
    printf '%s\n' "$refs" | grep -qxF "topics/${f##*/}" || orphan="$orphan topics/${f##*/}"
  done
  if [ "$bytes" -gt "$PC_MAX_BYTES" ]; then
    printf 'prepare-context: 索引が切り出しの目安を超過 (%s / %s bytes)。上限ではなく、詳細を topics/ へ移す合図。次の更新時に以下だけ点検し、該当が無ければそのままでよい。\n- 2KB を超える節 → 詳細を topics/<論点>.md へ移し、索引には結論1行・リンク・読む場面を残す\n- 「現在地」に積まれた事実・決定 → 論点ごとに仕分けて topics/ へ。索引の現在地には次にやることだけを残す\n- 撤回・置き換えた決定、決着した調査の現在地 → CONTEXT.archive.md へ\n- 探索の経路・生ログ → 取り除く\n- 同じ論点の食い違い → 事実・状態は今の値に書き換え、旧い決定は archive へ\n- 「詳細は archive の <節名>」と書いた現役の情報 → archive から topics/ へ戻し、索引の行をリンクに書き換える\n- 完了したタスク (マージ済みなど) → ユーザーに確認のうえディレクトリごと削除\n移すだけで、要約で縮めない (詳細は topics/ に全文を残す)。\n' \
      "$bytes" "$PC_MAX_BYTES"
  fi
  [ -z "$missing" ] || printf 'prepare-context: 索引が指す詳細が見つかりません:%s。リンクを直すか、詳細を書き直してください。\n' "$missing"
  [ -z "$orphan" ] || printf 'prepare-context: 索引から辿れない詳細があります:%s。現役なら索引に結論1行と [..](topics/<名前>.md) の形のリンクを足し、不要なら中身を CONTEXT.archive.md へ移してファイルを消してください。\n' "$orphan"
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
