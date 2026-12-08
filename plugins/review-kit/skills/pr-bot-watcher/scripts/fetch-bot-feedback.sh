#!/usr/bin/env bash
# fetch-bot-feedback.sh
# pr-bot-watcher の cron 用: カレントリポジトリの自分の PR に、まだ対応していない bot の指摘があるかを JSON で出す
# 数えるもの: bot が立てた未解決・未返信のスレッドと、head の commit と --since (監視の登録時刻) より後に出た bot の未返信のレビュー本文
# Usage:
#   bash fetch-bot-feedback.sh [--since <ISO8601 UTC>]            # 自分アサインのオープン PR
#   bash fetch-bot-feedback.sh [--since <ISO8601 UTC>] <PR番号>
# Exit codes: 0 = 検出 / 1 = エラー / 2 = 作業ツリーに未コミットの変更がある / 3 = 対象なし / 4 = 指定した PR が OPEN でない

set -euo pipefail

since=""
if [[ "${1:-}" == "--since" ]]; then
  [[ "${2:-}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || {
    echo "--since は 2026-01-01T00:00:00Z の形で指定してください。cron から呼ばれたときは /review-kit:pr-bot-watcher stop で止めて登録し直してください。" >&2; exit 1; }
  since="$2"; shift 2
fi
target_pr="${1:-}"
if [[ $# -gt 1 || "$target_pr" == -* ]]; then
  echo "Usage: fetch-bot-feedback.sh [--since <ISO8601 UTC>] [<PR番号>]" >&2; exit 1
fi
feedback="$(dirname "$0")/../../review-response/scripts/fetch-pr-feedback.sh"

dirty=$(git status --porcelain 2>&1) || { echo "git status の実行に失敗しました" >&2; exit 1; }
if [[ -n "$dirty" ]]; then
  echo "作業ツリーに未コミットの変更があるため、pr-bot-watcher の確認をスキップしました。変更を commit してください。" >&2
  exit 2
fi
original_branch=$(git branch --show-current 2>&1) || { echo "現在のブランチを取得できませんでした" >&2; exit 1; }

if [[ -n "$target_pr" ]]; then
  urls=$(gh pr view "$target_pr" --json url,state --jq 'select(.state == "OPEN") | .url') || {
    echo "PR #$target_pr の取得に失敗しました。" >&2; exit 1; }
  if [[ -z "$urls" ]]; then
    echo "PR #$target_pr は OPEN ではなくなりました。" >&2
    exit 4
  fi
else
  # 別リポジトリの PR は cron 側で扱えない (検出すると cron が消えて何もされない) ので、カレントリポジトリに絞る
  repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner) || { echo "カレントリポジトリを取得できませんでした。" >&2; exit 1; }
  urls=$(gh search prs --assignee @me --state open --repo "$repo" --limit 100 --json url --jq '.[].url') || {
    echo "gh search prs の実行に失敗しました。" >&2; exit 1; }
fi
[[ -z "$urls" ]] && { echo "対象のオープン PR はありません。" >&2; exit 3; }

results="[]"; failed=0; total=0; errf=$(mktemp); trap 'rm -f "$errf"' EXIT
while IFS= read -r url; do
  total=$((total + 1))
  rc=0; out=$(bash "$feedback" "$url" 2>"$errf") || rc=$?
  # fetch-pr-feedback は長い本文を毎回一時ディレクトリに書き出す (exit 3 でも) ので、3分ごとに溜まらないよう消す
  if [[ "$rc" == 0 || "$rc" == 3 ]]; then
    echo "$out" | jq -r '[.. | .body_file? // empty] | map(sub("/[^/]*$"; "")) | unique[] | select(test("/review-kit-feedback-[^/]+$"))' | xargs -r rm -rf
  fi
  [[ "$rc" == 3 ]] && continue
  if [[ "$rc" != 0 ]]; then
    echo "警告: $url の指摘を取得できませんでした: $(head -1 "$errf")" >&2
    failed=$((failed + 1)); continue
  fi
  # review-response は自分が作者の PR しか扱わない
  echo "$out" | jq -e '.pr.is_mine' >/dev/null || continue
  repo=$(echo "$out" | jq -r .repo); oid=$(echo "$out" | jq -r .pr.head_oid)
  head_at=$(gh api "repos/$repo/commits/$oid" --jq .commit.committer.date 2>"$errf") || {
    echo "警告: $url の head の commit を取得できませんでした: $(head -1 "$errf")" >&2
    failed=$((failed + 1)); continue; }
  pr=$(echo "$out" | jq --arg head_at "$head_at" --arg since "$since" '
    [.threads[] | select(.is_bot and (.replied | not))] as $threads
    | ([$head_at, $since] | max) as $after
    | [.review_bodies[] | select(.is_bot and (.state | IN("APPROVED", "DISMISSED") | not) and (.answered | not) and .at > $after)] as $bodies
    | {number: .pr.number, title: .pr.title, url: .pr.url, repository: .repo,
       headRefName: .pr.head, headRefOid: .pr.head_oid, threads_truncated,
       bot_threads: ($threads | length), bot_review_bodies: ($bodies | length),
       bots: ([$threads[].author, $bodies[].author] | map(sub("\\[bot\\]$"; "")) | unique)}')
  # スレッドが100件を超えて取り切れないときは「対象なし」と言い切れないので、review-response に引き渡す
  if echo "$pr" | jq -e '.bot_threads + .bot_review_bodies > 0 or .threads_truncated' >/dev/null; then
    results=$(echo "$results" | jq --argjson pr "$pr" '. + [$pr]')
  fi
done <<<"$urls"

if [[ "$(echo "$results" | jq length)" == 0 ]]; then
  # 全件失敗を「対象なし」として黙らせると、認証切れなどに気づけない
  if [[ "$failed" -gt 0 && "$failed" == "$total" ]]; then
    echo "すべての PR で指摘を取得できませんでした。" >&2
    exit 1
  fi
  exit 3
fi

jq -n --arg original_branch "$original_branch" --argjson prs "$results" '{original_branch: $original_branch, prs: $prs}'
