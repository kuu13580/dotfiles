#!/usr/bin/env bash
# 明示キーを設定し、解決後の "<repo>/<key>" を stdout に出す。
#
# ブランチ上では現在の worktree とブランチに、default branch・detached HEAD・git 外ではこのセッションに紐づける。
# default branch の checkout に保存すると、同じ checkout の次の作業や同時に動く別セッションが同じ記録に書き込むため。
# worktree に保存するキーは worktree の ID と対にする。git worktree add は実行元の config.worktree を
# 新 worktree へ複製するため、ID が一致しないキーを resolve-key.sh が複製として無視できるようにする。
set -euo pipefail

if [ $# -ne 1 ] || [ -z "$1" ] || [ "$1" = . ] || [ "$1" = .. ]; then
  echo "usage: set-key.sh <key>" >&2
  exit 1
fi

. "$(dirname "$0")/lib.sh"

in_git() { git rev-parse --git-dir >/dev/null 2>&1; }

# セッション ID が無い環境 (Claude Code 以外) では、default branch でも従来どおり worktree に保存する
if pc_branchless && sid=$(pc_session_id); then
  if in_git && current=$(pc_worktree_key); then
    echo "set-key.sh: この worktree の明示キー \`$current\` がセッションの紐づけより優先されます。別の作業のキーなら \`git config --worktree --unset prepare-context.key\` で外してから実行してください" >&2
    exit 1
  fi
  target="$(pc_repo)/$(pc_sanitize "$1")"
  # 自動キーに書いた記録は、名前を付けたキーへ移す (移さないと以後どこからも読まれない)
  auto="$PC_CONTEXTS/$(pc_session_key || true)"
  if [ "${auto%/session-"$sid"}" != "$auto" ] && [ -d "$auto" ] && [ "$auto" != "$PC_CONTEXTS/$target" ]; then
    if [ -e "$PC_CONTEXTS/$target" ]; then
      echo "set-key.sh: 自動キーの記録 $auto は $target に既に記録があるため移していません。要る内容は手で移してください" >&2
    else
      mkdir -p "$(dirname "$PC_CONTEXTS/$target")" && mv "$auto" "$PC_CONTEXTS/$target"
    fi
  fi
  pc_bind_session "$target" || { echo "set-key.sh: $PC_SESSIONS/$sid に書けません" >&2; exit 1; }
elif in_git; then
  # 無効のまま --worktree に書くと全 worktree 共有の .git/config に入る
  [ "$(git config --get extensions.worktreeConfig)" = "true" ] || git config extensions.worktreeConfig true
  git config --worktree prepare-context.key "$1"
  git config --worktree prepare-context.keyOwner "$(pc_worktree_id)"
  git config --worktree prepare-context.keyBranch "$(git rev-parse --abbrev-ref HEAD)"
else
  echo "set-key.sh: git 外でセッション ID も取れないため、キーを保存できません" >&2
  exit 1
fi

key=$("$PC_SCRIPTS/resolve-key.sh")
[ -f "$PC_CONTEXTS/$key/CONTEXT.md" ] || echo "set-key.sh: $key の記録はまだありません" >&2
printf '%s\n' "$key"
