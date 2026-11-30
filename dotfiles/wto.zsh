# wto: Orca の worktree を fzf で選び、Claude を起動する

_wto_usage() {
  cat <<'EOF'
使い方: wto [-r <repo>] [<query>]
  Orca の worktree を fzf で選び、orca agent launch --agent claude で起動する
  -r <repo>  REPO 列(リポジトリの表示名)が一致するものだけ表示する。-r . は今いるディレクトリのリポジトリ
  <query>    fzf の初期クエリ
  -h         このヘルプ
EOF
}

# Linux では素の `orca` が GNOME の画面読み上げを指すことがあるため PATH からは探さない
_wto_cli() {
  if [[ -n "$ORCA_CLI_COMMAND" ]]; then
    print -r -- "$ORCA_CLI_COMMAND"
  elif [[ -x "$HOME/.orca/cli/bin/orca" ]]; then
    print -r -- "$HOME/.orca/cli/bin/orca"
  else
    return 1
  fi
}

# JSON は argv の長さ上限 (1引数 128KiB) を超えうるため、引数ではなく stdin / ファイルで jq に渡す

# $1: worktree list の JSON, $2: repo list の JSON, $3: REPO 名, $4: repoId → TSV (REPO, BRANCH, COMMENT, PATH)
_wto_rows() {
  jq -r --slurpfile repos <(print -r -- "$2") --arg repo "${3:-}" --arg repoId "${4:-}" '
    ($repos[0].result.repos | map({key: .id, value: .displayName}) | from_entries) as $names
    | .result.worktrees[]
    | select((.isArchived | not) and (.isBare | not))
    | select($repoId == "" or .repoId == $repoId)
    | (($names[.repoId] | select(. != "")) // .repoId) as $r
    | select($repo == "" or $r == $repo)
    | [
        $r,
        ((.branch // "") | sub("^refs/heads/"; "") | select(. != "") // "-"),
        ([.comment, .displayName, (.path | split("/") | last)] | map(select((. // "") != "")) | first // "-"),
        .path
      ]
    | map(gsub("[\t\n\r]"; " ")) | join("\t")' <<<"$1"
}

# $1: worktree list の JSON, $2..: ディレクトリ → いずれかを含む worktree の repoId (最長一致)
_wto_repo_id_for_dir() {
  local wt=$1; shift
  jq -r --args '
    [.result.worktrees[] | select(.path as $p | $ARGS.positional | any(. == $p or startswith($p + "/")))]
    | max_by(.path | length) | .repoId // empty' "$@" <<<"$wt"
}

_wto_error() {
  local msg
  msg=$(jq -r '.error.message // empty' <<<"$1" 2>/dev/null)
  print -r -- "${msg:-Orca が起動していない可能性があります}"
}

# $1: エラー時の表示名, $2..: CLI と引数 → 成功時の JSON
_wto_fetch() {
  local label=$1 out; shift
  out=$("$@" 2>/dev/null)
  if [[ $(jq -r '.ok' <<<"$out" 2>/dev/null) != true ]]; then
    print -u2 "wto: ${label}を取得できません: $(_wto_error "$out")"
    return 1
  fi
  print -r -- "$out"
}

wto() {
  local repo="" opt OPTIND=1
  while getopts ":r:h" opt; do
    case $opt in
      r) repo=$OPTARG ;;
      h) _wto_usage; return 0 ;;
      :) print -u2 "wto: -$OPTARG には値が必要です"; return 2 ;;
      *) _wto_usage >&2; return 2 ;;
    esac
  done
  shift $((OPTIND - 1))
  local query="$*"

  local cmd
  for cmd in fzf jq column; do
    (( $+commands[$cmd] )) || { print -u2 "wto: $cmd が見つかりません"; return 1 }
  done
  local cli
  cli=$(_wto_cli) || { print -u2 "wto: Orca CLI が見つかりません (\$ORCA_CLI_COMMAND か ~/.orca/cli/bin/orca が必要)"; return 1 }
  [[ -x $cli ]] || { print -u2 "wto: Orca CLI を実行できません: $cli"; return 1 }

  local wt repos
  wt=$(_wto_fetch "worktree の一覧" "$cli" worktree list --limit 10000 --json) || return 1
  repos=$(_wto_fetch "リポジトリの一覧" "$cli" repo list --json) || return 1
  [[ $(jq -r '.result.truncated' <<<"$wt") == true ]] && print -u2 "wto: 警告: worktree の一覧が途中で打ち切られています"

  local repo_id=""
  if [[ $repo == . ]]; then
    repo_id=$(_wto_repo_id_for_dir "$wt" "$PWD" "${PWD:A}")
    [[ -n $repo_id ]] || { print -u2 "wto: 今いるディレクトリは Orca の worktree ではありません"; return 1 }
    repo=""
  fi

  local rows
  rows=$(_wto_rows "$wt" "$repos" "$repo" "$repo_id") || { print -u2 "wto: worktree の一覧を解釈できません"; return 1 }
  [[ -n $rows ]] || { print -u2 "wto: 該当する worktree がありません${repo:+ (-r $repo)}"; return 1 }

  # 表示は column で揃え、選択後の取り出し用に PATH をタブ区切りの末尾に残す。列が長いと PATH が画面外に出るため preview にも出す
  local table sel
  table=$(paste <(print -r -- $'REPO\tBRANCH\tCOMMENT\tPATH'$'\n'"$rows" | column -t -s $'\t') \
                <(print -r -- $'PATH\n'"$rows" | cut -f4))
  sel=$(print -r -- "$table" | fzf --header-lines=1 --delimiter=$'\t' --with-nth=1 \
        --preview='echo {2}' --preview-window=down,1,wrap --query="$query") || return 1
  "$cli" agent launch --agent claude --worktree "path:${sel##*$'\t'}" --focus
}
