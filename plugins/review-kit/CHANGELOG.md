# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-28

### Changed

- pr-review: 修正確認の報告の表を `# | 状態 | 指摘 | 対応 | 規模` にした。規模は差分をしっかり読むべきかの目安で、行数ではなく前提や設計が変わったかで付ける。指摘は思い出せる一文、対応は実装者の直し方 (返信だけならその要約) で書き、残っているものを上に並べる。場所・commit・確かめ方は表から外してメモに残す
- pr-review: Resolve・返信の承認を取るとき、対象を番号と指摘の一文を併記して挙げる

## [1.0.0] - 2026-12-09

### Changed

- 版番号を 1.x.x にした (0.x の版に意味が無いため)

### Fixed

- pr-review: `realpath` が無い環境 (macOS 12 以前) でも規約ファイルの一覧を作れるようにした。無いときはディレクトリだけを `pwd -P` で実体のパスにする

## [0.2.0] - 2026-12-09

### Added

- 設定 `preferences` (`userConfig`): 全スキルで既定の手順より優先する好みを自由入力で書ける。人に届く操作 (返信・submit・Approve・Resolve) は常に承認を取る
- pr-bot-watcher (旧 `pr-bot-watcher` v0.3.0 から移設): bot のレビューを3分間隔で監視し、検出したら cron を自己削除して review-response に引き渡す
  - 発火の条件を「bot が立てた未解決・未返信のスレッド」と「監視の登録時刻と head の commit より後に出た bot の未返信のレビュー本文 (APPROVED・DISMISSED を除く)」に変えた。判定は review-response の `fetch-pr-feedback.sh` を使う。以前は対応済みの古い bot コメントが残っているだけで、監視を始めた直後に発火していた
  - 要約だけの本文には review-response が返信しないので、登録より前の本文は対応済みとみなす (登録し直しても同じ本文で発火しない)。bot の PR コメント (CI・デプロイの通知など) は数えない
  - assignee モードはカレントリポジトリの自分が作者の PR に絞る。別リポジトリや他人の PR を検出すると、cron が消えるだけで何も対応されなかった
  - 指定した PR が OPEN でなくなったら cron を消して終わる (以前は7日間黙って発火し続けた)
  - スレッドが100件を超えて取り切れない PR は、黙って「対象なし」にせず review-response に引き渡す
  - すべての PR で取得に失敗したときは、黙って次の発火を待たずにエラー (exit 1) として伝える
  - cron のプロンプトに埋め込むプラグインのパスを、登録時に実際のパスへ置き換える (発火時には `${CLAUDE_PLUGIN_ROOT}` が展開されないため)
  - review-kit が無いときの分岐をなくし、`review-kit:review-response` を PR の URL で呼ぶ

### Changed

- pr-review: 必須でない指摘に「任意です」と言い切る定型句を付けるのをやめ、起きる条件と影響を書いて相手に判断を委ねる
- pr-review: 破壊的な挙動の【確認】を `【確認/critical・要仕様照合】` にする。仕様に書かれていても出す確認なので、レビュアーが仕様に合意していれば削除し、疑問があれば送るための印を付ける

## [0.1.3] - 2026-12-01

### Fixed

- review-response / detect-state: 自分の PR に自分で付けたレビュー (行コメント・レビュー本文) を指摘として拾わなかった。自分が立てたスレッドは、最後の発言が `reply-thread.sh` の目印 `<!-- review-kit -->` 付きの返信のときだけ返信済みとする (指示と返信が同じアカウントから出るため)。自分の下書き (PENDING) は指摘にも返信にも数えない

### Changed

- reply-thread.sh: 返信の末尾に目印 `<!-- review-kit -->` を付ける (pr-review の返信にも付く)。目印と返信済みの判定は `scripts/review-kit.jq` に置く
- review-response: `threads[].last_by_me` を `replied` に置き換え、自分が立てたスレッドかを示す `own` を追加。再レビュー依頼から自分を外す
- review-response: draft でない PR に自分のレビュー (自分が立てたスレッドか本文のあるレビュー) があるか、スレッドを取り切れないときは `human_reviewed` とし、amend せず追加 commit にする
- 移行: 0.1.2 以前に自分が立てたスレッドへ返した返信には目印が無いため、未返信として出る (0.1.2 以前は自分のスレッドを対応の対象にしていなかったので、通常は該当しない)

## [0.1.2] - 2026-11-26

### Fixed

