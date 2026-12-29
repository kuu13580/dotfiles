// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import { atom, read, update } from 'claude-code'
import type { ApiContentBlock, EngineInterface, Register } from 'claude-code'

import { CASES } from '../evals/cases'
import type { Level, Option } from '../types'
import { JUDGE_TIMEOUT_MS, LAUNCH_SCRIPT, LEVELS, asLevel, compose, decide, head, isResumed, isRouted, mergeNamed, namedOf, noticeOf, optionsOf, skipReason, tail } from './route'
import type { Decision, Why } from './route'
import { CLASSIFIER } from './rubric'

// Picks the main thread's effort per prompt (low / medium / high / xhigh) with
// one Haiku call, and rewrites each request of the turn to it. A prompt that
// is not the person's request carries the previous level unjudged. A /effort
// for this session alone stops it for the session; a saved one only changes
// the session's effort, which the turns not judged run at. A session whose effort was fixed at
// launch (`-p` and the SDK but the VS Code extension,
// CLAUDE_CODE_EFFORT_LEVEL, `--effort`) is left alone whole, but a session
// routed at its first launch stays routed when resumed with `--effort`. The
// model is never changed.

const LOG_KEY = 'log'
const MODE_KEY = 'mode'
const LOG_LIMIT = 200
// What each session's first launch was left as, for its resumes.
const LAUNCHES_KEY = 'launches'
const LAUNCH_LIMIT = 500

// A command's rows come in order: its name, then its answer.
const COMMAND_NAME = /<command-name>\/?([^<\s]+)\s*<\/command-name>/
const COMMAND_OUT = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/

const prevTurn = atom({ plugin: 'effort-router', key: 'prev' } as const, null)

type Turn = Decision & {
  request: string
  notice: string | null
  // The options the last step that offered any offered: a closing line
  // after a tool call ends the turn's answer without them.
  offer?: Option[]
  // The labelled items of every step.
  named: Option[]
  // The previous turn's level when this one started.
  prev: Level | null
  steps: number
  // The effort the last request ran at.
  applied: Level | null
}

// `skip`: skipReason at the session's first launch, null when routed.
type Launch = { id: string; skip: string | null }

type LogEntry = {
  at: number
  head: string
  prev: Level | null
  level: Level | null
  why: Why
  notice?: string
  steps: number
  durationMs: number
  outputTokens: number | null
}

