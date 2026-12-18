# prepare-context

セッションや compact を跨いでも設計判断が失われないようにするための、引き継ぎ記録の運用をプラグイン化したもの。

確認した事実と決定を `~/.claude/contexts/<repo>/<key>/` に残し、`SessionStart` フックが (compact 後も含めて) 索引の `CONTEXT.md` だけを自動的に読み戻す。論点ごとの詳細は `topics/` に置き、要るときにだけ読む。

| 場面 | 誰が記録を書くか |
| --- | --- |
| 作業の区切り | 本体 (`SessionStart` で区切りごとに書くよう伝えてある) |
| 閉じる・放置する前 | 本体 (ユーザーが `/prepare-context` を打つか依頼する)。未反映の作業があれば `Stop` フックが画面に1行で知らせる |
| compact の直前 | 未反映の作業があれば、`PreCompact` フックが会話を丸ごと引き継いだ分身に書かせる |

## 解決したい問題

| 問題 | 現状 |
| --- | --- |
| 1セッションで進めるとノイズが溜まる | 調査ログ・撤回された指摘・試行錯誤が同じ文脈に積み上がり、compact で結論が薄まる |
| セッションや compact を跨ぐと決定が失われる | 設計時の判断根拠が後続フェーズに届かず、同じ議論を繰り返す |
| 同一タスクの別セッションへ指摘が伝わらない | 同じ誤りを繰り返し、原因が追いにくくなる (記録に書けば全セッションへ注入される) |

## 使い方

```bash
/prepare-context 調査   # 確認した事実を根拠付きで書き出す
/prepare-context 設計   # 決定 (論点・決定・理由) と前提・保留を書き出す
/prepare-context 実装   # 決定の変更履歴と新事実を追記する
/prepare-context pr     # コードから読み取れない設計思想を PR 本文の素材として出す
```

読み込みに専用の入口は無い。通常は `SessionStart` が担い、途中の読み直しはスキルが拾う。

## 全体の流れ

記録を読む・書く・知らせる・compact 前に書かせる、の4つの場面で、誰が何をどこへ入れるか。本体の文脈に入るのは `SessionStart` の stdout だけで、`Stop` と `PreCompact` の通知は画面にだけ出る。各場面の分岐の詳細は後ろの「キーの解決」「SessionStart フックの挙動」「未反映の通知 (Stop)」「compact 前の記録 (PreCompact)」にある。

```mermaid
sequenceDiagram
    participant U as ユーザー
    participant M as Claude
    participant C as 分身
    participant H as フック
    participant K as resolve-key.sh
    participant F as CONTEXT.md (索引)
    participant T as topics/ (詳細)
    participant A as CONTEXT.archive.md

    Note over U,A: 読む: セッション開始 (startup・resume・clear・compact)
    H->>K: キーを解決 (load-record.sh)
    alt キー未解決 (セッション ID が取れない)
        H-->>M: 何も出さない
    else 記録なし
        H-->>M: 記録が無いことの1行
    else 記録あり
        H->>F: 読む
        H-->>M: stdout で索引の全文を挿入<br/>16KB 超なら切り出しの案内、compact 後なら差分確認の1行を付加
    end
    H-->>M: 区切りごとに記録を書く・回答の前に済ませる、の1行
    opt 索引の行が指す論点に触れるとき
        M->>T: 詳細を読む
    end

    Note over U,A: 書く: 作業の区切り、/prepare-context フェーズ名、または自然言語の依頼
    M->>K: キーを解決
    opt 名前を付ける・「<名前> の続き」と言われた・default branch からブランチを切った
        M->>K: set-key.sh で worktree かセッションに紐づける
    end
    M->>F: 結論・次にやること・保留を書き出す、または追記・書き換え
    M->>T: 2KB を超える論点の詳細を書く
    M->>A: 撤回・置き換えた決定を移す

    Note over U,A: 知らせる: 応答を終えたとき (Stop)
    H->>H: 記録より新しい作業を transcript から探す (stop.sh)
    alt 未反映の作業あり
        H-->>U: systemMessage で1行 (本体には渡らない)
    else 反映済み・作業なし・キー未解決
        H-->>U: 何も出さない
    end

    Note over U,A: compact の直前 (PreCompact)
    H->>H: 同じ判定 (pre-compact.sh)
    opt 未反映の作業あり
        H->>H: 記録を一時ディレクトリへコピー
        H->>C: claude -p --resume --fork-session で起動 (同期で待つ)
        C->>H: コピーを編集
        H->>F: 変わっていれば書き戻す
        H-->>U: 結果を systemMessage で1行 (失敗しても compact は止めない)
    end
```

