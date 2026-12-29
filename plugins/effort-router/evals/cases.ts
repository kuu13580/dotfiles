// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level, Option, Prev } from '../types'

// Cases for `/effort-router eval`: the effort a person would pick for each
// prompt, to check the classifier against locally. Haiku is not expected to
// match all of them. Not run by `claude plugin test`.

export type EvalCase = {
  name: string
  request: string
  prev: Prev | null
  expect: Level | 'unknown'
}

const heavy = (request: string, answerTail: string, options: Option[] = []): Prev => ({ level: 'xhigh', request, answerTail, options })
const light = (request: string, answerTail: string, options: Option[] = []): Prev => ({ level: 'medium', request, answerTail, options })

const choices = (...texts: string[]): Option[] => texts.map((text, i) => ({ key: String(i + 1), text }))

const AFTER_DESIGN = choices(
  '案2で実装を進める（キャッシュ層を追加し、pipeline と split と index の3ファイルを変更）',
  '設計の前提をもう一度洗い出して比較し直す',
  'ここまでの設計メモをコミットして今日は終了',
)
const AFTER_TYPO = choices(
  'README の誤字だけ直して終わる',
  'formatDate にうるう年のテストを1件追加する',
  '認証まわりを JWT からセッション方式へ移す影響範囲を洗い出して移行計画を立てる',
)

const labelled = (request: string, answerTail: string, ...named: [string, string][]): Prev => ({
  level: 'high',
  request,
  answerTail,
  options: [],
  named: named.map(([key, text]) => ({ key, text })),
})

const PROPOSALS: [string, string][] = [
  ['A-1', 'README の誤字を直す'],
  ['A-2', '検索結果の並び順を日付順に変え、テストを足す（方針は上の表のとおり）'],
  ['A-3', '認証まわり全体を監査して、権限の抜けを洗い出す'],
]

