# review-kit

Claude が行うすべてのレビューで同じ原則を使うためのプラグイン。PR 番号を渡すだけで、レビュー・指摘への対応・自分の変更の見直しまでを同じ基準で回す。原則は `references/principles.md` の1か所に置き、4つのスキルがそこから読む。bot のレビューを待って review-response に引き渡す監視 (pr-bot-watcher) も入っている。

## インストール

```bash
/plugin marketplace add kuu13580/dotfiles          # 初回だけ
/plugin install review-kit@kuu13580-marketplace
```

入れずに試すだけなら `claude --plugin-dir <このディレクトリ>` で起動する。

## 使い方: PR 番号を渡すだけ

| やりたいこと | コマンド | 何が起きるか |
| --- | --- | --- |
| 他人の PR をレビューする | `/pr-review 123` | 変更の解説を作り、確認が要る指摘をすべて pending に置く。GitHub で pending を読み、不要なものを消して submit するだけ |
| レビューした PR の修正を確かめる | `/pr-review 123` | 前回の指摘が直ったかを判定し、Resolve・Approve を提案する (フェーズは自動で切り替わる) |
| 自分の PR に来た指摘に対応する | `/review-response 123` | 指摘を確かめて直し、全件の返信案を出す。承認すると push・返信・再レビュー依頼まで行う。自分で付けたレビュー (行コメント・レビュー本文。AI が作った PR を自分でレビューしたときなど) も指示として扱う |
| 自分の変更を見直す | `/self-review` | 見つけたものをその場で直す。実装の区切りでは Claude が自分で実行する |
| 自分の下書きレビューを確かめる | `/check-review-validity 123` | 下書きの各指摘を ✅ 妥当 / ✏️ 要修正 / ❌ 取り下げ推奨 / ❓ 要確認 に分ける |
| bot のレビューを待つ | `/review-kit:pr-bot-watcher 123` | 3分ごとに bot の未対応の指摘と、登録後に届いた bot のレビュー本文 (要約だけでも) を確かめ、見つけたら cron を止めて review-response に引き渡す。止めるときは `/review-kit:pr-bot-watcher stop`。旧 pr-bot-watcher プラグインを入れている間は `/pr-bot-watcher` がどちらに当たるか決まらないので、`review-kit:` を付けて呼ぶ |

- PR 番号の代わりに URL も渡せる。省略すると、カレントブランチの PR や自分宛のレビュー依頼から選ぶ
- 「PR #123 をレビューして」のような自然文でも動く (pr-bot-watcher は cron を登録するので、コマンドで呼んだときだけ動く)
- pr-bot-watcher 以外のスキルは、最初にローカルと GitHub の状態を見て、別のスキルが合えば切り替えを提案する ([references/routing.md](references/routing.md))
- 深さや観点は引数で足せる: `/pr-review 123 max` (漏れ探しまで行う)、`/self-review +security` (追加観点を指定)。pr-review の引数の詳細は [skills/pr-review/SKILL.md](skills/pr-review/SKILL.md)

### GitHub への書き込み

| スキル | 書き込み |
| --- | --- |
| pr-review | pending への投稿は確認なし。Approve・返信・Resolve は承認後。submit はしない |
| review-response | 返信・再レビュー依頼は、返信案と push の承認後 |
| self-review / check-review-validity / pr-bot-watcher | なし (pr-bot-watcher は検出後に review-response を呼ぶ) |

## レビューの観点と流れ

基本の3軸は常に見て、差分の中身に応じて追加観点を足す。どの観点で見つけたものも、検証してから3軸で議論して決める。

```mermaid
flowchart TD
  D[差分] --> base
  D -. 条件に当たったときだけ .-> extra
  D -. 保存・削除・同期・送信・決済・権限 .-> X["破壊的な挙動"]
  subgraph base["基本の3軸 (常に見る)"]
    direction LR
    C["正しさ<br>ビルトイン /code-review"]
    S["仕様・使う人<br>妥当性・要件・エッジ・アーキ"]
    M["保守・構造<br>再利用・簡素化・規約"]
  end
  subgraph extra["追加観点"]
    direction LR
    SEC["セキュリティ<br>認証・暗号・外部入力"]
    BEH["既存動作の変更<br>公開 API・既定値"]
    UI["UI<br>html・tsx・css"]
    MIG["データ移行<br>スキーマ・SQL"]
    T["テスト<br>テストの欠け"]
    F["失敗・再実行<br>外部 API・git・状態"]
  end
  base --> V["検証<br>テスト → コードを追う → 動かして確かめる<br>→ 高 / 中 / 取り下げ"]
  extra --> V
  V --> G["3軸で議論<br>各軸が 直す / 直さない / 保留"]
  G --> R1["self-review・review-response<br>直す"]
  G --> R2["pr-review<br>重さを文面に出して pending へ"]
  X --> Q["議論にかけず確認に回す<br>(3件まで)"]
```

