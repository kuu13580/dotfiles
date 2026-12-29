import { describe, expect, test } from 'claude-code/testing'

import { LEVELS, asLevel, compact, compose, decide, isResumed, isRouted, levelOf, namedOf, noticeOf, optionsOf, skipReason, tail } from '../hooks/route'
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

const prevTurn = (options = optionsOf(ANSWER)): Prev => ({
  level: 'xhigh',
  request: '設計して',
  answerTail: '…どれにしますか？',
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
    // Work that cannot be told runs at the setting's level, the session's own when null
    expect(decide('Unknown.', 'xhigh')).toEqual({ level: null, why: 'unknown' })
    expect(decide('unknown', 'low', 'high')).toEqual({ level: 'high', why: 'unknown' })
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

  test('labelled items are read from the start of a line, whatever marks lead it', () => {
    expect(namedOf('- **A-1** 誤字を直す\n### A-2. 並び順を変える\n| Q46 | 期限を確かめる |\n#1 ログを足す\n**A-3（推奨）**: 監査する')).toEqual([
      { key: 'A-1', text: '誤字を直す' },
      { key: 'A-2', text: '並び順を変える' },
      { key: 'Q46', text: '期限を確かめる' },
      { key: '#1', text: 'ログを足す' },
      { key: 'A-3', text: '（推奨）: 監査する' },
    ])
    expect(namedOf('Ａ－１ 直す\n＃２ 消す').map(one => one.key)).toEqual(['A-1', '#2'])
  })

  test('a labelled item takes the three lines after it, up to the next item', () => {
    expect(namedOf('A-1 設定\n一\n二\n三\n四\nA-2 実装\n五')).toEqual([
      { key: 'A-1', text: '設定 一 二 三' },
      { key: 'A-2', text: '実装 五' },
    ])
    expect(namedOf('- A-1 直す\n\n以上です。')).toEqual([{ key: 'A-1', text: '直す' }])
    expect(namedOf('- A-1 直す\n### 次の節\n監査する')).toEqual([{ key: 'A-1', text: '直す' }])
    expect(namedOf('### A-1 検索\n\n順序が不定。\n\n推奨: 日付順\n\n---\n以上')).toEqual([{ key: 'A-1', text: '検索 順序が不定。 推奨: 日付順' }])
    expect(namedOf(`A-1 ${'あ'.repeat(200)}`)[0]!.text).toBe(`${'あ'.repeat(150)}…`)
  })

  test('of the lines with one label, the longest is the item', () => {
    expect(namedOf('**A-3 だけ確認です。**\n\n| A-3 | 高 |\n\n- A-3 認証まわりを監査して、抜けを洗い出す\n\nA-3 は推奨です。')).toEqual([
      { key: 'A-3', text: '認証まわりを監査して、抜けを洗い出す' },
    ])
  })

  test('labels after a list number, a checkbox or in a link are items', () => {
    expect(namedOf('1. **A-1** 直す\n- [x] A-2 消す\n- [#12](https://example.com/pull/12) 移す')).toEqual([
      { key: 'A-1', text: '直す' },
      { key: 'A-2', text: '消す' },
      { key: '#12', text: '移す' },
    ])
  })

  test('labels inside a line, in code, or part of a longer name are not items', () => {
    expect(namedOf('次は A-1 です\n```\nA-2 x\n```\nTODO7 y\n# 1 見出し\nA-1-2 z\nUTF-8 w')).toEqual([])
  })

  test('a reply that names labelled items is judged with them ahead of the options', () => {
    const prev = { ...prevTurn(), named: namedOf('A-1 直す\nA-2 消す\nA-12 足す\n#1 書く') }
    expect(compose('A-2 おけ、＃１も', prev)).toContain('\n[prev_options] A-2: 消す | #1: 書く | 1: 案2で')
    expect(compose('A-9 おけ', prev)).toContain('\n[prev_options] 1: 案2で')
    expect(compose('全部おけ', prev)).toContain('\n[prev_options] 1: 案2で')
  })

  test('a short reply goes as typed, with the options the previous answer offered', () => {
    const out = compose('3で', prevTurn())
    expect(out).toContain('[prev_options] 1: 案2で実装を進める（3ファイル変更） | 2: 設計を見直す | 3: git commit して終了')
    expect(out.split('\n').pop()).toBe('[request] 3で')
    expect(compose('ＯＫ', prevTurn([]))).not.toContain('\n[prev_options] ')
  })

  test('code blocks and stack traces become markers', () => {
    const text = ['起動しない', '```ts', 'const a = 1', 'const b = 2', '```', 'TypeError: boom', '    at f (a.ts:1:1)', '    at g (b.ts:2:2)', '    at h (c.ts:3:3)'].join('\n')
    const out = compact(text)
    expect(out).toContain('[code: ts 2 lines]')
    expect(out).toContain('[stack trace: 3 lines]')
    expect(out).not.toContain('a.ts')
  })

  test('tilde fences and info strings beyond a word become markers too', () => {
    const text = ['見て', '~~~c++', 'int a;', '~~~', '```ts title="x.ts"', 'const a = 1', '```', '````md', '```js', 'x()', '```', '````'].join('\n')
    const out = compact(text)
    expect(out).toContain('[code: c++ 1 lines]')
    expect(out).toContain('[code: ts 1 lines]')
    expect(out).toContain('[code: md 3 lines]')
    expect(out).not.toMatch(/int a|const a|x\(\)/)
  })

  test('the classifier reads the previous excerpts and this request, clipped to its head and tail', () => {
    const request = `${'あ'.repeat(700)}${'い'.repeat(300)}`
    const out = compose(request, { ...prevTurn(), request: '設計して', answerTail: '…どちらで進めますか？' })
    expect(out).toContain('[prev_request] 設計して\n[prev_answer_tail] …どちらで進めますか？')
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

  test('a VS Code session is routed; a -p or SDK run started from a session is not', () => {
    const vscode = { isInteractive: false, entrypoint: 'claude-vscode' }
    expect(skipReason(vscode)).toBeNull()
    expect(skipReason({ ...vscode, cmdline: 'claude\x1f--effort\x1fhigh\x1f' })).toBe('--effort')
    expect(skipReason({ ...vscode, envEffort: 'high' })).toBe('CLAUDE_CODE_EFFORT_LEVEL')
    // a run started from a session's tools, hooks or status line inherits the entrypoint, with both
    expect(skipReason({ ...vscode, claudeCode: '1', childSession: '1' })).toBe('claude -p')
    // from its MCP servers, with CLAUDECODE alone
    expect(skipReason({ ...vscode, claudeCode: '1' })).toBe('claude -p')
    expect(skipReason({ ...vscode, childSession: '1' })).toBe('claude -p')
    expect(skipReason({ isInteractive: false, entrypoint: 'sdk-ts' })).toBe('claude -p')
  })

  test('--effort follows how the first launch left the session', () => {
    const resumed = 'claude\x1f--effort\x1fhigh\x1f--resume\x1fs1\x1f'
    expect(skipReason({ isInteractive: true, cmdline: resumed, recorded: null })).toBeNull()
    expect(skipReason({ isInteractive: true, cmdline: resumed, recorded: '--effort' })).toBe('--effort')
    expect(skipReason({ isInteractive: true, cmdline: resumed })).toBe('--effort')
    // -p and the environment stay fixed
    expect(skipReason({ isInteractive: false, cmdline: resumed, recorded: null })).toBe('claude -p')
    expect(skipReason({ isInteractive: true, envEffort: 'high', cmdline: resumed, recorded: null })).toBe('CLAUDE_CODE_EFFORT_LEVEL')
  })

  test('a resume is told by --resume, --continue, -r and -c', () => {
    for (const flag of ['--resume', '--resume=s1', '-r', '--continue', '-c']) expect(isResumed(`claude\x1f${flag}\x1f`)).toBe(true)
    for (const cmdline of ['claude\x1f--effort\x1fhigh\x1f', 'claude\x1f--resume-later\x1f', 'claude\x1f-cx\x1f', undefined]) expect(isResumed(cmdline)).toBe(false)
  })
})
