import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CASES } from '../evals/cases'

// What each model request of the running turn answers, in turn.
const replies: string[] = []

// The engine beneath the plugin: the classifier answers from `answers` in turn
// (an Error is a call that timed out, a function runs while it judges), each model request records the effort
// it was sent with and answers from `replies`, and the rest simply completes.
function world(on: On, answers: Array<string | Error | (() => Promise<string>)>) {
  mock.store(on)
  mock.clock(on)
  const seen = {
    sent: [] as Array<string | number | undefined>,
    inputs: [] as string[],
    timeouts: [] as Array<number | undefined>,
    status: [] as Array<string | undefined>,
  }
  on('model.complete', async ($, e) => {
    seen.inputs.push(e.prompt)
    seen.timeouts.push(e.timeoutMs)
    const next = answers.shift()
    const answer = typeof next === 'function' ? await next() : next
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    if (answer instanceof Error) return { value: { isAnswered: false, reason: 'aborted', usage } } as never
    return { value: { isAnswered: true, text: answer ?? '', usage } } as never
  })
  on('turn.start', async ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    seen.sent.push(e.effort)
    return { turnId: e.turnId, index: e.index, answer: replies.shift() ?? '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  on('turn.complete', async ($, e) => ({ text: e.answer }))
  on('session.start', async ($, e) => ({ cwd: e.cwd }))
  on('session.end', async ($, e) => ({ sessionId: e.sessionId }))
  on('command.register', async () => ({ value: undefined }) as never)
  on('classic.PostModelSwitch', async () => ({}) as never)
  on('process.hookEnv', async () => ({ value: { CLAUDE_PID: '42' } }) as never)
  on('ui.status', async ($, e) => {
    seen.status.push(e.text)
    return { value: undefined }
  })
  return seen
}

// The claude process's command line as the launch check reads it; returns
// the argv of each command run.
function launch(on: On, cmdline: string) {
  const ran: Array<readonly string[]> = []
  on('process.run', async ($, e) => {
    ran.push(e.argv)
    return { value: { exitCode: 0, stdout: cmdline, stderr: '' } } as never
  })
  return ran
}

// Launches of one process after another: each `start` reads `cmdline` as its
// command line and `id` as the session's.
function launches(on: On) {
  const at = { cmdline: '', id: '' }
  on('process.run', async () => ({ value: { exitCode: 0, stdout: at.cmdline, stderr: '' } }) as never)
  on('session.id', async () => ({ value: at.id }))
  return async ($: Engine, cmdline: string, id: string) => {
    Object.assign(at, { cmdline, id })
    await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  }
}

const ARGS = (...args: string[]) => `claude\x1f${args.map(arg => `${arg}\x1f`).join('')}`

let ids = 0
// One turn of `steps` model requests answering `texts` in turn; `between`
// runs after the request at each index.
async function turn(
  $: Engine,
  text: string,
  opts: {
    agentId?: string
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | undefined
    answer?: string
    texts?: string[]
    model?: string
    steps?: number
    between?: (index: number) => Promise<unknown>
  } = {},
) {
  const turnId = `t${++ids}`
  replies.splice(0, replies.length, ...(opts.texts ?? []))
  await $.turn.start({ text, turnId, ...(opts.agentId ? { agentId: opts.agentId } : {}) })
  for (let index = 0; index < (opts.steps ?? 1); index++) {
    const stream = $.turn.step({
      turnId,
      index,
      model: opts.model ?? 'claude-opus-5-5',
      effort: 'effort' in opts ? opts.effort : 'xhigh',
      messageCount: 1,
      ...(opts.agentId ? { agentId: opts.agentId } : {}),
    })
    for await (const _ of stream) void _
    await stream.result
    await opts.between?.(index)
  }
  await $.turn.complete({ turnId, answer: opts.answer ?? '', durationMs: 1000, isAborted: false, reason: 'answer' })
}

const command = (name: string) => ($: Engine, args: string) =>
  $.command.run({ command: name, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
const run = command('effort-router')
// A command's rows as the conversation keeps them: its name, then its answer.
const commandRows = async ($: Engine, name: string, out: string, content: 'blocks' | 'string' = 'blocks') => {
  for (const text of [`<command-name>/${name}</command-name>\n<command-args></command-args>`, `<local-command-stdout>${out}</local-command-stdout>`]) {
    const message = { type: 'user', role: 'user', content: content === 'string' ? text : [{ type: 'text', text }] }
    await $.session.append({ message, door: 'command', origin: { kind: 'unclassified' }, uuid: `u${++ids}` } as never)
  }
}
// /effort set for this session alone, saved, or closed with esc.
const effort = ($: Engine, how: 'alone' | 'saved' | 'cancel', level = 'high') => {
  const out = { alone: `Set effort level to ${level} (this session only): …`, saved: `Set effort level to ${level} (saved as your default for new sessions): …`, cancel: 'Cancelled' }[how]
  return commandRows($, 'effort', out)
}

const LONG = 'この関数の命名だけ確認したいのですが問題ないでしょうか'
const NOTICE = '<task-notification> <task-id>a1</task-id> <status>completed</status> </task-notification>'
const REPORT = '<agent-message from="a1b2c3">\n[Subagent hand-back] リポジトリ全体を監査しました。\n</agent-message>'

describe('effort-router', () => {
  test('each request of a turn runs at the judged level', async ($, on) => {
    const { sent } = world(on, ['medium', 'xhigh'])
    await turn($, LONG, { steps: 3 })
    await turn($, LONG)
    expect(sent).toEqual(['medium', 'medium', 'medium', 'xhigh'])
  })

  test('the next judgment reads excerpts of the previous turn', async ($, on) => {
    const seen = world(on, ['high', 'medium'])
    await turn($, LONG, { answer: '原因は CSS でした。どちらの案で進めますか？' })
    await turn($, '案2の方向で、さっきの設計どおりに実装を進めてください')
    expect(seen.inputs[0]).not.toContain('\n[prev_request] ')
    expect(seen.inputs[1]).toContain(`[prev_request] ${LONG}`)
    expect(seen.inputs[1]).toContain('[prev_answer_tail] 原因は CSS でした。どちらの案で進めますか？')
  })

  test('a notice keeps the previous level without classifying', async ($, on) => {
    const seen = world(on, ['high'])
    await turn($, LONG)
    await turn($, NOTICE)
    await turn($, REPORT)
    await turn($, 'Your claude.ai usage limit has reset. Continue the task you were working on.')
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['high', 'high', 'high', 'high'])
    expect(seen.status.slice(1)).toEqual(['high (task notice, kept)', 'high (agent message, kept)', 'high (continuation, kept)'])
  })

  test('a short reply is judged with the previous answer and the options it offered', async ($, on) => {
    const seen = world(on, ['xhigh', 'medium', 'low'])
    await turn($, LONG, { answer: '設計しました。\n1. 案2で実装を進める\n2. 設計を見直す\n3. コミットして終了' })
    await turn($, '3で')
    expect(seen.inputs[1]).toContain('[prev_options] 1: 案2で実装を進める | 2: 設計を見直す | 3: コミットして終了')
    expect(seen.inputs[1]!.split('\n').pop()).toBe('[request] 3で')
    await turn($, 'ありがとう')
    expect(seen.inputs.length).toBe(3)
    expect(seen.sent).toEqual(['xhigh', 'medium', 'low'])
    expect(seen.status).toEqual(['xhigh', 'medium', 'low'])
  })

  test('work that cannot be told runs at the session effort by default', async ($, on) => {
    const seen = world(on, ['unknown'])
    await turn($, '続けて')
    expect(seen.sent).toEqual(['xhigh'])
    expect(seen.status).toEqual(['xhigh (unknown, session effort)'])
  })

  test('work that cannot be told runs at the configured effort', { options: { unknownEffort: 'high' } }, async ($, on) => {
    const seen = world(on, ['low', 'unknown'])
    await turn($, LONG)
    await turn($, '続けて')
    expect(seen.sent).toEqual(['low', 'high'])
    expect(seen.status.at(-1)).toBe('high (unknown, default)')
  })

  test('off forgets the turn before it', async ($, on) => {
    const seen = world(on, ['xhigh', 'medium'])
    await turn($, LONG, { answer: '設計しました。\n1. コミットして終了\n2. 全体を再設計する' })
    await run($, 'off')
    await run($, 'on')
    await turn($, '2で')
    expect(seen.inputs[1]).not.toContain('\n[prev_request] ')
  })

  test('on resumes routing a session /effort set for itself alone, without the turns before it', async ($, on) => {
    const seen = world(on, ['medium', 'low'])
    await turn($, LONG, { answer: '1. コミットして終了\n2. 全体を再設計する' })
    await effort($, 'alone')
    await turn($, LONG, { effort: 'high' })
    await run($, 'on')
    await turn($, '2で', { effort: 'high' })
    expect(seen.sent).toEqual(['medium', 'high', 'low'])
    expect(seen.inputs[1]).not.toContain('\n[prev_request] ')
  })

  test('a turn turned off midway is not kept for after on', async ($, on) => {
    const seen = world(on, ['xhigh', 'medium'])
    await turn($, LONG, { answer: '1. コミットして終了\n2. 全体を再設計する', between: () => run($, 'off') })
    await turn($, 'ほかの作業')
    await run($, 'on')
    await turn($, '2で')
    expect(seen.inputs[1]).not.toContain('\n[prev_request] ')
  })

  test('a notice keeps the request and options before it unless it offers new ones', async ($, on) => {
    const seen = world(on, ['xhigh', 'medium', 'low'])
    await turn($, LONG, { answer: '設計しました。\n1. コミットして終了\n2. 全体を再設計する' })
    await turn($, NOTICE, { answer: 'テストが通りました。' })
    await turn($, '2で')
    expect(seen.inputs[1]).toContain(`[prev_request] ${LONG}`)
    expect(seen.inputs[1]).toContain('[prev_answer_tail] テストが通りました。')
    expect(seen.inputs[1]).toContain('[prev_options] 1: コミットして終了 | 2: 全体を再設計する')
    await turn($, NOTICE, { answer: '失敗しました。\n1. 直す\n2. 無視する' })
    await turn($, '1で')
    expect(seen.inputs[2]).toContain('[prev_options] 1: 直す | 2: 無視する')
  })

  test('/effort for this session alone set while the judgment runs holds for this turn', async ($, on) => {
    const seen = world(on, [
      async () => {
        await effort($, 'alone')
        return 'low'
      },
    ])
    await turn($, LONG, { effort: 'high' })
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['high', 'high'])
    expect(seen.inputs.length).toBe(1)
  })

  test('options offered before a tool call count when a closing line ends the turn; the final ones win', async ($, on) => {
    const seen = world(on, ['xhigh', 'medium', 'high', 'low'])
    const offer = '設計しました。\n1. 案2で実装を進める\n2. 設計を見直す\n3. コミットして終了'
    await turn($, LONG, { steps: 2, texts: [offer, '結果が届いたらお知らせします。'], answer: '結果が届いたらお知らせします。' })
    await turn($, '3')
    expect(seen.inputs[1]).toContain('[prev_options] 1: 案2で実装を進める | 2: 設計を見直す | 3: コミットして終了')
    const final = '直しました。\n1. コミットする\n2. 続けて直す\n3. 終了する'
    await turn($, LONG, { steps: 2, texts: [offer, final], answer: final })
    await turn($, '3')
    expect(seen.inputs[3]).toContain('[prev_options] 1: コミットする | 2: 続けて直す | 3: 終了する')
  })

  test('items labelled out of the answer\'s tail reach the judgment, past a closing line and a notice', async ($, on) => {
    const seen = world(on, ['high', 'low', 'medium'])
    const offer = `A-1 誤字を直す\nA-2 並び順を変える\n\n${'説明。'.repeat(200)}`
    await turn($, LONG, { steps: 2, texts: [offer, 'A-1 は記録済み。'], answer: 'A-1 は記録済み。' })
    await turn($, NOTICE, { answer: '#12 の CI が通りました。' })
    await turn($, 'A-2 おけ', { answer: '変えました。' })
    expect(seen.inputs[1]).toContain('[prev_options] A-2: 並び順を変える')
    await turn($, 'A-1 おけ')
    expect(seen.inputs[2]).not.toContain('\n[prev_options] ')
  })

  test('a turn stopped before its first request leaves the one before it to carry on from', async ($, on) => {
    const seen = world(on, ['high', 'low'])
    await turn($, LONG)
    await turn($, LONG, { steps: 0 })
    await turn($, '続けて')
    expect(seen.sent).toEqual(['high', 'high'])
  })

  test('a failed, timed out or unmatched judgment keeps the previous level', async ($, on) => {
    const seen = world(on, ['High.', new Error('timed out'), 'nonsense'])
    await turn($, LONG)
    await turn($, LONG)
    await turn($, LONG)
    expect(seen.sent).toEqual(['high', 'high', 'high'])
    expect(seen.timeouts.every(ms => typeof ms === 'number' && ms > 0 && ms <= 5000)).toBe(true)
    expect(seen.status).toEqual(['high', 'high (error, kept)', 'high (unsure, kept)'])
  })

  test('a model not routed keeps its own effort, and is not judged once seen', async ($, on) => {
    const seen = world(on, ['low'])
    await turn($, LONG, { model: 'claude-opus-4-1' })
    await turn($, LONG, { model: 'claude-opus-4-1' })
    expect(seen.sent).toEqual(['xhigh', 'xhigh'])
    expect(seen.inputs.length).toBe(1)
    expect(seen.status.at(-1)).toBe('not routed (claude-opus-4-1)')
  })

  test('a subagent is left alone; a model without effort stays without it', async ($, on) => {
    const seen = world(on, ['medium'])
    await turn($, LONG, { agentId: 'agent-1' })
    await turn($, LONG, { effort: undefined })
    expect(seen.inputs.length).toBe(1)
    expect(seen.sent).toEqual(['xhigh', undefined])
  })

  test('/effort for this session alone stops routing for the session; a saved one routes again', async ($, on) => {
    const seen = world(on, ['medium', 'low'])
    await turn($, LONG)
    await effort($, 'alone')
    expect(seen.status.at(-1)).toBe('set by /effort for this session')
    await turn($, NOTICE, { effort: 'high' })
    await turn($, LONG, { effort: 'high' })
    expect(seen.inputs.length).toBe(1)
    expect((await run($, '')).text).toBe("on, but this session's effort is set by /effort for this session")
    await effort($, 'saved', 'medium')
    expect(seen.status.at(-1)).toBe('on, waiting for the next prompt')
    await turn($, LONG, { effort: 'medium' })
    expect(seen.sent).toEqual(['medium', 'high', 'high', 'low'])
  })

  test('a saved /effort only changes the effort the turns not judged run at', async ($, on) => {
    const seen = world(on, ['medium', 'unknown', 'high'])
    await turn($, LONG)
    await effort($, 'saved', 'low')
    await turn($, LONG, { effort: 'low' })
    await turn($, LONG, { effort: 'low' })
    expect(seen.sent).toEqual(['medium', 'low', 'high'])
    expect(seen.inputs.length).toBe(3)
  })

  test('/effort closed with esc, other commands and a subagent\'s rows keep routing', async ($, on) => {
    const seen = world(on, ['medium', 'low'])
    await turn($, LONG)
    await effort($, 'cancel')
    for (const text of ['<command-name>/effort</command-name>', '<local-command-stdout>Set effort level to low (this session only)</local-command-stdout>']) {
      const message = { type: 'user', role: 'user', content: [{ type: 'text', text }] }
      await $.session.append({ message, door: 'command', origin: { kind: 'unclassified' }, uuid: `sub${++ids}`, agentId: 'a1' } as never)
    }
    await turn($, LONG)
    expect(seen.sent).toEqual(['medium', 'low'])
  })

  test('/effort answers worded otherwise or kept as a string are told apart', async ($, on) => {
    const seen = world(on, ['medium'])
    await commandRows($, 'effort', 'Set effort level to low (this session only): …', 'string')
    expect(seen.status.at(-1)).toBe('set by /effort for this session')
    await commandRows($, 'effort', '✓ Effort set to medium, saved as default')
    expect(seen.status.at(-1)).toBe('on, waiting for the next prompt')
    await commandRows($, 'effort', 'Set effort level to low (this session only): …')
    await commandRows($, 'effort', 'Effort level set to auto')
    expect(seen.status.at(-1)).toBe('on, waiting for the next prompt')
    await commandRows($, 'effort', 'Set effort level to auto (this session only)')
    expect(seen.status.at(-1)).toBe('set by /effort for this session')
    await commandRows($, 'effort', 'Effort level set to high for now')
    expect(seen.status.at(-1)).toBe('set by /effort (output not recognized)')
    await turn($, LONG, { effort: 'high' })
    expect(seen.inputs).toEqual([])
    expect((await run($, 'on')).text).toContain('on (picks')
  })

  test('/effort answers that set no level and other commands keep routing', async ($, on) => {
    const seen = world(on, ['medium'])
    await commandRows($, 'effort', 'Usage: /effort [low|medium|high|xhigh|max|auto|ultracode [on|off]]\nUltracode (any effort level, this session only):')
    await commandRows($, 'effort', 'Unknown option: foo. Options: low, medium, high, xhigh, max, auto, ultracode [on|off]')
    await commandRows($, 'effort', 'Ultracode on (this session only): dynamic workflows on every task. Effort stays medium.')
    await commandRows($, 'effort', 'Ultracode on (this session only): dynamic workflows on every task. Effort set to medium.')
    await commandRows($, 'other', 'Set effort level to low (this session only): …')
    await turn($, LONG)
    expect(seen.sent).toEqual(['medium'])
  })

  test('/effort for this session alone mid-turn holds from the next request', async ($, on) => {
    const seen = world(on, ['medium'])
    await turn($, LONG, {
      steps: 3,
      effort: 'low',
      between: async index => {
        if (index === 0) await effort($, 'alone', 'low')
      },
    })
    expect(seen.sent).toEqual(['medium', 'low', 'low'])
    expect(seen.status).toEqual(['medium', 'set by /effort for this session'])
    expect((await run($, 'log')).text).toContain('- -> low\tmanual\t3 steps')
  })

  test('off mid-turn runs the rest of the turn at the session effort', async ($, on) => {
    const { sent } = world(on, ['medium'])
    await turn($, LONG, {
      steps: 3,
      between: async index => {
        if (index === 0) await run($, 'off')
      },
    })
    expect(sent).toEqual(['medium', 'xhigh', 'xhigh'])
    expect((await run($, 'log')).text).toContain('- -> xhigh\tauto\t3 steps')
  })

  for (const reason of ['clear', 'resume'] as const) {
    test(`${reason} forgets the previous turn`, async ($, on) => {
      const seen = world(on, ['high', 'low'])
      await turn($, LONG, { answer: '原因を調べて直しますか？' })
      await effort($, 'saved', 'medium')
      await $.session.end({ reason, sessionId: 's1', resume: { id: 's1' } })
      await turn($, 'OK')
      expect(seen.inputs[1]).not.toContain('\n[prev_request] ')
      expect(seen.sent).toEqual(['high', 'low'])
    })
  }

  test('a first prompt on a model not routed asks nothing when the session names it', async ($, on) => {
    const seen = world(on, ['high'])
    on('session.model', async () => ({ value: 'claude-opus-4-1' }))
    await turn($, LONG, { model: 'claude-opus-4-1' })
    expect(seen.inputs).toEqual([])
    expect(seen.status).toEqual(['not routed (claude-opus-4-1)'])
  })

  test('/model to a routed model is judged from the next prompt; away stops judging and /effort leaves it alone', async ($, on) => {
    const seen = world(on, ['high'])
    on('session.model', async () => ({ value: 'claude-opus-4-1' }))
    const switchTo = (from: string, to: string) => $.classic.PostModelSwitch({ from_model: from, to_model: to, requested_model: null } as never)
    await turn($, LONG, { model: 'claude-opus-4-1' })
    await effort($, 'saved', 'medium')
    expect(seen.status.at(-1)).toBe('not routed (claude-opus-4-1)')
    await switchTo('claude-opus-4-1', 'claude-opus-5-5')
    await turn($, LONG, { effort: 'medium' })
    expect(seen.sent).toEqual(['xhigh', 'high'])
    await switchTo('claude-opus-5-5', 'claude-opus-4-1')
    await turn($, LONG, { model: 'claude-opus-4-1' })
    expect(seen.inputs.length).toBe(1)
  })

  test('off leaves effort to /effort; on resumes routing', async ($, on) => {
    const { sent } = world(on, ['medium'])
    expect((await run($, 'off')).text).toContain('off (/effort applies)')
    await turn($, LONG)
    await run($, 'on')
    await turn($, LONG)
    expect(sent).toEqual(['xhigh', 'medium'])
    expect((await run($, 'medium')).text).toContain('unknown "medium"')
  })

  test('eval judges every case and lists the misses', async ($, on) => {
    const answers: Array<string | Error> = CASES.map(one => one.expect)
    const [low, high, any] = [CASES.findIndex(one => one.expect === 'low'), CASES.findIndex(one => one.expect === 'xhigh'), 0]
    answers[low] = 'xhigh'
    answers[high] = 'medium'
    answers[any] = new Error('timed out')
    world(on, answers)
    const text = (await run($, 'eval')).text ?? ''
    expect(text.split('\n')[0]).toBe(`eval: ${CASES.length - 3}/${CASES.length} as expected`)
    expect(text).toContain(`HIGH ${CASES[low]!.name}: expected low, judged xhigh`)
    expect(text).toContain(`LOW  ${CASES[high]!.name}: expected xhigh, judged medium`)
    expect(text).toContain(`ERR  ${CASES[any]!.name}: expected ${CASES[any]!.expect}, judged error`)
  })

  test('log shows each turn as prev -> level; log clear empties it', async ($, on) => {
    world(on, ['xhigh', 'medium'])
    await turn($, LONG)
    await turn($, NOTICE)
    await turn($, LONG)
    const { text } = await run($, 'log')
    expect(text).toContain('3 turns logged')
    expect(text).toContain('xhigh -> xhigh\tnotice task notice\t1 steps')
    expect(text).toContain('xhigh -> medium\tauto\t1 steps')
    expect((await run($, 'log clear')).text).toBe('log cleared.')
    expect((await run($, 'log')).text).toBe('no turns logged yet.')
  })

  test('a headless run is left as launched: no judgment, no rewrite', async ($, on) => {
    const seen = world(on, ['low'])
    const ran = launch(on, '')
    await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(seen.sent).toEqual(['xhigh'])
    expect(ran).toEqual([])
  })

  test('a VS Code session is routed though not interactive', async ($, on) => {
    const seen = world(on, ['low'])
    mock.env(on, { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' })
    const ran = launch(on, ARGS('--output-format', 'stream-json', '--input-format', 'stream-json'))
    await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
    await turn($, LONG)
    expect(ran).toHaveLength(1)
    expect(seen.sent).toEqual(['low'])
  })

  test('a VS Code session whose command line cannot be read still routes', async ($, on) => {
    const seen = world(on, ['low'])
    mock.env(on, { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' })
    on('process.run', async () => ({ deny: 'no shell' }) as never)
    await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
    await turn($, LONG)
    expect(seen.sent).toEqual(['low'])
  })

  test('a -p run started from a VS Code session is left as launched', async ($, on) => {
    const seen = world(on, ['low'])
    mock.env(on, { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', CLAUDE_CODE_CHILD_SESSION: '1' })
    const ran = launch(on, '')
    await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(ran).toEqual([])
  })

  test('a -p run started from an MCP server of a VS Code session is left as launched', async ($, on) => {
    const seen = world(on, ['low'])
    mock.env(on, { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', CLAUDECODE: '1' })
    const ran = launch(on, '')
    await $.session.start({ cwd: '/w', surface: null, isInteractive: false })
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(ran).toEqual([])
  })

  test('CLAUDE_CODE_EFFORT_LEVEL leaves the session as launched', async ($, on) => {
    const seen = world(on, ['low'])
    mock.env(on, { CLAUDE_CODE_EFFORT_LEVEL: 'xhigh' })
    launch(on, '')
    await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(seen.sent).toEqual(['xhigh'])
    expect(seen.status).toContain('left as launched (CLAUDE_CODE_EFFORT_LEVEL)')
  })

  test('--effort on the command line leaves the session as launched', async ($, on) => {
    const seen = world(on, ['low'])
    launch(on, 'claude\x1f--model\x1fopus\x1f--effort\x1fxhigh\x1f')
    await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(seen.sent).toEqual(['xhigh'])
    expect((await run($, '')).text).toBe("on, but this session's effort is left as launched (--effort)")
  })

  test('an interactive or --bg session without --effort is routed', async ($, on) => {
    const seen = world(on, ['low'])
    const ran = launch(on, 'claude\x1fbg-spare\x1f--bg-spare\x1f/tmp/x.claim.sock\x1f')
    await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
    await turn($, LONG)
    expect(seen.sent).toEqual(['low'])
    expect(ran[0]?.at(-1)).toBe('42')
  })

  test('Orca restoring a tab with --effort and --resume routes a session its first launch routed', async ($, on) => {
    const seen = world(on, ['low', 'high', 'medium'])
    const start = launches(on)
    await start($, ARGS(), 's1')
    await turn($, LONG)
    await start($, ARGS('--effort', 'high', '--resume', 's1'), 's1')
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['low', 'high'])
    expect(seen.status.at(-1)).toBe('high')
  })

  test('a session launched with --effort stays as launched when resumed with it', async ($, on) => {
    const seen = world(on, ['low'])
    const start = launches(on)
    await start($, ARGS('--effort', 'xhigh'), 's1')
    await start($, ARGS('--effort', 'xhigh', '--resume', 's1'), 's1')
    await turn($, LONG)
    expect(seen.inputs).toEqual([])
    expect(seen.status.at(-1)).toBe('left as launched (--effort)')
  })

  test('a session with no record stays as launched when resumed with --effort, until a resume without it routes it', async ($, on) => {
    const seen = world(on, ['low', 'medium'])
    const start = launches(on)
    await start($, ARGS('--effort', 'high', '--resume', 'old'), 'old')
    await turn($, LONG, { effort: 'high' })
    expect(seen.inputs).toEqual([])
    await start($, ARGS('--resume', 'old'), 'old')
    await turn($, LONG)
    await start($, ARGS('--effort', 'high', '--resume', 'old'), 'old')
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['high', 'low', 'medium'])
  })

  test('records keep the 500 sessions last launched; a resume keeps its own', async ($, on) => {
    const seen = world(on, ['low', 'medium'])
    const start = launches(on)
    for (let n = 0; n < 500; n++) await start($, ARGS(), `s${n}`)
    await start($, ARGS('--resume', 's0'), 's0')
    await start($, ARGS(), 's500')
    await start($, ARGS('--effort', 'high', '--resume', 's0'), 's0')
    await turn($, LONG, { effort: 'high' })
    await start($, ARGS('--effort', 'high', '--resume', 's1'), 's1')
    await turn($, LONG, { effort: 'high' })
    expect(seen.sent).toEqual(['low', 'high'])
  })

  test('a command line that cannot be read still routes', async ($, on) => {
    const seen = world(on, ['low'])
    on('process.run', async () => ({ deny: 'no shell' }) as never)
    await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
    await turn($, LONG)
    expect(seen.sent).toEqual(['low'])
  })
})