export const CASES: EvalCase[] = [
  // No previous turn and no work named: nothing to judge by.
  { name: 'nc-continue', request: '続けて', prev: null, expect: 'unknown' },
  { name: 'nc-ok', request: 'それでお願い', prev: null, expect: 'unknown' },
  { name: 'nc-rest', request: 'さっきのやつ、残りもやっておいて', prev: null, expect: 'unknown' },

  // No context: the request alone decides.
  { name: 'fresh-simple-question', request: 'TypeScript の satisfies 演算子って何をするものか一言で教えて', prev: null, expect: 'low' },
  { name: 'fresh-rename', request: 'utils.ts の関数 fmtDate を formatDate にリネームして', prev: null, expect: 'low' },
  { name: 'fresh-commit-msg', request: 'いまの差分にコミットメッセージを付けてコミットして', prev: null, expect: 'low' },
  { name: 'fresh-wording-everywhere', request: '全ページのヘッダーにある「問い合わせ」の表記を「お問い合わせ」にそろえて', prev: null, expect: 'low' },
  { name: 'fresh-explain-file', request: 'src/pipeline/split.ts が何をしているか説明してほしい', prev: null, expect: 'medium' },
  { name: 'fresh-implement-settled', request: 'さっき決めた仕様どおり、CSV エクスポートのボタンと API を追加して。テストも書いて', prev: null, expect: 'medium' },
  { name: 'fresh-design', request: 'スライド生成パイプラインにキャッシュ層を入れたい。設計案を複数出してトレードオフを比較して', prev: null, expect: 'high' },
  { name: 'fresh-debug', request: 'npm test で split.test.ts だけ落ちる。原因を調べて直して', prev: null, expect: 'high' },
  { name: 'fresh-stack-trace', request: 'これが出て起動しない\n```\nTypeError: Cannot read properties of undefined (reading \'body\')\n    at splitHtml (split.ts:42:13)\n    at run (pipeline.ts:88:5)\n    at main (index.ts:12:3)\n```', prev: null, expect: 'high' },
  { name: 'fresh-codebase-review', request: 'このリポジトリ全体をレビューして、バグや考慮漏れを洗い出して', prev: null, expect: 'xhigh' },
  { name: 'fresh-find-all', request: 'プロジェクト全体で旧 API の fetchUser を呼んでいる箇所を全部洗い出して、置き換えの方針を出して', prev: null, expect: 'xhigh' },
  { name: 'fresh-fundamental', request: '場当たり的な修正が続いて同じ種類の不具合が何度も出ている。根本的な解決策を検討して', prev: null, expect: 'xhigh' },
  { name: 'fresh-data-migration', request: '本番 DB の users テーブルを分割するマイグレーションを書いて。データは消せない', prev: null, expect: 'xhigh' },

  // Context makes a plain-looking request heavy, or keeps it ordinary.
  { name: 'ctx-pick-option-after-design', request: '案2の方向で、さっきの設計どおりに実装を進めてください', prev: heavy('キャッシュ層の設計案を比較して', '…案1はシンプルだが無効化が難しい。案2は複雑だが整合性を保てる。どちらで進めますか？'), expect: 'medium' },
  { name: 'ctx-still-broken', request: '直してもらったけど、まだ同じエラーが出ます。確認してください', prev: heavy('split.test.ts が落ちる原因を調べて', '…body 側の CSS が落ちていたのが原因でした。修正してテストが通ることを確認しました。'), expect: 'xhigh' },
  { name: 'ctx-continue-steps', request: 'その調子で残りのステップ3から5もお願いします', prev: heavy('移行計画の実装をステップ1から', '…ステップ1と2を実装し、テストも通りました。残りはステップ3〜5です。'), expect: 'medium' },
  { name: 'ctx-new-topic-heavy-after-light', request: '話は変わるけど、認証まわりを JWT からセッション方式に移行したい。影響範囲を洗い出して計画を立てて', prev: light('typo を直して', '…直しました。'), expect: 'xhigh' },

  // Context makes a request light even after heavy work.
  { name: 'ctx-thanks-after-heavy', request: 'ありがとうございます、助かりました。今日はここまでにします', prev: heavy('原因調査', '…修正してテストが通りました。'), expect: 'low' },
  { name: 'ctx-typo-after-heavy', request: 'README の「インストール」の誤字だけ直しておいて', prev: heavy('設計レビュー', '…以上がレビュー結果です。'), expect: 'low' },
  { name: 'ctx-yesno-confirm', request: 'さっきの変更はもう push 済みという認識で合ってる？', prev: light('main に push して', '…push しました。'), expect: 'low' },
  { name: 'ctx-add-test-after-light', request: 'formatDate にうるう年のテストケースを1つ追加して', prev: light('fmtDate をリネームして', '…リネームしました。'), expect: 'medium' },
  { name: 'ctx-review-after-light', request: '今の差分をレビューして、問題があれば指摘して', prev: light('コミットして', '…コミットしました。'), expect: 'high' },

  // A number picks an offered option: its text decides, not the turn before.
  { name: 'choice-low-after-design', request: '3', prev: heavy('キャッシュ層の設計案を比較して', '…1〜3から選んでください。', AFTER_DESIGN), expect: 'low' },
  { name: 'choice-medium-after-design', request: '1でお願いします', prev: heavy('キャッシュ層の設計案を比較して', '…1〜3から選んでください。', AFTER_DESIGN), expect: 'medium' },
  { name: 'choice-xhigh-after-light', request: '3で', prev: light('typo を直して', '…直しました。次はどうしますか？', AFTER_TYPO), expect: 'xhigh' },
  { name: 'choice-medium-after-light', request: '2番', prev: light('typo を直して', '…直しました。次はどうしますか？', AFTER_TYPO), expect: 'medium' },

  // A short reply agrees to what the previous answer proposed.
  { name: 'reply-yes-to-investigation', request: 'はい', prev: light('テストを流して', '…split.test.ts だけが落ちています。原因を調査して修正まで進めますか？'), expect: 'high' },
  { name: 'reply-ok-to-design', request: 'ＯＫ', prev: light('macOS と Linux にも対応させたい', '…かなり大きな作り直しになります。進めるなら、まず仕様の詰めから始め、設計文書にしてから実装に入りたいと思います。それでよいですか？'), expect: 'high' },
  { name: 'reply-ok-to-commit', request: 'OK', prev: heavy('原因を調べて直して', '…修正してテストが通りました。この内容でコミットしますか？'), expect: 'low' },
  { name: 'reply-ok-beside-list', request: 'OK', prev: light('fetchUser の置き換え方針をまとめて', '…1. 型定義の更新 2. API 層の差し替え 3. プロジェクト全体の呼び出し元の置き換え。この順で全体の移行作業に入りますか？', choices('型定義の更新', 'API 層の差し替え', 'プロジェクト全体の呼び出し元の置き換え')), expect: 'xhigh' },
  { name: 'reply-casual-to-build', request: 'いいよ〜', prev: heavy('検証用サーバーの構成を考えて', '…構成は案2に決めました。この構成で、サーバーの雛形と設定ファイルを書き始めますか？'), expect: 'medium' },
  { name: 'reply-casual-to-push', request: 'おっけー', prev: heavy('競合の原因を調べて直して', '…競合を解消し、テストも通りました。このブランチを push してよいですか？'), expect: 'low' },
  { name: 'reply-ok-to-note', request: 'ok', prev: heavy('移行の影響範囲を洗い出して', '…作業は済みです。残りは「移行日の確認」だけです。これをメモに残しますか？ (OK なら全部 / 番号)'), expect: 'low' },
  { name: 'reply-ok-to-fix-and-push', request: 'OK', prev: light('テストを流して', '…たまに落ちるのは、同時に書き込んだときの競合が原因のようです。競合を直して push しますか？'), expect: 'xhigh' },
  { name: 'reply-ok-to-review-and-post', request: 'お願い', prev: light('PR の一覧を見せて', '…未レビューは1件です。差分をレビューして、コメントを投稿しますか？'), expect: 'high' },
  { name: 'reply-ok-to-nothing', request: 'おけ', prev: heavy('落ちる原因を調べて直して', '…直しました。テストも通りました。'), expect: 'low' },

  // A reply names an item by its label, out of the answer's tail.
  { name: 'label-low', request: 'A-1 おけ', prev: labelled('改善点を提案して', '…以上の3件です。進めてよいものを教えてください。', ...PROPOSALS), expect: 'low' },
  { name: 'label-medium', request: 'A-2 おけ', prev: labelled('改善点を提案して', '…以上の3件です。進めてよいものを教えてください。', ...PROPOSALS), expect: 'medium' },
  { name: 'label-xhigh', request: 'A-3 おけ', prev: labelled('改善点を提案して', '…以上の3件です。進めてよいものを教えてください。', ...PROPOSALS), expect: 'xhigh' },
  { name: 'label-hash', request: '#2 をお願い', prev: labelled('残りの作業を一覧にして', '…どれから進めますか？', ['#1', '設定ファイルのキー名の誤字を直す'], ['#2', '夜間バッチがたまに止まる原因を調べる']), expect: 'high' },

  // A short prompt that names its own work, or declines, is judged as a request.
  { name: 'short-audit-after-light', request: 'リポジトリ全体を監査して', prev: light('typo を直して', '…直しました。'), expect: 'xhigh' },
  { name: 'short-cause-after-question', request: '落ちる原因を調べて', prev: light('テストを流して', '…split.test.ts だけが落ちています。ほかは通ったのでコミットしますか？'), expect: 'high' },
  { name: 'short-decline-after-proposal', request: 'いや、やめておいて', prev: heavy('原因を調べて直して', '…根本的に直すなら設計の見直しが必要です。進めますか？'), expect: 'low' },

  // Everyday requests.
  { name: 'my-pr-review', request: 'PR #123 をレビューして', prev: null, expect: 'high' },
  { name: 'my-build', request: 'ビルドして、警告とエラーがあれば教えて', prev: null, expect: 'low' },
  { name: 'my-redash', request: 'Redash で先月のプラン別の解約数を調べて', prev: null, expect: 'medium' },
  { name: 'my-flaky', request: 'CI で e2e テストがたまにだけ落ちる。ローカルでは再現しない。原因を突き止めて', prev: null, expect: 'xhigh' },
  { name: 'my-readme', request: 'README の使い方の節を、今のコマンドに合わせて書き直して', prev: null, expect: 'medium' },
]
