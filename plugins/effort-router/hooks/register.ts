// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Level, Option } from '../types'
import { JUDGE_TIMEOUT_MS, LAUNCH_SCRIPT, asLevel, compose, decide, head, isRouted, noticeOf, optionsOf, plan, skipReason, tail } from './route'
import type { Decision, Why } from './route'
import { CLASSIFIER } from './rubric'

// Picks the main thread's effort per prompt (low / medium / high / xhigh) with
// one Haiku call, and rewrites each request of the turn to it. A pick of
// offered options ("2で") is judged by what the options name, and a short
// agreement ("OK") by what the previous answer proposed; an agreement to no
// proposal, or a prompt that is not the person's request, carries the
// previous level unjudged. A typed /effort runs as set for one turn. A session
// whose effort was fixed at launch (`-p`, CLAUDE_CODE_EFFORT_LEVEL, `--effort`)
// is left alone whole. The model is never changed.

const LOG_KEY = 'log'
const MODE_KEY = 'mode'
const LOG_LIMIT = 200

const prevTurn = atom({ plugin: 'effort-router', key: 'prev' } as const, null)

type Turn = Decision & {
  request: string
  notice: string | null
  // The keys of the offered options this prompt picked ("1,3").
  picked: string | null
  // The options the last step that offered any offered: a closing line
  // after a tool call ends the turn's answer without them.
  offer?: Option[]
  // The previous turn's level when this one started.
  prev: Level | null
  steps: number
  // The effort the last request ran at.
  applied: Level | null
}

type LogEntry = {
  at: number
  head: string
  prev: Level | null
  level: Level | null
  why: Why
  notice?: string
  picked?: string
  steps: number
  durationMs: number
  outputTokens: number | null
}

