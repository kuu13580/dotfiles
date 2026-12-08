#!/usr/bin/env bash
# 記録の置き場キー "<repo>/<key>" を解決する。hooks とスキルの両方から呼ばれる。
#
# 解決できたら stdout に1行出して exit 0、できなければ無出力で exit 1。
# 優先順: この worktree の明示キー → ブランチ名 → このセッションに紐づいたキー → 自動キー (セッションに紐づけて作る)。
# default branch・detached HEAD・git 外ではブランチ名を使わない。同一リポジトリの別タスクが同じキーを踏むと、
# 他タスクの決定表に追記して過去の決定を汚染するため (記録が無い状態より悪い)。代わりにセッションで分ける。
# セッション ID は PREPARE_CONTEXT_SESSION_ID (フックが入力から渡す)、無ければ CLAUDE_CODE_SESSION_ID から取る。
set -uo pipefail

. "$(dirname "$0")/lib.sh"

repo=$(pc_repo)

if git rev-parse --git-dir >/dev/null 2>&1; then
  # 明示キーをブランチ名より先に見るのは、タスク途中でブランチを切っても記録が孤立しないようにするため
  # git worktree add は config.worktree を複製するため、設定した worktree の ID (set-key.sh) と
  # 一致しないキーは他 worktree からの複製とみなして無視する
  if key=$(pc_worktree_key); then
    printf '%s/%s\n' "$repo" "$(pc_sanitize "$key")"
    exit 0
  fi
  if ! pc_branchless; then
    printf '%s/%s\n' "$repo" "$(pc_sanitize "$(git rev-parse --abbrev-ref HEAD)")"
    exit 0
  fi
fi

pc_session_key && exit 0

# 自動キーは作った時点でセッションに紐づけ、後で cwd が git の内外をまたいでも同じ記録を指すようにする
sid=$(pc_session_id) || exit 1
key="$repo/session-$sid"
pc_bind_session "$key" || exit 1
printf '%s\n' "$key"
