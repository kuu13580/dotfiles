# shellcheck shell=bash
# 各スクリプトから source する共通ヘルパ。

die() { echo "$1" >&2; exit 1; }

require_tools() {
  command -v git >/dev/null 2>&1 || die "git が見つかりません。"
  command -v jq  >/dev/null 2>&1 || die "jq が見つかりません (apt install jq / brew install jq)。"
  local top
  top=$(git rev-parse --show-toplevel 2>/dev/null) || die "git リポジトリの中で実行してください。"
  # git が返すパスはルート基準のため、サブディレクトリから呼ばれてもルートで動く
  cd "$top" || die "リポジトリのルートへ移動できません。"
}

# rerere は過去の解消を無言で再適用し、判断を素通りさせるため、rebase 系は必ずこれを通す。
# updateRefs は途中を指す他ブランチを動かすため、設定で有効でも止める
git_rebase() { GIT_EDITOR=true git -c rerere.enabled=false -c rebase.updateRefs=false rebase "$@"; }

# worktree ごとの git dir 配下 (他 worktree の rebase と混ざらない)
state_dir()  { git rev-parse --path-format=absolute --git-path rebase-with-context; }
state_file() { echo "$(state_dir)/state.json"; }

rebase_dir() {
  local d
  for d in rebase-merge rebase-apply; do
    d=$(git rev-parse --path-format=absolute --git-path "$d")
    [ -d "$d" ] && { echo "$d"; return 0; }
  done
  return 1
}
in_rebase() { rebase_dir >/dev/null; }

# rebase-merge/head-name は refs/heads/<branch>
rebase_branch() {
  local d; d=$(rebase_dir) || return 1
  sed 's#^refs/heads/##' "$d/head-name" 2>/dev/null
}

github_repo() {
  command -v gh >/dev/null 2>&1 || return 1
  gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null
}

# パスは core.quotePath で日本語などが "\343..." に化けるため、どれも quotePath=false で取る
unmerged_paths() { git -c core.quotePath=false diff --name-only --diff-filter=U; }

# この停止で解消済みとして add されたファイル (index の resolve-undo)。resolve-undo は exec などの
# コンフリクト以外の停止では前の停止の分が残るため、コンフリクトで止まっている (REBASE_HEAD がある) ときだけ出す
resolved_paths() {
  git rev-parse -q --verify REBASE_HEAD >/dev/null || return 0
  git -c core.quotePath=false ls-files --resolve-undo | awk -F'\t' '!seen[$NF]++ { print $NF }'
}

to_json_array() { jq -R -s 'split("\n") | map(select(length > 0))'; }