- 追加観点は、差分のファイル種別・パス・内容が条件に当たったときだけ足す (引数 `+security` などでも足せる)。条件の全文は [references/principles.md](references/principles.md) の §1
- 正しさは、差分の大半が指示文・設定のときはビルトインの代わりにサブエージェントが見る
- 確度: 高 (テスト・コード・実際の動作で確定) / 中 (仕組みは実在するが、きっかけが不確か) / 取り下げ (否定する行を引用できたものだけ)
- 3軸の議論: 一致で決定、2対1 は多数決で少数意見を報告、割れたときやデータの破損に関わるときはユーザーに委ねる
- 規約違反は、規約の原文と違反行を引用できたら議論にかけずに直す・投稿する。lint が拾うものは指摘しない
- 詳細は [references/principles.md](references/principles.md)

## トークン量の計測

各スキルは最後の報告に、その回で使ったトークン量を1行で付け、`~/.claude/review-kit/usage.tsv` に追記する。メインとサブエージェントの分を合わせ、新規に処理した量 (入力 + キャッシュ書き込み + 出力) とキャッシュ読み込みを分けて出す。あとから見るときは次を実行する:

```bash
python3 plugins/review-kit/scripts/usage-report.py --all   # このセッションの回ごと
column -t -s $'\t' ~/.claude/review-kit/usage.tsv         # これまでの記録
```

報告に付く1回の範囲は、そのスキルを最後に呼んだ時点から報告まで (`--skill`)。review-response の中で呼ぶ self-review の分も含む。`--all` は、スキルを呼んだ時点から次に review-kit のスキルを呼ぶまでを1回として区切って出す。

## 好みの設定

`/plugin configure review-kit@kuu13580-marketplace` の `preferences` に、既定の手順より優先する好みを自由に書ける。全スキルが読む。

- 例: 「bot への返信・commit・push は承認なしで行い、返信した bot のスレッドは Resolve する」
- 各スキルは、自分の操作に当てはまる好みだけを使う。CLAUDE.md のルールと食い違えば好みを優先する
- 好みでも変わらないもの: 人に届く操作 (人への返信・submit・Approve・人のスレッドの Resolve) は承認を取る。読み取り専用のスキルは書き込まない
- Claude Code だけの機能。opencode・antigravity では未設定として動く

## 前提条件

- `gh` CLI がインストール済みかつ認証済み (`gh auth login`)
- `jq` / `python3` / `git` がインストール済み
- pr-bot-watcher: 作業ツリーがクリーン (未コミットの変更があると、3分ごとに確認をスキップしたと通知する)。監視するのはカレントリポジトリの PR だけ
- 推奨: `explain-change` (pr-review が変更の解説ページを作るのに使う)。無くても動くが、解説は 5 行の要点だけになり、報告で入れ方を案内する
- 任意: `ui-principles` (UI の追加観点で使う)、`readable-writing` (報告に使う)。無ければその部分を省いて進む

## ファイル構成

```
review-kit/
├── .claude-plugin/plugin.json
├── references/
│   ├── principles.md            # 共通の原則 (観点・洗い出し・確度・直す判断・3軸の議論)
│   └── routing.md               # 状態から合うスキルを選ぶ表
├── scripts/
│   ├── detect-state.sh          # ローカルと GitHub の状態から合うスキルを判定
│   ├── fetch-pr-bodies.sh       # レビュー本文と PR コメントを全件取り、返信済みかを付ける
│   ├── review-kit.jq            # 返信の目印と、スレッドが返信済みかの判定 (jq モジュール)
│   ├── usage-report.py          # スキル実行で使ったトークン量をセッションの記録から集計
│   └── reply-thread.sh          # レビュースレッドに返信 (pr-review / review-response)
├── skills/
│   ├── self-review/SKILL.md
│   ├── review-response/
│   │   ├── SKILL.md
│   │   └── scripts/fetch-pr-feedback.sh   # 自分の PR に来た未解決の指摘とレビュアーの状態
│   ├── pr-review/               # SKILL.md / references (フェーズA・B) / scripts
│   ├── check-review-validity/   # SKILL.md / scripts
│   └── pr-bot-watcher/          # SKILL.md / references/cron-prompt.md / scripts/fetch-bot-feedback.sh
├── CHANGELOG.md
└── README.md
```

## 旧プラグインからの移行

`pr-review` (v0.7.0)・`check-review-validity` (v1.0.1)・`pr-bot-watcher` (v0.3.0) はこのプラグインに移した。移した時点での変更点は [CHANGELOG.md](CHANGELOG.md)。

旧プラグインは、review-kit へ案内するだけのプラグインとして marketplace に残している。今までどおり `/pr-review` などで呼ぶと、review-kit が入っていればそちらに引き継ぎ、入っていなければ入れ方を案内する。旧 pr-bot-watcher だけは `/review-kit:pr-bot-watcher` を案内して終わり、監視は始めない。pr-bot-watcher の cron のタグ (`[pr-bot-watcher-cron]`) は旧プラグインと同じなので、旧プラグインで登録した監視も `/review-kit:pr-bot-watcher stop` で止められる。

移行は `/plugin marketplace update kuu13580-marketplace` → `/plugin install review-kit@kuu13580-marketplace` → `/review-kit:pr-review` などで動くことを確かめる → `/plugin uninstall pr-review@kuu13580-marketplace` などで旧プラグインを外す、の順に行う。
