#!/usr/bin/env bash
# SessionStart フック: 引き継ぎ記録の索引 (CONTEXT.md) を stdout から文脈へ流し込む。詳細 (topics/) は注入しない。
#
# 注入は stdout を使う。プラグイン同梱の SessionStart では hookSpecificOutput.additionalContext が
# Claude に渡らない既知の不具合があり修正予定もない (anthropics/claude-code#16538)。
set -uo pipefail

INPUT=$(cat)
SOURCE=$(printf '%s' "$INPUT" | jq -r '.source // empty' 2>/dev/null) || SOURCE=""
CWD=$(printf '%s' "$INPUT" | jq -r '.cwd // empty' 2>/dev/null) || CWD=""
SID=$(printf '%s' "$INPUT" | jq -r '.session_id // empty' 2>/dev/null) || SID=""

[ -n "$CWD" ] && cd "$CWD" 2>/dev/null

. "$(dirname "$0")/lib.sh"
PC_AGENT=claude
pc_resolve || exit 0

WHEN=$(pc_when)

# set-key.sh 導入前 (v0.3.x 以前) に設定したキーは紐付けが無く、複製と区別できないため無視される
legacy_key=$(git config prepare-context.key 2>/dev/null) || legacy_key=""
if [ -n "$legacy_key" ] && [ -z "$(git config prepare-context.keyOwner 2>/dev/null)" ]; then
  if pc_branchless; then
    printf 'prepare-context: 明示キー `%s` は worktree との紐付けが無いため無視し、`%s` で解決しました。不要なら `git config --worktree --unset prepare-context.key` を実行してください。\n\n' \
      "$legacy_key" "$KEY"
  else
    printf 'prepare-context: 明示キー `%s` は worktree との紐付けが無いため無視し、`%s` で解決しました。この worktree のキーなら `%s/scripts/set-key.sh %s` を、別 worktree から複製されたものなら `git config --worktree --unset prepare-context.key` を実行してください。\n\n' \
      "$legacy_key" "$KEY" "$CLAUDE_PLUGIN_ROOT" "$legacy_key"
  fi
fi

if [ ! -f "$RECORD" ]; then
  printf 'prepare-context: `%s` の引き継ぎ記録はまだありません。\n' "$KEY"
  # ブランチを切ったあと set-key.sh で引き継ぎ忘れた記録を知らせる
  if bound=$(pc_session_key) && [ "$bound" != "$KEY" ] && [ -f "$PC_CONTEXTS/$bound/CONTEXT.md" ]; then
    # set-key.sh は今のリポジトリ名を付けるため、リポジトリが違う記録 (git 外など) は移すよう案内する
    if [ "${bound%%/*}" = "${KEY%%/*}" ]; then
      printf 'prepare-context: このセッションは `%s` に記録があります。同じ作業なら `%s/scripts/set-key.sh %s` で引き継いでください。\n' \
        "$bound" "$CLAUDE_PLUGIN_ROOT" "${bound#*/}"
    else
      printf 'prepare-context: このセッションは `%s` に記録があります。同じ作業なら `%s` の中身を `%s` へ移して引き継いでください。\n' \
        "$bound" "$PC_CONTEXTS/$bound" "$DIR"
    fi
  fi
  printf '%s\n' "$WHEN"
  exit 0
fi

printf '%s\n\n' "$(pc_header)"
cat "$RECORD"

CHECKS=$(pc_checks)
[ -z "$CHECKS" ] || printf '\n---\n%s\n' "$CHECKS"

# 注入した分量を残し、切り出しの効果を後から測れるようにする
topic_count=0 topic_bytes=0
for f in "$TOPICS"/*.md; do
  [ -f "$f" ] || continue
  topic_count=$((topic_count + 1)); topic_bytes=$((topic_bytes + $(wc -c <"$f")))
done
pc_log session_start "$(jq -nc --arg src "$SOURCE" --argjson b "$(wc -c <"$RECORD")" --argjson n "$topic_count" --argjson tb "$topic_bytes" \
  '{source: $src, injected_bytes: $b, topics: $n, topics_bytes: $tb}')"

printf '\n---\n%s\n' "$WHEN"

if [ "$SOURCE" = "compact" ]; then
  printf '\n---\nprepare-context: 直前に compact が発生しました。圧縮サマリにある決定・確認した事実のうち、上の索引に結論が見当たらないものがあれば、作業を再開する前に `/prepare-context <フェーズ>` で追記してください。索引に行がある論点は、突き合わせのために詳細を読み直さなくてかまいません。\n'
fi