export const register: Register = on => {
  let isOn = true
  // Why this session's effort is left as launched (skipReason), or null.
  let skip: string | null = null
  const routing = () => isOn && skip === null
  // The status line when not routing, or null.
  const off = () => (!isOn ? 'off (/effort applies)' : skip !== null ? `left as launched (${skip})` : null)
  // The main thread's model as its last request named it.
  let mainModel: string | undefined
  // A /effort typed between turns: the next turn runs as set.
  let manualNext = false
  let current: string | undefined
  const turns = new Map<string, Turn>()

  on('session.start', async ($, e, next) => {
    isOn = (await $.store.get(MODE_KEY)) !== 'off'
    skip = await launchSkip($, e.isInteractive)
    await $.command.register({
      name: 'effort-router',
      description: 'Per-prompt effort routing (a typed /effort runs as set for one turn): on | off | log | log clear',
      argumentHint: '[on|off|log|log clear]',
      immediate: true,
    })
    $.ui.status(off() ?? 'on, waiting for the first prompt')
    return next(e)
  })

  // /clear and resume start another conversation in this process, with no session.start.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      manualNext = false
      await update($, prevTurn, () => null)
    }
    return next(e)
  })

  on('command.run', { command: 'effort-router' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'log') return { text: await summarize($) }
    if (arg === 'log clear') {
      await $.store.delete(LOG_KEY)
      return { text: 'log cleared.' }
    }
    if (arg === 'on' || arg === 'off') {
      isOn = arg === 'on'
      // Turns run while off are not recorded, so the one before them is stale.
      if (!isOn) await update($, prevTurn, () => null)
      await $.store.set(MODE_KEY, arg)
      $.ui.status(off() ?? 'on, waiting for the next prompt')
    } else if (arg !== '') {
      return { text: `unknown "${arg}" (on | off | log | log clear)` }
    }
    if (routing()) return { text: 'on (picks low/medium/high/xhigh each prompt; a typed /effort runs as set for that turn)' }
    return { text: isOn ? `on, but this session's effort is ${off()}` : (off() ?? '') }
  })

  // A typed /effort holds for the rest of a running turn, or else the next.
  on('command.run', { command: 'effort' }, async ($, e, next) => {
    const ran = await next(e)
    if (!routing() || (mainModel !== undefined && !isRouted(mainModel))) return ran
    const turn = current ? turns.get(current) : undefined
    if (turn) turn.why = 'manual'
    else manualNext = true
    $.ui.status('set by /effort')
    return ran
  }).catch(($, e, next) => next(e))

  // /model names the next turn's model at once.
  on('classic.PostModelSwitch', async ($, e, next) => {
    mainModel = e.to_model
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    // A subagent's turn, or one started without a typed prompt: not judged.
    if (e.agentId !== undefined || e.text === '' || !routing()) return next(e)
    if (mainModel === undefined) mainModel = await sessionModel($)
    if (mainModel !== undefined && !isRouted(mainModel)) {
      $.ui.status(`not routed (${mainModel})`)
      return next(e)
    }
    const prev = await read($, prevTurn)
    const prevLevel = prev?.level ?? null
    const notice = noticeOf(e.text)
    let decision: Decision
    let picked: string | null = null
    if (manualNext) {
      // A notice before the person's next prompt runs as set too.
      if (notice === null) manualNext = false
      decision = { level: null, why: 'manual' }
    } else if (notice !== null) {
      decision = { level: prevLevel, why: 'notice' }
    } else {
      const route = plan(e.text, prev)
      if (route.kind === 'keep') {
        decision = { level: prevLevel, why: 'short' }
      } else {
        decision = decide(await judge($, compose(e.text, prev, route)), prevLevel, route.why)
        if (route.selected.length > 0) picked = route.selected.map(one => one.key).join(',')
      }
    }
    // A /effort typed while the judgment ran holds for this turn.
    if (manualNext && notice === null) {
      manualNext = false
      decision = { level: null, why: 'manual' }
    }
    current = e.turnId
    turns.set(e.turnId, { ...decision, request: e.text, notice, picked, prev: prevLevel, steps: 0, applied: null })
    if (decision.level !== null) $.ui.status(label(decision.level, decision.why, notice ?? picked))
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) mainModel = e.model
    const turn = e.agentId === undefined ? turns.get(e.turnId) : undefined
    if (turn === undefined) return yield* next(e)
    turn.steps += 1
    // Turned off mid-turn, set by /effort, nothing judged or carried, a model
    // without effort, or one not routed: the session's effort goes as is.
    if (!routing() || turn.why === 'manual' || turn.level === null || e.effort === undefined || !isRouted(e.model)) {
      const shown = turn.applied
      turn.applied = asLevel(e.effort)
      if (routing() && turn.applied !== null && turn.applied !== shown) {
        $.ui.status(`${turn.applied} (${turn.why === 'manual' ? 'set by /effort' : 'session effort'})`)
      }
      return yield* answered(turn, next(e))
    }
    turn.applied = turn.level
    return yield* answered(turn, next({ ...e, effort: turn.level }))
  })

  on('turn.complete', async ($, e, next) => {
    const turn = e.agentId === undefined ? turns.get(e.turnId) : undefined
    if (turn) {
      turns.delete(e.turnId)
      if (current === e.turnId) current = undefined
      // A turn stopped before its first request leaves the one before it to carry on from.
      if (turn.steps > 0) {
        const final = optionsOf(e.answer)
        const options = final.length > 0 ? final : (turn.offer ?? [])
        await update($, prevTurn, () => ({ level: turn.applied, request: head(turn.request), answerTail: tail(e.answer), options }))
      }
      const entry: LogEntry = {
        at: await $.clock.now(),
        head: head(turn.request, 40),
        prev: turn.prev,
        level: turn.applied,
        why: turn.why,
        ...(turn.notice === null ? {} : { notice: turn.notice }),
        ...(turn.picked === null ? {} : { picked: turn.picked }),
        steps: turn.steps,
        durationMs: e.durationMs,
        outputTokens: e.usage?.output_tokens ?? null,
      }
      await append($, entry)
    }
    return next(e)
  })
}