## 記録の構成

`~/.claude/contexts/<repo>/<key>/` に置く。

| ファイル | 役割 | 注入 | 目安 |
| --- | --- | --- | --- |
| `CONTEXT.md` | 索引。現役の事実・決定の結論、次にやること、保留 | `SessionStart` で自動 | **16KB** |
| `topics/<論点>.md` | 1論点の詳細 (根拠・理由・手順・潰した仮説・調査の観測) | しない | なし |
| `CONTEXT.archive.md` | 撤回・置き換えられた決定と、変えた理由 | しない | なし |

### 索引と詳細に分ける理由

compact のたびに記録の全文が注入されるため、大きい記録ほど compact 後の文脈を消費していた。v0.6.0 までの記録123件の実測は次のとおり。

| 実測 | 値 |
| --- | --- |
| `CONTEXT.md` の中央値 / 75%点 / 最大 | 7.8KB / 16.8KB / 120KB |
| 16KB を超える記録 | 31件 (全体の容量の62%) |
| 2KB を超える節 | 全1,137節のうち172節。16KB 超の記録では容量の62%を占める |
| 16KB 超の31件の膨らみ方 | 24件は多数の節に分散、7件は「現在地」1節が79〜86% |

この結果から、分け方を次のように決めた。

| 決定 | 理由 |
| --- | --- |
| 1節が 2KB を超えたら詳細を `topics/` へ移す。小さい節は索引に全文を置く | 節の中央値は 0.9KB で、小さい節まで分けても読む往復が増えるだけ。行数を基準にしないのは、1行が300〜900字の記録が多いため |
| 移した論点は、索引に結論1行・リンク・読む場面を残す | リンクと題名だけでは決まった内容が文脈に無く、モデルは全部読む (削減にならない) か、読まずに記録と違う判断をする |
| 詳細は論点で分け、事実・決定のような種類では分けない | 種類で分けると1ファイルが大きいままで、1論点のために種類全体を読む |
| 索引の「現在地」は次にやることだけにし、観測・事実・決定は論点へ仕分ける | 「現在地」に時系列で積む記録が最も大きく膨らんでいた |
| 詳細は `topics/` サブディレクトリに置く | 記録のディレクトリには下書きやパッチなど別の用途のファイルも置かれる。分けておくと、索引から辿れない詳細をフックが検出できる |

archive の役目は**もう真ではないものの保管**のままで、現役の詳細の置き場は `topics/`。

**16KB は分量の上限ではなく、詳細を `topics/` へ移す合図**で、超えても何も強制されない。v0.6.0 までの 64KB は「記録がログへ変質した」ことの警報で、水準をきつくするとモデルが要約して根拠を落とすおそれがあった。切り出しは内容を移すだけで削らないため、水準を下げても要約には向かわない。要約による圧縮は引き続き禁止で、選択肢は「`topics/` へ移す」「archive へ移す」「そのまま残す」の3つ。判断がつかないものは `topics/` に残す。

索引から辿れない詳細は失われたのと同じになるため、`SessionStart` が索引のリンク切れと、索引に載っていない `topics/*.md` を知らせる。

既存の記録は自動では移行しない。索引が 16KB を超えた記録を、次の更新時にモデルが切り出す。

### 記録の書き方

**形式は決めない。**章立て・順序・表かプロースかは、そのセッションが素材に合わせて決める。雛形も置いていない。固定なのは置き場とファイル名 (フックが `CONTEXT.md` と `topics/*.md` を名前で読む)、冒頭にタスクの一行説明を置くこと、上の索引と詳細の分け方だけ。

規約が持つのは**何を残すかの判断基準**であって、書き方ではない。

