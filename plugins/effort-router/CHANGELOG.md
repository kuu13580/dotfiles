# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-04

### Added

- nextscape/ns-mods の effort-router 0.12.1 (MIT) をもとに、プロンプトごとに effort を選ぶ mod を作った
- 起動時に effort が決まっているセッションでは何もしない: `claude -p`・SDK、`CLAUDE_CODE_EFFORT_LEVEL`、`--effort` (`--bg` では効かないため、`--settings` の `env` で `CLAUDE_CODE_EFFORT_LEVEL` を渡す)

### Removed

- 元の mod の `/effort-router eval` と評価セット
- 元の mod の、長いターンで途中から1段上げる処理・`AskUserQuestion` の回答での判定し直し・プロンプトの出どころの追跡