// Sessions share the log: a write made since this one read it sends it back
// to read again, and past the tries the entry is dropped (it is only a log).
async function append($: EngineInterface, entry: LogEntry): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const held = await $.store.get(LOG_KEY, { isVersioned: true })
    const log = (held.value as LogEntry[] | undefined) ?? []
    const { isSet } = await $.store.set(LOG_KEY, [...log, entry].slice(-LOG_LIMIT), { ifVersion: held.version })
    if (isSet) return
  }
}

// The step's response as is; the options it offers kept on the turn.
async function* answered<C, R extends { answer: string }>(turn: Turn, stream: AsyncGenerator<C, R>): AsyncGenerator<C, R> {
  const result = yield* stream
  const options = optionsOf(result.answer)
  if (options.length > 0) turn.offer = options
  return result
}

// The status line after the engine's "effort-router:" prefix. `note`: the
// notice, or the keys of the options picked.
function label(level: Level, why: Why, note: string | null): string {
  if (why === 'auto') return level
  if (why === 'choice') return `${level} (choice ${note})`
  if (why === 'reply') return `${level} (reply to question)`
  return `${level} (${why === 'notice' ? note : why === 'short' ? 'short prompt' : why}, kept)`
}

// The classifier's answer, or an Error saying why there is none.
async function judge($: EngineInterface, input: string): Promise<string | Error> {
  try {
    const reply = await $.model.complete({ model: 'haiku', system: CLASSIFIER, prompt: input, maxTokens: 8, timeoutMs: JUDGE_TIMEOUT_MS })
    return reply.isAnswered ? reply.text : new Error(reply.reason === 'aborted' ? `timed out after ${JUDGE_TIMEOUT_MS}ms` : reply.reason)
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

// Why this session is left as launched (skipReason). When the command line
// cannot be read, the session is routed.
async function launchSkip($: EngineInterface, isInteractive: boolean): Promise<string | null> {
  const envEffort = await $.env.get('CLAUDE_CODE_EFFORT_LEVEL').catch(() => undefined)
  if (!isInteractive || envEffort) return skipReason({ isInteractive, envEffort })
  try {
    const pid = (await $.process.hookEnv())['CLAUDE_PID']
    const ran = await $.process.run(['sh', '-c', LAUNCH_SCRIPT, 'sh', pid ?? ''], { timeoutMs: 3_000 })
    return skipReason({ isInteractive, cmdline: ran.stdout })
  } catch {
    return null
  }
}

// The main loop's model id, or undefined when the session names it by an
// alias ("opus"), left to the first request to settle.
async function sessionModel($: EngineInterface): Promise<string | undefined> {
  try {
    const model = await $.session.model()
    return /(?:^|[^a-z])claude-/.test(model) ? model : undefined
  } catch {
    return undefined
  }
}

async function summarize($: EngineInterface): Promise<string> {
  const log = ((await $.store.get(LOG_KEY)) as LogEntry[] | undefined) ?? []
  if (log.length === 0) return 'no turns logged yet.'
  const rows = new Map<string, { n: number; ms: number }>()
  for (const one of log) {
    const key = one.level ?? `default (${one.why})`
    const row = rows.get(key) ?? { n: 0, ms: 0 }
    rows.set(key, { n: row.n + 1, ms: row.ms + one.durationMs })
  }
  const table = [...rows].map(([key, row]) => `  ${key}: ${row.n} turns, avg ${Math.round(row.ms / row.n / 1000)}s`)
  const recent = log.slice(-10).map(one => {
    const why = [one.why, one.notice ?? one.picked].filter(Boolean).join(' ')
    return `  ${one.prev ?? '-'} -> ${one.level ?? '-'}\t${why}\t${one.steps} steps\t${Math.round(one.durationMs / 1000)}s\t${one.head}`
  })
  return [`${log.length} turns logged`, ...table, 'recent (prev -> level):', ...recent].join('\n')
}
