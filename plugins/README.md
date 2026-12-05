# plugins

個人用の Claude Code プラグイン群。`.claude-plugin/marketplace.json` でマーケットプレイス (`kuu13580-marketplace`) として束ねている。各プラグインの詳細は同梱の個別 README を参照。

## プラグイン一覧

### sparkline-statusline (v1.4.0)

スパークラインゲージでコンテキスト使用率・レートリミット (5h / 7d、7d は使用ペース付き)・prompt cache を Claude Code のステータスラインに表示する。Desktop app では同梱の mod がプロンプト上の band に同じ形式で表示する。PR 番号は Claude Code 標準の footer PR バッジが担当 (clickable にならない端末は `FORCE_HYPERLINK=1 claude` で起動)。
→ [sparkline-statusline/README.md](sparkline-statusline/README.md)

### pr-bot-watcher (v0.3.0)

GitHub PR の bot レビューコメント (Copilot / Claude / Gemini 等) を3分間隔で監視し、検出時点で cron を自己削除して review-kit の review-response に対応を引き渡すワンショット型ウォッチャー。`/pr-bot-watcher [<PR番号> | stop]`。
→ [pr-bot-watcher/README.md](pr-bot-watcher/README.md)

### web-search (v0.1.1)

揺らぐ事実 (ライブラリのバージョン、料金、リリース、最新動向など) が話題になったら、内部知識で即答せず WebSearch / WebFetch で一次情報を取りに行ってから回答させる skill。
→ [web-search/README.md](web-search/README.md)

### review-kit (v0.1.3)

Claude が行うすべてのレビューで共有する原則 (3軸の観点・確度3段の検証・3軸の議論で直すかを決める) と、それを使う4スキル。self-review (実装の区切りで自分の差分を見直して直す) / review-response (自分の PR に来た指摘を検証して直し、返信案 → 承認後に push・返信・再レビュー依頼) / pr-review (他人の PR のレビューと修正確認) / check-review-validity (submit 前の下書きレビューの検証)。4つとも自然文で呼べ、冒頭で GitHub の状態を見て合うスキルへの切り替えを提案する。
→ [review-kit/README.md](review-kit/README.md)

### pr-review (v0.8.0) / check-review-validity (v2.0.0)

review-kit に移設済み。今までどおり `/pr-review`・`/check-review-validity` で呼ぶと、review-kit が入っていればそちらに引き継ぎ、入っていなければ review-kit の入れ方を案内する。
→ [pr-review/README.md](pr-review/README.md) / [check-review-validity/README.md](check-review-validity/README.md)

### explain-change (v1.1.1)

PR / commit / ブランチ / 現 worktree の変更を調査し、一枚絵で全体像を見せてから種類別 (リファクタリング / 不具合修正 / 新機能) に要点と動作確認すると良い点を示す解説を Artifact として publish する read-only スキル。`/explain-change [<PR番号> | <PR URL> | <commit> | <A..B> | <ブランチ名>]`。
→ [explain-change/README.md](explain-change/README.md)

### prepare-context (v0.7.0)

セッションや compact を跨いでも設計判断が失われないよう、確認した事実と決定を `~/.claude/contexts/<repo>/<key>/` の `CONTEXT.md` (索引) と `topics/` (論点ごとの詳細) に残し、`SessionStart` フックが (compact 後も含めて) 索引だけを自動的に読み戻す。記録は本体が区切りで書き、未反映なら `Stop` フックが画面に1行で知らせ、compact の直前は `PreCompact` フックが会話を引き継いだ分身に書かせる。`/prepare-context <調査 | 設計 | 実装 | pr>`。
→ [prepare-context/README.md](prepare-context/README.md)

### rebase-with-context (v0.1.0)

