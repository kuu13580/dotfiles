# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-04

### Added

- nextscape/ns-mods の effort-router 0.12.1 (MIT) をもとに、プロンプトごとに effort を選ぶ mod を作った
- 起動時に effort が決まっているセッションでは何もしない: `claude -p`・SDK、`CLAUDE_CODE_EFFORT_LEVEL`、`--effort`

### Removed

- 元の mod の `/effort-router eval` と評価セット
- 元の mod の、長いターンで途中から1段上げる処理・選択肢や提案の中身で短い返事を判定する処理・`AskUserQuestion` の回答での判定し直し・プロンプトの出どころの追跡
