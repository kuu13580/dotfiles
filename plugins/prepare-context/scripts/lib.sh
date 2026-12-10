# エージェントによらない共通処理。各入口から source する。

PC_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PC_CONTEXTS="$HOME/.claude/contexts"
PC_LOG="${PREPARE_CONTEXT_LOG:-$PC_CONTEXTS/prepare-context.log.jsonl}"
PC_SKILL="$PC_SCRIPTS/../skills/prepare-context/SKILL.md"
# セッション ID → キーの対応。中身は "<repo>/<key>" の1行。repo 名と衝突しないよう . で始める
PC_SESSIONS="$PC_CONTEXTS/.sessions"
# 索引 (CONTEXT.md) から詳細を切り出す目安。分量の上限ではない
PC_MAX_BYTES=16384

# カレントディレクトリとセッションからキーを解決し KEY / DIR / RECORD / TOPICS / ARCHIVE / CHECKED を設定する。未解決なら 1。
# フックは入力の session_id を SID に入れてから呼ぶ (環境変数の CLAUDE_CODE_SESSION_ID より優先する)
pc_resolve() {
  [ -z "${SID:-}" ] || export PREPARE_CONTEXT_SESSION_ID="$SID"
  KEY=$("$PC_SCRIPTS/resolve-key.sh") || return 1
  DIR="$PC_CONTEXTS/$KEY"
  RECORD="$DIR/CONTEXT.md"
  TOPICS="$DIR/topics"
  ARCHIVE="$DIR/CONTEXT.archive.md"
  # 「残す事実なし」と判断した時刻の印。記録を書かずに未反映の通知を消すために使う
  CHECKED="$DIR/.checked"
}

# 記録を書く時期を伝える1行。書く時期は本体に任せ、どのエージェントにも記録の注入と一緒に渡す。pc_resolve の後に呼ぶ
pc_when() {
  printf '%s' "prepare-context: 区切り (設計が固まった・決定が変わった・調査が決着した・コミットした) ごとに ${RECORD} (索引) と同じ場所の topics/ (論点ごとの詳細) を更新する。基準は prepare-context スキルで、文脈にスキル本文が無いとき (初回・compact の後) だけスキルを読み、以後は同じ基準で直接更新する。記録は回答を書く前に済ませ、回答の末尾に記録の報告を付けない (最後のメッセージが本文でなくなるため)。"
}

# 小数秒まで出す。transcript の時刻はミリ秒を持ち、秒で切ると記録の直後 (同じ秒) の作業を反映済みと誤るため。
# GNU は date の %N、BSD は stat の %Fm。どちらも取れなければ秒
pc_mtime() {
  local t
  [ -f "$1" ] || { echo 0; return; }
  t=$(date -r "$1" +%s.%N 2>/dev/null)
  case "$t" in '' | *[!0-9.]* | *.) t=$(stat -f %Fm "$1" 2>/dev/null) ;; esac
  case "$t" in '' | *[!0-9.]* | *.) t=$(date -r "$1" +%s) ;; esac
  printf '%s\n' "$t"
}

