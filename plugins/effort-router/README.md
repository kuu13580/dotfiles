# effort-router

プロンプトごとに、メインスレッドの effort を low / medium / high / xhigh から選ぶ mod。モデルは変えない。

- 判定は Claude Haiku が1回行う (4秒で打ち切り)。軸は作業量ではなく「答えがどれだけ不確かか・見落としの損がどれだけ大きいか」
- 判定するのは入力の形ではなく、入力が頼んでいる作業。同意 (「OK」)・確認・一覧からの選択 (「2で」)・番号での指定 (「A-3 おけ」) は、前の回答のどの作業を指しているかを読んで、その作業で判定する
- 何の作業か読めない入力 (前の会話がないときの「続けて」など) は、Haiku が `unknown` と答え、設定の既定値で動く (初期値はセッションの effort のまま)
- 依頼ではない入力 (完了通知・サブエージェントの報告・plugin のメッセージ) は判定せず、前の段階を引き継ぐ
- 起動時に effort が決まっているセッション (`claude -p`・`CLAUDE_CODE_EFFORT_LEVEL`・`--effort`) では何もしない。`--bg` では `--effort` が効かないので、`--settings` の `env` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す (下の表)。VS Code 拡張のセッションは SDK と同じ形で起動するが、判定する
- `--resume` / `--continue` に `--effort` が付いていても、最初の起動で自動判定が有効だったセッションは判定を続ける (Orca はタブの復元で前回の effort を `--effort` に付けるため)

