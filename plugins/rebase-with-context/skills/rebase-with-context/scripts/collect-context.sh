#!/usr/bin/env bash
# rebase のコンフリクト停止中に、各 hunk の両側の出どころ (コミット・PR) を JSON で stdout に出す。
#
# HEAD 側 = merge-base 以降に hunk の行範囲を触ったコミット (log -L)。
#   side=upstream は base に入っているコミット、side=own はこの rebase で先に適用した自分のコミット
# replay 側 = 適用中のコミット (REBASE_HEAD) と自分のブランチの PR
#
# exit: 0=出力 / 1=エラー
set -uo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
require_tools
in_rebase || die "rebase 中ではありません。"

MAX_COMMITS_PER_HUNK=10
RD=$(rebase_dir)
ONTO=$(cat "$RD/onto")
ORIG=$(cat "$RD/orig-head")
MB=$(git merge-base "$ORIG" "$ONTO")
BRANCH=$(rebase_branch)
REPLAY=$(git rev-parse --quiet --verify REBASE_HEAD 2>/dev/null || true)
REPO=$(github_repo) || REPO=""

CACHE="$(state_dir)/cache"
mkdir -p "$CACHE" 2>/dev/null || CACHE=$(mktemp -d)

# 作業ツリーのマーカーから各 hunk の位置と、HEAD 側の内容が HEAD のファイルの何行目にあたるかを出す
#   出力: marker_start marker_end head_start head_end (head_end < head_start は HEAD 側が空)
# マーカー外には replay 側の自動マージ済みの変更も入っているので、各 hunk を HEAD 側で置き換えたファイルと
# HEAD のファイル (stage 2) の diff で行番号を HEAD 基準に直す。空行や } が並ぶと diff の対応がずれうるため、
# HEAD 側の内容がその位置に無ければ、近い位置で一致する所を採る
hunks_of() {
  local path="$1" tmp
  tmp=$(mktemp -d)
  # macOS 12 以前の awk は {7} の回数指定を解さないため、マーカーは書き下す
  awk -v dir="$tmp" '
    { sub(/\r$/, "") }
    st == 0 && /^<<<<<<<( |$)/ { st = 1; ms = NR; hs = h + 1; n++; printf "" > (dir "/blk." n); next }
    st == 1 && /^[|][|][|][|][|][|][|]( |$)/ { st = 2; next }
    (st == 1 || st == 2) && /^=======$/ { st = 3; he = h; close(dir "/blk." n); next }
    st == 3 && /^>>>>>>>( |$)/ { print ms, NR, hs, he, n; st = 0; next }
    st == 1 { print > (dir "/blk." n) }
    st == 0 || st == 1 { h++; print > (dir "/ours") }
  ' "$path" > "$tmp/ranges"
  touch "$tmp/ours"
  git show ":2:$path" > "$tmp/head" 2>/dev/null
  git diff --no-index --no-ext-diff --no-color --ignore-cr-at-eol --inter-hunk-context=0 -U0 "$tmp/head" "$tmp/ours" > "$tmp/diff"
  # diff の hunk (@@ -a,b +c,d @@) より後ろの行は d - b だけずれる
  awk -v dir="$tmp" '
    function head_line(x,   i, s) { s = 0; for (i = 1; i <= k; i++) if (x > end[i]) s += shift[i]; return x - s }
    function at(p,   i) { if (p < 1 || p + len - 1 > nh) return 0; for (i = 1; i <= len; i++) if (H[p + i - 1] != B[i]) return 0; return 1 }
    FILENAME == ARGV[1] {
      if ($0 !~ /^@@ /) next
      split($2, o, ","); split($3, n, ",")
      b = (2 in o) ? o[2] : 1; c = substr(n[1], 2) + 0; d = (2 in n) ? n[2] : 1
      k++; end[k] = (d == 0) ? c : c + d - 1; shift[k] = d - b
      next
    }
    FILENAME == ARGV[2] { sub(/\r$/, ""); H[++nh] = $0; next }
    $4 < $3 { s = head_line($3 - 1) + 1; print $1, $2, s, s - 1; next }
    {
      len = 0; f = dir "/blk." $5
      while ((getline line < f) > 0) { sub(/\r$/, "", line); B[++len] = line }
      close(f)
      s = head_line($3)
      if (!at(s)) for (j = 1; j <= nh; j++) { if (at(s - j)) { s -= j; break } if (at(s + j)) { s += j; break } }
      print $1, $2, s, s + len - 1
    }
  ' "$tmp/diff" "$tmp/head" "$tmp/ranges"
  rm -rf "$tmp"
}

