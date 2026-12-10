# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-09

### Changed

- 版番号を 1.x.x にした (0.x の版に意味が無いため)。機能の変更は無い

## [0.3.0] - 2026-12-03

### Changed

- 返答の mermaid は、返答全体の本文を書き換えるのをやめ、本体が返答のコードフェンスを1つずつ描く `CodeBlock` に図を返して描くようにした。閉じたフェンスだけを図にする。Claude Code 2.1.332 以降が必要

### Added

- 返答を自前で描く mod (code-peek) 向けに `$.mdView.drawFences({ text, columns })` を足した。本文の mermaid フェンスを、図にした `text` フェンスに置き換えて返す

### Fixed

- 図にできなかった mermaid を、書かれたフェンスのまま表示する。4つ以上のバッククォートのフェンスを3つに書き直していたため、本文中にバッククォート3つの行があるとブロックが途中で閉じていた (`/md` の pane も同じ)

## [0.2.0] - 2026-11-11

### Changed

- 端末だけを担当する。Desktop の Claude Code タブは mermaid を自前で図にするため、端末以外の返答は書き換えない
- システムプロンプトの一節は、端末で leaf があるときか Desktop があるときに足す

### Removed

- mermaid-cli (mmdc) による Desktop / VS Code 向けの SVG 描画と、その依存

### Added

- 動作確認用の `docs/demo.md` と、README の端末のスクリーンショット

## [0.1.1] - 2026-11-11

### Fixed

- 返答の mermaid の変換に一度失敗すると、その図が以後ずっとソースのまま表示されていた。失敗した結果は 30 秒で作り直す
- ストリーミング中の描画のたびに同じ図の leaf / mmdc を重ねて起動していた。実行中の変換を共有する

### Documentation

- Team / Enterprise の組織ではシステムプロンプトの一節が効かないこと (`cc-plugin-sec-default`) と、公式の組み込み mod `cc-plugin-mermaid` との関係を README に追記

## [0.1.0] - 2026-11-10

### Added

- 返答中の mermaid を、端末は leaf の ASCII 図、Desktop / VS Code は mmdc の SVG で表示する。保存本文は書き換えない
- `/md [path]` で Markdown ファイルを pane に表示する。Write / Edit した .md への追従、1.5 秒ごとの更新検知、leaf 全面描画への切替
- 図にできない surface で返答に mermaid が出たとき、leaf / mermaid-cli の入れ方を toast で一度だけ知らせる
- 図にできる surface があるとき、mermaid を使ってよいことをシステムプロンプトに一節足す
