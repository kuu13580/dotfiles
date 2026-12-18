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
  dest="$PC_CONTEXTS/$target"
  # 自動キーに書いた記録は、名前を付けたキーへ移す (移さないと以後どこからも読まれない)
  auto="$PC_CONTEXTS/$(pc_session_key || true)"
  moved=""
  if [ "${auto%/session-"$sid"}" != "$auto" ] && [ -d "$auto" ] && [ "$auto" != "$dest" ]; then
    if [ ! -e "$dest" ]; then
      mkdir -p "$(dirname "$dest")" && mv "$auto" "$dest" && moved=1
      # 別セッションが同時に同じ名前を作っていると、mv は記録をその中へ入れるため戻す
      if [ -d "$dest/${auto##*/}" ]; then mv "$dest/${auto##*/}" "$auto"; moved=""; fi
    fi
    [ -n "$moved" ] || echo "set-key.sh: 自動キーの記録 $auto は $target に既に記録があるため移していません。要る内容は手で移してください" >&2
  fi
  if ! pc_bind_session "$target"; then
    [ -z "$moved" ] || mv "$dest" "$auto"
    echo "set-key.sh: $PC_SESSIONS/$sid に書けません" >&2
    exit 1
  fi
elif in_git; then
  # 無効のまま --worktree に書くと全 worktree 共有の .git/config に入る
  if [ "$(git config --get extensions.worktreeConfig)" != "true" ]; then
    # 有効にすると共通 config の core.bare=true / core.worktree が全 worktree に効くため、git 自身 (sparse-checkout の
    # 有効化) と同じく main worktree の config.worktree へ移す。各手順は set -e で止め、有効にできなければ共通 config へ戻す
    common=$(git rev-parse --path-format=absolute --git-common-dir)
    bare=$(git config --type=bool --file "$common/config" --get core.bare || true)
    wt=$(git config --file "$common/config" --get core.worktree || true)
    if [ "$bare" = true ]; then
      git config --file "$common/config.worktree" core.bare true
      git config --file "$common/config" --unset core.bare
    fi
    if [ -n "$wt" ]; then
      git config --file "$common/config.worktree" core.worktree "$wt"
      git config --file "$common/config" --unset core.worktree
    fi
    if ! git config extensions.worktreeConfig true; then
      [ "$bare" != true ] || git config --file "$common/config" core.bare true
      [ -z "$wt" ] || git config --file "$common/config" core.worktree "$wt"
      echo "set-key.sh: extensions.worktreeConfig を有効にできません" >&2
      exit 1
    fi
  fi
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
