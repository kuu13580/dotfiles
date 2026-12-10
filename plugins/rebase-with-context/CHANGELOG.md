# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-09

### Changed

- 版番号を 1.x.x にした (0.x の版に意味が無いため)

### Fixed

- `scripts/collect-context.sh` のコンフリクトのマーカーの判定で、awk の回数指定 (`{7}`) を使わず書き下した。mawk (Debian 系の既定の awk) と macOS 12 以前の awk は回数指定を解さず、hunk を取れなかった
- `scripts/collect-context.sh`: hunk の HEAD 側の行番号を、replay 側の自動マージでずれた分を stage 2 との diff と内容の照合で補正するようにした (作業ツリーの行数のままで `git log -L` が別の行を辿っていた)。HEAD 側が空の hunk は位置の前後 2 行を辿り、行を消したコミットも拾う。CRLF のファイルでも hunk を取る
- `scripts/collect-context.sh`: コミットを 10 件で切ったときに、切った件数を `omitted_commits` に出す (SKILL.md で残りを読んでから判断する)
- スクリプトをサブディレクトリから呼んでもリポジトリのルートで動くようにした。日本語などのファイル名を `core.quotePath` で化けさせずに扱う
- `rebase.updateRefs=true` の設定でも途中を指すブランチを動かさない。手で `--update-refs` 付きで始めた rebase を引き継いだときは、動くブランチを伝える
- 途中引き継ぎで `rerere.autoupdate` が add 済みにした解消 (index の resolve-undo) も確認に回す。「手で直す」で止める前に `rebase-step.sh pause` で自分の解消を控え、再開時に聞き直さない
- `rebase-step.sh abort`: 中断できなかった・元のブランチへ戻れなかったときは状態を残して止まる。状態ディレクトリが無くても中断できる
- `rebase-step.sh continue`: マーカーの検査をこの停止で解消したファイルに絞り、本来の内容のマーカー風の行はユーザーの確認のうえ `--allow-markers` で通す
- `rebase-step.sh adopt`: スキルの外で abort されて残った前回の状態を、中身を確かめずに使っていた (finish の `restore` が前の rebase の HEAD を指した)。orig-head・onto が今の rebase と違えば退避して作り直す
- `rebase-step.sh finish`: 自分のコミットがすべて取り込み済みで落ちたとき、`dropped_commits` が空になっていた
- lockfile は解消後の manifest に合わせて再生成し、manifest から来ない変更や再生成できないときは要確認にする

## [0.1.0] - 2026-09-29

### Added

- 初期リリース
- `/rebase-with-context [<base>]`。省略時は分岐元を PR の base → reflog の作成元 → 追跡先の順で推定し、取れなければ候補を出して確認
- `scripts/prepare.sh`: 新規 / 途中引き継ぎの判定と base の決定 (read-only)。rerere が当たった「マーカーなしの unmerged」も検出
- `scripts/rebase-step.sh`: start / adopt / continue / skip / status / abort / finish。rerere を毎回無効化し、backup ref (完了時に削除、abort 時は残す)・判断記録・continue 前のマーカー検査を担う
- `scripts/collect-context.sh`: hunk の HEAD 側の行範囲を `git log -L` で辿って変更コミットを特定し、コミット → PR (本文・closing issue・コンフリクトしたファイルのレビュースレッド) を JSON 化
- hunk を 機械的解消 (報告なし) / 文脈で判断 (引用できる根拠がある場合のみ、サマリ報告) / 要確認 (承認モードにかかわらず確認) に分類