# 索引・詳細・archive・「残す事実なし」の印のうち最も新しいもの。これより新しい作業が未反映。
# bash 3.2 の -nt は秒までしか比べないため、小数秒の値で比べる
pc_recorded_at() {
  local f
  for f in "$RECORD" "$CHECKED" "$ARCHIVE" "$TOPICS"/*.md; do pc_mtime "$f"; done | awk 'NR == 1 || $1 + 0 > m + 0 { m = $1 } END { print m }'
}

# 注入する索引の前に置く1行。pc_resolve の後に呼ぶ
pc_header() {
  printf '<!-- prepare-context: %s を自動読み込み。このタスクで確定済みの事実と決定の索引です。各行が指す詳細 (同じ場所の topics/) は注入していないため、その論点に触れる前に読んでください -->' "$RECORD"
}

# usage: pc_files <dir>。記録を構成するファイルを dir からの相対パスで1行ずつ出す
pc_files() {
  (cd "$1" 2>/dev/null || exit 0
   for f in CONTEXT.md CONTEXT.archive.md topics/*.md; do [ -f "$f" ] && printf '%s\n' "$f"; done)
}

# 注入の後ろに付ける点検の文面。索引の超過・リンク切れ・索引から辿れない詳細のどれも無ければ無出力。pc_resolve の後に呼ぶ
pc_checks() {
  local bytes refs f missing="" orphan=""
  bytes=$(wc -c <"$RECORD" | tr -d ' ')
  # リンクは markdown の ](topics/<名前>.md) の形だけを数える (本文中の topics/ への言及を拾わないため)
  refs=$(grep -o '](topics/[^)/]*\.md)' "$RECORD" 2>/dev/null | sed 's/^](//; s/)$//' | sort -u)
  while IFS= read -r f; do
    [ -n "$f" ] && [ ! -f "$DIR/$f" ] && missing="$missing $f"
  done <<<"$refs"
  for f in "$TOPICS"/*.md; do
    [ -f "$f" ] || continue
    printf '%s\n' "$refs" | grep -qxF "topics/${f##*/}" || orphan="$orphan topics/${f##*/}"
  done
  if [ "$bytes" -gt "$PC_MAX_BYTES" ]; then
    printf 'prepare-context: 索引が切り出しの目安を超過 (%s / %s bytes)。上限ではなく、詳細を topics/ へ移す合図。次の更新時に以下だけ点検し、該当が無ければそのままでよい。\n- 2KB を超える節 → 詳細を topics/<論点>.md へ移し、索引には結論1行・リンク・読む場面を残す\n- 「現在地」に積まれた事実・決定 → 論点ごとに仕分けて topics/ へ。索引の現在地には次にやることだけを残す\n- 撤回・置き換えた決定、決着した調査の現在地 → CONTEXT.archive.md へ\n- 探索の経路・生ログ → 取り除く\n- 同じ論点の食い違い → 事実・状態は今の値に書き換え、旧い決定は archive へ\n- 「詳細は archive の <節名>」と書いた現役の情報 → archive から topics/ へ戻し、索引の行をリンクに書き換える\n- 完了したタスク (マージ済みなど) → ユーザーに確認のうえディレクトリごと削除\n移すだけで、要約で縮めない (詳細は topics/ に全文を残す)。\n' \
      "$bytes" "$PC_MAX_BYTES"
  fi
  [ -z "$missing" ] || printf 'prepare-context: 索引が指す詳細が見つかりません:%s。リンクを直すか、詳細を書き直してください。\n' "$missing"
  [ -z "$orphan" ] || printf 'prepare-context: 索引から辿れない詳細があります:%s。現役なら索引に結論1行と [..](topics/<名前>.md) の形のリンクを足し、不要なら中身を CONTEXT.archive.md へ移してファイルを消してください。\n' "$orphan"
}