| 残す | 残さない |
| --- | --- |
| 確認した事実と根拠 (パス:行番号 / URL / 実測値) | 探索の経路 (どのコマンドを先に打ったか) |
| 再検証の手順 (手順自体が資産になるもの) | ツール出力の生ログ |
| 決定と、同じ判断を再現できる粒度の理由 | 変更予定ファイル一覧 (実装中に陳腐化する) |
| 潰した仮説と潰した根拠 (ペアで) | 撤回された指摘・一過性の訂正 |
| 未決着の調査の現在地 (症状・再現手順・次に見る場所) | |

迷ったら基準は1つ、**後続が同じ作業をやり直さずに済むか**。

v0.1.0 は3章構成をすべて表で固定していた。雛形が決定の `理由` 欄を `<1行>` と指定していたため、**圧縮が追記時ではなく最初に書く時点で強制され**、「要約による圧縮は禁止」と正面から矛盾していた。手順・コード・エラー文・因果の連鎖はセルに入らず落ちる。実害として、canary 検証の手順・`resolve-key.sh` の回帰ケース・採らなかった案10件が archive (注入されない) に流れ、後続が再検証も再提案の回避もできない状態になっていた。

### キーの解決

`scripts/resolve-key.sh` が `<repo>/<key>` を1行で返す。

```mermaid
flowchart TD
    A{git リポジトリ内?} -->|いいえ| D
    A -->|はい| B{この worktree の明示キー<br/>keyOwner 一致?}
    B -->|あり| K1[そのキー]
    B -->|なし| C{default branch /<br/>detached HEAD?}
    C -->|いいえ| K2["&lt;repo&gt;/&lt;ブランチ名&gt;"]
    C -->|はい| D{このセッションに<br/>紐づいたキー?}
    D -->|あり<br/>名前を付けた・名前で付け直した| K3[そのキー]
    D -->|なし| K4["&lt;repo&gt; か no-git の下に<br/>session-&lt;セッションID&gt; を作って紐づける"]
```

ブランチ名は `/` と空白を `-` に畳む。default branch は `main` / `master` / `develop` / `origin/HEAD` の指す先。

明示キーをブランチ名より先に見るのは、**タスク途中でブランチを切っても記録が孤立しない**ようにするため。記録を書いてからブランチを切ったら、`set-key.sh` で直前のキーを設定して引き継ぐ。セッションに紐づいた記録があるのにブランチ名のキーに記録が無いときは、`SessionStart` が引き継ぎを案内する (git 外の記録のようにリポジトリが違うときは、`set-key.sh` では引き継げないので記録を移すよう案内する)。

`set-key.sh` はキーと一緒に worktree の ID (`prepare-context.keyOwner`、main は `.`、linked は `worktrees/<id>`) と設定したブランチ (`prepare-context.keyBranch`) を保存し、`resolve-key.sh` は ID が一致しないキーと、設定したブランチから離れたキーを無視する。**`git worktree add` は実行元の `config.worktree` を新 worktree へ複製する**ため、紐付けが無いと明示キーのある worktree から切った worktree がすべて同じ記録に書き込む。ブランチと紐づけるのは、マージ後に同じ checkout で `main` に戻ったとき、次の作業が同じ記録に書き込まないようにするため (`keyBranch` の無い v0.7.0 までのキーはどのブランチでも使う)。ID が無いキー (v0.3.x 以前の設定) も複製と区別できないので無視し、フックが `set-key.sh` での付け直しを案内する。

default branch でブランチ名を使わないのは、同一リポジトリの別タスクが同じキーを踏むと**他タスクの決定表に追記して過去の決定を汚染する**ため。代わりにセッションごとに分け、`main` のまま進むセッションも compact で記録を失わないようにする。その分、`main` での雑用・レビューのセッションにも書く時期の1行が注入され、作業があれば `Stop` が通知する。