export const register: Register = (on, options) => {
  // The effort for work that cannot be told ("session" reads as null: the session's own).
  const unknownLevel = asLevel(String(options['unknownEffort']))
  let isOn = true
  // Why this session's effort is left as launched (skipReason), or null.
  let skip: string | null = null
  // Set by /effort for this session alone, until /effort-router on or a saved /effort.
  let pinned = false
  // Pinned by an /effort answer that set a level but said neither how.
  let unread = false
  // The next command answer is /effort's.
  let afterEffort = false
  const active = () => isOn && skip === null
  const routing = () => active() && !pinned
  // The status line when not routing, or null.
  const off = () => {
    if (!isOn) return 'off (/effort applies)'
    if (skip !== null) return `left as launched (${skip})`
    if (!pinned) return null
    return unread ? 'set by /effort (output not recognized)' : 'set by /effort for this session'
  }
  // The main thread's model as its last request named it.
  let mainModel: string | undefined
  const turns = new Map<string, Turn>()

  on('session.start', async ($, e, next) => {
    isOn = (await $.store.get(MODE_KEY)) !== 'off'
    skip = await launchSkip($, e.isInteractive)
    await $.command.register({
      name: 'effort-router',
      description: 'Per-prompt effort routing (a /effort for this session alone stops it): on | off | log | log clear | eval',
      argumentHint: '[on|off|log|log clear|eval]',
      immediate: true,
    })
    $.ui.status(off() ?? 'on, waiting for the first prompt')
    return next(e)
  })

  // /clear and /branch go on under a new id, as this process's launch left it.
  on('session.load', async ($, e, next) => {
    const loaded = await next(e)
    if (e.id === undefined && loaded.id !== undefined) await remember($, loaded.id, skip).catch(() => undefined)
    return loaded
  })

  // /clear and resume start another conversation in this process, with no session.start.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') await update($, prevTurn, () => null)
    return next(e)
  })

  on('command.run', { command: 'effort-router' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'eval') return { text: await evaluate($) }
    if (arg === 'log') return { text: await summarize($) }
    if (arg === 'log clear') {
      await $.store.delete(LOG_KEY)
      return { text: 'log cleared.' }
    }
    if (arg === 'on' || arg === 'off') {
      isOn = arg === 'on'
      if (isOn) pinned = unread = false
      // Turns run while off are not recorded, so the one before them is stale.
      else await update($, prevTurn, () => null)
      await $.store.set(MODE_KEY, arg)
      $.ui.status(off() ?? 'on, waiting for the next prompt')
    } else if (arg !== '') {
      return { text: `unknown "${arg}" (on | off | log | log clear | eval)` }
    }
    if (routing()) return { text: 'on (picks low/medium/high/xhigh each prompt; a /effort for this session alone stops it)' }
    return { text: isOn ? `on, but this session's effort is ${off()}` : (off() ?? '') }
  })

  // /effort for this session alone stops routing; a saved one goes back to it.
  on('session.append', { door: 'command' }, async ($, e, next) => {
    if (e.agentId !== undefined || !active()) return next(e)
    const text = textOf(e.message.content)
    const name = COMMAND_NAME.exec(text)
    if (name) afterEffort = name[1] === 'effort'
    const out = afterEffort ? COMMAND_OUT.exec(text) : null
    const set = out ? effortSet(out[1] ?? '') : null
    if (out) afterEffort = false
    if (set !== null && (set !== 'saved' || pinned)) {
      const was = pinned
      pinned = set !== 'saved'
      unread = set === 'unknown'
      // Turns run while pinned are not recorded, so the one before them is stale.
      if (pinned && !was) await update($, prevTurn, () => null)
      $.ui.status(off() ?? 'on, waiting for the next prompt')
    }
    return next(e)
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
    const decision: Decision =
      notice !== null ? { level: prevLevel, why: 'notice' } : decide(await judge($, compose(e.text, prev)), prevLevel, unknownLevel)
    turns.set(e.turnId, { ...decision, request: e.text, notice, prev: prevLevel, named: [], steps: 0, applied: null })
    if (decision.level !== null) $.ui.status(label(decision.level, decision.why, notice))
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) mainModel = e.model
    const turn = e.agentId === undefined ? turns.get(e.turnId) : undefined
    if (turn === undefined) return yield* next(e)
    turn.steps += 1
    if (pinned) turn.why = 'manual'
    // Turned off or set by /effort mid-turn, nothing judged or carried, a model
    // without effort, or one not routed: the session's effort goes as is.
    if (!routing() || turn.level === null || e.effort === undefined || !isRouted(e.model)) {
      const shown = turn.applied
      turn.applied = asLevel(e.effort)
      if (routing() && turn.applied !== null && turn.applied !== shown) {
        $.ui.status(`${turn.applied} (${turn.why === 'unknown' ? 'unknown, session effort' : 'session effort'})`)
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
      // A turn stopped before its first request leaves the one before it to
      // carry on from. Turned off mid-turn, it is stale like the turns after it.
      if (turn.steps > 0 && routing()) {
        const final = optionsOf(e.answer)
        const offered = final.length > 0 ? final : (turn.offer ?? [])
        // A notice is not the person's request: theirs and the choices before
        // it stay for a reply to them, unless the notice's answer offers new ones.
        const kept = turn.notice === null ? null : await read($, prevTurn)
        const request = kept?.request ?? head(turn.request)
        const options = offered.length > 0 || kept === null ? offered : kept.options
        const named = mergeNamed(kept?.named ?? [], mergeNamed(turn.named, namedOf(e.answer)))
        await update($, prevTurn, () => ({ level: turn.applied, request, answerTail: tail(e.answer), options, named }))
      }
      const entry: LogEntry = {
        at: await $.clock.now(),
        head: head(turn.request, 40),
        prev: turn.prev,
        level: turn.applied,
        why: turn.why,
        ...(turn.notice === null ? {} : { notice: turn.notice }),
        steps: turn.steps,
        durationMs: e.durationMs,
        outputTokens: e.usage?.output_tokens ?? null,
      }
      await append($, entry)
    }
    return next(e)
  })
}

async function append($: EngineInterface, entry: LogEntry): Promise<void> {
  await rewrite<LogEntry[]>($, LOG_KEY, (log = []) => [...log, entry].slice(-LOG_LIMIT))
}

// Sessions share the store: a write made since this one read the key sends it
// back to read again, and past the tries the change is dropped.
async function rewrite<T>($: EngineInterface, key: string, change: (value: T | undefined) => T): Promise<void> {
  for (let tries = 0; tries < 5; tries++) {
    const held = await $.store.get(key, { isVersioned: true })
    const { isSet } = await $.store.set(key, change(held.value as T | undefined), { ifVersion: held.version })
    if (isSet) return
  }
}

// The step's response as is; the options and labelled items in it kept on the turn.
async function* answered<C, R extends { answer: string }>(turn: Turn, stream: AsyncGenerator<C, R>): AsyncGenerator<C, R> {
  const result = yield* stream
  const options = optionsOf(result.answer)
  if (options.length > 0) turn.offer = options
  turn.named = mergeNamed(turn.named, namedOf(result.answer))
  return result
}

const textOf = (content: string | readonly ApiContentBlock[]) =>
  typeof content === 'string' ? content : content.map(block => (block.type === 'text' ? block.text : '')).join('')

