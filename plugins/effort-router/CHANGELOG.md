# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] - 2026-12-29

### Fixed

- 「OK」「いいよ」のような短い同意を、重い側に判定しがちだった。同意は前の回答の末尾で提案した次の作業で判定し、push・投稿・保存だけへの同意は low とすることを、判定基準に書いた
- VS Code 拡張のセッションの MCP サーバーから動かした `claude -p`・SDK を、VS Code 拡張のセッションとみなして判定していた。`CLAUDECODE` があるときも対象外にする
- `/effort` の出力の文言や形が変わると、「このセッションだけ」を選んでも判定が止まらないおそれがあった。1行目の語で見分け、`set`・`effort`・段階名を含むのに保存とも「このセッションだけ」とも読めないときは判定をやめてステータスに出す
- 「A-3 おけ」のように番号で項目を指す返事で、その項目が前の回答の末尾300字より前にあると、何の作業か判定に伝わらなかった。`A-3`・`Q46`・`#1` の形の番号で始まる行を前の回答から拾い、返事が指した項目を判定に渡す

## [1.1.0] - 2026-12-16

### Changed

- `/effort` の扱いを選び方に合わせた。「このセッションだけ」(`s`) を選んだらそのセッションでは判定をやめ (`/effort-router on` か保存で再開)、保存 (`enter`) なら判定を続けて、保存した effort は判定が段階を決めないターンで使う。どちらを選んだかは `/effort` が会話に残す出力で見分ける。今までは、どちらでも次の1ターンだけ設定どおりに動いていた

### Fixed

- VS Code 拡張のセッションで判定されず、`left as launched (claude -p)` のままだった。VS Code 拡張は SDK と同じ形で起動し、対話ではないセッションとして扱われていた。`CLAUDE_CODE_ENTRYPOINT=claude-vscode` があり `CLAUDE_CODE_CHILD_SESSION` がなければ判定する (セッションの中から動かした `claude -p`・SDK は対象外のまま)
- ターンの途中で off にすると、そのターンの完了時に前ターンの文脈が保存され直し、on に戻した後の判定に古い依頼・回答・選択肢が渡っていた。ルーティングが止まっている間は保存しない
- 通知だけのターン (タスクの完了通知など) が前ターンの依頼と選択肢を上書きし、続く「2で」のような返事を元の作業で判定できなかった。通知のターンでは直前の依頼と選択肢を引き継ぎ、通知への回答が新しい選択肢を出したときだけ置き換える
- 判定に渡す依頼のコードを行数の印に置き換える処理が、`~~~` のフェンス、4つ以上のバッククォートのフェンス、`c++` や `ts title="…"` のような情報文字列を認識せず、コードの本文を Haiku に送っていた

## [1.0.1] - 2026-12-11

### Fixed

- `--resume` / `--continue` に `--effort` を付けた起動 (Orca のタブの復元) で、最初の起動で自動判定が有効だったセッションの判定が止まっていた。最初の起動で自動判定が有効だったか・`--effort` で固定したかをセッション ID ごとに `$.store` に残し (直近500件)、再開時はそれに従う。記録がないセッションは今までどおり何もしないが、`--effort` を付けずに再開すると自動判定が有効だった記録が残る

## [1.0.0] - 2026-12-04

### Added

- nextscape/ns-mods の effort-router 0.12.1 (MIT) をもとに、プロンプトごとに effort を選ぶ mod を作った
- 短い返事 (同意・確認・一覧からの選択) は、前の回答の中で指している作業で判定する。前の回答に一覧があれば、その項目も Haiku に渡す
- 何の作業か読めない入力は Haiku が `unknown` と答え、設定 `unknownEffort` の effort で動く (初期値はセッションの effort のまま)
- `/effort-router eval`: `evals/cases.ts` の事例を判定し、想定と違ったものを出す (ローカルで確かめる用)
- 起動時に effort が決まっているセッションでは何もしない: `claude -p`・SDK、`CLAUDE_CODE_EFFORT_LEVEL`、`--effort` (`--bg` では効かないため、`--settings` の `env` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す)

### Removed

- 元の mod の、長いターンで途中から1段上げる処理・`AskUserQuestion` の回答での判定し直し・プロンプトの出どころの追跡・短い返事を形で見分けて別扱いにする処理