# 新しい順に最大 MAX_COMMITS_PER_HUNK 件を出す。1 行目は出さなかった古いコミットの件数
limit_commits() { awk -v max="$MAX_COMMITS_PER_HUNK" 'NR <= max { a[NR] = $0 } END { print (NR > max ? NR - max : 0); for (i = 1; i <= NR && i <= max; i++) print a[i] }'; }

commits_touching() {
  local path="$1" s="$2" e="$3"
  # HEAD 側が空なら、消えた行を挟む前後 2 行を辿る (前の 1 行だけだと消したコミットが掛からない)。
  # 末尾で後ろの行が無ければ前の 1 行にする
  if [ "$e" -lt "$s" ]; then e=$s; s=$(( s > 1 ? s - 1 : 1 )); fi
  { git log -L "$s,$e:$path" --format=%H -s "$MB..HEAD" 2>/dev/null ||
    git log -L "$s,$s:$path" --format=%H -s "$MB..HEAD" 2>/dev/null; } | limit_commits
}

prs_of_commit() {
  local sha="$1" f="$CACHE/commit-$1.json"
  [ -n "$REPO" ] || { echo '[]'; return; }
  [ -f "$f" ] || gh api "repos/$REPO/commits/$sha/pulls" --jq '[.[].number][0:3]' > "$f" 2>/dev/null || echo '[]' > "$f"
  cat "$f"
}

PR_QUERY='query($owner:String!,$name:String!,$num:Int!){repository(owner:$owner,name:$name){pullRequest(number:$num){
  number title url state mergedAt baseRefName headRefName body
  closingIssuesReferences(first:5){nodes{number title}}
  reviewThreads(first:100){nodes{path line isResolved comments(first:20){nodes{author{login} body}}}}}}}'

pr_detail() {
  local num="$1" paths="$2" f="$CACHE/pr-$1.json"
  if [ ! -f "$f" ]; then
    gh api graphql -F owner="${REPO%/*}" -F name="${REPO#*/}" -F num="$num" -f query="$PR_QUERY" \
      --jq '.data.repository.pullRequest' > "$f" 2>/dev/null || { rm -f "$f"; echo null; return; }
  fi
  # レビュースレッドはコンフリクトしたファイルに付いたものだけ
  jq --argjson paths "$paths" '{
      number, title, url, state, merged_at: .mergedAt, base: .baseRefName, head: .headRefName,
      body: (.body // "" | .[0:6000]),
      closing_issues: .closingIssuesReferences.nodes,
      review_threads: [.reviewThreads.nodes[] | select(.path as $p | $paths | index($p))
        | {path, line, resolved: .isResolved,
           comments: [.comments.nodes[] | {author: .author.login, body: (.body | .[0:1500])}]}]
    }' "$f"
}

UNMERGED=$(unmerged_paths)
PATHS_JSON=$(printf '%s\n' "$UNMERGED" | to_json_array)

