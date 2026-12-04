import { describe, expect, test } from 'claude-code/testing'

import { LEVELS, asLevel, asksOf, compact, compose, decide, isAgreement, isRouted, levelOf, noticeOf, optionsOf, picked, plan, skipReason, tail } from '../hooks/route'
import type { Prev } from '../types'

const ANSWER = [
  '変更点は次のとおりです。',
  '1. split.ts の修正',
  '2. テストの追加',
  '',
  '次のステップを選んでください。',
  '1. **案2で実装を進める**（3ファイル変更）',
  '2. 設計を見直す',
  '3. `git commit` して終了',
].join('\n')

const prevTurn = (options = optionsOf(ANSWER), answerTail = '…どれにしますか？'): Prev => ({
  level: 'xhigh',
  request: '設計して',
  answerTail,
  options,
})

describe('route', () => {
  test('labels map back to levels', () => {
    expect(LEVELS.map(levelOf)).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(['High.', '**xhigh**', ' medium: settled approach', '`low`'].map(levelOf)).toEqual(['high', 'xhigh', 'medium', 'low'])
    expect(levelOf('The answer is high')).toBe(undefined)
    expect(levelOf(undefined)).toBe(undefined)
  })

  test('the judgment stands as is; a failed or unmatched one keeps the previous level', () => {
    expect(decide(new Error('x'), 'high')).toEqual({ level: 'high', why: 'error' })
    expect(decide('nonsense', null)).toEqual({ level: null, why: 'unsure' })
    expect(decide('low', 'xhigh')).toEqual({ level: 'low', why: 'auto' })
    expect(decide('low', 'xhigh', 'choice')).toEqual({ level: 'low', why: 'choice' })
    expect(decide('low', 'xhigh', 'reply')).toEqual({ level: 'low', why: 'reply' })
  })

  test('the session effort reads as one of ours; max reads as xhigh', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max', undefined].map(asLevel)).toEqual(['low', 'medium', 'high', 'xhigh', 'xhigh', null])
  })

  test('routed: Opus, Sonnet and Haiku from 5.5, Fable and Mythos from 5.1', () => {
    const routed = ['claude-opus-5-5', 'claude-opus-5-5[1m]', 'us.anthropic.claude-opus-5-5-v1:0', 'claude-opus-6', 'claude-opus-5-10', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-mythos-5-1']
    const notRouted = ['claude-opus-5', 'claude-opus-4-8', 'claude-sonnet-4-15', 'claude-haiku-4-5-20251001', 'claude-fable-5', 'gpt-6']
    expect(routed.filter(model => !isRouted(model))).toEqual([])
    expect(notRouted.filter(isRouted)).toEqual([])
  })

  test('a prompt that is not the person\'s request is told by the frame it starts with', () => {
    expect(noticeOf('<task-notification> <task-id>a1</task-id>')).toBe('task notice')
    expect(noticeOf('  <agent-message from="a1">\nreport')).toBe('agent message')
    expect(noticeOf('Another Claude session sent a message:\n<agent-message from="a1">\nreport')).toBe('agent message')
    expect(noticeOf('The voice-notify plugin sent a message:\nhi')).toBe('plugin message')
    expect(noticeOf('Your claude.ai usage limit has reset. Continue the task.')).toBe('continuation')
    expect(noticeOf('「<task-notification>」が届かない原因を調べて')).toBe(null)
    expect(noticeOf('<agent-messages> とは何？')).toBe(null)
    expect(noticeOf('次の文を訳して: The voice plugin sent a message:')).toBe(null)
  })

  test('options come from the last numbered run, cleaned of markdown', () => {
    expect(optionsOf(ANSWER)).toEqual([
      { key: '1', text: '案2で実装を進める（3ファイル変更）' },
      { key: '2', text: '設計を見直す' },
      { key: '3', text: 'git commit して終了' },
    ])
  })

  test('options are read from lettered, circled, full-width and table forms', () => {
    expect(optionsOf('A) 残す\nB) 消す').map(one => one.key)).toEqual(['a', 'b'])
    expect(optionsOf('① 残す\n② 消す').map(one => one.key)).toEqual(['1', '2'])
    expect(optionsOf('１．残す\n２．消す').map(one => one.text)).toEqual(['残す', '消す'])
    expect(optionsOf('| # | 案 |\n|---|---|\n| 1 | 残す |\n| 2 | 消す |')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
    expect(optionsOf('1.5倍に増えました')).toEqual([])
  })

  test('prose lines that only look lettered or numbered are not options', () => {
    expect(optionsOf('テストを先に流します。\ne.g. run npm test first\n以上で完了です。')).toEqual([])
    expect(optionsOf('出力先は次のとおりです。\nC:\\Users\\me\\out.txt\n完了しました。')).toEqual([])
    expect(optionsOf('Q: なぜ遅いのか\nA: キャッシュが効いていないためです。\n修正しました。')).toEqual([])
    expect(optionsOf('1. 残す')).toEqual([])
    expect(optionsOf('1. 残す\n2. 消す\ne.g. 消すと元に戻せません\nA: 補足です')).toEqual([
      { key: '1', text: '残す' },
      { key: '2', text: '消す' },
    ])
    expect(optionsOf('01. 残す\n02. 消す').map(one => one.key)).toEqual(['1', '2'])
  })

  test('options survive CRLF; numbered lines inside a code block are not options', () => {
    expect(optionsOf('どちらにしますか。\r\n1. 残す\r\n2. 消す\r\n').map(one => one.text)).toEqual(['残す', '消す'])
    expect(optionsOf('1. 残す\n2. 消す\n\n```text\n1. 手順の一行目\n2. 手順の二行目\n```').map(one => one.text)).toEqual(['残す', '消す'])
  })

  test('a reply picks offered options however it is phrased; anything else is not a pick', () => {
    const options = optionsOf(ANSWER)
    const keys = (text: string) => picked(text, options)?.map(one => one.key)
    expect(['2', '３で', '2番でお願いします。', '1と3', '案1で進めて', '②'].map(keys)).toEqual([['2'], ['3'], ['2'], ['1', '3'], ['1'], ['2']])
    expect(['4', 'OK', '2で、テストも追加して'].map(keys)).toEqual([undefined, undefined, undefined])
    expect(picked('2', [])).toBe(null)
    // A range names the options between its ends too
    expect(['1〜3', '1-2でお願いします', '3〜1', '3-1', '1〜C'].map(keys)).toEqual([['1', '2', '3'], ['1', '2'], undefined, undefined, undefined])
    expect(picked('A〜C', optionsOf('1行目\nA. 調べる\nB. 直す\nC. 試す'))?.map(one => one.key)).toEqual(['a', 'b', 'c'])
  })

  test('an answer asks when it offers options or ends with a question', () => {
    expect(asksOf('…どちらで進めますか', [])).toBe(true)
    expect(asksOf('…コミットしますか？', [])).toBe(true)
    expect(asksOf('…修正しました。', [])).toBe(false)
    expect(asksOf('…どれにしますか？（推奨は1。テストが速いため）', [])).toBe(true)
    expect(asksOf('…Aで進めますか？推奨はAです。', [])).toBe(true)
    // A quoted question, its opening cut off or not, or a URL's query asks nothing
    expect(asksOf('『なぜ失敗しますか？』の原因を特定し、修正しました。', [])).toBe(false)
    expect(asksOf('…失敗しますか？』の原因を特定し、修正しました。', [])).toBe(false)
    expect(asksOf('詳細は https://example.com/a?b=1 にまとめました。', [])).toBe(false)
    expect(asksOf('…修正しました。', optionsOf(ANSWER))).toBe(true)
  })

  test('agreement is told from a short prompt naming its own work or declining', () => {
    const agreeing = ['OK', 'ＯＫ', 'はい', 'はい、進めてください', 'それでお願いします。', '続けて', 'よろしくお願いします', 'いいね', 'Go ahead', 'LGTM!']
    const other = ['いいえ', 'やめて', 'もういい', 'でも', 'それでも', 'リポジトリ全体を監査して', 'OK、コミットして', '2で、テストも追加して', '5', '?']
    expect(agreeing.filter(text => !isAgreement(text))).toEqual([])
    expect(other.filter(isAgreement)).toEqual([])
  })

  test('plan: a pick, a reply to a question, a bare agreement, a request', () => {
    expect(plan('3', prevTurn())).toMatchObject({ kind: 'judge', why: 'choice' })
    expect(plan('はい', prevTurn([]))).toEqual({ kind: 'judge', why: 'reply', selected: [] })
    expect(plan('OK', prevTurn())).toEqual({ kind: 'judge', why: 'reply', selected: [] })
    expect(plan('続けて', prevTurn([], '…直しました。'))).toEqual({ kind: 'keep' })
    expect(plan('続けて', null)).toEqual({ kind: 'keep' })
    expect(plan('リポジトリ全体を監査して', prevTurn([], '…直しました。'))).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('いや、やめて', prevTurn([]))).toEqual({ kind: 'judge', why: 'auto', selected: [] })
    expect(plan('2で、テストも追加して', prevTurn())).toEqual({ kind: 'judge', why: 'auto', selected: [] })
  })

  test('a reply is read as the proposed work; a pick carries the options it names', () => {
    const reply = compose('ＯＫ', prevTurn([]), { why: 'reply', selected: [] })
    expect(reply).toContain('[reply] ')
    expect(reply.split('\n').pop()).toBe('[request] go ahead with what [prev_answer_tail] proposed (the reply was: ＯＫ)')
    expect(compose('いや、やめて', prevTurn([])).split('\n').pop()).toBe('[request chars=6] いや、やめて')
    const choice = compose('3', prevTurn(), { why: 'choice', selected: picked('3', optionsOf(ANSWER))! })
    expect(choice).toContain('[choice] ')
    expect(choice).not.toContain('[reply] ')
    expect(choice).toContain('[request chars=1] 3')
    expect(choice.split('\n').pop()).toBe('[selected] 3: git commit して終了')
  })

  test('code blocks and stack traces become markers', () => {
    const text = ['起動しない', '```ts', 'const a = 1', 'const b = 2', '```', 'TypeError: boom', '    at f (a.ts:1:1)', '    at g (b.ts:2:2)', '    at h (c.ts:3:3)'].join('\n')
    const out = compact(text)
    expect(out).toContain('[code: ts 2 lines]')
    expect(out).toContain('[stack trace: 3 lines]')
    expect(out).not.toContain('a.ts')
  })

  test('the classifier reads the previous excerpts and this request, clipped to its head and tail', () => {
    const request = `${'あ'.repeat(700)}${'い'.repeat(300)}`
    const out = compose(request, { ...prevTurn(), request: '設計して', answerTail: '…どちらで進めますか？' })
    expect(out).toContain('[prev_request] 設計して\n[prev_answer_tail] …どちらで進めますか？')
    expect(out).toContain('[request chars=1000]')
    expect(out).toContain(' … ')
    expect(out.split('\n').pop()!.length).toBeLessThan(900)
    expect(compose('hi', null)).not.toContain('\n[prev_request] ')
    expect(tail('x'.repeat(1000)).length).toBe(301)
  })

  test('a session fixed at launch is left alone: -p, the environment, --effort', () => {
    expect(skipReason({ isInteractive: false })).toBe('claude -p')
    expect(skipReason({ isInteractive: true, envEffort: 'high' })).toBe('CLAUDE_CODE_EFFORT_LEVEL')
    // /proc ends each argument with \x1f; ps (macOS) joins by spaces, a prompt's lines and all
    for (const cmdline of ['claude\x1f--effort\x1fxhigh\x1f', 'claude --effort=xhigh\n', 'claude --effort xhigh 一行目\n二行目\n']) {
      expect(skipReason({ isInteractive: true, cmdline })).toBe('--effort')
    }
  })

  test('other sessions are routed: a --bg spare, a flag that only starts with --effort, an unread command line', () => {
    expect(skipReason({ isInteractive: true, cmdline: 'claude\x1fbg-spare\x1f--bg-spare\x1f/tmp/x.claim.sock\x1f' })).toBeNull()
    expect(skipReason({ isInteractive: true, cmdline: 'claude\x1f--effort-router\x1f' })).toBeNull()
    // A prompt's own line reading --effort is not the flag
    expect(skipReason({ isInteractive: true, cmdline: 'claude\x1f次の行を説明して\n--effort\x1f' })).toBeNull()
    expect(skipReason({ isInteractive: true })).toBeNull()
  })
})