# BSD date は %N を持たないため、bash 5 の EPOCHREALTIME が無ければ秒精度にする
pc_now_ms() {
  if [ -n "${EPOCHREALTIME:-}" ]; then
    local t=${EPOCHREALTIME//[!0-9]/}
    echo $((${t:0:${#t}-3}))
  else
    echo $(($(date +%s) * 1000))
  fi
}

if command -v tac >/dev/null 2>&1; then pc_reverse() { tac "$1"; }; else pc_reverse() { tail -r "$1"; }; fi

# usage: pc_timeout <秒> <command...>。打ち切ったら timeout と同じ 124 を返す
pc_timeout() {
  local secs=$1; shift
  if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"; return; fi
  if command -v gtimeout >/dev/null 2>&1; then gtimeout "$secs" "$@"; return; fi
  # macOS 標準には timeout が無いので bash で打ち切る。打ち切ったかは見張り役が印のファイルを消したかで見る
  local pid watcher rc mark
  mark=$(mktemp) || { "$@"; return; }
  "$@" & pid=$!
  ( trap 'kill "$s" 2>/dev/null; exit 0' TERM
    sleep "$secs" & s=$!
    wait "$s" && rm -f "$mark" && kill "$pid" 2>/dev/null ) & watcher=$!
  wait "$pid"; rc=$?
  kill "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
  [ -e "$mark" ] || rc=124
  rm -f "$mark"
  return "$rc"
}

# usage: pc_log <event> [追加の JSON オブジェクト]。PC_AGENT / SID / KEY を共通項目として付ける。ログの失敗でフックを止めない
pc_log() {
  local extra=${2:-}
  [ -n "$extra" ] || extra='{}'
  mkdir -p "$(dirname "$PC_LOG")" 2>/dev/null
  jq -nc --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg event "$1" --arg agent "${PC_AGENT:-}" \
    --arg sid "${SID:-}" --arg key "${KEY:-}" --argjson extra "$extra" \
    '{ts: $ts, event: $event, agent: $agent, session_id: $sid, key: $key} + $extra' >>"$PC_LOG" 2>/dev/null || true
}

pc_notify() { jq -nc --arg m "prepare-context: $1" '{systemMessage: $m}'; }

# --- キーの解決 (resolve-key.sh・set-key.sh から使う) ---

# パス区切りと空白を - に畳む
pc_sanitize() { printf '%s' "$1" | tr '/[:space:]\\:*?"<>|' '-'; }

# git 内ならリポジトリ名、git 外なら no-git
pc_repo() {
  local common_dir name
  common_dir=$(git rev-parse --git-common-dir 2>/dev/null) || { echo no-git; return; }
  [ "${common_dir#/}" = "$common_dir" ] && common_dir="$(cd "$common_dir" && pwd)"
  # <repo>/.git (bare を <repo>/.bare に置く構成も) は親の名前。サブモジュール (.git/modules/<name>) と bare (<repo>.git) は自身の名前
  name=$(basename "$common_dir")
  case "$name" in .*) basename "$(dirname "$common_dir")" ;; *) printf '%s\n' "${name%.git}" ;; esac
}

# 記録先をブランチ名で決められない状態 (git 外・default branch・detached HEAD) なら 0
pc_branchless() {
  local branch origin_head
  branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || return 0
  case "$branch" in main | master | develop | HEAD) return 0 ;; esac
  origin_head=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null) || return 1
  [ "$branch" = "${origin_head#origin/}" ]
}

# worktree の ID。main worktree は "."、linked worktree は "worktrees/<id>"
pc_worktree_id() {
  local id
  id=$(git rev-parse --absolute-git-dir) || return 1
  id=${id#"$(git rev-parse --path-format=absolute --git-common-dir)"}; id=${id#/}
  printf '%s\n' "${id:-.}"
}

# この worktree に set-key.sh で設定した明示キー (他 worktree からの複製は除く)。無ければ 1。
# 設定したブランチ (keyBranch) から離れたら使わない。マージ後に main へ戻った checkout の次の作業が同じ記録に書き込むため
pc_worktree_key() {
  local key owner branch
  key=$(git config prepare-context.key 2>/dev/null) || return 1
  owner=$(git config prepare-context.keyOwner 2>/dev/null) || return 1
  [ -n "$key" ] && [ "$owner" = "$(pc_worktree_id)" ] || return 1
  branch=$(git config prepare-context.keyBranch 2>/dev/null) || branch=""
  [ -z "$branch" ] || [ "$branch" = "$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" ] || return 1
  printf '%s\n' "$key"
}

# このセッションの ID。ファイル名に使うため英数字・-・_ 以外を含むものは無いものとする
pc_session_id() {
  local sid=${PREPARE_CONTEXT_SESSION_ID:-${CLAUDE_CODE_SESSION_ID:-}}
  case "$sid" in '' | *[!A-Za-z0-9_-]*) return 1 ;; esac
  printf '%s\n' "$sid"
}

# このセッションに紐づいたキー ("<repo>/<key>")。無ければ 1
pc_session_key() {
  local sid key
  sid=$(pc_session_id) || return 1
  [ -f "$PC_SESSIONS/$sid" ] || return 1
  key=$(head -n 1 "$PC_SESSIONS/$sid")
  case "$key" in */*/* | ./* | ../* | */. | */..) return 1 ;; ?*/?*) ;; *) return 1 ;; esac
  printf '%s\n' "$key"
}

# usage: pc_bind_session <"<repo>/<key>">。このセッションをキーに紐づける
pc_bind_session() {
  local sid tmp
  sid=$(pc_session_id) || return 1
  mkdir -p "$PC_SESSIONS" && tmp=$(mktemp "$PC_SESSIONS/.$sid.XXXXXX") || return 1
  printf '%s\n' "$1" >"$tmp" && mv -f "$tmp" "$PC_SESSIONS/$sid" || { rm -f "$tmp"; return 1; }
}