files='[]'
all_commits=""
while IFS= read -r path; do
  [ -n "$path" ] || continue
  code=$(git status --porcelain=v1 -- "$path" | head -n 1 | cut -c1-2)
  hunks='[]'; path_commits='[]'; path_omitted=0; markers=false
  if [ -f "$path" ] && grep -qE '^<{7}( |$)' "$path"; then
    markers=true
    while read -r ms me hs he; do
      out=$(commits_touching "$path" "$hs" "$he")
      cs=$(sed 1d <<< "$out")
      all_commits+="$cs"$'\n'
      hunks=$(jq --argjson ms "$ms" --argjson me "$me" --argjson hs "$hs" --argjson he "$he" \
        --argjson cs "$(printf '%s\n' "$cs" | to_json_array)" --argjson omitted "$(head -n 1 <<< "$out")" \
        '. + [{marker_lines: [$ms, $me], head_lines: (if $he < $hs then null else [$hs, $he] end),
               head_gap_after: (if $he < $hs then $hs - 1 else null end),
               head_commits: $cs, omitted_commits: $omitted}]' <<< "$hunks")
    done < <(hunks_of "$path" | cut -d' ' -f1-4)
  else
    # modify/delete 等。ファイル単位で HEAD 側の変更コミットを取る
    out=$(git log --format=%H "$MB..HEAD" -- "$path" | limit_commits)
    cs=$(sed 1d <<< "$out")
    all_commits+="$cs"$'\n'
    path_commits=$(printf '%s\n' "$cs" | to_json_array)
    path_omitted=$(head -n 1 <<< "$out")
  fi
  files=$(jq --arg path "$path" --arg code "$code" --argjson markers "$markers" \
    --argjson hunks "$hunks" --argjson pc "$path_commits" --argjson po "$path_omitted" \
    '. + [{path: $path, status: $code, markers: $markers, hunks: $hunks, head_commits: $pc, omitted_commits: $po}]' <<< "$files")
done <<< "$UNMERGED"

OWN_PR=""
[ -n "$REPO" ] && OWN_PR=$(gh pr view "$BRANCH" --json number -q .number 2>/dev/null) || true

commits='{}'; pr_nums=""
[ -n "$OWN_PR" ] && pr_nums+="$OWN_PR"$'\n'
while IFS= read -r sha; do
  [ -n "$sha" ] || continue
  if git merge-base --is-ancestor "$sha" "$ONTO"; then side=upstream; prs=$(prs_of_commit "$sha")
  else side=own; prs=$(jq -n --arg n "$OWN_PR" 'if $n == "" then [] else [$n | tonumber] end'); fi
  pr_nums+=$(jq -r '.[]' <<< "$prs")$'\n'
  commits=$(jq --arg sha "$sha" --arg side "$side" --argjson prs "$prs" \
    --arg subject "$(git log -1 --format=%s "$sha")" --arg body "$(git log -1 --format=%b "$sha" | head -c 2000)" \
    '. + {($sha): {side: $side, subject: $subject, body: $body, prs: $prs}}' <<< "$commits")
done < <(printf '%s' "$all_commits" | awk 'NF && !seen[$0]++')

prs='{}'
if [ -n "$REPO" ]; then
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    prs=$(jq --arg n "$n" --argjson d "$(pr_detail "$n" "$PATHS_JSON")" '. + {($n): $d}' <<< "$prs")
  done < <(printf '%s' "$pr_nums" | awk 'NF && !seen[$0]++')
fi

jq -n \
  --arg repo "$REPO" --arg onto "$ONTO" --arg mb "$MB" --arg head "$(git rev-parse HEAD)" --arg branch "$BRANCH" \
  --arg replay "$REPLAY" \
  --arg replay_subject "$([ -n "$REPLAY" ] && git log -1 --format=%s "$REPLAY")" \
  --arg replay_body "$([ -n "$REPLAY" ] && git log -1 --format=%b "$REPLAY" | head -c 4000)" \
  --arg own_pr "$OWN_PR" \
  --argjson files "$files" --argjson commits "$commits" --argjson prs "$prs" \
  '{github_repo: (if $repo == "" then null else $repo end), branch: $branch,
    onto: $onto, merge_base: $mb, head: $head,
    replay: {commit: $replay, subject: $replay_subject, body: $replay_body},
    own_pr: (if $own_pr == "" then null else ($own_pr | tonumber) end),
    files: $files, commits: $commits, prs: $prs}'
