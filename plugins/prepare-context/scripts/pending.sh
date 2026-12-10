#!/usr/bin/env bash
# 記録に未反映の作業があるかを判定する。エージェントによらない共通の判定で、入力の作り方は入口ごとに持つ。
#
# usage: <events> | pending.sh <記録済みの時刻 (epoch 秒。小数可)>
# stdin は新しい順の JSON Lines。各入口が自分の会話ログをこの形に直して渡す
#   {"k":"tool","id":"…","name":"Edit","cls":"edit|research|other","ts":<epoch>}  記録に数えるツール使用
#   {"k":"prompt","ts":<epoch>}  ユーザー発言 (ターンの区切り)
#   {"k":"boundary"}             compact などで以前の作業が文脈に無い地点。ここで打ち切る
# 未反映なら {"reasons":[…],"last_work":<epoch>} を1行出す。反映済み・作業なしなら無出力。
#
# 記録済みの時刻 (索引・詳細・archive・「残す事実なし」の印の mtime のうち最も新しいもの) より新しい作業を、新しいターンから順に見る。作業のあるターンが1つ見つかった時点で読むのをやめる。
# 1ターンが「編集・コミット」「調べもの」「ツール MIN_TOOL_USES 回以上」のどれかに当たれば作業とみなす。
set -uo pipefail

MIN_TOOL_USES=5

MTIME=${1:?usage: pending.sh <recorded_at>}

jq -nc --argjson m "$MTIME" --argjson min "$MIN_TOOL_USES" '
  # mtime が秒でしか取れない環境 (stat の小数秒が無い・秒精度のファイルシステム) では、作業の時刻も秒で比べる
  def ts: (.ts // 0) | if ($m | floor) == $m then floor else . end;
  def summarize:
    unique_by(.id)
    | (map(select(.cls == "edit"))) as $e
    | (map(select(.cls == "research"))) as $r
    | [ (if ($e | length) > 0 then "ファイル編集・コミット" else empty end),
        (if ($r | length) > 0 then "調べもの (\($r | map(.name) | unique | join("・")))" else empty end),
        (if length >= $min then "ツール使用 \(length) 回" else empty end) ] as $reasons
    | if ($reasons | length) > 0 then {reasons: $reasons, last_work: (map(.ts) | max)} else empty end;
  label $out
  | foreach ((inputs | if .k == "boundary" or ts <= $m then {k: "end"} else . end), {k: "end"}) as $e
      ({cur: [], closed: null};
       if $e.k == "tool" then .cur += [$e] | .closed = null else .closed = .cur | .cur = [] end;
       if .closed == null then empty
       else (.closed | summarize) as $s | ($s, break $out)
       end,
       if $e.k == "end" then break $out else empty end)
'
