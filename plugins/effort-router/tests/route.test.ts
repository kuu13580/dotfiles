import { describe, expect, test } from 'claude-code/testing'

import { LEVELS, asLevel, compact, compose, decide, isFollowUp, isRouted, levelOf, noticeOf, skipReason, tail } from '../hooks/route'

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

  test('a follow-up only agrees, goes on or picks a number', () => {
    const follow = ['OK', 'ＯＫ', 'オッケー', 'はい、進めてください', '続けて', '2', '２で', '①で', '1と3でお願いします', 'じゃあそれで', 'ぜひお願いします', 'go ahead', 'lgtm']
    const own = ['いいえ', 'やめて', 'もういい', 'でも', 'それでも', 'リポジトリ全体を監査して', '落ちる原因を調べて', 'audit', 'はい、続けて。ただしテストは書かないでください']
    expect(follow.filter(text => !isFollowUp(text))).toEqual([])
    expect(own.filter(isFollowUp)).toEqual([])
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
    const out = compose(request, { level: 'high', request: '設計して', answerTail: '…どちらで進めますか？' })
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
    // /proc gives one argument per line; ps (macOS) joins by spaces and ends with a newline
    for (const cmdline of ['claude\n--effort\nxhigh\n', 'claude --effort=xhigh\n', 'claude --effort xhigh\n']) {
      expect(skipReason({ isInteractive: true, cmdline })).toBe('--effort')
    }
  })

  test('other sessions are routed: a --bg spare, a flag that only starts with --effort, an unread command line', () => {
    expect(skipReason({ isInteractive: true, cmdline: 'claude\nbg-spare\n--bg-spare\n/tmp/x.claim.sock\n' })).toBeNull()
    expect(skipReason({ isInteractive: true, cmdline: 'claude\n--effort-router\n' })).toBeNull()
    expect(skipReason({ isInteractive: true })).toBeNull()
  })
})
