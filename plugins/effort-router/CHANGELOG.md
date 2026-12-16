# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-16

### Fixed

- VS Code 拡張のセッションで判定されず、`left as launched (claude -p)` のままだった。VS Code 拡張は SDK と同じ形で起動し、対話ではないセッションとして扱われていた。`CLAUDE_CODE_ENTRYPOINT=claude-vscode` があり `CLAUDE_CODE_CHILD_SESSION` がなければ判定する (セッションの中から動かした `claude -p`・SDK は対象外のまま)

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
