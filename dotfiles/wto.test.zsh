#!/usr/bin/env zsh
# Run: zsh dotfiles/wto.test.zsh

emulate -L zsh
source "${0:A:h}/wto.zsh"

typeset -i PASS=0 FAIL=0
_assert_eq() {
  if [[ "$1" == "$2" ]]; then
    (( PASS++ )); printf '  \033[32m✓\033[0m %s\n' "$3"
  else
    (( FAIL++ )); printf '  \033[31m✗\033[0m %s\n      expected: %s\n      got:      %s\n' "$3" "$2" "$1"
  fi
}

wt_json='{"ok":true,"result":{"truncated":false,"worktrees":[
  {"repoId":"r1","path":"/src/app","branch":"refs/heads/main","comment":"","displayName":"app","isArchived":false,"isBare":false},
  {"repoId":"r1","path":"/src/app-wt/feat","branch":"refs/heads/feat/x","comment":"機能 X\tの対応","displayName":"feat","isArchived":false,"isBare":false},
  {"repoId":"r1","path":"/src/app-wt/old","branch":"refs/heads/old","comment":"","displayName":"old","isArchived":true,"isBare":false},
  {"repoId":"r2","path":"/src/lib","branch":"","comment":"","displayName":"","isArchived":false,"isBare":false},
  {"repoId":"r2","path":"/src/lib.git","branch":"","comment":"","displayName":"lib","isArchived":false,"isBare":true},
  {"repoId":"r3","path":"/src/app/vendor/sub","branch":"refs/heads/main","comment":"","displayName":"sub","isArchived":false,"isBare":false},
  {"repoId":"r2","path":"/src/a\\b/","branch":"refs/heads/x","comment":"","displayName":"","isArchived":false,"isBare":false},
  {"repoId":"r9","path":"/src/unknown","branch":"refs/heads/main","comment":"","displayName":"unknown","isArchived":false,"isBare":false}
]}}'
repos_json='{"ok":true,"result":{"repos":[{"id":"r1","displayName":"app"},{"id":"r2","displayName":"lib"},{"id":"r3","displayName":"app"}]}}'

print "_wto_rows"
_assert_eq "$(_wto_rows "$wt_json" "$repos_json")" "$(print -r -- $'app\tmain\tapp\t/src/app
app\tfeat/x\t機能 X の対応\t/src/app-wt/feat
lib\t-\tlib\t/src/lib
app\tmain\tsub\t/src/app/vendor/sub
lib\tx\t-\t/src/a\\b/
r9\tmain\tunknown\t/src/unknown')" "アーカイブ・bare を除き、BRANCH・COMMENT・REPO を整える"
_assert_eq "$(_wto_rows "$wt_json" "$repos_json" app | cut -f4)" $'/src/app\n/src/app-wt/feat\n/src/app/vendor/sub' "REPO 名で絞ると同名の別リポジトリも含む"
_assert_eq "$(_wto_rows "$wt_json" "$repos_json" "" r1 | cut -f4)" $'/src/app\n/src/app-wt/feat' "repoId で絞る"
_assert_eq "$(_wto_rows "$wt_json" "$repos_json" nope)" "" "一致しない REPO 名は空"
big=$(jq -c '.result.worktrees += [range(200) as $i | .result.worktrees[0] | .path += "/p\($i)" | .comment = ("x" * 1000)]' <<<"$wt_json")
_assert_eq "$(_wto_rows "$big" "$repos_json" | wc -l | tr -d ' ')" 206 "引数の長さ上限を超える JSON も扱える"

print "_wto_repo_id_for_dir"
_assert_eq "$(_wto_repo_id_for_dir "$wt_json" /src/app-wt/feat/src)" r1 "worktree 配下のディレクトリ"
_assert_eq "$(_wto_repo_id_for_dir "$wt_json" /src/app/vendor/sub/x)" r3 "入れ子なら最長一致"
_assert_eq "$(_wto_repo_id_for_dir "$wt_json" /src/application)" "" "パスの途中の一致は対象外"
_assert_eq "$(_wto_repo_id_for_dir "$wt_json" /elsewhere)" "" "worktree の外は空"
_assert_eq "$(_wto_repo_id_for_dir "$wt_json" /real/feat /src/app-wt/feat)" r1 "どれか1つのディレクトリが含まれればよい"

print "_wto_cli"
tmp=$(mktemp -d)
_assert_eq "$(ORCA_CLI_COMMAND=/opt/orca HOME=$tmp _wto_cli)" /opt/orca "\$ORCA_CLI_COMMAND を優先"
_assert_eq "$(ORCA_CLI_COMMAND= HOME=$tmp _wto_cli; print $?)" 1 "どちらも無ければ失敗"
mkdir -p $tmp/.orca/cli/bin && print '#!/bin/sh' >$tmp/.orca/cli/bin/orca && chmod +x $tmp/.orca/cli/bin/orca
_assert_eq "$(ORCA_CLI_COMMAND= HOME=$tmp _wto_cli)" $tmp/.orca/cli/bin/orca "~/.orca/cli/bin/orca を使う"
rm -rf $tmp

print "wto"
_assert_eq "$(ORCA_CLI_COMMAND=/bin/false wto 2>&1; print $?)" $'wto: worktree の一覧を取得できません: Orca が起動していない可能性があります\n1' "CLI が失敗したら理由を出して非ゼロ"
_assert_eq "$(wto -r 2>&1; print $?)" $'wto: -r には値が必要です\n2' "-r の値なし"

print "\n$PASS passed, $FAIL failed"
(( FAIL == 0 ))
