#!/usr/bin/env bash
# PreCompact フック: 記録に未反映の作業があれば、会話を丸ごと引き継いだ分身 (claude -p --resume --fork-session) に記録させる。
#
# 分身は compact 前の全文を持つので、抜粋を渡す別プロセスと違い判断や現在地も書ける。
# compact は待たせる (同期)。分身が失敗したら記録せず、画面に知らせるだけで compact は止めない。
set -uo pipefail
[ -n "${PREPARE_CONTEXT_FORK:-}" ] && exit 0

. "$(dirname "$0")/../lib.sh"
PC_AGENT=claude

# hooks.json の timeout (600 秒) より前に打ち切り、失敗の通知とログを出す余裕を残す
FORK_TIMEOUT_MAX=570
FORK_TIMEOUT=${PREPARE_CONTEXT_FORK_TIMEOUT:-540}
case $FORK_TIMEOUT in '' | *[!0-9]*) FORK_TIMEOUT=540 ;; esac
[ "$FORK_TIMEOUT" -gt "$FORK_TIMEOUT_MAX" ] && FORK_TIMEOUT=$FORK_TIMEOUT_MAX
# 引き継いだ文脈が compact の基準付近にあるため、分身の compact を止めないと分身も compact して細部が落ちる
FORK_SETTINGS='{"disableAllHooks":true,"autoCompactEnabled":false,"idleCompaction":false,"precomputeCompactionEnabled":false}'

START=$(pc_now_ms)
INPUT=$(cat)
TRANSCRIPT=$(printf '%s' "$INPUT" | jq -r '.transcript_path // empty' 2>/dev/null) || TRANSCRIPT=""
CWD=$(printf '%s' "$INPUT" | jq -r '.cwd // empty' 2>/dev/null) || CWD=""
SID=$(printf '%s' "$INPUT" | jq -r '.session_id // empty' 2>/dev/null) || SID=""
TRIGGER=$(printf '%s' "$INPUT" | jq -r '.trigger // empty' 2>/dev/null) || TRIGGER=""
[ -n "$CWD" ] && cd "$CWD" 2>/dev/null

# usage: log <action> <reason> [追加の JSON]
log() {
  local extra=${3:-}
  [ -n "$extra" ] || extra='{}'
  pc_log precompact "$(jq -nc --arg trig "$TRIGGER" --arg action "$1" --arg reason "$2" \
    --argjson pre "${PRE_TOKENS:-null}" --arg model "${MODEL:-}" --argjson ms "$(($(pc_now_ms) - START))" --argjson extra "$extra" \
    '{trigger: $trig, action: $action, reason: $reason, pre_tokens: $pre, model: $model, duration_ms: $ms} + $extra')"
}
fail() {
  log failed "$1" "${2:-}"
  pc_notify "compact 前の自動記録に失敗しました (${1})。compact 後に /prepare-context で追記してください"
  exit 0
}

[ -f "$TRANSCRIPT" ] && [ -n "$SID" ] || { log skipped no_transcript; exit 0; }
pc_resolve || {
  log skipped key_unresolved
  pc_notify "記録先のキーが決まらないため、compact 前の自動記録をしませんでした。compact 後に /prepare-context で記録してください"
  exit 0
}