[nextscape/ns-mods](https://github.com/nextscape/ns-mods) の effort-router 0.12.1 (MIT) をもとにしている。元の mod との違いは [元の mod から変えたこと](#元の-mod-から変えたこと)。

## 何もしないセッション

セッション開始時に次の順で判定し、当てはまれば Haiku も呼ばず effort も書き換えない。

```mermaid
flowchart TD
  S[session.start] --> P{"対話ではない<br/>(claude -p・SDK)"}
  P -- はい --> V{"VS Code 拡張<br/>(CLAUDE_CODE_ENTRYPOINT=claude-vscode<br/>かつ CLAUDECODE・CLAUDE_CODE_CHILD_SESSION なし)"}
  V -- いいえ --> K[何もしない<br/>起動時の effort のまま]
  V -- はい --> E
  P -- いいえ --> E{CLAUDE_CODE_EFFORT_LEVEL<br/>が設定済み}
  E -- はい --> K
  E -- いいえ --> F{"claude の引数に<br/>--effort がある"}
  F -- はい --> C{"再開 (--resume / --continue) で<br/>最初の起動で自動判定が<br/>有効だった記録がある"}
  C -- はい --> R
  C -- いいえ・記録なし --> K
  F -- いいえ --> R[ターンごとに判定する]
  style P fill:#fde68a,stroke:#b45309,color:#1f2328
  style V fill:#fde68a,stroke:#b45309,color:#1f2328
  style E fill:#fde68a,stroke:#b45309,color:#1f2328
  style F fill:#fde68a,stroke:#b45309,color:#1f2328
  style C fill:#fde68a,stroke:#b45309,color:#1f2328
```

黄: 元の mod に足した判定

| 起動のしかた | 結果 | 用途の例 |
| --- | --- | --- |
| `claude -p` | 何もしない | 定期実行・slackbot |
| `claude --bg` | ターンごとに判定する (`--effort` を付けても判定する) | 定期実行・引き継ぎ |
| `claude --bg --settings '{"env":{"CLAUDE_CODE_EFFORT_LEVEL":"xhigh"}}'` | 何もしない | `--bg` の effort を固定したいとき |
| `CLAUDE_CODE_EFFORT_LEVEL=xhigh claude` | 何もしない | effort を固定したいとき |
| `claude --effort xhigh` | 何もしない | 同上 |
| `claude` (Orca のタブを含む) | ターンごとに判定する | 対話 |
| VS Code 拡張 | ターンごとに判定する | 対話 |
| `claude --effort high --resume <id>` (Orca のタブの復元) | 最初の起動に従う。自動判定が有効だったら判定する、`--effort` で固定していたら・記録がなければ何もしない | 再開 |
| `CLAUDE_CODE_EFFORT_LEVEL=xhigh claude --resume <id>` | 何もしない (その起動だけ。記録は変えない) | 自動判定が有効だったセッションを固定し直したいとき |

- `--effort` は claude プロセス (`CLAUDE_PID`) の引数を読んで判定する (Linux は `/proc`、macOS は `ps`)。macOS での動作は確かめていない。`ps` の場合は、プロンプトの文中に ` --effort ` を含むだけでも指定ありとみなす
- VS Code 拡張かどうかは環境変数で見る。拡張は `CLAUDE_CODE_ENTRYPOINT=claude-vscode` を付け、`CLAUDECODE`・`CLAUDE_CODE_CHILD_SESSION` を消して claude を起動する (拡張 2.1.266 で確認)。セッションの中から動かした `claude -p`・SDK は `CLAUDE_CODE_ENTRYPOINT` を引き継ぐが、`CLAUDECODE` か `CLAUDE_CODE_CHILD_SESSION` が残っていれば対象外になる。Bash・フック・ステータスラインの子には両方、MCP サーバーの子には `CLAUDECODE` だけが付く (2.1.351 で確認)。どちらも付かない子 (プラグインの `$.process.run` など) や、どちらも消してから起動したものは VS Code のセッションとみなす。Claude Desktop・Orca のチャットなど、ほかの SDK の使い手は対象外のまま
- `--bg` のセッションは daemon が待機させていたプロセスに割り当てられるので、`claude --bg` に付けた `--effort` はプロセスの引数に残らず、起動したシェルの `CLAUDE_CODE_EFFORT_LEVEL` もセッションに届かない。`--settings` の `env` で渡した `CLAUDE_CODE_EFFORT_LEVEL` は届き、その値で動く (2.1.336 で確認)
- 最初の起動で自動判定が有効だったか・`--effort` で固定したかは、セッション ID ごとに `$.store` に残す。再開した順に直近500件を残す。`/clear` で変わった ID にも、その起動のときの扱いを残す
- 記録がないセッション (1.0.1 より前に始めたもの) は、`--effort` 付きで再開すると何もしない。`--effort` を付けずに一度 `claude --resume <id>` で開くと「自動判定が有効」と記録され、以後は `--effort` 付きの再開でも判定する
- `--bg` の定期実行も判定の対象になり、ターンごとに Haiku の呼び出しと待ち時間が増える。effort を変えたくない定期実行は `-p` で動かすか、上の `--settings` を付ける

## 使い方

入れれば自動で動く。

| コマンド | 動作 |
| --- | --- |
| `/effort-router` | 状態 (on / off / このセッションは対象外) を表示する |
| `/effort-router on` / `off` | 自動判定を有効 / 無効にする。PC 全体の設定 (`$.store`) で、次のセッションにも残る。`on` は `/effort` で止めたセッションの判定も再開する |
| `/effort-router log` | 段階ごとのターン数と平均所要時間、直近10件の判定を表示する |
| `/effort-router log clear` | 判定ログを消す |
| `/effort-router eval` | 想定の effort を書いた事例を判定し、想定と違ったものを出す (下の「判定の確かめ方」) |

- `/effort` は選び方で扱いが変わる。`/effort` が会話に残す出力の1行目で見分ける (`Set effort level to low (this session only)` など。2.1.351 で確認)。`set`・`effort`・段階名を含む行だけを見るので、ヘルプ・打ち間違い・`ultracode` の出力では何も変えない

  | `/effort` での選び方 | 結果 |
  | --- | --- |
  | `s` (use this session only) | そのセッションでは判定をやめ、選んだ effort で動く。`/effort-router on` か、`/effort` での保存で再開する |
  | `enter` (save)・`/effort low` や `/effort auto` と直接打つ | 判定を続ける。保存した effort は、判定が段階を決めないターン (`unknownEffort` が `session` のときの unknown など) で使われる |
  | `esc` | 何も変えない |
  | 上のどちらとも読めない設定の出力 (文言が変わったとき) | `s` と同じく判定をやめ、ステータスに `set by /effort (output not recognized)` と出す |

  - 判定をやめた状態は、`/clear` や別のセッションの再開をしても、プロセスが終わるまで続く
  - VS Code 拡張の effort の選択は保存しかなく、`/effort` も通らないので、判定は続く
- そのセッションだけ固定したいときは `/effort` で `s` を押す。ずっと固定したいときは `/effort-router off` (PC 全体で止まる) か、起動時に `--effort` を付ける。最初の起動で自動判定が有効だったセッションは再開時の `--effort` では固定されないので、`CLAUDE_CODE_EFFORT_LEVEL` を付けて再開する。`--bg` では `--effort` が効かないので、`--settings` の `env` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す。VS Code 拡張は `--effort` を付けて起動できないので、設定 `claudeCode.environmentVariables` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す

### 設定

`/config` のメニューで変える。ファイルに書くときは user 設定 (`~/.claude/settings.json`) の `pluginConfigs` に書く (project の設定は読まれない)。

| 項目 | 値 | 内容 |
| --- | --- | --- |
| `unknownEffort` | `session` (初期値)・`low`・`medium`・`high`・`xhigh` | 何の作業か読めない入力で使う effort。`session` はセッションの effort のまま |

```json
"pluginConfigs": { "effort-router@kuu13580-marketplace": { "options": { "unknownEffort": "high" } } }
```

## ステータスライン

組み込みの effort 表示 (`◐ medium · /effort`) は mod の値を反映しない。mod の値はステータスラインの `effort-router:` の後ろに出る。

| 表示 | 意味 |
| --- | --- |
| `high` | 判定どおり high で動いている |
| `xhigh (unknown, session effort)` / `high (unknown, default)` | 何の作業か読めず、セッションの effort / 設定の既定値で動いている |
| `high (task notice, kept)` など | 判定せずに前の段階を引き継いだ。`error`・`unsure` は判定に失敗したとき |
| `high (session effort)` | 引き継ぐ段階がない、または判定が効かないので、セッションの effort のまま動いている |
| `set by /effort for this session` | `/effort` の「このセッションだけ」で判定をやめている (`/effort-router on` で再開) |
| `set by /effort (output not recognized)` | `/effort` の出力から選び方を読めず、判定をやめている (`/effort-router on` で再開) |
| `left as launched (--effort)` | 起動時の指定を尊重して何もしていない。括弧内は理由 (`claude -p`・`CLAUDE_CODE_EFFORT_LEVEL`) |
| `off (/effort applies)` | 無効 |
| `not routed (claude-opus-4-1)` | 対象外のモデル (Opus / Sonnet / Haiku 5.5 以降、Fable / Mythos 5.1 以降だけが対象) |

## 判定基準

| 段階 | 対象 |
| --- | --- |
| low | 作業がない、または見落としの余地がない作業。雑談、お礼、翻訳、コミット、手順が決まった機械的な修正 |
| medium | 方針が決まっている普通の作業。決めた設計の実装、テストの追加、コードの説明、調べもの |
| high | 答えが不確かな作業。不具合の原因調査、設計案の比較、差分のレビュー、あいまいな要件の整理 |
| xhigh | 難しく見落としの損が大きい作業。全体の監査、全体からの洗い出し、全体の移行、直らない不具合、並行処理・セキュリティ・データ消失 |

max は選ばない。Haiku に送る基準・指示は `hooks/rubric.ts` にまとめてある。変えるときはこのファイルだけを直し、下の `/effort-router eval` と `/effort-router log` の判定ログで見直す。

### 判定の確かめ方

`evals/cases.ts` に、事例ごとに想定の effort を書いてある (51件)。`/effort-router eval` で全件を Haiku に判定させ、想定と違ったものを出す。

- Haiku を51回呼び、1分ほどかかる。`claude plugin test` では流さない
- LLM の判定なので、全件が想定どおりになることは求めない。2026-12 時点で 47〜49/51 件
- 外れが増えていないかを、判定基準を変える前後で比べる

## 費用・待ち時間・送るデータ

| 項目 | 内容 |
| --- | --- |
| 呼ぶとき | 依頼のターンごとに Haiku を1回 (利用者のプラン内、入力は1千トークン前後。前の回答の一覧と、番号で指した項目で、それぞれ最大1,500字ほど増える)。依頼ではない入力では呼ばない |
| 待ち時間 | 判定が終わるまでターンが始まらない。実測で1〜1.3秒、4秒で打ち切って前の段階を引き継ぐ |
| Haiku に送るもの | 判定基準、今回の依頼 (冒頭600字 + 末尾200字、コードは行数の印に置換)、前の依頼の冒頭100字、前の回答の末尾300字、前の回答に一覧があればその項目 (1件150字まで、10件まで)。依頼に `A-3`・`Q46`・`#1` の形の番号があり、前の回答にその番号で始まる行があれば、その項目も (行と続く3行まで、同じ上限) |
| 送らないもの | 会話履歴、ファイルの中身、ツールの結果 |
| 手元に残るもの | `$.store` (PC 全体で共有): on / off、直近200ターンの判定ログ (依頼の冒頭40字を含む)、直近500セッションの ID と最初の起動で自動判定が有効だったか |

---

## 元の mod から変えたこと

| 変更 | 理由 |
| --- | --- |
| `claude -p`・SDK では何もしない (VS Code 拡張は除く) | 定期実行や slackbot の effort を変えず、Haiku の呼び出しも足さないため。VS Code 拡張は SDK と同じ形で起動するが、人が対話している |
| `CLAUDE_CODE_EFFORT_LEVEL` があれば何もしない | 環境変数で固定した effort を上書きしないため |
| `--effort` があれば何もしない (`--bg` では効かない) | 元の mod は `--effort xhigh` を判定で上書きしていた (2.1.336 で確認) |
| `--resume` / `--continue` は最初の起動の扱いに従う | Orca のタブの復元が前回の effort を `--effort` に付けて起動し、判定が止まっていたため。`--resume` の `--effort` を常に無視すると、`--effort` で固定したセッションの固定が外れる |
| 評価セットを今の判定に合わせて直し、`/effort-router eval` は想定と違った事例だけを出す | 判定基準を変える前後で比べやすくするため |
| 長いターンやツールのエラーで途中から1段上げる処理を削った | 判定基準が合っているか確かめる前に、補正の仕組みを重ねないため |
| `AskUserQuestion` の回答でターンの途中に判定し直す処理を削った | 同上 |
| `/effort` は「このセッションだけ」で判定をやめ、保存では判定を続ける | `/effort` の選択画面の2つの選び方の意味に合わせるため。1ターンだけ設定どおりに動かす扱い (1.0.1 まで) は、どちらの選び方の意味とも合わなかった |
| 短い返事を形で見分けて別扱いにする処理を削り、判定基準に「同意・確認・選択は指している作業で判定する」を足した。low の例から「確認」を外した | 同意の言い回しは人によって違い、一覧で見分けると漏れるため。何に同意したかは文脈を読む Haiku に任せる |
| 依頼ではない入力を、プロンプトの出どころではなく文頭の形だけで見分ける | 出どころを追う処理が大きいため。見分けられなかった入力は依頼として判定される |

## 開発

```bash
claude plugin validate plugins/effort-router
claude plugin test plugins/effort-router   # 判定ロジックのテスト (Haiku は呼ばない)
claude --plugin-dir plugins/effort-router   # 手元の版で試す
```

`tsconfig.json` と `.claude-plugin/types/` は mod の読み込み時にエンジンが生成するので、コミットしない。

## ライセンス

MIT。元の mod の著作権表示とあわせて [LICENSE](LICENSE) に置いている。