// How an /effort answer leaves the session, by its first line: "Set effort
// level to low (this session only): …", "(saved as your default for new
// sessions)", "Effort level set to auto" (saved too). null when it set no
// level (help, a typo, ultracode).
function effortSet(out: string): 'saved' | 'session' | 'unknown' | null {
  const line = out.trimStart().split('\n')[0] ?? ''
  const how = line.split(':')[0] ?? ''
  if (!/\bset\b/i.test(how) || !/\beffort\b/i.test(how) || !/\b(?:low|medium|high|xhigh|max|auto)\b/i.test(how)) return null
  if (/\bsession\b/i.test(how)) return 'session'
  return /\b(?:saved|default|auto)\b/i.test(how) ? 'saved' : 'unknown'
}

// The status line after the engine's "effort-router:" prefix.
function label(level: Level, why: Why, notice: string | null): string {
  if (why === 'auto') return level
  if (why === 'unknown') return `${level} (unknown, default)`
  return `${level} (${notice ?? why}, kept)`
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
  const env = {
    envEffort: await $.env.get('CLAUDE_CODE_EFFORT_LEVEL').catch(() => undefined),
    entrypoint: await $.env.get('CLAUDE_CODE_ENTRYPOINT').catch(() => undefined),
    claudeCode: await $.env.get('CLAUDECODE').catch(() => undefined),
    childSession: await $.env.get('CLAUDE_CODE_CHILD_SESSION').catch(() => undefined),
  }
  const fixed = skipReason({ isInteractive, ...env })
  if (fixed !== null) return fixed
  let cmdline: string
  try {
    const pid = (await $.process.hookEnv())['CLAUDE_PID']
    cmdline = (await $.process.run(['sh', '-c', LAUNCH_SCRIPT, 'sh', pid ?? ''], { timeoutMs: 3_000 })).stdout
  } catch {
    return null
  }
  const id = await $.session.id().catch(() => undefined)
  if (id === undefined) return skipReason({ isInteractive, ...env, cmdline })
  const launches = ((await $.store.get(LAUNCHES_KEY).catch(() => undefined)) as Launch[] | undefined) ?? []
  const skip = skipReason({ isInteractive, ...env, cmdline, recorded: launches.find(one => one.id === id)?.skip })
  // A resume fixed by `--effort` with no record may be a restore passing the
  // last effort, not how the session began, so it records nothing.
  if (!isResumed(cmdline) || skip === null) await remember($, id, skip).catch(() => undefined)
  return skip
}

// Records how the session's first launch left it: a record already there keeps
// its value and moves to the end, so the sessions still resumed stay.
async function remember($: EngineInterface, id: string, skip: string | null): Promise<void> {
  await rewrite<Launch[]>($, LAUNCHES_KEY, (launches = []) => {
    const first = launches.find(one => one.id === id)
    return [...launches.filter(one => one !== first), first ?? { id, skip }].slice(-LAUNCH_LIMIT)
  })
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
    const key = one.why === 'unknown' ? `${one.level ?? 'default'} (unknown)` : (one.level ?? `default (${one.why})`)
    const row = rows.get(key) ?? { n: 0, ms: 0 }
    rows.set(key, { n: row.n + 1, ms: row.ms + one.durationMs })
  }
  const table = [...rows].map(([key, row]) => `  ${key}: ${row.n} turns, avg ${Math.round(row.ms / row.n / 1000)}s`)
  const recent = log.slice(-10).map(one => {
    const why = [one.why, one.notice].filter(Boolean).join(' ')
    return `  ${one.prev ?? '-'} -> ${one.level ?? '-'}\t${why}\t${one.steps} steps\t${Math.round(one.durationMs / 1000)}s\t${one.head}`
  })
  return [`${log.length} turns logged`, ...table, 'recent (prev -> level):', ...recent].join('\n')
}

// Judges each case in evals/cases.ts and lists the ones that miss what the
// case expects.
async function evaluate($: EngineInterface): Promise<string> {
  const misses: string[] = []
  for (const one of CASES) {
    const decision = decide(await judge($, compose(one.request, one.prev)), null, null)
    const judged = decision.why === 'unknown' ? 'unknown' : decision.why === 'auto' ? decision.level : null
    if (judged === one.expect) continue
    // unknown runs at the setting's effort, so it is neither higher nor lower
    const mark =
      judged === null ? 'ERR ' : judged === 'unknown' || one.expect === 'unknown' ? 'MISS' : LEVELS.indexOf(judged) < LEVELS.indexOf(one.expect) ? 'LOW ' : 'HIGH'
    misses.push(`  ${mark} ${one.name}: expected ${one.expect}, judged ${judged ?? decision.why}`)
  }
  return [`eval: ${CASES.length - misses.length}/${CASES.length} as expected`, ...misses].join('\n')
}