LAST=$(pc_reverse "$TRANSCRIPT" | jq -nRc 'first(inputs | fromjson? // empty
  | select(.type == "assistant" and (.isSidechain | not) and .message.usage and .message.model != "<synthetic>"))
  | {model: .message.model, tokens: (.message.usage | (.input_tokens // 0) + (.cache_creation_input_tokens // 0)
      + (.cache_read_input_tokens // 0) + (.output_tokens // 0))}' 2>/dev/null)
PRE_TOKENS=$(printf '%s' "$LAST" | jq -r '.tokens // empty' 2>/dev/null)
PRE_TOKENS=${PRE_TOKENS:-null}

# events.sh は pending.sh が読むのをやめると SIGPIPE で止まるため、pending.sh の終了コードだけを見る
PENDING=$("$PC_SCRIPTS/claude/events.sh" "$TRANSCRIPT" | "$PC_SCRIPTS/pending.sh" "$(pc_recorded_at)"; exit "${PIPESTATUS[1]}") \
  || fail "未反映の判定に失敗"
[ -n "$PENDING" ] || { log skipped up_to_date; exit 0; }
command -v claude >/dev/null 2>&1 || fail "claude コマンドが見つからない"

# 本体と同じモデルにする (本体の prompt cache に乗り、書き方も揃う)。
# transcript には [1m] の有無が残らないため、200k を超えた文脈なら 1M 窓で動いていたとみなす
MODEL=${PREPARE_CONTEXT_FORK_MODEL:-}
if [ -z "$MODEL" ]; then
  MODEL=$(printf '%s' "$LAST" | jq -r '.model // empty' 2>/dev/null)
  if [ -z "$MODEL" ]; then MODEL='opus[1m]'
  elif [ "$PRE_TOKENS" != null ] && [ "$PRE_TOKENS" -gt 200000 ]; then MODEL="$MODEL[1m]"; fi
fi

# ~/.claude 配下は sensitive 扱いで、権限ルールを足しても -p では書き込めない。作業用コピーを編集させてから書き戻す。
# 権限ルールは実パスで照合されるため、symlink (macOS の /var → /private/var) を解決しておく
# mktemp が失敗して空のまま cd "" すると、bash 5.2 では現在地 (プロジェクト) が WORK になり trap で消えるため、作れたことを確かめる
WORK="" SNAP="" OUT="" ERR="" KEEP_WORK="" TMP=""
CHANGED=()
cleanup() {
  for p in "$SNAP" "$OUT" "$ERR"; do [ -n "$p" ] && rm -rf "$p"; done; [ -n "$WORK" ] && [ -z "$KEEP_WORK" ] && rm -rf "$WORK"
  # 書き戻しの途中で止められたときの一時ファイル (名前が実行ごとに違い、後の実行では上書きされないため)
  [ -z "$TMP" ] || for f in ${CHANGED[@]+"${CHANGED[@]}"}; do rm -f "$DIR/$f$TMP"; done
}
trap cleanup EXIT
t=$(mktemp -d) && [ -d "$t" ] && WORK=$(cd "$t" && pwd -P) && [ "$WORK" != "$PWD" ] \
  && SNAP=$(mktemp -d) && [ -d "$SNAP" ] && OUT=$(mktemp) && ERR=$(mktemp) \
  && mkdir -p "$WORK/topics" "$SNAP/topics" || fail "一時ディレクトリを作れない"
# SNAP は WORK から作る。DIR から2回読むと、その間の別の書き込みで WORK と SNAP の版がずれる
while IFS= read -r f; do cp "$DIR/$f" "$WORK/$f" && cp "$WORK/$f" "$SNAP/$f"; done < <(pc_files "$DIR")

REASONS=$(printf '%s' "$PENDING" | jq -r '.reasons | join("、")')
PROMPT="prepare-context: この会話はこれから compact される。あなたは compact 前の会話を引き継いだ記録係として1回だけ呼ばれている。会話の作業のうち引き継ぎ記録に未反映のもの (直近: ${REASONS}) を記録に反映してから終える。
- 記録の作業用コピー: 索引 ${WORK}/CONTEXT.md、論点ごとの詳細 ${WORK}/topics/*.md。撤回・置き換えた決定の退避先: ${WORK}/CONTEXT.archive.md。本来の置き場 (${DIR}) にはフックが書き戻すので触れない
- 詳細は索引の行が指すものを、更新する論点の分だけ Read で読む。新しい論点の詳細は ${WORK}/topics/<名前>.md (topics の直下、名前に空白・括弧を入れない) に Write で作り、索引に結論1行と [..](topics/<名前>.md) の形のリンクを足す。不要になった詳細の片付けと、既にある節を topics へ移す整理は本体が行うので、分身は未反映の分を書き足すだけにする (詳細のファイルを空にしない・索引のリンクを外さない・既存の節を移さない)
- 書き方の基準は ${PC_SKILL} の「書き出す」「追記する」節。Read で読んでから書く (キーの解決と確認済みの印 .checked はフックが扱うので、スクリプトやコマンドは実行しない)
- まず索引のコピーを Read で読む。無ければ Write で作り、冒頭にタスクの一行説明を置く
- 記録のコピー以外は変更しない (他のファイルの編集・コマンドの実行・作業の続き・質問をしない)
終えるときは、更新した内容を1行で返す。残す事実が無ければ「記録の更新なし」とだけ返す。"

PREPARE_CONTEXT_FORK=1 DISABLE_AUTO_COMPACT=1 pc_timeout "$FORK_TIMEOUT" claude -p \
  --resume "$SID" --fork-session --no-session-persistence \
  --settings "$FORK_SETTINGS" --model "$MODEL" \
  --permission-mode dontAsk --add-dir "$WORK" --allowedTools "Read,Edit(/$WORK/**)" \
  --output-format json "$PROMPT" </dev/null >"$OUT" 2>"$ERR"
RC=$?

# total_cost_usd は --resume で元セッションの累計が復元されて足されることがあり、分身単独の値ではない
FORK=$(jq -c '{is_error, num_turns, api_duration_ms: .duration_api_ms, result: ((.result // "") | .[0:300]),
  usage: (.usage | {input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens}),
  total_cost_usd_cumulative: .total_cost_usd, permission_denials: [.permission_denials[]?.tool_name]}' "$OUT" 2>/dev/null) || FORK=""
[ -n "$FORK" ] || FORK='{}'
ERRTAIL=$(tail -c 500 "$ERR" 2>/dev/null)

if [ "$RC" -ne 0 ] || [ "$(printf '%s' "$FORK" | jq -r '.is_error == false')" != "true" ]; then
  REASON="exit $RC"
  [ "$RC" -eq 124 ] && REASON="timeout ${FORK_TIMEOUT}s"
  fail "$REASON" "$(jq -nc --argjson f "$FORK" --arg e "$ERRTAIL" '{fork: $f, stderr: $e}')"
fi
# 拒否された操作があれば、片方のファイルだけ編集できた途中の状態かもしれないので書き戻さない
DENIED=$(printf '%s' "$FORK" | jq -r 'if (.permission_denials // []) == [] then "" else .permission_denials | map(. // "?") | join(",") end')
[ -z "$DENIED" ] || fail "分身の操作が権限で拒否された: ${DENIED}" "$(jq -nc --argjson f "$FORK" '{fork: $f}')"

# 書き戻しの対象 (索引・archive・topics 直下の .md) の外に分身が作ったファイルは、黙って捨てずに失敗として残す
STRAY=$(cd "$WORK" && find . -type f | sed 's|^\./||' | grep -vxF -f <(pc_files "$WORK") | tr '\n' ' ')
[ -z "$STRAY" ] || { KEEP_WORK=1; fail "分身が対象外の場所に書いた (${STRAY% })。分身の結果は ${WORK} に残した"; }

# 起動時の写し (SNAP) と比べ、分身が変えたファイルと、実行中に別のセッションが変えたファイルを分ける。
# mtime は秒単位で同じ秒の書き込みを見逃すため、内容で比べる
same() { if [ -f "$1" ]; then [ -f "$2" ] && cmp -s "$1" "$2"; else [ ! -f "$2" ]; fi; }
conflicts() { { pc_files "$SNAP"; pc_files "$DIR"; } | sort -u | while IFS= read -r f; do same "$DIR/$f" "$SNAP/$f" || printf '%s\n' "$f"; done; }
CHANGED=()
CONFLICT=()
WRITTEN=()
while IFS= read -r f; do same "$WORK/$f" "$SNAP/$f" || CHANGED+=("$f"); done < <({ pc_files "$WORK"; pc_files "$SNAP"; } | sort -u)
while IFS= read -r f; do CONFLICT+=("$f"); done < <(conflicts)
# 一部だけ書き戻すと、索引から詳細や archive へ移した内容がどのファイルにも残らないことがあるため、衝突があれば何も書き戻さない
# 一時ファイルへ全部コピーできてから rename で置き換え、コピーの失敗で一部だけ変わるのを防ぐ
if [ ${#CHANGED[@]} -gt 0 ] && [ ${#CONFLICT[@]} -eq 0 ]; then
  ok=1
  # 一時ファイル名は実行ごとに分ける (並行する PreCompact が互いの一時ファイルを書き戻さないため)
  TMP=".pc-tmp.$$"
  mkdir -p "$DIR/topics" || ok=0
  for f in "${CHANGED[@]}"; do [ "$ok" = 1 ] && { cp "$WORK/$f" "$DIR/$f$TMP" || ok=0; }; done
  # コピーの間に別のセッションが書いた分を上書きしないよう、置き換えの直前にもう一度確かめる
  [ "$ok" != 1 ] || while IFS= read -r f; do CONFLICT+=("$f"); done < <(conflicts)
  # 索引を最後に置き換える。途中で止まっても、索引が指す詳細が無い状態にしない
  ORDERED=() INDEX_CHANGED=""
  for f in "${CHANGED[@]}"; do if [ "$f" = CONTEXT.md ]; then INDEX_CHANGED=1; else ORDERED+=("$f"); fi; done
  [ -z "$INDEX_CHANGED" ] || ORDERED+=(CONTEXT.md)
  [ ${#CONFLICT[@]} -gt 0 ] || for f in "${ORDERED[@]}"; do [ "$ok" = 1 ] && { mv -f "$DIR/$f$TMP" "$DIR/$f" && WRITTEN+=("$f") || ok=0; }; done
  [ ${#CONFLICT[@]} -eq 0 ] || for f in "${CHANGED[@]}"; do rm -f "$DIR/$f$TMP"; done
  if [ "$ok" != 1 ]; then
    for f in "${CHANGED[@]}"; do rm -f "$DIR/$f$TMP"; done
    KEEP_WORK=1
    fail "書き戻しに失敗。分身の結果は ${WORK} に残した (書き戻せたもの: ${WRITTEN[*]:-なし})"
  fi
fi
[ ${#CHANGED[@]} -gt 0 ] || CONFLICT=()

# 空配列の "${a[@]}" は bash 4.3 以前 (macOS 標準の 3.2) の set -u で落ちるため +展開で包む
EXTRA=$(jq -nc --argjson f "$FORK" \
  --argjson w "$(jq -nc '$ARGS.positional' --args ${WRITTEN[@]+"${WRITTEN[@]}"})" \
  --argjson c "$(jq -nc '$ARGS.positional' --args ${CONFLICT[@]+"${CONFLICT[@]}"})" \
  '{fork: $f, written: $w, conflict: $c}')
SECS=$((($(pc_now_ms) - START) / 1000))
if [ ${#CONFLICT[@]} -gt 0 ]; then
  log failed conflict "$EXTRA"
  pc_notify "分身の実行中に ${CONFLICT[*]} が別に更新されたため、分身の結果はどのファイルにも書き戻しませんでした。compact 後に /prepare-context で追記してください"
elif [ ${#WRITTEN[@]} -gt 0 ]; then
  log recorded "" "$EXTRA"
  pc_notify "compact 前に分身が記録を更新しました (${SECS} 秒)"
else
  # 残す事実なしと判断したので、記録を変えずに未反映の通知を消す
  mkdir -p "$DIR" && touch "$CHECKED"
  log no_change "" "$EXTRA"
  pc_notify "compact 前に分身が記録を確認しました。更新なし (${SECS} 秒)"
fi