rebase のコンフリクトを、base 側で該当行を変更した PR と自分のコミット・PR の文脈を読んだ上で解消する。引用できる根拠がある箇所だけ自動で解消して完了後にサマリで報告し、根拠のない箇所は承認モードにかかわらずユーザーに確認する。`/rebase-with-context [<base>]`。
→ [rebase-with-context/README.md](rebase-with-context/README.md)

### code-peek (v0.3.1)

返答中の `path:line` をクリックすると、そのファイルを pane に開いて該当行までスクロールする mod (fullscreen 表示の端末のみ)。`/peek` で直近の返答の参照を一覧表示して選べる (通常表示の端末でも使える)。ファイル名だけの参照も `git ls-files` から解決する。Orca の端末では Orca のエディタに開く。
→ [code-peek/README.md](code-peek/README.md)

### md-view (v0.3.0)

端末の返答中の mermaid を leaf の ASCII 図で表示する mod (Desktop は Claude Code が自前で図にするため対象外)。`/md [path]` で Markdown ファイルを pane に表示し、Claude が書いた .md に追従する。図になる環境では mermaid を使ってよいとシステムプロンプトで伝える。leaf は任意の依存。
→ [md-view/README.md](md-view/README.md)

### remove-ai-tone (v1.0.0)

抽象的・演出的な AI 特有のトーンを排し、具体的で直接伝わる日本語で出力させる出力スタイル (output style) プラグイン。`/output-style Remove AI Tone`。
→ [remove-ai-tone/README.md](remove-ai-tone/README.md)

### ui-principles (v0.1.0)

プロダクトによらない UI/UX の原則集 skill。画面の実装・UIレビュー・文言作成・入力フロー設計で自動発動し、幅・入力手段・利用頻度・トーンなどの文脈を判定して、条件に合う原則だけを reference から読む。作業中に出たこだわりは聞いたうえで受付箱 (`~/.claude/ui-principles/inbox.md`) に溜め、次のプロダクトから反映する。
原則を NG 例・OK 例付きで見られるギャラリー: https://kuu13580.github.io/dotfiles/ui-principles/
→ [ui-principles/README.md](ui-principles/README.md)

### readable-writing (v1.1.0)

人が読む文章の構成と情報の並べ方の原則集 skill。PR description・README・報告・手順・設計書・ページ(Notion など)・スライド・長いセッション出力を書くときに発動し、目的(判断 / 把握 / 実行 / 後で引く / 理解)・読み手・読まれ方・媒体の性質を判定して、条件に合う原則だけを reference から読む。作業中の直しは聞かずに受付箱 (`~/.claude/readable-writing/inbox.md`) に候補として溜め、取り込むときにまとめて採否を決める。
→ [readable-writing/README.md](readable-writing/README.md)

### open-editor (v1.0.0)

`/open [code|zed]` でセッションの worktree ルート (git の外なら cwd) をエディタで開く mod。引数なしは前回起動に成功したエディタ (初回は code)。
→ [open-editor/README.md](open-editor/README.md)

### effort-router (v1.0.0)

プロンプトごとにメインスレッドの effort (low / medium / high / xhigh) を Haiku の判定で選ぶ mod。モデルは変えない。`claude -p`・`CLAUDE_CODE_EFFORT_LEVEL`・`--effort` で起動したセッションでは何もしない (`--bg` では `--effort` が効かず、`--settings` の `env` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す)。nextscape/ns-mods の effort-router (MIT) がもと。`/effort-router [on|off|log|log clear|eval]`。
→ [effort-router/README.md](effort-router/README.md)

### japanese-reply (v1.0.0)

プロンプト送信のたびに `UserPromptSubmit` フックで「回答は日本語で行うこと」を文脈に足し、長い会話の途中で急に英語で回答される状態を防ぐ。設定不要。
→ [japanese-reply/README.md](japanese-reply/README.md)

---

新しいプラグインを追加したら、この一覧と `.claude-plugin/marketplace.json` に追記する。
廃止するプラグインは削除せず `deprecated/` に退避する → [deprecated/README.md](deprecated/README.md)