| 決定 | 理由 |
| --- | --- |
| セッション ID → キーの対応を `~/.claude/contexts/.sessions/<セッションID>` に置く (中身は `<repo>/<key>` の1行) | セッションを跨いで同じ checkout を使っても記録が混ざらない。`.` で始めるのは repo 名と衝突させないため |
| 自動キーは `session-<セッションID全桁>` で、日付・自由な名前を付けない | ユーザーに見せる名前ではなく、更新日時で並べられ、ID で grep できれば足りる |
| 自動キーは解決した時点で対応を作る | 後で cwd が git の内外をまたいでも、同じ記録を指し続ける |
| default branch で `set-key.sh` を実行したら、checkout ではなくセッションに紐づける。自動キーに書いた記録は名前のキーへ移す | checkout に保存すると、同じ checkout の次の作業や同時に動く別セッションが同じ記録に書き込む |
| 新しいセッションで「`<名前>` の続き」と言われたら、`set-key.sh <名前>` でそのキーに付け直す | 名前の無い自動キーは一覧から選ばせない (必要になってから足す) |
| ブランチを切ったら `set-key.sh` で記録先を引き継ぐ | ブランチ名のキーに切り替わり、直前までの記録を見失うため |

`.sessions/` のファイルは消さない (1件数十バイト)。

セッション ID は、フックでは入力の `session_id` を環境変数 `PREPARE_CONTEXT_SESSION_ID` で `resolve-key.sh` に渡し、スキル (Bash ツール) では Claude Code が設定する `CLAUDE_CODE_SESSION_ID` を使う。`--resume` ではセッション ID が変わらない (2.1.339 で実測) ため、resume 後も同じ記録を読み戻す。`/clear` と `--fork-session` では ID が変わり、新しい自動キーになる。仕切り直しの意図とみなし、続けるなら名前で付け直すかブランチを切る。セッション ID が取れない環境 (Antigravity など) では v0.7.0 と同じく default branch では解決せず、`set-key.sh` は worktree に保存する。

default branch の checkout に v0.7.0 までの `set-key.sh` で保存した明示キーは、引き続きセッションより優先される。`set-key.sh` は default branch でこのキーがあると、外すよう案内して失敗する。

## SessionStart フックの挙動

| 状態 | 出力 |
| --- | --- |
| キー未解決 (セッション ID が取れない) | 無音 (exit 0) |
| キー解決済み・記録なし | 記録が無いことと、書く時期の1行 |
| キー解決済み・記録あり | 索引 (`CONTEXT.md`) の全文と、書く時期の1行。`topics/` は注入しない |
| 上記に加え索引が目安 (16KB) 超過 | 2KB を超える節と「現在地」に積んだ内容を `topics/` へ移す手順の数行 |
| 上記に加えリンク切れ・索引に無い `topics/*.md` | 該当するファイル名の1行 |
| 上記に加え `source=compact` | 「圧縮サマリと突き合わせ、記録に無い決定を追記せよ」の1行 |

書く時期の1行 (文面は `scripts/lib.sh` の `pc_when`) は、区切りごとに索引と `topics/` を更新すること、基準のスキルは文脈に本文が無いとき (初回・compact の後) だけ読むこと、回答の前に済ませ末尾に記録の報告を付けないことを伝える。

- スキルを初回だけにするのは、区切りのたびにスキル全文を読み直さないため
- 末尾に報告を付けると、それが最後のメッセージになり本文が読めなくなる (下の「未反映の通知」と同じ理由)