- pr-review: checkout で fast-forward できないとき、手元にしか無い commit を `git log <b> --not <remote>/<b> <remote>/<b>@{1}` で判定し、空のときだけ `--force` する。判定できない (fork の PR など) ときは相談する
- review-response: 長いレビュー本文・コメントの退避先を、共有の `/tmp` の決まったパスから実行ごとの `mkdtemp` (0700) に変える
- review-response: 修正が無い (回答だけ・全件見送り) ときはコミットせず、未 push の commit が無ければ push を飛ばす
- prune-review-memos.sh: Mac 標準の Bash 3.2 で `mapfile` が無く毎回失敗していた
- check-review-validity: pr-review の規約違反のまとめと「その他」のコメントに分割を求めず、項目ごとに検証する
- usage-report.py に `--skill` を追加。報告の1行に、中で呼んだ self-review の分も含める
- レビュー本文・PR コメントを新しい `scripts/fetch-pr-bodies.sh` で REST の全件取得にし、長い PR での取りこぼしをなくす。返信済みの判定で `…-123` が `…-1234` に一致していた
- fetch-review-threads / fetch-pending-review / fetch-pr-context: 件数の上限を超えたことを返す。超えたら Approve を提案せず、全件検証済みとも書かない
- detect-state: 行スレッドに未解決が無くても、head の commit より後の人のレビュー本文・PR コメントに未返信のものがあれば review-response を勧める
- post-pending-review: 削除したファイルへの指摘を弾いたとき、行か本文に移すよう案内する
- list-review-prs: API の取得に失敗したら「依頼なし」と案内せず exit 1 で止まる

## [0.1.1] - 2026-11-20

### Changed

- pr-review: explain-change が入っていないときは、解説ページを作れなかったことと入れ方 (`/plugin install explain-change@<marketplace>`) を報告で案内する。`--no-explain` で省いたときは案内しない

## [0.1.0] - 2026-11-18

### Added

- 共通の原則 `references/principles.md`: 3軸 (正しさ / 仕様・使う人 / 保守・構造) と追加観点 (失敗・再実行、破壊的な挙動を含む)、モックを使って動かして確かめる検証、洗い出しの決まり、確度3段 (高 / 中 / 取り下げ)、直す判断の土台、3軸の議論、`max` での漏れ探し
- 状態からスキルを選ぶ `references/routing.md` と `scripts/detect-state.sh`。各スキルの冒頭で実行し、合うスキルへの切り替えを提案する
- `scripts/usage-report.py`: スキル実行で使ったトークン量をセッションの記録から集計し、各スキルの報告の末尾に1行で出して `~/.claude/review-kit/usage.tsv` に残す
- self-review: 自分の差分を洗い出しから回し、議論の結果に沿ってその場で直す
- review-response: 自分の PR に来た指摘を検証から回し、直す → 全件の返信案 → 承認後に push・返信 → 指摘した人だけに再レビュー依頼。pr-bot-watcher (0.3.0) が bot コメントを検出したあとの引き渡し先にもなる
- pr-review (旧 `pr-review` v0.7.0 から移設)
  - 3系統 (code-review / 規約 / 仕様・設計) を3軸 + 追加観点にそろえた。規約は保守・構造の軸に入れた
  - 保守・構造の整理系 (再利用・簡素化など) を、コストを行で示せるものだけ【改善】として投稿する
  - 確度3段。高は指摘として、中は起きる条件を示した【確認】の問いとして投稿する
  - 取り下げは否定する行を引用できるときだけにした。`max` で漏れ探しをする
  - 3軸の議論の結論を、指摘の重さ (必須 / 任意 / 別 PR でよい) として文面に出す。3軸が割れたものは、どこで直すかを問う【確認】にする
  - 確認が要るものはすべて pending に置き、ターミナルには見なくてよい控えだけを出す。pending はそのまま送れる文面にし、`【確認・要判断/<重要度>】` の目印を外して送る運用をやめた (重要度は `【確認/major】` の形で相手にも伝える)
  - pending は 1 PR あたり 12 件までにし、超えた分は優先順位の低い側から「その他」コメント 1 件にまとめる。規約違反は 3 件以上なら 1 件にまとめる
  - `disable-model-invocation` を外し、自然文で呼べるようにした
  - レビュー後に元のブランチへ戻すかを聞くのをやめ、checkout した事実だけを報告する
  - force push された PR は、ローカルブランチで commit を作った記録 (reflog) が無ければ確認せず `gh pr checkout --force` で合わせる。detached HEAD では開かない
  - 周りの既存コードが同じ書き方でも、引用できる規約違反は落とさず【規約】として投稿し、既存に合わせる判断なら返信で閉じるよう添える
- check-review-validity (旧 `check-review-validity` v1.0.1 から移設)
  - 事実正しさの判定に共通の確度を使う。確度が中なのに断定している下書きは ✏️ にし、問いの形の文面案を出す
  - `disable-model-invocation` を外し、自然文で呼べるようにした

### Changed

- `reply-thread.sh` を pr-review と review-response で共有するため、プラグイン直下の `scripts/` に移した
- 旧 `pr-review` (0.8.0)・`check-review-validity` (2.0.0) は、review-kit へ案内するだけのプラグインとして残した。`/pr-review` などで呼ぶと、review-kit が入っていればそちらに引き継ぐ