注入は **stdout** を使う。プラグイン同梱の `SessionStart` では `hookSpecificOutput.additionalContext` が Claude に渡らない既知の不具合があり、修正予定もない ([#16538](https://github.com/anthropics/claude-code/issues/16538) Closed as not planned)。

**stdout 経由の注入はプラグイン同梱の `SessionStart` でも機能する** (v0.1.0 時点で実測)。推測不能な canary トークンを `CONTEXT.md` に仕込み、ツール使用を禁じて `claude -p` に出力させて完全一致を確認。キーが解決しないディレクトリでは注入されない negative control も通した。[#16538](https://github.com/anthropics/claude-code/issues/16538) が壊れていると報告しているのは `additionalContext` であって stdout ではない。

検証は `claude -p --plugin-dir <このディレクトリ>` か、`~/.claude/skills/<name>/` へのシンボリックリンクで行える (`<name>@skills-dir` として次セッションで自動ロードされる)。どちらも marketplace を汚さない。

## 未反映の判定

`Stop` と `PreCompact` は同じ判定を使う。判定は LLM を使わずコマンドだけで行い、材料は会話のツール使用と記録済みの時刻 (`CONTEXT.md`・`topics/*.md`・`CONTEXT.archive.md`・残す事実なしの印 `.checked` の mtime のうち最も新しいもの。小数秒まで比べる)。

```mermaid
flowchart LR
    T[transcript] -->|claude/events.sh<br/>新しい順のイベントに変換| E[ツール使用・ユーザー発言・compact 境界]
    E -->|pending.sh<br/>共通の判定| J{記録済みの時刻より新しい<br/>作業のあるターンがあるか}
    J -->|あり| P[未反映: 理由と最新の時刻]
    J -->|なし| N[反映済み]
```

- 作業のあるターン: 次のどれかに当たるターン
  - ファイル編集・コミット (`Edit` / `Write` / `NotebookEdit`、Bash の `git commit`)
  - 調べもの (`WebSearch` / `WebFetch` / `Agent` / MCP ツール)
  - ツール使用 5 回以上 (`ToolSearch` などの管理用ツールは数えない)
- 数えないもの: 記録そのもの (`~/.claude/contexts/` 配下) の読み書きとキー解決。Bash はコマンド文字列にこれらのパスを含む呼び出しを丸ごと外す (通常の作業と混ざっていても見分けられないため)
- 読む範囲: 末尾から、記録済みの時刻より古い地点か compact 境界まで。作業のあるターンが1つ見つかった時点でやめる。234MB の transcript を全部読んでも約 2.5 秒、通常は 0.1 秒
- compact 境界より前を見ないのは、境界の前の作業は `PreCompact` の分身が記録しているか、失敗を通知済みのため
- 記録済みの時刻はキーごとに1つなので、同じキーで2セッションを並行させると、片方が記録した時点でもう片方の未記録の作業も反映済みとみなされる

判定 (`pending.sh`) はエージェントによらない共通部分として切り出してある。入力は新しい順の JSON Lines (`{"k":"tool"|"prompt"|"boundary",…}`) で、Claude の transcript からの変換は `claude/events.sh` が持つ。opencode などの入口を足すときは、変換と hook の入口だけを書けばよい。

## 未反映の通知 (Stop)

未反映の作業があれば、`systemMessage` で画面に1行だけ出す。ブロックはしない。

| 状態 | 出力 |
| --- | --- |
| 未反映の作業あり | `prepare-context: 記録に未反映の作業があります (ファイル編集・コミット)。閉じる・放置する前に /prepare-context` |
| 反映済み・作業なし・キー未解決 | 無音 |

- default branch・git 外のセッションも自動キーで判定するため、作業があれば通知が出る
- 通知はそのターンの作業に限らず、記録されるまで毎ターン出る。閉じる・放置する前に見て `/prepare-context` を打つための表示なので、未反映の状態を示す
- 本体が残す事実なしと判断したときは `.checked` を touch して通知を消す (SKILL.md の「追記する」)
- `systemMessage` はユーザーの画面にだけ出て、モデルには渡らず、ターンも続かない (tmux で確認)

## compact 前の記録 (PreCompact)

未反映の作業があるときだけ、会話を丸ごと引き継いだ分身に記録させる。compact は分身が終わるまで待たせる (hook の timeout 600 秒、分身は 540 秒で打ち切り。`PREPARE_CONTEXT_FORK_TIMEOUT` で変えられるが 570 秒が上限)。待つ間はスピナーに `statusMessage` を出す。`timeout` コマンドが無い環境 (macOS 標準) では `gtimeout` を使い、それも無ければ bash で打ち切る。

```bash
claude -p --resume <session_id> --fork-session --no-session-persistence \
  --settings '{"disableAllHooks":true,"autoCompactEnabled":false,...}' --model <本体と同じ> \
  --permission-mode dontAsk --add-dir <作業用コピー> --allowedTools "Read,Edit(/<作業用コピー>/**)" \
  --output-format json "<記録の指示>"
```

| 指定 | 理由 |
| --- | --- |
| `--resume --fork-session` | 本体の会話の全文を持つため、抜粋では書けない判断や現在地も書ける |
| `--no-session-persistence` | 分身をセッション一覧に残さない |
| `disableAllHooks` | 分身でこのフックや他のプラグインのフックが動かないようにする。念のため環境変数 `PREPARE_CONTEXT_FORK=1` でも Stop・PreCompact のスクリプトを止める |
| `autoCompactEnabled:false` (`DISABLE_AUTO_COMPACT=1` も併用) | 引き継いだ文脈が compact の基準付近にあるため、止めないと分身も compact して細部が落ちる |
| `--model` | transcript の最後の応答のモデル。200k トークンを超えた文脈なら `[1m]` を付ける (transcript に `[1m]` の有無が残らないため)。取れなければ `opus[1m]`。環境変数 `PREPARE_CONTEXT_FORK_MODEL` で上書きできる |
| 作業用コピーを編集させて書き戻す | `~/.claude` 配下は sensitive file 扱いで、権限ルールや `--add-dir` を足しても `-p` では書き込めない |
| `--permission-mode dontAsk` | 許可の無い操作を確認なしで拒否する。ただしユーザー設定の `permissions.allow` は分身にも効くので、そこにある操作は通る。分身には指示で記録以外をさせない (ツールを deny すると tool 一覧が変わり、本体の prompt cache が全部外れるため) |
| 基準は SKILL.md を読ませる | 本体と分身で記録の基準を1か所にする |

| 結果 | 画面への通知 | compact |
| --- | --- | --- |
| 記録を更新 | `compact 前に分身が記録を更新しました (N 秒)` | 進む |
| 残す事実なし | `compact 前に分身が記録を確認しました。更新なし (N 秒)`。`.checked` を touch する | 進む |
| 分身の失敗・タイムアウト・権限で拒否された操作がある | `compact 前の自動記録に失敗しました (理由)。compact 後に /prepare-context で追記してください`。何も書き戻さない | 進む |
| 書き戻しの失敗 | 同上。理由に分身の結果を残した作業用コピーのパスを出す (一時ファイルに写してから rename するので、記録が途中まで書かれることはない) | 進む |
| 分身が記録を変え、その実行中に索引・詳細・archive のどれかが別に更新された | `分身の実行中に <ファイル名> が別に更新されたため、分身の結果はどのファイルにも書き戻しませんでした。compact 後に /prepare-context で追記してください`。どのファイルも書き戻さない (一部だけだと、索引から詳細や archive へ移した内容がどこにも残らないことがある)。比較は起動時の写しとの内容で行い、書き戻しの直前にもう一度確かめる | 進む |
| キー未解決 (セッション ID が取れない) | `記録先のキーが決まらないため、compact 前の自動記録をしませんでした。compact 後に /prepare-context で記録してください` | 進む |
| 反映済み | 無音 | 進む |

- 文脈が溢れたときの reactive compact は上限付近で始まるため、分身も入りきらず失敗することがある。そのときは通知だけ出す
- 分身は本体の prompt cache に乗る (約24万トークンの対話セッションで実測: cache_read 23.6万 / cache_creation 0.9万)
- 待ち時間は小さなセッションで約 10 秒。大きな文脈では未計測 (数十秒〜1、2分の見込み)

## ログ

`~/.claude/contexts/prepare-context.log.jsonl` に1行1イベントで追記する (環境変数 `PREPARE_CONTEXT_LOG` で変更可)。どのイベントにも `ts`・`event`・`agent`・`session_id`・`key` が付く。

| event | いつ | 主な項目 |
| --- | --- | --- |
| `session_start` | SessionStart で索引を注入したとき | `source`・`injected_bytes` (索引)・`topics` (詳細の数)・`topics_bytes` |
| `notify` | Stop で未反映を通知したとき | `reasons`・`last_work` |
| `record_turn` | 本体が記録を書いたターンの Stop | `record_usage` (記録を書いた API 呼び出しのトークン)・`turn_usage` (ターン全体) |
| `precompact` | PreCompact のたび | `action` (`skipped` / `recorded` / `no_change` / `failed`)・`reason`・`trigger`・`pre_tokens` (compact 前の文脈)・`model`・`duration_ms`・`fork` (分身の `usage`・`num_turns`・`result` の先頭)・`written`・`stderr` |

分身の `total_cost_usd` は `fork.total_cost_usd_cumulative` として残す。`--resume` で元セッションの累計費用が復元されて足されることがあり、分身単独の値ではない。分身単独の量は `fork.usage` のトークン数で見る。

## 手で試す

分身の起動は、小さなセッションを作って PreCompact フックに入力を渡すと試せる。scratch のリポジトリを非 default branch にして使う (記録は `~/.claude/contexts/<repo>/<branch>/` に書かれる)。

```bash
cd "$(mktemp -d)" && git init -q && git checkout -q -b pc-try && git commit -q --allow-empty -m init
# 決定と Write を含む小さなセッションを作る
SID=$(claude -p --model opus --permission-mode acceptEdits --settings '{"disableAllHooks":true}' --output-format json \
  "テスト。保存先は Redis ではなく SQLite に決めた (理由: 運用するサーバーを増やさない)。Write ツールで cache.conf に backend=sqlite と書いて" </dev/null | jq -r .session_id)
T=$(find ~/.claude/projects -name "$SID.jsonl")
# PreCompact フックを手で呼ぶ (ログは手元のファイルへ)
printf '{"session_id":"%s","transcript_path":"%s","cwd":"%s","trigger":"manual"}' "$SID" "$T" "$PWD" \
  | PREPARE_CONTEXT_LOG=./log.jsonl <このディレクトリ>/scripts/claude/pre-compact.sh
cat ~/.claude/contexts/"$(basename "$PWD")"/pc-try/CONTEXT.md; jq . log.jsonl
# 同じ入力を scripts/claude/stop.sh に渡すと通知の判定を試せる
```

失敗の経路は `PREPARE_CONTEXT_FORK_TIMEOUT=2` (タイムアウト) や `PREPARE_CONTEXT_FORK_MODEL=no-such-model` (分身の失敗) で試せる。

## 意図的にやらないこと

| やらないこと | 理由 |
| --- | --- |
| compact 以外での記録の自動生成 | 信号とノイズの仕分けに LLM 判断が必要で、全文を持つ本体か分身でないと判断や現在地を落とす。本体が区切りで書き、compact の直前だけ分身に書かせる |
| `Stop` でのブロック | 締めの返答が最後のメッセージになり本文が読めなくなる (「未反映の通知」を参照) |
| 指摘・事実の一般化 (`CLAUDE.md` / `.claude/rules/` への昇格) | **スコープ外。**知識ベースの蓄積であって、compact とセッションを跨いで決定を保つという目的とは別物。一般化できる事実が出てきたら、その場で `CLAUDE.md` に書けば済む |
| `SessionEnd` (`/clear`・終了) での分身の起動 | 未検証。閉じる前は本人が `/prepare-context` を打つ運用にしている |
| LLM 判定の `Stop` フック (プロンプト型) | 毎回の停止で走るためコストが読めない。条件付きのコマンド型に限る |
| `commands/` | スキルが引数を受け取れ (`/prepare-context 設計`) 自然言語でも発動するため、規約と入口を兼ねられる。入口を二重化しない |
| リポジトリ内への記録の配置 | `.gitignore` と PR の diff を汚さない。個人の作業スタイルであってリポジトリの規約ではない |
| 記録のリポジトリへのコミット | 同上 |

## 構成

```
prepare-context/
  .claude-plugin/plugin.json
  hooks/hooks.json                                SessionStart / Stop / PreCompact
  scripts/lib.sh                                  共通処理 (キー解決・ログ・記録の基準)
  scripts/pending.sh                              未反映の判定 (エージェントによらない)
  scripts/resolve-key.sh                          キー解決 (フックとスキルの両方から呼ぶ)
  scripts/set-key.sh                              明示キーを worktree かセッションに紐付けて設定
  scripts/load-record.sh                          SessionStart 本体
  scripts/claude/transcript.jq                    transcript の読み方 (発言・compact 境界・記録への接触)
  scripts/claude/events.sh                        transcript → 判定の入力
  scripts/claude/stop.sh                          Stop 本体 (未反映を画面に知らせる)
  scripts/claude/pre-compact.sh                   PreCompact 本体 (分身に記録させる)
  skills/prepare-context/SKILL.md                 判断基準と入口
```
